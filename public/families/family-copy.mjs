// Public-only endpoint, no session, cookies, or service credentials.
const path = '/rest/v1/rpc/families_read_copy';
const source = 'https://tuxwavmjvjfhmaddchtr.supabase.co';
export async function loadFamilyCopy(config, elements, fetcher = fetch) {
  if (!config || typeof config.key !== 'string') return;
  const response = await fetcher(source + path, {
    method: 'POST', headers: { apikey: config.key, 'Content-Type': 'application/json' },
    body: '{}', credentials: 'omit', redirect: 'error', cache: 'no-store',
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) return;
  const { texts } = await response.json();
  if (!texts || typeof texts !== 'object') return;
  for (const node of elements) {
    const key = node.dataset.familyCopy;
    if (Object.hasOwn(texts, key) && typeof texts[key] === 'string' && texts[key].trim()) {
      node.textContent = texts[key];
    }
  }
}
if (typeof document !== 'undefined') {
  import('./family-copy-config.mjs')
    .then(({ default: config }) => loadFamilyCopy(config, document.querySelectorAll('[data-family-copy]')))
    .catch(() => { /* Keep the baked-in copy in place when the service is unavailable. */ });
}
