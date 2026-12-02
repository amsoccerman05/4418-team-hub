// Public-only endpoint, no session, cookies, or service credentials.
const path = '/rest/v1/rpc/families_read_copy';
const source = 'https://tuxwavmjvjfhmaddchtr.supabase.co';
export async function loadFamilyCopy(config, elements, fetcher = fetch, onNotice = () => {}) {
  if (!config || typeof config.key !== 'string') return;
  const response = await fetcher(source + path, {
    method: 'POST', headers: { apikey: config.key, 'Content-Type': 'application/json' },
    body: '{}', credentials: 'omit', redirect: 'error', cache: 'no-store',
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) return;
  const { texts, notice } = await response.json();
  onNotice(notice);
  if (!texts || typeof texts !== 'object') return;
  for (const node of elements) {
    const key = node.dataset.familyCopy;
    if (Object.hasOwn(texts, key) && typeof texts[key] === 'string' && texts[key].trim()) {
      node.textContent = texts[key];
    }
  }
}
export function showScheduleNotice(notice, section, message, now = Date.now, schedule = setTimeout) {
  if (!section || !message) return;
  const until = Date.parse(notice?.expires_at);
  const remaining = until - now();
  if (!Number.isFinite(remaining) || remaining <= 0 || remaining > 15 * 86400000
      || typeof notice?.message !== 'string' || !notice.message.trim() || notice.message.length > 300) return;
  message.textContent = notice.message;
  section.hidden = false;
  schedule(() => { section.hidden = true; message.textContent = ''; }, remaining);
}
if (typeof document !== 'undefined') {
  import('./family-copy-config.mjs')
    .then(({ default: config }) => loadFamilyCopy(config, document.querySelectorAll('[data-family-copy]'), fetch,
      notice => showScheduleNotice(notice, document.getElementById('schedule-notice'), document.getElementById('schedule-notice-text'))))
    .catch(() => { /* Keep the baked-in copy in place when the service is unavailable. */ });
}
