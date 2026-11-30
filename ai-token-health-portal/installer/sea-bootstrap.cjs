// Only the loader is SEA source; the application backend is a V8 bytecode asset.
const sea = require('node:sea');
const path = require('node:path');
const Module = require('node:module');
const bytenode = require('bytenode');

if (!sea.isSea()) throw new Error('This loader requires the prepared SEA executable.');
const root = path.dirname(process.execPath);
const filename = path.join(root, 'compiled-entry.js');
globalThis.__aictPackageRoot = root;
const bytecode = Buffer.from(sea.getAsset('app.bytecode'));
const factory = bytenode.runBytecode(bytecode);
const app = new Module(filename);
app.filename = filename;
app.paths = Module._nodeModulePaths(root);
factory(app.exports, Module.createRequire(filename), app, filename, root);
if (typeof app.exports.main !== 'function') throw new Error('Compiled CLI entry is unavailable.');
Promise.resolve(app.exports.main()).then(code => { process.exitCode = code; }).catch(() => {
  process.stderr.write('{"schemaVersion":1,"error":{"code":"BOOTSTRAP_FAILED","message":"Compiled entry failed."}}\n');
  process.exitCode = 1;
});
