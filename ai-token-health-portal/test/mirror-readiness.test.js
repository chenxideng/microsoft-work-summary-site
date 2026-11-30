import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('SQL mirror readiness waits for all Delta replicas, fails without writes, propagates errors and preserves original archive/math AST', () => {
  const python = process.platform === 'win32' ? 'python' : 'python3';
  const result = spawnSync(python, [fileURLToPath(new URL('./test_mirror_readiness.py', import.meta.url))],
    { encoding: 'utf8', timeout: 30000 });
  assert.equal(result.status, 0, result.stdout + result.stderr);
});
