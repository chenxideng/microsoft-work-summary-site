import { readFile } from 'node:fs/promises';
import { createAlertStore } from './alert-store.js';
import { createFabricSetup } from './setup-fabric.js';
import { createDeploymentCredential, GUID, SafeCliError, validateFabricContext } from './cli-input.js';
import { APP_VERSION } from './version.js';

export async function executeFabricCommand(command, input, {
  fetcher = fetch, driver, pause, now = Date.now
} = {}) {
  const context = validateFabricContext(command, input, now);
  const credential = createDeploymentCredential(context, now);
  const setup = createFabricSetup({ credential, fetcher, ...(pause ? { pause } : {}) });
  try {
    let target;
    try {
      target = await setup.validateTarget(context);
    } catch {
      throw new SafeCliError('TARGET_VERIFICATION_FAILED',
        'The explicit workspace, active Trial capacity, SQL database, Lakehouse or SQL endpoint could not be verified. Check target IDs and scoped Fabric read permissions.', 3);
    }
    const base = {
      schemaVersion: 1, version: APP_VERSION, workspaceId: context.workspaceId,
      capacityId: context.capacityId, sqlDatabaseId: context.sqlDatabaseId,
      lakehouseId: context.lakehouseId
    };
    if (command === '--fabric-postprovision') {
      try {
        const schema = await readFile(new URL('./fabric/alerts.sql', import.meta.url), 'utf8');
        const configurationSchema = await readFile(new URL('./fabric/business-configuration.sql', import.meta.url), 'utf8');
        const env = {
          ALERT_TENANT_ID: context.applicationTenantId,
          ALERT_SQL_AUTH_TENANT_ID: context.authenticationTenantId,
          ALERT_SQL_SERVER: target.sqlServer,
          ALERT_SQL_DATABASE: target.sqlDatabase
        };
        const store = createAlertStore(env, { credential, ...(driver ? { driver } : {}) });
        await store.connect(async pool => {
          await pool.request().batch(schema);
          await pool.request().batch(configurationSchema);
        });
      } catch {
        throw new SafeCliError('SCHEMA_INITIALIZATION_FAILED',
          'SQL alert/business-configuration schema initialization failed. The deployment identity needs scoped SQL DDL access and Fabric SQL-item Read permission; service principals also require the approved tenant SP-group setting.', 4);
      }
      let analysis;
      try {
        analysis = await setup.analysis(context.workspaceId, {
          expectedWorkspaceName: context.workspaceName,
          expectedCapacityId: context.capacityId,
          expectedSqlDatabaseId: context.sqlDatabaseId,
          expectedLakehouseId: context.lakehouseId
        });
      } catch {
        throw new SafeCliError('NOTEBOOK_INITIALIZATION_FAILED',
          'The schema step completed, but the scoped analysis notebook could not be created or verified. Check Notebook write permissions and rerun this idempotent command.', 5);
      }
      return { ...base, initialized: true, database: 'connected', notebookId: analysis.notebookId, reused: analysis.reused };
    }
    if (command === '--fabric-run-analysis') {
      let run;
      try {
        run = await setup.runAnalysis(context.workspaceId, context.notebookId);
      } catch {
        throw new SafeCliError('NOTEBOOK_RUN_FAILED', 'The explicitly identified analysis notebook run was not accepted. Check scoped execution permissions.', 5);
      }
      if (!GUID.test(run.jobId)) {
        throw new SafeCliError('INVALID_JOB_RESULT', 'Fabric did not return a valid analysis job identifier.', 5);
      }
      return { ...base, notebookId: context.notebookId, jobId: run.jobId, status: 'Accepted' };
    }
    let job;
    try {
      job = await setup.analysisStatus(context.workspaceId, context.notebookId, context.jobId);
    } catch {
      throw new SafeCliError('NOTEBOOK_STATUS_FAILED', 'The explicitly identified analysis job status could not be read.', 5);
    }
    if (!['NotStarted', 'InProgress', 'Completed', 'Failed', 'Cancelled', 'Deduped'].includes(job.status)) {
      throw new SafeCliError('INVALID_JOB_RESULT', 'Fabric returned an unsupported analysis job status.', 5);
    }
    if (['Failed', 'Cancelled'].includes(job.status)) {
      throw new SafeCliError('NOTEBOOK_JOB_FAILED', 'The explicitly identified analysis job failed or was cancelled.', 5);
    }
    return { ...base, notebookId: context.notebookId, jobId: context.jobId, status: job.status };
  } finally {
    credential.dispose();
  }
}
