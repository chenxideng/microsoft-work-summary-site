import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmod, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { APP_ROOT } from '../installer/build-backend.js';
import { appendWrapper, wrapperHeader } from '../installer/wrapper.js';

const bash = process.platform === 'win32' ? 'C:\\Program Files\\Git\\bin\\bash.exe' : 'bash';
const shellPath = name => process.platform === 'win32'
  ? name.replace(/\\/g, '/').replace(/^([A-Za-z]):\//, (_, drive) => `/${drive.toLowerCase()}/`) : name;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

async function fixture(corruptInner = false) {
  await mkdir(path.join(APP_ROOT, 'out'), { recursive: true });
  const root = await mkdtemp(path.join(APP_ROOT, 'out', 'wrapper-fixture-'));
  const pkg = path.join(root, 'package'), caller = path.join(root, 'caller ZIP directory');
  await mkdir(pkg); await mkdir(caller);
  await writeFile(path.join(caller, 'company bootstrap.json'), '{"syntheticFixture":true}\n');
  const installer = Buffer.from(`#!/usr/bin/env bash
set -Eeuo pipefail
[[ "\${1}" == --bootstrap && -f "\${2}" ]] || exit 7
printf 'BOOTSTRAP_OK\\nCWD=%s\\nPACKAGE=%s\\nARG=%s\\n' "$(pwd -P)" "$(dirname "\${BASH_SOURCE[0]}")" "\${2}"
if [[ "\${3:-}" == --stdin ]]; then IFS= read -r value; [[ "\${value}" == synthetic-input ]] || exit 9; echo STDIN_OK; fi
exit "\${FIXTURE_EXIT:-0}"
`);
  await writeFile(path.join(pkg, 'install-vm.sh'), installer);
  await writeFile(path.join(pkg, 'SHA256SUMS'), `${corruptInner ? '0'.repeat(64) : sha(installer)}  install-vm.sh\n`);
  const payload = path.join(root, 'payload.tar.gz');
  const archive = spawnSync(bash, ['-c', 'tar -czf "$1" -C "$2" .', 'fixture-tar', shellPath(payload), shellPath(pkg)], { encoding: 'utf8' });
  assert.equal(archive.status, 0, archive.stdout + archive.stderr);
  const digest = sha(await readFile(payload));
  const wrapper = path.join(root, 'candidate.run');
  await appendWrapper(wrapper, payload, '1.5.3', digest);
  return { root, pkg, caller, payload, wrapper, digest };
}

function execute(f, extra = [], options = {}) {
  const { pathPrefix, ...spawnOptions } = options;
  const args = [shellPath(f.wrapper), '--bootstrap', 'company bootstrap.json', ...extra];
  // Set mock PATH inside Bash, avoiding Windows Path/PATH normalization.
  const command = pathPrefix
    ? ['-c', 'export PATH="$1:/usr/bin:/bin"; shift; exec bash "$@"', 'fixture-path', shellPath(pathPrefix), ...args]
    : args;
  return spawnSync(bash, command, {
    cwd: f.caller, encoding: 'utf8', timeout: 30000, ...spawnOptions
  });
}

test('versioned wrapper preserves caller CWD, quoted relative bootstrap and original stdin; payload begins at line 52', async () => {
  const f = await fixture();
  try {
    const bytes = await readFile(f.wrapper);
    const header = await wrapperHeader('1.5.3', f.digest);
    assert.equal(header.toString().split('\n').length, 52);
    assert.deepEqual(bytes.subarray(header.length), await readFile(f.payload));
    const result = execute(f, ['--stdin'], { input: 'synthetic-input\n' });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /BOOTSTRAP_OK/);
    assert.match(result.stdout, /STDIN_OK/);
    assert.ok(result.stdout.includes(`CWD=${shellPath(f.caller)}`));
    assert.match(result.stdout, /ARG=company bootstrap\.json/);
  } finally { await rm(f.root, { recursive: true, force: true }); }
});

test('wrapper propagates installer failure and removes only its own temporary extraction', async () => {
  const f = await fixture();
  try {
    const result = execute(f, [], { env: { ...process.env, FIXTURE_EXIT: '37' } });
    assert.equal(result.status, 37, result.stdout + result.stderr);
    const packageDir = result.stdout.match(/PACKAGE=([^\n]+)/)[1];
    const check = spawnSync(bash, ['-c', 'test ! -e "$1"', 'cleanup-check', packageDir], { encoding: 'utf8' });
    assert.equal(check.status, 0, check.stdout + check.stderr);
  } finally { await rm(f.root, { recursive: true, force: true }); }
});

