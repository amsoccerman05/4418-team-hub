import { useMemo, useState, type ReactNode } from "react";
import { BarChart3 } from "lucide-react";
import { label, type Data } from "./service";
import { buildAttendanceData, mountainDate, rate, shiftDay, type AttendanceTotals, type Period } from "./dataDashboard";

const stamp = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Denver", dateStyle: "medium", timeStyle: "short",
});
const shortDay = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", dateStyle: "medium" });
const formatDay = (day: string) => shortDay.format(new Date(day + "T00:00:00Z"));
const duration = (minutes: number) => minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
const percent = (t: AttendanceTotals) => rate(t) === null ? "—" : rate(t) + "%";
const finalized = (status: string, endsAt: string, now: number) =>
  status === "finalized" ? "Finalized" : Date.parse(endsAt) <= now ? "Needs finalization" : label(status);
type Breakdown = "weeks" | "meetings" | "members";
const sections: [Breakdown, string][] = [["weeks", "Weekly trend"], ["meetings", "By meeting"], ["members", "By member"]];
const metrics = (t: AttendanceTotals, complete: number) => [
  { label: "Required attendance", value: percent(t), note: `${t.attended} attended of ${t.attended + t.absent} counted` },
  { label: "Required absences", value: t.absent, note: `${t.excused} excused and excluded from rate` },
  { label: "Optional visits", value: t.optionalVisits, note: "Recorded at finalized meetings" },
  { label: "Recorded time", value: duration(t.minutes), note: "Finalized meetings with in and out times" },
  { label: "Pending requests", value: t.requests, note: "Not counted in attendance rate" },
  { label: "Missing checkouts", value: t.missingCheckout, note: "After the 30-minute checkout window" },
  { label: "Finalized meetings", value: complete, note: `${t.incomplete} incomplete participant records` },
  { label: "Attendance notices", value: t.activeNotices, note: `${t.rescindedNotices} rescinded · for these meetings` },
];

function Table({ title, headers, children }: { title: string; headers: string[]; children: ReactNode }) {
  return <div className="att-data-scroll" role="region" aria-label={title} tabIndex={0}>
    <table aria-label={title}><thead><tr>{headers.map(h => <th scope="col" key={h}>{h}</th>)}</tr></thead>
      <tbody>{children}</tbody>
    </table>
  </div>;
}
function RowTotals({ t }: { t: AttendanceTotals }) {
  return <><td>{percent(t)}</td><td>{t.attended}/{t.attended + t.absent}</td><td>{t.absent}</td><td>{t.excused}</td>
    <td>{t.optionalVisits}</td><td>{t.late}</td><td>{t.early}</td><td>{duration(t.minutes)}</td>
    <td>{t.requests}</td><td>{t.missingCheckout}</td><td>{t.incomplete}</td><td>{t.activeNotices}</td></>;
}
const breakdownHeaders = ["Required rate", "Attended / counted", "Absent", "Excused", "Optional visits",
  "Late", "Left early", "Recorded time", "Pending requests", "Missing checkouts", "Incomplete", "Notices"];
const qualityHeaders = ["Meeting", "Roster", "Outcome", "Physical status", "Request decision", "Check-in", "Checkout", "Notices"];

