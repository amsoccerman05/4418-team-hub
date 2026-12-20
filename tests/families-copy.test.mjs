import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { familyCopyConfig } from '../scripts/families-copy-config.mjs';
import { loadFamilyCopy } from '../public/families/family-copy.mjs';

const origin = 'https://tuxwavmjvjfhmaddchtr.supabase.co';
const keys = ['title','intro','offseason','season','pickup','volunteer','meals'];
const texts = Object.fromEntries(keys.map(key => [key, 'Sample ' + key]));
test('public config includes only the official project and a public key', () => {
  const key = 'sb_publishable_synthetic';
  assert.deepEqual(familyCopyConfig(origin + '/', key), { key });
  assert.equal(familyCopyConfig(origin, 'sb_secret_synthetic'), null);
  assert.equal(familyCopyConfig('https://other.example.invalid', key), null);
  const jwt = role => 'e30.' + Buffer.from(JSON.stringify({ role, ref: 'tuxwavmjvjfhmaddchtr' })).toString('base64url') + '.fake';
  assert.equal(familyCopyConfig(origin, jwt('service_role')), null);
  assert.deepEqual(familyCopyConfig(origin, jwt('anon')), { key: jwt('anon') });
});

test('public copy updates opted-in text nodes only, without credentials or HTML', async () => {
  const text = '<img src=x onerror=alert(1)>';
  const node = { dataset: { familyCopy: 'intro' }, textContent: 'fallback' };
  const date = { dataset: { familyCopy: 'other' }, textContent: 'meeting date' };
  await loadFamilyCopy({ key: 'sb_publishable_synthetic' }, [node, date], async (url, opts) => {
    assert.equal(url, origin + '/rest/v1/rpc/families_read_copy');
    assert.equal(opts.credentials, 'omit');
    assert.deepEqual(Object.keys(opts.headers).sort(), ['Content-Type','apikey']);
    return Response.json({ texts: { intro: text } });
  });
  assert.equal(node.textContent, text);
  assert.equal(date.textContent, 'meeting date');
  await loadFamilyCopy({ key: 'synthetic' }, [node], async () => new Response(null, { status: 503 }));
  assert.equal(node.textContent, text);
});

