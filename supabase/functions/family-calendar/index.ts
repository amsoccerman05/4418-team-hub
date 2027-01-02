import { eventsFromSchedule, calendar } from './calendar.mjs';
// Public, accountless calendar. No service-role credentials, no user inputs
// forwarded to SQL, and no write path. Uses only the explicit public projection.
Deno.serve(async (req: Request) => {
 const headers = {'Access-Control-Allow-Origin':'*','Cache-Control':'no-cache, max-age=0, must-revalidate','X-Content-Type-Options':'nosniff'};
 if (req.method!=='GET' && req.method!=='HEAD') return new Response('Method not allowed',{status:405,headers:{...headers,Allow:'GET, HEAD'}});
 try {
  const base=Deno.env.get('SUPABASE_URL'), key=Deno.env.get('SUPABASE_ANON_KEY');
  if(!base||!key) throw new Error('Not configured');
  const res=await fetch(base+'/rest/v1/rpc/families_read_schedule',{method:'POST',headers:{apikey:key,'Content-Type':'application/json'},body:'{}',signal:AbortSignal.timeout(5000)});
  if(!res.ok) throw new Error('Schedule unavailable');
  const dates=eventsFromSchedule(await res.json());
  const json=new URL(req.url).searchParams.get('format')==='json';
  return new Response(req.method==='HEAD'?null:json?JSON.stringify({dates}):calendar(dates),{
   headers:{...headers,'Content-Type':json?'application/json; charset=utf-8':'text/calendar; charset=utf-8',...(json?{}:{'Content-Disposition':'inline; filename="4418-family-schedule.ics"'})}
  });
 } catch {return new Response('Calendar temporarily unavailable. Please try again.',{status:503,headers});}
});
