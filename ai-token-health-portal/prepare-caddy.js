import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function prepareCaddy(source) {
  const host = 'charlesdeng.eastasia.cloudapp.azure.com';
  const marker = '# AI Consumption Control Tower';
  if (source.includes(marker)) {
    if (!source.includes('reverse_proxy 127.0.0.1:8096')) throw new Error('Existing Control Tower route has a different upstream.');
    return source;
  }
  const headers = [...source.matchAll(new RegExp(`^${host.replaceAll('.', '\\.')}[ \\t]*\\{`, 'gm'))];
  if (headers.length !== 1) throw new Error('Expected exactly one existing main host block.');
  const insert = headers[0].index + headers[0][0].length;
  return `${source.slice(0, insert)}
  ${marker}
  @ai_control_tower path /ai-finops /ai-finops/*
  handle @ai_control_tower {
    reverse_proxy 127.0.0.1:8096
  }${source.slice(insert)}`;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [, , input, output] = process.argv;
  if (!input || !output || path.resolve(input) === path.resolve(output)) throw new Error('Provide different source and candidate paths.');
  fs.writeFileSync(output, prepareCaddy(fs.readFileSync(input, 'utf8')), { flag: 'wx' });
}
