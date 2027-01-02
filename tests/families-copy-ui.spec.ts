import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { session } from './hub-session';

async function setup(page: Page, role: 'mentor' | 'project_lead') {
  await session(page);
  let writes: unknown[] = [];
  let noticeRevision = 0;
  await page.route('https://attendance-test.supabase.invalid/rest/v1/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/profiles')) return route.fulfill({ json: { display_name: 'Test User', role, active: true } });
    if (path.endsWith('/families_read_copy')) return route.fulfill({ json: { revision: 0, texts: {} } });
    if (path.endsWith('/families_set_notice')) {
      writes.push(route.request().postDataJSON());
      return route.fulfill({ json: { notice_revision: ++noticeRevision } });
    }
    if (path.endsWith('/families_publish_copy')) {
      const body = route.request().postDataJSON();
      writes.push(body);
      return route.fulfill({ json: { revision: 1, texts: body.new_texts } });
    }
    return route.fulfill({ json: [] });
  });
  return writes;
}

test('mentor can preview and publish only after explicitly confirming the update', async ({ page }) => {
  const writes = await setup(page, 'mentor');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#families-editor');
  const title = page.getByLabel('Page title', { exact: true });
  await expect(title).toHaveValue('Family schedule');
  await title.fill('Team 4418 families');
  await page.getByRole('button', { name: 'Preview changes', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Preview changes' })).toContainText('Team 4418 families');
  expect(writes).toHaveLength(0);
  await page.getByRole('button', { name: 'Publish to Families page' }).click();
  await expect(page.getByText('Published to the Families page.')).toBeVisible();
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatchObject({ expected_revision: 0, new_texts: { title: 'Team 4418 families' } });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('a Project Lead cannot open the editor by URL or submit a change', async ({ page }) => {
  const writes = await setup(page, 'project_lead');
  await page.goto('/#families-editor');
  await expect(page.getByText('An active Mentor account is required', { exact: false })).toBeVisible();
  await expect(page.getByLabel('Page title')).toHaveCount(0);
  await expect(page.getByLabel('Notice message')).toHaveCount(0);
  expect(writes).toHaveLength(0);
});

for (const active of [false,true]) test(`signed-out families ${active ? 'see the active notice' : 'do not see an expired notice'} and keep existing links`, async ({ page }) => {
  // Vite's SPA fallback serves the Hub root for a folder URL in dev; Pages
  // serves the matching index. Map the test URL exactly as production does.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/families/', r => r.fulfill({
    contentType: 'text/html',
    body: readFileSync(new URL('../public/families/index.html', import.meta.url), 'utf8'),
  }));
  await page.route('**/families/family-copy-config.mjs', r => r.fulfill({ contentType: 'text/javascript', body: 'export default { key: "sb_publishable_synthetic" };' }));
  await page.route('**/functions/v1/family-calendar?format=json', r => r.fulfill({headers:{'Access-Control-Allow-Origin':'*'},json:{dates:[]}}));
  let reads = 0;
  await page.route('https://tuxwavmjvjfhmaddchtr.supabase.co/rest/v1/rpc/families_read_copy', r => {
    const headers = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'apikey, content-type',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
    };
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers });
    reads++;
    return r.fulfill({ headers, json: {
      revision: 1,
      texts: { title: 'A new family title' },
      notice: { message: '<strong>No meeting tonight.</strong>', expires_at: new Date(Date.now() + (active ? 600000 : -600000)).toISOString() },
    } });
  });
  await page.goto('/families/');
  await expect(page.getByRole('heading', { name: 'Next meeting' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'A new family title' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Download .ics' })).toHaveAttribute('href', 'https://tuxwavmjvjfhmaddchtr.supabase.co/functions/v1/family-calendar');
  await expect(page.getByRole('link', { name: 'Contact Us' })).toHaveAttribute('href', 'https://www.frc4418.org/#footer');
  await expect(page.getByRole('heading', { name: 'Quick links' })).toHaveCount(0);
  const notice = page.locator('#schedule-notice');
  if (active) {
    await expect(notice).toBeVisible();
    await expect(notice).toContainText('<strong>No meeting tonight.</strong>');
    await expect(notice.locator('strong')).toHaveCount(0);
    expect(await notice.evaluate(node => !!(node.compareDocumentPosition(document.querySelector('#next-meeting')!) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
  } else await expect(notice).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  expect(reads).toBe(1);
});


test('mentor can preview, publish and remove a notice on a phone', async ({ page }) => {
  const writes = await setup(page, 'mentor');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#families-editor');
  await page.getByLabel('Notice message').fill('No meeting tonight.');
  await page.getByRole('button', { name: 'Preview notice' }).click();
  await expect(page.getByRole('region', { name: 'Review schedule notice' })).toContainText('No meeting tonight.');
  expect(writes).toHaveLength(0);
  await page.getByRole('button', { name: 'Publish notice' }).click();
  await expect(page.getByText('Schedule notice published.')).toBeVisible();
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatchObject({ expected_revision: 0, notice_message: 'No meeting tonight.' });
  const body = writes[0] as { notice_expires_at: string };
  const hours = (Date.parse(body.notice_expires_at) - Date.now()) / 3600000;
  expect(hours).toBeGreaterThan(3.9);
  expect(hours).toBeLessThanOrEqual(4);
  await page.getByRole('button', { name: 'Remove notice' }).click();
  expect(writes).toHaveLength(1);
  await page.getByRole('button', { name: 'Confirm removal' }).click();
  await expect(page.getByText('Schedule notice removed.')).toBeVisible();
  expect(writes[1]).toEqual({ expected_revision: 1, notice_message: null, notice_expires_at: null });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('family schedule renders live times and optional labels, and fails closed on unavailable data', async ({page}) => {
 await page.route('**/families/',r=>r.fulfill({contentType:'text/html',body:readFileSync(new URL('../public/families/index.html',import.meta.url),'utf8')}));
 await page.route('**/families/family-copy-config.mjs',r=>r.fulfill({contentType:'text/javascript',body:'export default null;'}));
 let unavailable=false;
 await page.route('**/functions/v1/family-calendar?format=json',r=>r.fulfill(unavailable?{status:503,headers:{'Access-Control-Allow-Origin':'*'}}:{headers:{'Access-Control-Allow-Origin':'*'},json:{dates:[{id:'live-test',title:'Team meeting',type:'meeting',start:'2099-01-10T17:00:00Z',end:'2099-01-10T19:00:00Z',optional:true}]}}));
 await page.setViewportSize({width:390,height:844});
 await page.goto('/families/');
 await expect(page.locator('#next-meeting')).toContainText('Team meeting');
 await expect(page.locator('#upcoming')).toContainText('Optional');
 await expect(page.locator('#updated')).toContainText('Live from Team Hub');
 expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
 unavailable=true;await page.reload();
 await expect(page.locator('#next-meeting')).toContainText('Live meeting time unavailable.');
 await expect(page.locator('#upcoming li')).toHaveCount(0);
});
