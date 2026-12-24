import {test,expect,type Page} from '@playwright/test';
const uid='00000000-0000-0000-0000-000000000001';
const mid='00000000-0000-0000-0000-000000000010';
const other='00000000-0000-0000-0000-000000000011';
const now='2026-10-27T17:10:00Z';
const target=`#attendance/meeting/${mid}`;
async function setup(page:Page,options:{signed?:boolean;role?:string;active?:boolean;autoEnroll?:boolean;optional?:boolean;syncFailures?:number;syncWait?:Promise<void>}={}) {
 await page.clock.setFixedTime(new Date(now));
 const user={id:uid,aud:'authenticated',email:'student@example.invalid',app_metadata:{},user_metadata:{},created_at:'2026-01-01T00:00:00Z'};
 const token=[{alg:'HS256'},{sub:uid,exp:4000000000,aud:'authenticated'}].map(x=>Buffer.from(JSON.stringify(x)).toString('base64url')).join('.')+'.fixture';
 const session={access_token:token,refresh_token:'fixture-refresh',expires_at:4000000000,expires_in:3600,token_type:'bearer',user};
 if(options.signed!==false)await page.addInitScript(session=>localStorage.setItem('4418-team-hub-auth',JSON.stringify(session)),session);
 const m={id:mid,title:'Correct build meeting',meeting_type:'preseason',starts_at:'2026-10-27T17:00:00Z',ends_at:'2026-10-27T19:00:00Z',late_minutes:10,requirement:options.optional?'selected':'active',status:'open',check_in_open:true,code_expires_at:'2026-10-27T17:30:00Z',version:1};
 const a={id:'attendance',meeting_id:mid,student_id:uid,physical_status:'pending',review_status:options.optional?'not_required':'none',checked_in_at:null as string|null,left_at:null as string|null,notice_at:null,notice_reason:'',review_reason:'',reviewed_at:null,reviewed_by:null,version:1};
 const state={m,a,meetings:[m,{...m,id:other,title:'Different meeting'}],rostered:!options.autoEnroll,required:!options.optional,writes:[] as {name:string;args:any}[],syncCalls:[] as unknown[],rosterAdds:0,syncFailures:options.syncFailures||0,dataReads:[] as string[],ownReads:[] as string[],delay:0,checkoutAt:now,checkoutStatus:'left_early'};
 await page.route('**/auth/v1/token**',r=>r.fulfill({json:session}));
 await page.route('**/auth/v1/logout**',r=>r.fulfill({status:204}));
 await page.route('**/rest/v1/**',async r=>{
  const url=new URL(r.request().url()),name=url.pathname.split('/').at(-1)!;
  if(name==='team_attendance_sync_my_rosters'){
   const args=r.request().postDataJSON();state.syncCalls.push(args);expect(args).toEqual({});
   if(options.syncWait)await options.syncWait;
   if(state.syncFailures-->0)return r.fulfill({status:503,json:{message:'Meeting roster sync temporarily unavailable'}});
   const added=options.autoEnroll&&!state.rostered?1:0;if(added){state.rostered=true;state.rosterAdds++;}
   return r.fulfill({json:{added}});
  }
  if(name==='profiles')return r.fulfill({json:{id:uid,display_name:'Test Student',active:options.active!==false,role:options.role||'student'}});
  if(['team_dashboard_context','team_attendance_policy_context','team_meetings','team_attendance','team_meeting_members'].includes(name))state.dataReads.push(name);
  if(name==='team_dashboard_context')return r.fulfill({json:{name:'Test Student',role:options.role||'student',admin:false,personal:{percent:100,strikes:0,pending:0},next_meeting:state.rostered&&state.required?{id:mid,title:m.title,type:m.meeting_type,starts_at:m.starts_at,ends_at:m.ends_at,required:true,check_in_open:m.check_in_open,code_expires_at:m.code_expires_at,physical_status:a.physical_status}:null,orders:[],finance:{allowed:false,approvals:0,school:0},attention:null,robot:null,inventory:null,announcements:[]}});
  if(name==='team_attendance_policy_context')return r.fulfill({json:{user_id:uid,can_participate:options.role!=='mentor',can_read_team:false,can_manage_meetings:false,can_review:false,people:[],warnings:[]}});
  if(name==='team_meetings')return r.fulfill({json:state.rostered?state.meetings:[]});
  if(name==='team_attendance'){
   if(url.searchParams.has('student_id'))state.ownReads.push(url.search);
   return r.fulfill({json:state.rostered?[a]:[]});
  }
  if(name==='team_meeting_members')return r.fulfill({json:state.rostered?[{meeting_id:mid,student_id:uid,required:state.required,member_status:'registered',team_area:'Build'}]:[]});
  if(name==='planning_my_work_context')return r.fulfill({json:{user_id:uid,season_id:null,seasons:[],boards:[],tasks:[]}});
  if(name==='team_attendance_check_in'||name==='team_attendance_check_out'){
   const args=r.request().postDataJSON();state.writes.push({name,args});
   if(state.delay)await new Promise(resolve=>setTimeout(resolve,state.delay));
   if(name==='team_attendance_check_in'){
    if(args.code!=='123456')return r.fulfill({status:400,json:{message:'Invalid meeting code'}});
    Object.assign(a,{physical_status:'present',checked_in_at:now});return r.fulfill({json:{status:'checked_in',message:'Checked in'}});
   }
   Object.assign(a,{physical_status:state.checkoutStatus,left_at:state.checkoutAt});return r.fulfill({json:{}});
  }
  return r.fulfill({json:[],headers:{'content-range':'*/0','access-control-expose-headers':'content-range'}});
 });
 return state;
}
async function home(page:Page){const menu=page.getByRole('button',{name:'Hub menu'});if(await menu.isVisible()&&await menu.getAttribute('aria-expanded')==='false')await menu.click();await page.locator('.hub-nav').getByRole('link',{name:'My 4418',exact:true}).click();}
const dialog=(page:Page)=>page.getByRole('dialog',{name:'Meeting details'});
for(const width of [390,1440])test(`home opens correct guarded check-in and reflects checkout ${width}`,async({page})=>{
 await page.setViewportSize({width,height:900});const s=await setup(page);await page.goto('/');
 const link=page.locator('.my-next').getByRole('link',{name:'Check in',exact:true});await expect(link).toHaveAttribute('href',target);
 expect(s.ownReads[0]).toContain(`student_id=eq.${uid}`);await link.click();const d=dialog(page);
 await expect(d.getByRole('heading',{name:s.m.title,exact:true})).toBeVisible();await expect(d.getByText('Different meeting')).toHaveCount(0);
 await expect(d.getByLabel('6-digit meeting code')).toBeVisible();expect(s.writes).toEqual([]);
 const checkIn=d.getByRole('button',{name:'Check in',exact:true});
 expect((await checkIn.boundingBox())!.height).toBeGreaterThanOrEqual(44);
 if(width===390){
  const form=d.locator('form.att-inline');
  expect((await checkIn.boundingBox())!.width).toBeGreaterThanOrEqual((await form.boundingBox())!.width-1);
  await page.setViewportSize({width:320,height:900});
  expect(await d.evaluate(e=>e.scrollWidth<=e.clientWidth)).toBe(true);
  await page.setViewportSize({width,height:900});
 }
 await d.getByRole('button',{name:'Check in',exact:true}).click();expect(s.writes).toEqual([]);
 await d.getByLabel('6-digit meeting code').fill('000000');await d.getByRole('button',{name:'Check in',exact:true}).click();await expect(d.getByRole('alert')).toContainText('Invalid meeting code');
 s.delay=200;await d.getByLabel('6-digit meeting code').fill('123456');await d.locator('form.att-inline').evaluate((f:HTMLFormElement)=>{f.requestSubmit();f.requestSubmit();});
 await expect(d.getByRole('heading',{name:"You're checked in",exact:true})).toBeVisible();expect(s.writes).toHaveLength(2);expect(s.writes[1]).toEqual({name:'team_attendance_check_in',args:{meeting_id:mid,code:'123456'}});
 await page.screenshot({path:`test-results/home-meeting-checked-in-${width}.png`,fullPage:true});expect(await d.evaluate(e=>e.scrollWidth<=e.clientWidth)).toBe(true);
 await d.getByRole('button',{name:'Close',exact:true}).click();await home(page);
 await expect(page.locator('.my-next')).toContainText('You’re checked in');await page.locator('.my-next').getByRole('link',{name:'Check out',exact:true}).click();
 await dialog(page).getByRole('button',{name:'Check out',exact:true}).click();await dialog(page).getByRole('button',{name:'Cancel check-out',exact:true}).click();expect(s.writes).toHaveLength(2);
 await dialog(page).getByRole('button',{name:'Check out',exact:true}).click();await dialog(page).getByRole('button',{name:'Confirm check-out',exact:true}).click();await expect(dialog(page).getByRole('heading',{name:'Checked out',exact:true})).toBeVisible();expect(s.writes).toHaveLength(3);
 await dialog(page).getByRole('button',{name:'Close',exact:true}).click();await home(page);await expect(page.locator('.my-next')).toContainText('Checked out');await expect(page.locator('.my-next').getByRole('link',{name:'View meeting',exact:true})).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});
