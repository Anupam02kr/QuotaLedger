import crypto from 'crypto';

/**
 * Generates an environment-scoped plaintext API key, its display prefix, and SHA-256 hash.
 * Raw secret is returned once at creation and never persisted.
 */
export function generateApiKey(environment = 'dev') {
  const envTag = ['dev', 'staging', 'prod'].includes(environment) ? environment : 'dev';
  const randomSecret = crypto.randomBytes(24).toString('hex');
  const rawKey = `ql_${envTag}_${randomSecret}`;
  const keyPrefix = rawKey.slice(0, 15);
  const keyHash = hashApiKey(rawKey);
  return { rawKey, keyPrefix, keyHash };
}

/**
 * Computes deterministic SHA-256 hex digest of an API key.
 */
export function hashApiKey(rawKey) {
  return crypto.createHash('sha256').update(String(rawKey)).digest('hex');
}