test('database exposes only published text and allows only active Mentor writes', async () => {
  const db = new PGlite();
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role;
      create schema auth; grant usage on schema auth to authenticated;
      create function auth.uid() returns uuid language sql as $$select nullif(current_setting('test.uid', true), '')::uuid$$;
      create table public.profiles(id uuid primary key, role text, active boolean);
      insert into public.profiles values
      ('00000000-0000-4000-8000-000000000001','mentor',true),
      ('00000000-0000-4000-8000-000000000002','mentor',false),
      ('00000000-0000-4000-8000-000000000003','project_lead',true),
      ('00000000-0000-4000-8000-000000000004','admin',true);`);
    await db.exec(readFileSync(new URL('../supabase/migrations/20261201203900_families_copy.sql',import.meta.url),'utf8'));
    const read = async () => (await db.query('select public.families_read_copy() as copy')).rows[0].copy;
    const write = (expected, body = texts) => db.query('select public.families_publish_copy($1,$2::jsonb)', [expected, JSON.stringify(body)]);
    const as = async id => {
      await db.exec('reset role');
      await db.query("select set_config('test.uid',$1,false)", [id ? '00000000-0000-4000-8000-00000000000'+id : '']);
      await db.exec('set role ' + (id ? 'authenticated' : 'anon'));
    };
    await as(null);
    assert.deepEqual(await read(), { revision: 0, texts: {} });
    await assert.rejects(write(0), /permission denied/);
    await assert.rejects(db.query('select * from families_private.copy'), /permission denied/);
    for (const id of [2,3,4]) {
      await as(id);
      await assert.rejects(write(0), /Mentor access required/);
    }
    await as(1);
    await assert.rejects(write(0, {...texts, extra:'unknown'}), /Invalid Families/);
    await assert.rejects(write(0, {...texts, title:' '.repeat(4)}), /Invalid Families/);
    await assert.rejects(write(0, {...texts, title:'x'.repeat(101)}), /Invalid Families/);
    await write(0);
    await assert.rejects(write(0), /reload before publishing/);
    await write(1, {...texts, title:'Updated title'});
    await as(null);
    assert.deepEqual(await read(), { revision: 2, texts:{...texts, title:'Updated title'} });
  } finally { await db.close(); }
});

test('a public notice is plain text and disappears at the expiration time without reloading', async () => {
  const { showScheduleNotice } = await import('../public/families/family-copy.mjs');
  const section = { hidden: true };
  const text = { textContent: '' };
  const now = () => Date.parse('2026-12-02T18:00:00Z');
  const early = { message: 'Old', expires_at: '2026-12-02T18:00:00Z' };
  showScheduleNotice(early, section, text, now);
  assert.equal(section.hidden, true);
  let expire;
  const message = '<strong>No meeting tonight.</strong>';
  showScheduleNotice({ message, expires_at: '2026-12-02T18:01:00Z' }, section, text, now, (callback, delay) => {
    assert.equal(delay, 60000);
    expire = callback;
  });
  assert.equal(section.hidden, false);
  assert.equal(text.textContent, message);
  expire();
  assert.equal(section.hidden, true);
  assert.equal(text.textContent, '');
});

test('notice writes are revision-guarded and limited to active mentors; public reads never return expired text', async () => {
  const db = new PGlite();
  const id = n => '00000000-0000-4000-8000-00000000000' + n;
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role;
      create schema auth; grant usage on schema auth to authenticated;
      create function auth.uid() returns uuid language sql as $$select nullif(current_setting('test.uid', true), '')::uuid$$;
      create table public.profiles(id uuid primary key, role text, active boolean);
      insert into public.profiles values
      ('${id(1)}','mentor',true), ('${id(2)}','mentor',false), ('${id(3)}','student',true),
      ('${id(4)}','project_lead',true), ('${id(5)}','admin_lead',true);`);
    for (const name of ['20261201203900_families_copy.sql','20261202063623_families_schedule_notice.sql']) {
      await db.exec(readFileSync(new URL('../supabase/migrations/' + name, import.meta.url), 'utf8'));
    }
    const role = async who => {
      await db.exec('reset role');
      await db.query("select set_config('test.uid',$1,false)", [who ? id(who) : '']);
      if (who !== undefined) await db.exec('set role ' + (who ? 'authenticated' : 'anon'));
    };
    const write = async (revision, message, expiry) => (await db.query('select public.families_set_notice($1,$2,$3) as result', [revision,message,expiry])).rows[0].result;
    const read = async () => (await db.query('select public.families_read_copy() as result')).rows[0].result;
    const future = new Date(Date.now() + 3600000).toISOString();
    await role(0);
    assert.deepEqual(await read(), { revision: 0, texts: {} });
    await assert.rejects(write(0,'Canceled',future), /permission denied/);
    await assert.rejects(db.query('select * from families_private.notice'), /permission denied/);
    for (const n of [2,3,4,5]) {
      await role(n);
      await assert.rejects(write(0,'Canceled',future), /Mentor access required/);
      await assert.rejects(db.query('select * from families_private.notice'), /permission denied/);
    }
    await role(1);
    await assert.rejects(write(0,'Canceled',null), /Invalid Families/);
    await assert.rejects(write(0,null,future), /Invalid Families/);
    await assert.rejects(write(0,'\n\t',future), /Invalid Families/);
    await assert.rejects(write(0,'x'.repeat(301),future), /Invalid Families/);
    await assert.rejects(write(0,'Canceled','2000-01-01T00:00:00Z'), /Invalid Families/);
    await assert.rejects(write(0,'Canceled','infinity'), /Invalid Families/);
    await db.query('select public.families_publish_copy(0,$1::jsonb)', [JSON.stringify(texts)]);
    assert.deepEqual(await write(0,'Canceled',future), { notice_revision: 1 });
    await assert.rejects(write(0,'Older draft',future), /reload before publishing/);
    await role(0);
    const published = await read();
    assert.deepEqual(Object.keys(published).sort(), ['notice','notice_revision','revision','texts']);
    assert.deepEqual(Object.keys(published.notice).sort(), ['expires_at','message']);
    assert.equal(published.notice.message, 'Canceled');
    assert.equal(new Date(published.notice.expires_at).toISOString(), future);
    assert.deepEqual(published.texts, texts);
    await role();
    await db.exec("update families_private.notice set expires_at=clock_timestamp() - interval '1 second'");
    await role(0);
    assert.deepEqual(await read(), { revision: 1, texts, notice_revision: 1 });
    await role(1);
    assert.deepEqual(await write(1, 'Use the lab entrance', future), { notice_revision: 2 });
    assert.deepEqual(await write(2, null, null), { notice_revision: 3 });
    await role(0);
    assert.deepEqual(await read(), { revision: 1, texts, notice_revision: 3 });
  } finally { await db.close(); }
});
