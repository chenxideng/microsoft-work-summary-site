import { createPrivateKey, createPublicKey, hkdfSync, sign, verify } from 'node:crypto';

const message = value => Buffer.from(JSON.stringify({
  installationId: value.installationId, instanceNonce: value.instanceNonce, challenge: value.challenge,
  enabled: value.enabled, reason: value.reason, checkedAt: value.checkedAt,
  checkAfterSeconds: value.checkAfterSeconds, ttlSeconds: value.ttlSeconds, policy: value.policy,
}));

export function createLicenseIssuer(key) {
  const seed = Buffer.from(hkdfSync('sha256', key, Buffer.from('AICT license issuer'), Buffer.from('ed25519 online-license-v1'), 32));
  const privateKey = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]), format: 'der', type: 'pkcs8' });
  seed.fill(0);
  return {
    publicKey: createPublicKey(privateKey).export({ format: 'der', type: 'spki' }).toString('base64'),
    sign: value => sign(null, message(value), privateKey).toString('base64url'),
  };
}

export function createLicenseVerifier(publicKey) {
  const key = createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' });
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('An Ed25519 license issuer key is required.');
  return (value, signature) => typeof signature === 'string' && /^[A-Za-z0-9_-]{86}$/.test(signature)
    && verify(null, message(value), key, Buffer.from(signature, 'base64url'));
}