for(const stale of ['missing','canceled','roster','closed','expired','finalized'])test(`stale home link rechecks ${stale} without another meeting or a write`,async({page})=>{
 const s=await setup(page);await page.goto('/');await expect(page.locator('.my-next').getByRole('link',{name:'Check in',exact:true})).toBeVisible();
 if(stale==='missing')s.meetings=s.meetings.filter(m=>m.id!==mid);
 if(stale==='canceled')s.m.status='canceled';if(stale==='roster')s.rostered=false;
 if(stale==='closed'){s.m.status='closed';s.m.check_in_open=false;}if(stale==='expired')s.m.code_expires_at='2026-10-27T17:00:00Z';if(stale==='finalized')s.m.status='finalized';
 await page.locator('.my-next').getByRole('link',{name:'Check in',exact:true}).click();
 if(['missing','canceled','roster'].includes(stale)){await expect(page.getByRole('alert')).toContainText('meeting is unavailable');await expect(dialog(page)).toHaveCount(0);}
 else {await expect(dialog(page)).toBeVisible();await expect(dialog(page).getByLabel('6-digit meeting code')).toHaveCount(0);}
 expect(s.writes).toEqual([]);
});
test('meeting link survives sign-in but does not submit attendance',async({page})=>{
 const s=await setup(page,{signed:false});await page.goto('/'+target);await expect(page.getByRole('heading',{name:'Team sign in'})).toBeVisible();
 await page.getByLabel('Email',{exact:true}).fill('student@example.invalid');await page.getByLabel('Password',{exact:true}).fill('fixture-password');await page.getByRole('button',{name:'Sign in',exact:true}).click();
 await expect(dialog(page).getByLabel('6-digit meeting code')).toBeVisible();expect(new URL(page.url()).hash).toBe(target);expect(s.writes).toEqual([]);
});
for(const option of [{role:'readonly'},{active:false},{role:'mentor'}])test(`meeting link does not widen account access ${JSON.stringify(option)}`,async({page})=>{
 const s=await setup(page,option);await page.goto('/'+target);await expect(page.getByRole('alert')).toBeVisible();await expect(dialog(page)).toHaveCount(0);await expect(page.getByLabel('6-digit meeting code')).toHaveCount(0);expect(s.writes).toEqual([]);
});
test('Close and Escape remove linked route; refresh and forward cannot resurrect it',async({page})=>{
 const s=await setup(page);await page.goto('/');await page.locator('.my-next').getByRole('link',{name:'Check in',exact:true}).click();await expect(dialog(page)).toBeVisible();await page.keyboard.press('Escape');await expect(dialog(page)).toHaveCount(0);expect(new URL(page.url()).hash).toBe('#attendance/calendar');
 await page.reload();await expect(page.getByRole('heading',{name:'Meeting calendar'})).toBeVisible();await expect(dialog(page)).toHaveCount(0);
 await page.goBack();await expect(page.locator('.my-next')).toBeVisible();await page.goForward();await expect(page.getByRole('heading',{name:'Meeting calendar'})).toBeVisible();await expect(dialog(page)).toHaveCount(0);expect(s.writes).toEqual([]);
});
test('newer navigation wins over linked meeting and pending write completion',async({page})=>{
 const s=await setup(page);s.delay=300;await page.goto('/'+target);await dialog(page).getByLabel('6-digit meeting code').fill('123456');await dialog(page).getByRole('button',{name:'Check in',exact:true}).click();
 await page.evaluate(()=>{location.hash='#attendance/how-to';});await expect(dialog(page)).toHaveCount(0);await expect(page.getByRole('heading',{name:'How to use Attendance',exact:true})).toBeVisible();await expect.poll(()=>s.a.checked_in_at).toBe(now);await expect(page.locator('.att-success')).toHaveCount(0);expect(new URL(page.url()).hash).toBe('#attendance/how-to');expect(s.writes).toHaveLength(1);
 await page.goBack();await expect(dialog(page).getByRole('heading',{name:"You're checked in",exact:true})).toBeVisible();expect(s.writes).toHaveLength(1);
});
test('ended linked meeting preserves existing checkout grace without reopening check-in',async({page})=>{
 const s=await setup(page);s.m.ends_at='2026-10-27T17:00:00Z';s.m.starts_at='2026-10-27T15:00:00Z';s.m.status='finalized';s.a.checked_in_at='2026-10-27T15:00:00Z';s.a.physical_status='present';await page.goto('/'+target);await expect(dialog(page).getByRole('button',{name:'Check out',exact:true})).toBeVisible();await expect(dialog(page).getByLabel('6-digit meeting code')).toHaveCount(0);expect(s.writes).toEqual([]);
});