export function AttendanceDataDashboard({ data, openMeeting }: { data: Data; openMeeting: (id: string) => void }) {
  const now = useMemo(() => Date.now(), [data]), today = mountainDate(now);
  const [period, setPeriod] = useState<Period>(() => ({ from: shiftDay(today, -29), to: today, meetingType: "all" }));
  const [section, setSection] = useState<Breakdown>("weeks");
  const [query, setQuery] = useState("");
  const [needsReview, setNeedsReview] = useState(false);
  const [selectedId, setSelectedId] = useState("");
  const [limit, setLimit] = useState(20);
  const rangeInvalid = !!period.from && !!period.to && period.from > period.to;
  const out = useMemo(() => buildAttendanceData(data, period, now), [data, period, now]);
  const { overall } = out;
  const types = [...new Set(data.meetings.map(m => m.meeting_type))].sort();
  const update = (patch: Partial<Period>) => { setPeriod(p => ({ ...p, ...patch })); setLimit(20); setSelectedId(""); };
  const members = out.members.filter(m => m.name.toLowerCase().includes(query.trim().toLowerCase()));
  const selected = members.find(m => m.memberId === selectedId);
  const meetings = out.meetings.filter(({ meeting, totals }) => !needsReview
    || totals.requests || totals.incomplete || totals.missingCheckout
    || (meeting.status !== "finalized" && Date.parse(meeting.ends_at) <= now));
  const count = section === "weeks" ? out.weekly.length : section === "meetings" ? meetings.length : members.length;
  return <div className="att-data">
    <div className="att-dashboard-heading">
      <div><h2><BarChart3 size={22} aria-hidden="true"/> Attendance data</h2>
        <p>See what was counted, what was optional, and what still needs review.</p></div>
      <span className="att-badge">Private leadership view</span>
    </div>
    <section className="att-panel" aria-label="Attendance data filters">
      <div className="att-data-filters">
        <label>From (Mountain)<input type="date" value={period.from} onChange={e => update({ from: e.target.value })}/></label>
        <label>Through (Mountain)<input type="date" value={period.to} onChange={e => update({ to: e.target.value })}/></label>
        <label>Meeting type<select aria-label="Meeting type" value={period.meetingType} onChange={e => update({ meetingType: e.target.value })}>
          <option value="all">Team meetings (excludes outreach)</option>
          {types.map(type => <option value={type} key={type}>{type === "stem_outreach" ? "STEM outreach" : label(type)}</option>)}
        </select></label>
        <button className="att-secondary" onClick={() => update({ from: shiftDay(today, -29), to: today })}>Last 30 days</button>
        <button className="att-secondary" onClick={() => update({ from: "", to: "" })}>All dates</button>
      </div>
      <p className="att-muted">Filters use the meeting start date, including for requests and notices.</p>
    </section>
    {rangeInvalid ? <p className="att-attention" role="alert">The start date must be on or before the end date.</p> : <>
      <dl className="att-data-metrics" aria-label="Attendance totals">
        {metrics(overall, out.finalized).map(m => <div className="att-panel" key={m.label}>
          <dt>{m.label}</dt><dd>{m.value}</dd><small>{m.note}</small>
        </div>)}
      </dl>
      <details className="att-panel att-data-method"><summary>How these numbers are counted</summary>
        <p>The attendance rate counts recorded present, late, or early departures against recorded absences on finalized, individually required meeting rosters. Excused, optional, pending, and incomplete records stay out of that rate. A required slot with missing data is not an absence.</p>
        <p>Recorded time is the difference between actual check-in and checkout at finalized meetings, including optional visits. It does not estimate missing time or measure compliance with a weekly commitment. Late and early counts follow saved statuses for counted attendance.</p>
        <p>Notices show unrescinded and rescinded totals tied to the selected meetings, not the current policy-year balance. For policy follow-ups, use <a href="#attendance/strikes">Attendance Notices</a>.</p>
      </details>
      {(out.unfinished > 0 || overall.incomplete > 0 || overall.missingCheckout > 0) &&
        <section className="att-panel att-data-quality" aria-label="Data quality">
          <h3>Records to check</h3>
          <p>{out.unfinished} ended meetings not finalized · {overall.incomplete} incomplete participant records · {overall.missingCheckout} missing checkouts</p>
          <button className="att-secondary" onClick={() => { setSection("meetings"); setNeedsReview(true); setLimit(20); }}>See meeting records</button>
        </section>}
      <section className="att-panel" aria-label="Attendance breakdown">
        <div className="att-data-toggle" role="group" aria-label="Breakdown">
          {sections.map(([id, name]) => <button className={section !== id ? "att-secondary" : ""} key={id}
            aria-pressed={section === id} onClick={() => { setSection(id); setLimit(20); }}>{name}</button>)}
        </div>
        {section === "meetings" && <div className="att-data-toggle">
          <button className="att-secondary" aria-pressed={needsReview} onClick={() => { setNeedsReview(v => !v); setLimit(20); }}>
            Only meetings needing review
          </button>
        </div>}
        {section === "members" && <label className="att-data-search">Find a member
          <input type="search" value={query} onChange={e => { setQuery(e.target.value); setLimit(20); }} placeholder="Search by name"/>
        </label>}
        {!count ? <p className="att-empty">{section === "members" && query ? "No matching members." : "No records match these filters."}</p> :
          section === "weeks" ? <Table title="Weekly attendance trend" headers={["Week of", ...breakdownHeaders]}>
            {out.weekly.slice(0, limit).map(({ week, totals }) => <tr key={week}>
              <th scope="row">{formatDay(week)}</th><RowTotals t={totals}/>
            </tr>)}
          </Table> : section === "meetings" ? <Table title="Attendance by meeting" headers={["Meeting", "State", ...breakdownHeaders]}>
            {meetings.slice(0, limit).map(({ meeting, totals }) => <tr key={meeting.id}>
              <th scope="row"><button className="att-secondary" onClick={() => openMeeting(meeting.id)}>{meeting.title}</button>
                <small>{stamp.format(new Date(meeting.starts_at))} MT</small></th>
              <td>{finalized(meeting.status, meeting.ends_at, now)}</td><RowTotals t={totals}/>
            </tr>)}
          </Table> : <Table title="Attendance by member" headers={["Member", ...breakdownHeaders]}>
            {members.slice(0, limit).map(m => <tr key={m.memberId}><th scope="row">
              <button className="att-secondary" aria-expanded={selected?.memberId === m.memberId}
                onClick={() => setSelectedId(selectedId === m.memberId ? "" : m.memberId)}>{m.name}</button>
            </th><RowTotals t={m.totals}/></tr>)}
          </Table>}
        {count > limit && <button className="att-secondary" onClick={() => setLimit(n => n + 20)}>Show 20 more of {count - limit}</button>}
        {section === "members" && selected && <section className="att-data-member" aria-label="Member meeting detail">
          <h3>{selected.name}: meeting detail</h3>
          <Table title="Member meeting detail" headers={qualityHeaders}>
            {selected.details.map(row => <tr key={row.meeting.id}>
              <th scope="row"><button className="att-secondary" onClick={() => openMeeting(row.meeting.id)}>{row.meeting.title}</button>
                <small>{stamp.format(new Date(row.meeting.starts_at))} MT</small></th>
              <td>{row.required === null ? "Unknown" : row.required ? "Required" : "Optional"}</td>
              <td>{row.outcome}</td><td>{row.presence ? label(row.presence) : "—"}</td>
              <td>{row.review && row.review !== "none" ? label(row.review) : "—"}</td>
              <td>{row.checkedIn ? stamp.format(new Date(row.checkedIn)) : "—"}</td>
              <td>{row.left ? stamp.format(new Date(row.left)) : row.missingCheckout ? "Missing" : "—"}</td>
              <td>{row.activeNotices}{row.rescindedNotices ? ` · ${row.rescindedNotices} rescinded` : ""}</td>
            </tr>)}
          </Table>
        </section>}
      </section>
    </>}
  </div>;
}
