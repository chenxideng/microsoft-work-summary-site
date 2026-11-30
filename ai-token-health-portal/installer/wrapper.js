import { readFile } from 'node:fs/promises';
import { createReadStream, createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';

export async function wrapperHeader(version, payloadSHA256) {
  if (!/^\d+\.\d+\.\d+$/.test(version) || !/^[a-f0-9]{64}$/.test(payloadSHA256)) {
    throw new Error('Invalid installer version/checksum.');
  }
  const template = (await readFile(new URL('./wrapper-header.sh', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  const header = template.replace('@VERSION@', version).replace('@PAYLOAD_SHA256@', payloadSHA256);
  if (!header.endsWith('\n') || header.split('\n').length !== 52) throw new Error('Installer header must have exactly 51 lines.');
  return Buffer.from(header);
}

export async function appendWrapper(output, payload, version, payloadSHA256) {
  const header = await wrapperHeader(version, payloadSHA256);
  const target = createWriteStream(output, { flags: 'w', mode: 0o750 });
  target.write(header);
  await pipeline(createReadStream(payload), target);
}