test('outer payload and inner file checksum failures never execute the installer', async () => {
  for (const inner of [true, false]) {
    const f = await fixture(inner);
    try {
      if (!inner) {
        const bytes = await readFile(f.wrapper);
        const header = await wrapperHeader('1.5.3', f.digest);
        bytes[header.length + 20] ^= 1;
        await writeFile(f.wrapper, bytes);
      }
      const result = execute(f);
      assert.notEqual(result.status, 0, result.stdout + result.stderr);
      assert.doesNotMatch(result.stdout, /BOOTSTRAP_OK/);
    } finally { await rm(f.root, { recursive: true, force: true }); }
  }
});

test('installer verification has bounded connect/request/retry budgets and preserves public hostname TLS validation', async () => {
  const source = await readFile(new URL('../installer/install-vm.sh', import.meta.url), 'utf8');
  const joined = source.replace(/\\\r?\n\s*/g, ' ');
  const calls = joined.split(/\r?\n/).filter(line => /^\s*(?:if ! )?curl\s+--/.test(line));
  assert.ok(calls.length >= 5);
  for (const call of calls) {
    assert.match(call, /--connect-timeout \d+/);
    assert.match(call, /--max-time \d+/);
    if (call.includes('/healthz')) assert.match(call, /--retry-max-time \d+/);
    assert.doesNotMatch(call, /--insecure|(?:^|\s)-k(?:\s|$)/);
  }
  assert.match(source, /"https:\/\/\$\{domain\}\/ai-finops\/healthz"/);
});

test('runtime helper cleanup preserves a failing exit and captured temporary path after main locals unwind', async () => {
  const source = await readFile(new URL('../deployment/fabric/Connect-FabricRuntime.sh', import.meta.url), 'utf8');
  const start = source.indexOf('  work="$(mktemp -d /tmp/aict-runtime.XXXXXXXX)"');
  const end = source.indexOf('  head -c 65537', start);
  assert.ok(start >= 0 && end > start);
  const script = `set -Eeuo pipefail
main() {
  local work cleanup_trap
${source.slice(start, end)}
  printf '__TEMP__=%s\\n' "$work"
  printf '{}' > "$work/context.json"
  return 37
}
main
`;
  const result = spawnSync(bash, ['-c', script], { encoding: 'utf8', timeout: 10000 });
  const directory = result.stdout.match(/__TEMP__=(\/tmp\/aict-runtime\.[A-Za-z0-9]{8})\r?\n/)?.[1];
  try {
    assert.equal(result.status, 37, result.stderr);
    assert.doesNotMatch(result.stderr, /unbound variable/);
    assert.ok(directory);
    const check = spawnSync(bash, ['-c', 'test ! -e "$1"', 'runtime-cleanup-check', directory], { encoding: 'utf8' });
    assert.equal(check.status, 0, 'Runtime helper retained its private context after failure.');
  } finally {
    if (directory) {
      const cleanup = spawnSync(bash, ['-c',
        'if [[ -d "$1" && ! -L "$1" ]]; then rm -f -- "$1/context.json" "$1/result.json" "$1/health.json"; rmdir -- "$1"; fi',
        'runtime-fixture-cleanup', directory], { encoding: 'utf8' });
      assert.equal(cleanup.status, 0, cleanup.stderr);
    }
  }
});