test('interrupted session retains only meeting intent, never a typed code or automatic attendance',async({page})=>{
 const s=await setup(page);await page.goto('/'+target);await dialog(page).getByLabel('6-digit meeting code').fill('123456');
 await page.evaluate(()=>{localStorage.removeItem('4418-team-hub-auth');const channel=new BroadcastChannel('4418-team-hub-auth');channel.postMessage({event:'SIGNED_OUT',session:null});channel.close();});
 await expect(page.getByRole('heading',{name:'Team sign in'})).toBeVisible();expect(new URL(page.url()).hash).toBe(target);
 await page.getByLabel('Email',{exact:true}).fill('student@example.invalid');await page.getByLabel('Password',{exact:true}).fill('fixture-password');await page.getByRole('button',{name:'Sign in',exact:true}).click();
 await expect(dialog(page).getByLabel('6-digit meeting code')).toHaveValue('');expect(s.writes).toEqual([]);
});

test('Home keeps checked-in meeting through checkout grace rather than moving to the next meeting',async({page})=>{
 const s=await setup(page);s.m.ends_at='2026-10-27T17:00:00Z';s.m.starts_at='2026-10-27T15:00:00Z';s.m.status='finalized';s.a.checked_in_at='2026-10-27T15:00:00Z';s.a.physical_status='present';
 await page.route('**/rpc/team_dashboard_context',r=>r.fulfill({json:{name:'Test Student',role:'student',admin:false,personal:{percent:100,strikes:0,pending:0},next_meeting:null,orders:[],finance:{allowed:false,approvals:0,school:0},attention:null,robot:null,inventory:null,announcements:[]}}));
 await page.goto('/');await expect(page.locator('.my-next')).toContainText('You’re checked in');await expect(page.locator('.my-next').getByRole('link',{name:'Check out',exact:true})).toHaveAttribute('href',target);
 await page.locator('.my-next').getByRole('link',{name:'Check out',exact:true}).click();await expect(dialog(page).getByRole('button',{name:'Check out',exact:true})).toBeVisible();expect(s.writes).toEqual([]);
});

