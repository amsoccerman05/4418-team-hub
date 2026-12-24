import {expect,test} from '@playwright/test';
test('setup previews and adds meetings without loading the attendance roster',async ({page})=>{
  const actor='00000000-0000-0000-0000-000000000001';
  const calls:boolean[]=[];
  const kickoffCalls:boolean[]=[];
  const otherPaths:string[]=[];
  const session={access_token:'test-token',refresh_token:'test-refresh',expires_at:4000000000,token_type:'bearer',user:{id:actor,email:'mentor@test.invalid',aud:'authenticated',app_metadata:{},user_metadata:{}}};
  const fixture=[
    {date:'2027-01-10',title:'Kickoff planning meeting',start:'2027-01-10T16:00:00Z',end:'2027-01-10T23:00:00Z',shift_managed:false},
    {date:'2027-01-11',title:'Build season meeting',start:'2027-01-12T00:30:00Z',end:'2027-01-12T04:00:00Z',shift_managed:true}
  ];
  await page.addInitScript(value=>localStorage.setItem('4418-team-hub-auth',JSON.stringify(value)),session);
  await page.route('https://attendance-test.supabase.invalid/**',async route=>{
    const url=new URL(route.request().url());
    const path=url.pathname.split('/').pop()!;
    if(path==='team_attendance_import_2027_build_schedule'){
      const apply=route.request().postDataJSON().apply_changes;
      calls.push(apply);
      return route.fulfill({json:fixture.map(row=>({...row,state:apply?'created':'new'}))});
    }
    if(path==='team_attendance_setup_2027_kickoff'){
      const apply=route.request().postDataJSON().apply_changes;
      kickoffCalls.push(apply);
      return route.fulfill({json:[{...fixture[0],date:'2027-01-09',title:'Team kickoff',state:apply?'created':'new'}]});
    }
    if(path==='profiles'){
      expect(url.searchParams.get('id')).toBe('eq.'+actor);
      return route.fulfill({json:{display_name:'Synthetic mentor'}});
    }
    if(path==='user')return route.fulfill({json:session.user});
    otherPaths.push(path);
    return route.fulfill({json:[]});
  });
  await page.setViewportSize({width:390,height:800});
  await page.goto('/#attendance/import-2027');
  await expect(page.getByRole('heading',{name:'Set up 2027 build meetings'})).toBeVisible();
  await page.getByText('Review all 2 dates').click();
  await expect(page.getByText(/Sun, Jan 10.*Optional/)).toBeVisible();
  const add=page.getByRole('button',{name:'Add 2 meetings'});
  await expect(add).toBeDisabled();
  await page.getByRole('checkbox').check();
  await add.click();
  await expect(page.getByRole('status')).toContainText('2 meetings added');
  expect(calls.filter(Boolean)).toEqual([true]);
  expect(kickoffCalls).toEqual([]);
  await page.getByRole('button',{name:'Preview required kickoff'}).click();
  await page.getByRole('button',{name:'Add required kickoff'}).click();
  await expect(page.getByText('Required kickoff is in Attendance.')).toBeVisible();
  expect(kickoffCalls).toEqual([false,true]);
  expect(otherPaths).toEqual([]);
});
