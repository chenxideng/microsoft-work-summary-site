import { hashPortalPassword } from './portal-auth.js';

if (process.argv.length !== 2 || process.stdin.isTTY) {
  console.error('Pipe the password to stdin from a secure prompt or secret manager. No command-line password arguments are accepted.');
  process.exitCode = 1;
} else {
  try {
    let input = Buffer.alloc(0);
    for await (const chunk of process.stdin) {
      const next = Buffer.concat([input, chunk]);
      input.fill(0); input = next;
      if (input.length > 1026) throw new Error('Password input exceeds the limit.');
    }
    const password = input.toString('utf8').replace(/\r?\n$/, '');
    input.fill(0);
    const verifier = await hashPortalPassword(password);
    process.stdout.write(`${verifier}\n`);
  } catch {
    console.error('Credential derivation failed. Provide 1–1024 UTF-8 password bytes on stdin.');
    process.exitCode = 1;
  }
}
