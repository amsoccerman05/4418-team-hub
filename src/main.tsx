import {MealManager} from './meals/MealManager';
import {FamiliesCopyEditor} from './families/FamiliesCopyEditor';
import {InventoryLocationReturn} from './inventory-return';
import {NotificationProvider,NotificationBell,Notifications} from './notifications/Notifications';
import { HubNav } from './HubNav';
import { SuiteHeader } from './SuiteHeader';
import {useHubAuth} from './HubAuth';
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "./style.css";
import { My4418 } from "./dashboard/Dashboard";
import { TeamManagement } from "./team/TeamManagement";
import { AttendanceHub } from "./attendance/Attendance";
import { ImportBuildSchedule } from "./attendance/ImportBuildSchedule";
import { PlanningNav } from "./planning/PlanningNav";
import { Planning } from "./planning/Planning";
import {EventOverview} from "./events/EventOverview";
import {Outreach} from "./outreach/Outreach";
import {SprintReviewWorkspace} from './planning/reviews/SprintReview';
import {FabricationWorkspace} from './fabrication/Fabrication';
function App() {
  const auth=useHubAuth();
  const [route, setRoute] = useState(location.hash);
  useEffect(() => {
    const update = () => setRoute(location.hash);
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  const meals = route === "#meals";
  const familyCopy = route === "#families-editor";
  const events = route === "#events" || route.startsWith("#events/");
  const planning = route === '#planning' || route.startsWith('#planning/');
  const reviews = route === '#planning/reviews' || route.startsWith('#planning/reviews/');
  const notifications=route==='#notifications'||route.startsWith('#notifications/');
  const management = route === "#team-management";
  const fabrication = route === '#fabrication' || route.startsWith('#fabrication/');
  const outreach = route === '#outreach' || route.startsWith('#outreach/');
  const announcements = route === "#announcements";
  const workspace = route === "#attendance" || route.startsWith("#attendance/");
  if(!auth.signed)return auth.panel;
  if(route === "#attendance/import-2027") return <>
    <SuiteHeader app="Attendance" context="Season setup" name={auth.name} onSignOut={auth.signOut} busy={auth.busy}/>
    <main id="main" className="attendance"><ImportBuildSchedule key={auth.userId} /></main>
  </>;
  return (
    <NotificationProvider key={auth.userId}>
      <a className="skip-link" href="#main" onClick={event => {event.preventDefault();document.getElementById("main")?.focus();}}>
        Skip to content
      </a>
      <SuiteHeader app={planning?'Planning':workspace?'Attendance':'Team Hub'} context={meals?'Saturday lunches':familyCopy?'Families page':fabrication?'Fabrication':events?'Events':notifications?'Notifications':planning?({'plan':'Season Plan','goals':'Season Goals','reviews':'Sprint Review','boards':'Boards','my-work':'My Cards','attention':'Needs Attention'}[route.split('/')[1]]||'Dashboard'):management?'Team Management':outreach?'Sponsor & Outreach':announcements?'Announcements':workspace?'Attendance':'My 4418'} notifications={!planning?<NotificationBell/>:undefined} name={auth.name} onSignOut={auth.signOut} busy={auth.busy}/>

      <div className={`hub-shell${planning?' planning-shell':''}`}>{planning?<PlanningNav route={route}/>:<HubNav route={route}/>}<main id="main" tabIndex={-1}>
        {auth.error&&<p role="alert">{auth.error}</p>}
        <InventoryLocationReturn/>
        {auth.signed && !workspace && !management && !outreach && !fabrication && !planning && !notifications && !events && !familyCopy && !meals && <My4418 management={announcements} />}
        {meals && <MealManager />}
        {familyCopy && auth.userId && <FamiliesCopyEditor key={auth.userId} userId={auth.userId} />}
        {events&&<EventOverview route={route}/>}
        {notifications&&<Notifications/>}
        {auth.signed && workspace && <AttendanceHub
          workspace={workspace}
          route={route}
          tab={route.split("/")[1] || ""}
        />}
        {auth.signed && auth.userId && planning && !reviews && <Planning route={route} actorId={auth.userId}/> }
        {auth.signed && auth.userId && reviews && <SprintReviewWorkspace actorId={auth.userId} route={route}/> }
        {auth.signed && management && <TeamManagement workspace /> }
        {auth.signed && auth.userId && fabrication && <FabricationWorkspace actorId={auth.userId} route={route}/> }
        {auth.signed && outreach && <Outreach actorId={auth.userId||''} route={route}/> }

        <footer>
          <span>
            4418 IMPULSE <span className="footer-divider">/</span> One team.
            Connected.
          </span>
          <span>Your team, in one place. <a href={`${import.meta.env.BASE_URL}privacy.html`} target="_blank" rel="noopener noreferrer">Privacy Notice</a></span>
        </footer>
      </main></div>
    </NotificationProvider>
  );
}
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

import "./design-system.css";


