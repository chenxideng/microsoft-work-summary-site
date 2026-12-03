import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { APP_VERSION } from './version.js';
import { FABRIC_COMMANDS, readStdin, readStdinJson, SafeCliError } from './cli-input.js';

const help = `AI Consumption Control Tower v${APP_VERSION}
Usage: control-tower [command]
  --version                  Print the executable version
  --hash-password            Hash a newline-terminated password from stdin
  --bootstrap-environment    Validate a company bootstrap JSON object from stdin
  --fabric-postprovision     Initialize the included SQL schema and analysis notebook
  --fabric-run-analysis      Explicitly run the named analysis notebook
  --fabric-analysis-status   Read the named analysis job status
  --fabric-runtime-check     Test the VM workload identity and exact SQL permissions
  --help                     Print this help
No command starts the normal web server unless invoked without arguments.
Fabric commands require schemaVersion 1 JSON (at most 64 KiB) on stdin:
explicit tenant/workspace/capacity/database/Lakehouse IDs, names, sqlPort 1433,
and short-lived Fabric/SQL tokens with millisecond expiry. No tokens in argv.
The existing active Trial and scoped admin access must already be approved.
No capacity purchase, workspace reassignment, tenant setting/RBAC grants,
automatic scheduling, runtime credential installation, or business-data seeds.
Runtime SQL SP SID uses application/client ID; Fabric item Read uses the
enterprise-SP object ID and the approved tenant service-principal group.
See deployment/fabric/RUNTIME-SQL.md; runtime credentials are separate from admin tokens.
Runtime check accepts only its separate versioned non-secret target JSON on stdin.
It uses the VM's protected certificate or managed identity, never supplied tokens.
Runtime schemaVersion 2 additionally requires enableConfiguration to preflight
the five business-configuration permissions (18 object permissions in total).
It never seeds a business document or grants cloud/SQL permissions.
`;

export async function main(argv = process.argv.slice(2), {
  stdin = process.stdin, stdout = process.stdout, stderr = process.stderr
} = {}) {
  let input;
  try {
    if (!argv.length) {
      const { startServer } = await import('./server.js');
      startServer();
      return 0;
    }
    if (argv.length !== 1) {
      throw new SafeCliError('INVALID_ARGUMENTS', 'Use exactly one command; credentials and Fabric context are accepted only on stdin.');
    }
    const command = argv[0];
    if (command === '--version') {
      stdout.write(`AI Consumption Control Tower v${APP_VERSION} (Node ${process.version})\n`);
    } else if (command === '--help' || command === '-h') {
      stdout.write(help);
    } else if (command === '--hash-password') {
      const text = await readStdin(stdin, 1026);
      const password = text.replace(/\r?\n$/, '');
      const { hashPortalPassword } = await import('./portal-auth.js');
      stdout.write(`${await hashPortalPassword(password)}\n`);
    } else if (command === '--bootstrap-environment') {
      input = await readStdinJson(stdin);
      const { bootstrapEnvironment } = await import('./company-bootstrap.js');
      stdout.write(await bootstrapEnvironment(input));
    } else if (command === '--fabric-runtime-check') {
      input = await readStdinJson(stdin);
      delete process.env.DEBUG;
      delete process.env.AZURE_LOG_LEVEL;
      const { checkFabricRuntime } = await import('./fabric-runtime.js');
      stdout.write(`${JSON.stringify(await checkFabricRuntime(input))}\n`);
    } else if (FABRIC_COMMANDS.has(command)) {
      input = await readStdinJson(stdin);
      // These standalone admin commands never consume developer credential logs/caches.
      delete process.env.DEBUG;
      delete process.env.AZURE_LOG_LEVEL;
      const { executeFabricCommand } = await import('./fabric-cli.js');
      stdout.write(`${JSON.stringify(await executeFabricCommand(command, input))}\n`);
    } else {
      throw new SafeCliError('UNKNOWN_COMMAND', 'Unknown command. Use --help.');
    }
    return 0;
  } catch (error) {
    const safe = error instanceof SafeCliError
      ? error : new SafeCliError('COMMAND_FAILED', 'The command failed. No credentials or upstream error bodies are returned.', 1);
    stderr.write(`${JSON.stringify({ schemaVersion: 1, error: { code: safe.code, message: safe.message } })}\n`);
    return safe.exitCode;
  } finally {
    if (input && typeof input === 'object') {
      for (const key of ['fabricAccessToken', 'sqlAccessToken', 'temporaryPassword']) {
        if (Object.hasOwn(input, key)) input[key] = '';
      }
    }
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().then(code => { process.exitCode = code; });
}
