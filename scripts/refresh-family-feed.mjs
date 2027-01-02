// Mirror the same live accountless feed at the legacy GitHub Pages URL so old
// subscribers need not recreate calendars. Never replace a feed with an error.
import { writeFileSync } from 'node:fs';
const endpoint='https://tuxwavmjvjfhmaddchtr.supabase.co/functions/v1/family-calendar';
export async function readLiveICS(fetcher=fetch){
 const r=await fetcher(endpoint,{signal:AbortSignal.timeout(15000),redirect:'error',cache:'no-store'});
 if(!r.ok||!r.headers.get('content-type')?.startsWith('text/calendar'))throw new Error('Live calendar unavailable');
 const text=await r.text();
 if(text.length>500000||!text.startsWith('BEGIN:VCALENDAR\r\n')||!text.endsWith('END:VCALENDAR\r\n')||
    /^(?:ATTENDEE|ORGANIZER|CLASS:PRIVATE|X-PRIVATE)/im.test(text))throw new Error('Unexpected public calendar content');
 return text;
}
if(process.argv[2])writeFileSync(process.argv[2],await readLiveICS());
