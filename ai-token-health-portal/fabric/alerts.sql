IF OBJECT_ID('dbo.alert_rules', 'U') IS NULL
CREATE TABLE dbo.alert_rules (
  id UNIQUEIDENTIFIER NOT NULL PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NOT NULL,
  owner_id UNIQUEIDENTIFIER NOT NULL,
  enabled BIT NOT NULL,
  version INT NOT NULL,
  policy NVARCHAR(MAX) NOT NULL CHECK (ISJSON(policy) = 1),
  state NVARCHAR(MAX) NULL CHECK (state IS NULL OR ISJSON(state) = 1),
  updated_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'ix_alert_rules_owner' AND object_id = OBJECT_ID('dbo.alert_rules'))
CREATE INDEX ix_alert_rules_owner ON dbo.alert_rules(tenant_id, owner_id);
IF OBJECT_ID('dbo.alert_events', 'U') IS NULL
CREATE TABLE dbo.alert_events (
  id UNIQUEIDENTIFIER NOT NULL PRIMARY KEY DEFAULT NEWID(),
  rule_id UNIQUEIDENTIFIER NOT NULL,
  tenant_id UNIQUEIDENTIFIER NOT NULL,
  owner_id UNIQUEIDENTIFIER NOT NULL,
  event_type NVARCHAR(24) NOT NULL,
  evidence NVARCHAR(MAX) NOT NULL CHECK (ISJSON(evidence) = 1),
  occurred_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'ix_alert_events_owner' AND object_id = OBJECT_ID('dbo.alert_events'))
CREATE INDEX ix_alert_events_owner ON dbo.alert_events(tenant_id, owner_id, occurred_at DESC);
IF OBJECT_ID('dbo.alert_observations', 'U') IS NULL
CREATE TABLE dbo.alert_observations (
  rule_id UNIQUEIDENTIFIER NOT NULL,
  observed_at DATETIME2 NOT NULL,
  value FLOAT NOT NULL,
  PRIMARY KEY (rule_id, observed_at)
);
IF OBJECT_ID('dbo.alert_evaluations', 'U') IS NULL
CREATE TABLE dbo.alert_evaluations (
  id BIGINT IDENTITY PRIMARY KEY,
  rule_id UNIQUEIDENTIFIER NOT NULL,
  tenant_id UNIQUEIDENTIFIER NOT NULL,
  owner_id UNIQUEIDENTIFIER NOT NULL,
  evaluated_at DATETIME2 NOT NULL,
  evidence NVARCHAR(MAX) NOT NULL CHECK (ISJSON(evidence) = 1)
);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'ix_alert_evaluations_rule' AND object_id = OBJECT_ID('dbo.alert_evaluations'))
CREATE INDEX ix_alert_evaluations_rule ON dbo.alert_evaluations(rule_id, evaluated_at DESC);