async function unsafePayload(f, kind) {
  const python = process.platform === 'win32' ? 'python' : 'python3';
  const script = `
import io, pathlib, sys, tarfile
output, source, kind = sys.argv[1], pathlib.Path(sys.argv[2]), sys.argv[3]
with tarfile.open(output, 'w:gz', format=tarfile.USTAR_FORMAT) as archive:
    for filename in ['install-vm.sh', 'SHA256SUMS']:
        data = (source / filename).read_bytes()
        item = tarfile.TarInfo(filename); item.size = len(data); item.mode = 0o644
        archive.addfile(item, io.BytesIO(data))
    item = tarfile.TarInfo('/tmp/unsafe-wrapper-entry' if kind == 'absolute' else '../escape' if kind == 'traversal' else 'unsafe-entry')
    if kind in ['absolute', 'traversal']:
        item.size = 1; archive.addfile(item, io.BytesIO(b'x'))
    else:
        item.type = {'symlink': tarfile.SYMTYPE, 'hardlink': tarfile.LNKTYPE, 'fifo': tarfile.FIFOTYPE, 'device': tarfile.CHRTYPE}[kind]
        item.linkname = '../outside'
        item.devmajor = 1; item.devminor = 3
        archive.addfile(item)
`;
  const result = spawnSync(python, ['-c', script, f.payload, f.pkg, kind], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  f.digest = sha(await readFile(f.payload));
  await appendWrapper(f.wrapper, f.payload, '1.5.3', f.digest);
}

test('verified archives still reject absolute and parent-traversal entries before installer/extraction', async () => {
  for (const kind of ['absolute', 'traversal']) {
    const f = await fixture();
    try {
      await unsafePayload(f, kind);
      const result = execute(f);
      assert.notEqual(result.status, 0, result.stdout + result.stderr);
      assert.match(result.stderr, /Unsafe archive path/);
      assert.doesNotMatch(result.stdout, /BOOTSTRAP_OK/);
    } finally { await rm(f.root, { recursive: true, force: true }); }
  }
});

test('verified archives reject symlinks, hardlinks, FIFOs and devices before installer/extraction', async () => {
  for (const kind of ['symlink', 'hardlink', 'fifo', 'device']) {
    const f = await fixture();
    try {
      await unsafePayload(f, kind);
      const result = execute(f);
      assert.notEqual(result.status, 0, result.stdout + result.stderr);
      assert.match(result.stderr, /Unsupported archive entry type/);
      assert.doesNotMatch(result.stdout, /BOOTSTRAP_OK/);
    } finally { await rm(f.root, { recursive: true, force: true }); }
  }
});

test('unexpected mktemp paths are refused without attempting rm outside the exact /tmp prefix', async () => {
  const f = await fixture();
  try {
    const bin = path.join(f.root, 'fake-bin');
    await mkdir(bin);
    const marker = path.join(f.root, 'rm-called');
    await writeFile(path.join(bin, 'mktemp'), '#!/usr/bin/env bash\nprintf "/tmp/aict-wrapper.12345678/../outside\\n"\n');
    await writeFile(path.join(bin, 'rm'), `#!/usr/bin/env bash\nprintf x > '${shellPath(marker)}'\nexit 0\n`);
    await chmod(path.join(bin, 'mktemp'), 0o755); await chmod(path.join(bin, 'rm'), 0o755);
    const result = execute(f, [], { pathPrefix: bin });
    assert.notEqual(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stderr, /Unsafe temporary directory/);
    await assert.rejects(readFile(marker), error => error.code === 'ENOENT');
  } finally { await rm(f.root, { recursive: true, force: true }); }
});

test('cleanup failures are explicit/nonzero even after a successful installer and never silently ignored', async () => {
  const f = await fixture();
  let work;
  try {
    const bin = path.join(f.root, 'fake-bin');
    await mkdir(bin);
    await writeFile(path.join(bin, 'rm'), '#!/usr/bin/env bash\nexit 55\n');
    await chmod(path.join(bin, 'rm'), 0o755);
    const result = execute(f, [], { pathPrefix: bin });
    assert.match(result.stdout, /BOOTSTRAP_OK/);
    assert.notEqual(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stderr, /Temporary extraction cleanup failed/);
    work = path.posix.dirname(result.stdout.match(/PACKAGE=([^\n]+)/)[1]);
    assert.match(work, /^\/tmp\/aict-wrapper\.[A-Za-z0-9]{8}$/);
    const header = (await wrapperHeader('1.5.3', f.digest)).toString();
    assert.match(header, /--no-same-owner/);
    assert.doesNotMatch(header, /\|\|\s*true/);
  } finally {
    if (work) {
      const cleanup = spawnSync(bash, ['-c', '/usr/bin/rm -rf -- "$1"', 'fixture-cleanup', work], { encoding: 'utf8' });
      assert.equal(cleanup.status, 0, cleanup.stdout + cleanup.stderr);
    }
    await rm(f.root, { recursive: true, force: true });
  }
});
