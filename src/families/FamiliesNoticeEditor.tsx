import { useEffect, useState } from 'react';
import { supabase } from '../attendance/service';
import { serviceInstant, wallTime } from '../meals/time';

export type ScheduleNotice = { message: string; expires_at: string };
type Snapshot = { revision: number; value: ScheduleNotice | null };
type Review = { kind: 'publish'; notice: ScheduleNotice } | { kind: 'remove' };
const zone = 'America/Denver';
const day = 86_400_000;
const defaultExpiry = () => wallTime(new Date(Date.now() + 4 * 3600000).toISOString(), zone);
const format = (value: string) => new Intl.DateTimeFormat('en-US', {
  timeZone: zone, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
}).format(new Date(value));

export function FamiliesNoticeEditor({ initial, onDenied, onReload }: { initial: Snapshot; onDenied(): void; onReload(): void }) {
  const [saved, setSaved] = useState(initial);
  const [message, setMessage] = useState(initial.value?.message ?? '');
  const [expiry, setExpiry] = useState(() => initial.value ? wallTime(initial.value.expires_at, zone) : defaultExpiry());
  const [live, setLive] = useState(() => !!initial.value && Date.parse(initial.value.expires_at) > Date.now());
  const [review, setReview] = useState<Review | null>(null);
  const [busy, setBusy] = useState(false);
  const [stale, setStale] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    const remaining = saved.value ? Date.parse(saved.value.expires_at) - Date.now() : 0;
    setLive(remaining > 0);
    if (remaining <= 0) return;
    const timer = window.setTimeout(() => setLive(false), remaining);
    return () => window.clearTimeout(timer);
  }, [saved]);

  function preview() {
    setError(''); setStatus('');
    if (!message.trim()) { setError('Enter a notice before previewing it.'); return; }
    let ends: string;
    try { ends = serviceInstant(expiry, zone); }
    catch { setError('Choose a valid Mountain date and time. If clocks change that day, avoid the hour when they change.'); return; }
    const remaining = Date.parse(ends) - Date.now();
    if (remaining <= 0 || remaining > 14 * day) { setError('Choose an expiration within the next 14 days.'); return; }
    setReview({ kind: 'publish', notice: { message: message.trim(), expires_at: ends } });
  }

  async function confirm() {
    if (!supabase || busy || stale || !review) return;
    const notice = review.kind === 'publish' ? review.notice : null;
    setBusy(true); setError(''); setStatus('');
    try {
      const { data, error: failure } = await supabase.rpc('families_set_notice', {
        expected_revision: saved.revision,
        notice_message: notice?.message ?? null,
        notice_expires_at: notice?.expires_at ?? null,
      }).abortSignal(AbortSignal.timeout(15000));
      if (failure?.code === '42501') { onDenied(); return; }
      if (failure?.code === '22023') { setReview(null); setError('Check the message and choose an expiration within the next 14 days.'); return; }
      if (failure?.code === '40001') {
        setStale(true); setError('Someone else changed the notice. Copy any wording you want to keep, then reload.'); return;
      }
      if (failure || !Number.isInteger(data?.notice_revision) || data.notice_revision !== saved.revision + 1) throw Error();
      setSaved({ revision: data.notice_revision, value: notice });
      setMessage(notice?.message ?? '');
      setExpiry(notice ? wallTime(notice.expires_at, zone) : defaultExpiry());
      setReview(null);
      setStatus(notice ? 'Schedule notice published.' : 'Schedule notice removed.');
    } catch {
      setStale(true); setError('Couldn’t confirm the change. Copy any wording you want to keep, then reload before retrying.');
    } finally { setBusy(false); }
  }

  return <section className="families-notice-editor" aria-labelledby="notice-editor-title">
    <h2 id="notice-editor-title">Schedule notice</h2>
    <p>Use this for cancellations, time changes, or a different entrance. It shows above the schedule until it expires or you remove it. It doesn’t change the calendar or send an email.</p>
    {live && saved.value
      ? <p><strong>Live until {format(saved.value.expires_at)}:</strong> <span className="families-notice-text">{saved.value.message}</span></p>
      : <p>No notice on the public page.</p>}
    <form onSubmit={event => { event.preventDefault(); preview(); }}>
      <fieldset disabled={busy || stale || !!review}>
        <label>Notice message<textarea required maxLength={300} rows={2} placeholder="No meeting tonight." value={message} onChange={e => setMessage(e.target.value)} /></label>
        <label>Expires (Mountain time)<input required type="datetime-local" value={expiry} onChange={e => setExpiry(e.target.value)} /></label>
        <button type="submit" disabled={!message.trim() || !expiry}>Preview notice</button>
        {live && <button type="button" onClick={() => { setError(''); setStatus(''); setReview({ kind: 'remove' }); }}>Remove notice</button>}
      </fieldset>
    </form>
    {review && <section className="families-copy-preview" aria-label="Review schedule notice">
      {review.kind === 'publish'
        ? <><h3>Preview</h3><p className="families-notice-text">{review.notice.message}</p><p>Expires {format(review.notice.expires_at)}. This is public when you publish it.</p></>
        : <p>Remove the notice from the public page now?</p>}
      <button type="button" disabled={busy || stale} onClick={() => void confirm()}>{busy ? 'Saving…' : review.kind === 'publish' ? 'Publish notice' : 'Confirm removal'}</button>
      <button type="button" disabled={busy} onClick={() => setReview(null)}>Back</button>
    </section>}
    {status && <p role="status">{status}</p>}
    {error && <p role="alert">{error}</p>}
    {stale && <button type="button" onClick={onReload}>Reload published notice</button>}
  </section>;
}
