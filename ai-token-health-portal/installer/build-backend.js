import { build, transform } from 'esbuild';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const APP_ROOT = fileURLToPath(new URL('../', import.meta.url));
export const BUILD_ROOT = path.join(APP_ROOT, 'installer', '.build');

// Rewrite the actual syntax with esbuild, not string replacement. Each source
// file keeps its own virtual filename and relative resource URL after bundling.
export function moduleIdentityPlugin(root) {
  return {
    name: 'control-tower-virtual-source-identity',
    setup(builder) {
      builder.onLoad({ filter: /\.[cm]?js$/ }, async ({ path: filename }) => {
        const source = await readFile(filename, 'utf8');
        if (!source.includes('import.meta.url')) return null;
        const relative = path.relative(root, filename).split(path.sep).join('/');
        if (relative.startsWith('../') || path.isAbsolute(relative)) {
          throw new Error('Bundled module is outside the approved source root.');
        }
        const variable = `__aictMeta_${createHash('sha256').update(relative).digest('hex').slice(0, 12)}`;
        const result = await transform(source, {
          loader: 'js', target: 'node22', sourcemap: false,
          define: { 'import.meta.url': variable },
          sourcefile: relative
        });
        return {
          contents: `const ${variable} = globalThis.__aictModuleUrl(${JSON.stringify(relative)});\n${result.code}`,
          loader: 'js', resolveDir: path.dirname(filename)
        };
      });
    }
  };
}

export async function buildBackend({
  root = APP_ROOT, entry = 'compiled-entry.js',
  outfile = path.join(root, 'installer', '.build', 'backend.cjs')
} = {}) {
  await mkdir(path.dirname(outfile), { recursive: true });
  const result = await build({
    absWorkingDir: root, entryPoints: [entry], outfile,
    bundle: true, platform: 'node', format: 'cjs', target: 'node22',
    sourcemap: false, metafile: true, minify: false, legalComments: 'inline',
    supported: { 'dynamic-import': false },
    plugins: [moduleIdentityPlugin(root)],
    banner: { js: `globalThis.__aictModuleUrl = (name) => {
  const path = require('node:path');
  const root = globalThis.__aictPackageRoot || path.resolve(__dirname, '../..');
  return require('node:url').pathToFileURL(path.resolve(root, name)).href;
};` }
  });
  if (result.warnings.some(warning => warning.text.includes('import.meta'))) {
    throw new Error('Unresolved module identity in bundled backend.');
  }
  await writeFile(path.join(path.dirname(outfile), 'backend-metafile.json'),
    JSON.stringify(result.metafile, null, 2) + '\n');
  return outfile;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  buildBackend().then(filename => console.log(`Backend bundle: ${filename}`)).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
