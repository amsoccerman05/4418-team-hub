// This module is build-only. Never forward a secret or target another project.
const origin = 'https://tuxwavmjvjfhmaddchtr.supabase.co';
export function familyCopyConfig(url, key) {
  if (typeof url !== 'string' || url.replace(/\/$/, '') !== origin || typeof key !== 'string' || key.length > 2048) return null;
  if (/^sb_publishable_[A-Za-z0-9_-]+$/.test(key)) return { key };
  if (!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(key)) return null;
  try {
    const claims = JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString());
    return claims.role === 'anon' && claims.ref === 'tuxwavmjvjfhmaddchtr' ? { key } : null;
  } catch { return null; }
}
