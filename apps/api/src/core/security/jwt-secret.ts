/**
 * Return the signing secret only when explicitly configured.
 * A predictable fallback makes every installation share a forgeable JWT key.
 */
export function getJwtSecret(): string {
  const secret = process.env['JWT_SECRET'];

  if (!secret || secret.length < 32) {
    throw new Error('JWT_SECRET is required and must contain at least 32 characters.');
  }

  return secret;
}
