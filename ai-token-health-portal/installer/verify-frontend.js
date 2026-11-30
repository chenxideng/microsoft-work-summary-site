import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_ROOT } from './build-backend.js';

export async function verifyFrontend(root = APP_ROOT) {
  const provenance = JSON.parse(await readFile(path.join(root, '..', 'source-provenance.json'), 'utf8'));
  const expected = Object.entries(provenance.files).filter(([, item]) => item.kind === 'live-opaque-frontend-asset');
  for (const [name, item] of expected) {
    const actual = createHash('sha256').update(await readFile(path.join(root, name))).digest('hex');
    if (actual !== item.sha256) throw new Error(`Live frontend asset changed: ${name}`);
  }
  const allowed = new Set(expected.map(([name]) => name));
  async function walk(relative) {
    for (const entry of await readdir(path.join(root, relative), { withFileTypes: true })) {
      const name = `${relative}/${entry.name}`;
      if (entry.isSymbolicLink()) throw new Error('Frontend symlinks are not permitted.');
      if (entry.isDirectory()) await walk(name);
      else if (!allowed.has(name)) throw new Error(`Unverified frontend asset: ${name}`);
    }
  }
  await walk('dist');
  return { sourceVersion: provenance.sourceVersion, filesVerified: expected.length,
    sourceInventorySHA256: provenance.sourceInventorySHA256 };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  verifyFrontend().then(result => console.log(JSON.stringify(result))).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