test('explicit sign-out clears a linked target while its data is still loading',async({page})=>{
 const s=await setup(page);await page.route('**/rest/v1/team_meetings*',()=>new Promise(()=>{}));await page.goto('/'+target);
 await expect(page.getByText('Loading attendance…')).toBeVisible();await page.locator('.suite-header').getByRole('button',{name:'Sign out',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Team sign in'})).toBeVisible();expect(new URL(page.url()).hash).toBe('');expect(s.writes).toEqual([]);
});

for(const width of [390,1440])test(`new accepted member is enrolled before Home reads and can see optional current meeting ${width}`,async({page})=>{
 await page.setViewportSize({width,height:900});let release!:()=>void;
 const syncWait=new Promise<void>(resolve=>{release=resolve;});
 const s=await setup(page,{autoEnroll:true,optional:true,syncWait});await page.goto('/');
 await expect.poll(()=>s.syncCalls.length).toBeGreaterThan(0);expect(s.rostered).toBe(false);expect(s.dataReads).toEqual([]);
 await expect(page.getByText('No required meetings scheduled.',{exact:false})).toHaveCount(0);release();
 await expect(page.locator('.my-next')).toContainText(s.m.title);await expect(page.locator('.my-next')).toContainText('Optional');
 await expect(page.locator('.my-next').getByRole('link',{name:'Check in',exact:true})).toHaveAttribute('href',target);
 await page.locator('.my-next').getByRole('link',{name:'Check in',exact:true}).click();
 await expect(dialog(page).getByRole('heading',{name:s.m.title,exact:true})).toBeVisible();await expect(dialog(page).getByLabel('6-digit meeting code')).toBeVisible();
 expect(s.rosterAdds).toBe(1);expect(s.writes).toEqual([]);expect(s.a.checked_in_at).toBeNull();
 await dialog(page).getByRole('button',{name:'Close',exact:true}).click();await home(page);
 for(let repeat=0;repeat<2;repeat++){await page.locator('.my-dashboard').getByRole('button',{name:'Refresh',exact:true}).click();await expect(page.locator('.my-next')).toContainText(s.m.title);}
 expect(s.rosterAdds).toBe(1);expect(s.syncCalls.length).toBeGreaterThanOrEqual(4);expect(s.syncCalls.every(args=>JSON.stringify(args)==='{}')).toBe(true);expect(s.writes).toEqual([]);
});

test('initial roster sync failure shows retry rather than a false empty Home calendar',async({page})=>{
 const s=await setup(page,{autoEnroll:true,optional:true,syncFailures:1});await page.goto('/');
 await expect(page.getByRole('alert')).toContainText('Meeting roster sync temporarily unavailable');
 expect(s.rostered).toBe(false);expect(s.dataReads).toEqual([]);await expect(page.getByText('No required meetings scheduled.',{exact:false})).toHaveCount(0);
 await page.getByRole('button',{name:'Try again',exact:true}).click();
 await expect(page.locator('.my-next')).toContainText(s.m.title);await expect(page.locator('.my-next')).toContainText('Optional');
 expect(s.rosterAdds).toBe(1);expect(s.syncCalls).toEqual([{},{}]);expect(s.writes).toEqual([]);expect(s.a.checked_in_at).toBeNull();
});

test('Attendance retries failed initial roster synchronization without a false access denial',async({page})=>{
 const s=await setup(page,{autoEnroll:true,optional:true,syncFailures:1});await page.goto('/'+target);
 await expect(page.getByRole('alert')).toContainText('Meeting roster sync temporarily unavailable');
 await expect(page.getByText('Attendance is unavailable for this account',{exact:false})).toHaveCount(0);await expect(dialog(page)).toHaveCount(0);
 expect(s.rostered).toBe(false);expect(s.dataReads).toEqual([]);
 await page.getByRole('button',{name:'Retry attendance',exact:true}).click();
 await expect(dialog(page).getByRole('heading',{name:s.m.title,exact:true})).toBeVisible();await expect(dialog(page).getByLabel('6-digit meeting code')).toBeVisible();
 expect(s.rosterAdds).toBe(1);expect(s.syncCalls).toEqual([{},{}]);expect(s.writes).toEqual([]);
});

test('optional meeting fallback never promotes a future optional meeting into Home Next up',async({page})=>{
 const s=await setup(page,{optional:true});s.m.starts_at='2026-10-27T18:00:00Z';s.m.ends_at='2026-10-27T20:00:00Z';
 await page.goto('/');await expect(page.locator('.my-next')).toContainText('No required meetings scheduled.');expect(s.writes).toEqual([]);
});

for(const width of [390,1440])test(`checkout confirmation works without native dialogs and supports cancel, retry, and repeated taps ${width}`,async({page})=>{
 await page.setViewportSize({width,height:900});
 const s=await setup(page);
 // 9:03 p.m. Mountain, three minutes after the meeting ended.
 s.checkoutAt='2026-10-28T03:03:00Z';s.checkoutStatus='present';
 await page.clock.setFixedTime(new Date(s.checkoutAt));
 s.m.starts_at='2026-10-27T23:30:00Z';s.m.ends_at='2026-10-28T03:00:00Z';
 s.m.status='finalized';s.a.checked_in_at='2026-10-27T23:30:00Z';s.a.physical_status='present';
 // Reproduce the environment constraint: native confirmation cannot open.
 await page.addInitScript(()=>{window.confirm=()=>{throw new Error('Native dialogs unavailable');};});
 await page.goto('/'+target);
 const d=dialog(page),trigger=d.getByRole('button',{name:'Check out',exact:true});
 await trigger.click();
 const confirmation=d.getByRole('group',{name:'Confirm check-out',exact:true});
 await expect(confirmation).toBeVisible();
 await expect(confirmation.getByRole('button',{name:'Confirm check-out',exact:true})).toBeFocused();
 expect(s.writes).toHaveLength(0);
 await page.keyboard.press('Escape');await expect(confirmation).toHaveCount(0);await expect(d).toBeVisible();await expect(trigger).toBeFocused();
 await trigger.click();await d.getByRole('button',{name:'Cancel check-out',exact:true}).click();expect(s.writes).toHaveLength(0);
 // A backend rejection stays visible and permits an intentional retry.
 await page.route('**/rest/v1/rpc/team_attendance_check_out',r=>r.fulfill({status:503,json:{message:'Temporary checkout failure'}}),{times:1});
 await trigger.click();await d.getByRole('button',{name:'Confirm check-out',exact:true}).click();
 await expect(d.getByRole('alert')).toContainText('Temporary checkout failure');
 s.delay=250;
 await d.getByRole('button',{name:'Confirm check-out',exact:true}).evaluate((b:HTMLButtonElement)=>{b.click();b.click();});
 await expect(d.getByRole('button',{name:'Checking out…',exact:true})).toBeDisabled();
 await expect(d.getByText('Recording your departure…',{exact:true})).toBeVisible();
 await expect(d.getByRole('heading',{name:'Checked out',exact:true})).toBeVisible();expect(s.writes).toHaveLength(1);
 expect(await d.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
});

test('checkout acknowledgment remains visible when the attendance refresh fails',async({page})=>{
 const s=await setup(page);s.a.checked_in_at='2026-10-27T17:00:00Z';s.a.physical_status='present';
 await page.goto('/'+target);
 const d=dialog(page);
 await d.getByRole('button',{name:'Check out',exact:true}).click();
 s.syncFailures=1;
 await d.getByRole('button',{name:'Confirm check-out',exact:true}).click();
 await expect(d.getByRole('status').filter({hasText:'Check-out recorded.'})).toHaveText('Check-out recorded. Refresh attendance to see your departure time.');
 await expect(d.getByRole('alert')).toContainText('Meeting roster sync temporarily unavailable');
 await expect(d.getByRole('button',{name:'Check out',exact:true})).toHaveCount(0);
 expect(s.writes).toHaveLength(1);expect(s.a.left_at).not.toBeNull();
});

for(const width of [390,1440]) {
 test(`closing an unsubmitted checkout clears confirmation without recording departure ${width}`,async({page})=>{
  await page.setViewportSize({width,height:900});const s=await setup(page);
  s.a.checked_in_at='2026-10-27T17:00:00Z';s.a.physical_status='present';
  await page.goto('/'+target);await dialog(page).getByRole('button',{name:'Check out',exact:true}).click();
  await expect(dialog(page).getByRole('group',{name:'Confirm check-out'})).toBeVisible();
  await dialog(page).getByRole('button',{name:'Close',exact:true}).click();
  await expect(dialog(page)).toHaveCount(0);expect(s.writes).toEqual([]);
  await page.goto('/'+target);
  await expect(dialog(page).getByRole('button',{name:'Check out',exact:true})).toBeVisible();
  await expect(dialog(page).getByRole('group',{name:'Confirm check-out'})).toHaveCount(0);expect(s.writes).toEqual([]);
 });
 test(`interrupted session clears checkout confirmation and never submits on sign-in ${width}`,async({page})=>{
  await page.setViewportSize({width,height:900});const s=await setup(page);
  s.a.checked_in_at='2026-10-27T17:00:00Z';s.a.physical_status='present';
  await page.goto('/'+target);await dialog(page).getByRole('button',{name:'Check out',exact:true}).click();
  await expect(dialog(page).getByRole('group',{name:'Confirm check-out'})).toBeVisible();
  await page.evaluate(()=>{localStorage.removeItem('4418-team-hub-auth');const channel=new BroadcastChannel('4418-team-hub-auth');channel.postMessage({event:'SIGNED_OUT',session:null});channel.close();});
  await expect(page.getByRole('heading',{name:'Team sign in'})).toBeVisible();await expect(dialog(page)).toHaveCount(0);
  await page.getByLabel('Email',{exact:true}).fill('student@example.invalid');await page.getByLabel('Password',{exact:true}).fill('fixture-password');await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await expect(dialog(page).getByRole('button',{name:'Check out',exact:true})).toBeVisible();
  await expect(dialog(page).getByRole('group',{name:'Confirm check-out'})).toHaveCount(0);expect(s.writes).toEqual([]);
 });
 test(`navigation during pending checkout cannot restore the old modal or duplicate departure ${width}`,async({page})=>{
  await page.setViewportSize({width,height:900});const s=await setup(page);
  s.a.checked_in_at='2026-10-27T17:00:00Z';s.a.physical_status='present';s.delay=500;
  await page.goto('/'+target);await dialog(page).getByRole('button',{name:'Check out',exact:true}).click();
  await dialog(page).getByRole('button',{name:'Confirm check-out',exact:true}).click();await expect.poll(()=>s.writes.length).toBe(1);
  await page.evaluate(()=>{location.hash='#attendance/how-to';});
  await expect(dialog(page)).toHaveCount(0);await expect(page.getByRole('heading',{name:'How to use Attendance',exact:true})).toBeVisible();
  await expect.poll(()=>s.a.left_at).toBe(now);await expect(page.locator('.att-success')).toHaveCount(0);
  expect(new URL(page.url()).hash).toBe('#attendance/how-to');
  await page.goBack();await expect(dialog(page).getByRole('heading',{name:'Checked out',exact:true})).toBeVisible();expect(s.writes).toHaveLength(1);
 });
}

for (const linked of [true, false]) test(`checkout acknowledgment survives grace expiry while the accepted request is pending (linked=${linked})`, async ({page}) => {
 const s=await setup(page);
 s.a.checked_in_at='2026-10-27T17:00:00Z';s.a.physical_status='present';
 await page.clock.setFixedTime(new Date('2026-10-27T19:29:59Z'));
 await page.goto(linked ? '/'+target : '/#attendance/calendar');
 let release!:()=>void;
 const response=new Promise<void>(resolve=>{release=resolve;});
 let accepted=false;
 await page.route('**/rpc/team_attendance_check_out',async route=>{
  expect(route.request().postDataJSON()).toEqual({meeting_id:mid});
  // The server accepts before its deadline; only delivery of the response is slow.
  s.a.left_at='2026-10-27T19:29:59Z';accepted=true;
  await response;
  await route.fulfill({json:{message:'Check-out recorded'}});
 });
 const d=linked ? dialog(page) : page.getByRole('region',{name:'Your current attendance'});
 await d.getByRole('button',{name:'Check out',exact:true}).click();
 await d.getByRole('button',{name:'Confirm check-out',exact:true}).click();
 await expect.poll(()=>accepted).toBe(true);
 await page.clock.setFixedTime(new Date('2026-10-27T19:30:01Z'));
 // Wait for the component's clock tick, without advancing the network response.
 await expect(d.getByText('Recording your departure…',{exact:true})).toBeVisible();
 await page.waitForTimeout(1100);
 await expect(d.getByText('Recording your departure…',{exact:true})).toBeVisible();
 s.syncFailures=1;release();
 await expect(page.locator('#attendance > .att-success, #attendance .att-success').first()).toContainText('Check-out recorded');
 if(linked) await expect(d.getByRole('status').filter({hasText:'Check-out recorded.'})).toContainText('Refresh attendance to see your departure time.');
 await expect(d.getByRole('button',{name:'Check out',exact:true})).toHaveCount(0);
});
