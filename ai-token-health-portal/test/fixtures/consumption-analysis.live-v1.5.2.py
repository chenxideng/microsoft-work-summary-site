"""Run inside Fabric Spark; the generated notebook supplies the OneLake roots."""

import json

import notebookutils
from delta.tables import DeltaTable
from pyspark.sql import functions as F

spark.conf.set("spark.sql.session.timeZone", "UTC")

tables = {
    "alert_rules": ["id", "tenant_id", "owner_id", "version", "enabled", "policy", "updated_at"],
    "alert_events": ["id", "rule_id", "tenant_id", "owner_id", "event_type", "evidence", "occurred_at"],
    "alert_evaluations": ["id", "rule_id", "tenant_id", "owner_id", "evaluated_at", "evidence"],
}
source_counts: dict[str, int] = {}
history_counts: dict[str, int] = {}

for name, columns in tables.items():
    source = (
        spark.read.format("delta")
        .load(f"{source_root}/{name}")
        .select(*columns)
        .withColumn("captured_at", F.current_timestamp())
        .cache()
    )
    source_counts[name] = source.count()
    destination = f"{target_root}/control_tower_{name}_history"
    if DeltaTable.isDeltaTable(spark, destination):
        condition = "target.id = source.id"
        if name == "alert_rules":
            condition += " AND target.version = source.version"
        (
            DeltaTable.forPath(spark, destination)
            .alias("target")
            .merge(source.alias("source"), condition)
            .whenNotMatchedInsertAll()
            .execute()
        )
    else:
        source.write.format("delta").mode("errorifexists").save(destination)
    history_counts[name] = spark.read.format("delta").load(destination).count()
    source.unpersist()

evaluations = spark.read.format("delta").load(
    f"{target_root}/control_tower_alert_evaluations_history"
)
windows = evaluations.select(
    "id",
    "rule_id",
    "tenant_id",
    "owner_id",
    "evaluated_at",
    F.get_json_object("evidence", "$.status").alias("status"),
    F.to_timestamp(F.get_json_object("evidence", "$.windowFrom")).alias("window_from"),
    F.to_timestamp(F.get_json_object("evidence", "$.windowTo")).alias("window_to"),
    F.get_json_object("evidence", "$.value").cast("double").alias("value"),
    F.get_json_object("evidence", "$.baseline").cast("double").alias("baseline"),
    F.get_json_object("evidence", "$.threshold").cast("double").alias("threshold"),
    F.get_json_object("evidence", "$.source").alias("source"),
    F.get_json_object("evidence", "$.analysisSource").alias("analysis_source"),
).cache()
# Evaluation windows can overlap; their values must not be summed as daily usage.
windows.write.format("delta").mode("overwrite").save(
    f"{target_root}/control_tower_consumption_windows"
)
window_count = windows.count()
result = {
    "source": "Fabric SQL Database OneLake replicas",
    "source_counts": source_counts,
    "history_counts": history_counts,
    "analysis_rows": window_count,
    "data_status": "no_data" if window_count == 0 else "evaluations_present",
    "no_data_rows": windows.filter(F.col("status") == "no_data").count(),
    "breached_rows": windows.filter(F.col("status") == "breached").count(),
    "azure_monitor_rows": windows.filter(F.col("source") == "Azure Monitor PT5M Total").count(),
}
windows.unpersist()
print(json.dumps(result, sort_keys=True))
notebookutils.notebook.exit(json.dumps(result, sort_keys=True))
