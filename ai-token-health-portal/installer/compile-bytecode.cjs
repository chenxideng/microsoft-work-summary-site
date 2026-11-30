const fs = require('node:fs');
const Module = require('node:module');
const bytenode = require('bytenode');

if (process.platform !== 'linux' || process.arch !== 'x64' || process.version !== 'v22.23.4') {
  throw new Error('V8 release bytecode requires Linux-x64 Node v22.23.4, not a cross-platform cache.');
}
if (process.argv.length !== 4) throw new Error('Provide the prepared backend and bytecode output paths.');
const source = fs.readFileSync(process.argv[2], 'utf8');
fs.writeFileSync(process.argv[3], bytenode.compileCode(Module.wrap(source)));
