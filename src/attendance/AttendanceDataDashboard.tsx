import { WeeklyShiftHours } from "./WeeklyShiftHours";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { BarChart3, Clock, LogOut } from "lucide-react";
import { label, loadMeetingOpenings, type Data } from "./service";
import { buildAttendanceData, mountainDate, rate, shiftDay, type AttendanceTotals, type Period } from "./dataDashboard";

import { buildAttendanceTiming, type AttendanceTiming, type MeetingOpening } from "./attendanceTiming";
import { KickoffComparison } from "./KickoffComparison";

const stamp = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Denver", dateStyle: "medium", timeStyle: "short",
});
const shortDay = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", dateStyle: "medium" });
const meetingDay = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Denver", weekday: "short", month: "short", day: "numeric",
});
const formatDay = (day: string) => shortDay.format(new Date(day + "T00:00:00Z"));
const meetingTypeLabel = (type: string) => type === "all" ? "Team meetings (excludes outreach)"
  : type === "stem_outreach" ? "STEM outreach" : label(type);
const dateRangeLabel = ({ from, to }: Period) => from && to ? `${formatDay(from)} through ${formatDay(to)}`
  : from ? `From ${formatDay(from)}` : to ? `Through ${formatDay(to)}` : "All dates";
const datePresets = [7, 30, 90] as const;
const duration = (minutes: number) => minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
const percent = (t: AttendanceTotals) => rate(t) === null ? "—" : rate(t) + "%";
const finalized = (status: string, endsAt: string, now: number) =>
  status === "finalized" ? "Finalized" : Date.parse(endsAt) <= now ? "Needs finalization" : label(status);
type Breakdown = "weeks" | "meetings" | "members" | "comparison";
const sections: [Breakdown, string][] = [["weeks", "Overview"], ["meetings", "By meeting"], ["members", "By member"], ["comparison", "Compare kickoff"]];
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

function OutcomeBar({ totals, showKey = true }: { totals: AttendanceTotals; showKey?: boolean }) {
  const counted = totals.attended + totals.absent;
  const attended = counted ? 100 * totals.attended / counted : 0;
  return <>
    <div className="att-data-bar" aria-hidden="true">
      {counted > 0 && <><div className="att-data-bar-present" style={{ width: attended + "%" }}/><div className="att-data-bar-absent" style={{ width: (100 - attended) + "%" }}/></>}
    </div>
    {showKey && <p className="att-data-bar-caption">{counted
      ? <><span className="att-data-key-present">{totals.attended} attended</span><span className="att-data-key-absent">{totals.absent} absent</span></>
      : "No counted records"}</p>}
  </>;
}

function WeeklyChart({ weeks, period }: { weeks: ReturnType<typeof buildAttendanceData>["weekly"]; period: Period }) {
  const [showAll, setShowAll] = useState(false);
  const chart = (showAll ? [...weeks] : weeks.slice(0, 12)).reverse();
  return <figure className="att-data-chart">
    <figcaption>
      <h3>Required attendance by week</h3>
      <p><strong>{dateRangeLabel(period)} · {meetingTypeLabel(period.meetingType)}</strong></p>
      <p className="att-muted">Attended and absent at finalized meetings. Excused and optional attendance are separate.</p>
    </figcaption>
    <p className="att-data-bar-caption" aria-hidden="true"><span className="att-data-key-present">Attended</span><span className="att-data-key-absent">Absent</span></p>
    <ol>
      {chart.map(({ week, totals }) => <li key={week}>
        <time dateTime={week}>{formatDay(week)}</time>
        <OutcomeBar totals={totals} showKey={false}/>
        <span className="att-data-chart-value">{rate(totals) === null ? "Not counted"
          : <><strong>{percent(totals)}</strong><span>{totals.attended} of {totals.attended + totals.absent}</span></>}</span>
      </li>)}
    </ol>
    {weeks.length > 12 && <div>
      <p className="att-muted">{showAll ? `Showing all ${weeks.length} weeks in this range.` : `Showing the latest 12 of ${weeks.length} weeks in this range.`}</p>
      <button className="att-secondary" aria-expanded={showAll} onClick={() => setShowAll(v => !v)}>
        {showAll ? "Show latest 12 weeks" : `Show all ${weeks.length} weeks`}
      </button>
    </div>}
  </figure>;
}

function TimingChart({ timing, openingState, retry }: {
  timing: AttendanceTiming; openingState: "loading" | "loaded" | "error"; retry: () => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const weeks = [...timing.byWeek];
  const rows = (showAll ? weeks : weeks.slice(0, 12)).reverse();
  const { overall } = timing;
  const lateReady = openingState === "loaded" && overall.comparable > 0;
  const maximum = Math.max(1, ...rows.map(([, t]) => Math.max(t.late, t.early)));
  return <section className="att-data-timing" aria-label="Arrival and departure timing">
    <div className="att-data-timing-heading">
      <h3>Arrival and departure timing</h3>
      <p className="att-muted">Recorded student visits at finalized meetings. These counts don’t change attendance status or notices.</p>
    </div>
    <dl className="att-data-timing-cards">
      <div className="att-data-time-card att-data-time-late">
        <dt><Clock size={17} aria-hidden="true"/> Late arrivals</dt>
        <dd>{lateReady ? overall.late : "—"}</dd>
        <small>{lateReady ? `${timing.lateStudents} distinct students · ` : ""}15+ min after check-in first opened</small>
      </div>
      <div className="att-data-time-card att-data-time-early">
        <dt><LogOut size={17} aria-hidden="true"/> Early departures</dt>
        <dd>{overall.checkouts ? overall.early : "—"}</dd>
        <small>{overall.checkouts ? `${timing.earlyStudents} distinct students · ` : ""}Checked out before the scheduled end</small>
      </div>
    </dl>
    {openingState === "loading" ? <p className="att-muted" role="status">Loading check-in opening times…</p> :
      openingState === "error" ? <p className="att-muted">Check-in opening times are unavailable. <button className="att-secondary" onClick={retry}>Retry</button></p> :
      <p className="att-muted">{overall.comparable} of {overall.checkIns} recorded check-ins could be compared to an opening time. {overall.checkouts} had a valid checkout.</p>}
    {rows.length > 0 && <ol className="att-data-timing-weeks" aria-label="Timing counts by week">
      {rows.map(([week, t]) => <li key={week}>
        <time dateTime={week}>{formatDay(week)}</time>
        <div className="att-data-timing-bars" aria-hidden="true">
          <div><span className="att-data-timing-late-bar" style={{ width: 100 * t.late / maximum + "%" }}/></div>
          <div><span className="att-data-timing-early-bar" style={{ width: 100 * t.early / maximum + "%" }}/></div>
        </div>
        <span className="att-data-timing-values">
          <span>{openingState === "loaded" && t.comparable ? t.late : "—"} late</span>
          <span>{t.checkouts ? t.early : "—"} early</span>
        </span>
      </li>)}
    </ol>}
    {weeks.length > 12 && <button className="att-secondary" aria-expanded={showAll} onClick={() => setShowAll(v => !v)}>
      {showAll ? "Show latest 12 timing weeks" : `Show all ${weeks.length} timing weeks`}
    </button>}
  </section>;
}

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
  "Marked late", "Marked left early", "Recorded time", "Pending requests", "Missing checkouts", "Incomplete", "Notices"];
const qualityHeaders = ["Meeting", "Roster", "Outcome", "Physical status", "Request decision", "Check-in", "Checkout", "Notices"];

export function AttendanceDataDashboard({ data, openMeeting }: { data: Data; openMeeting: (id: string) => void }) {
  const now = useMemo(() => Date.now(), [data]), today = mountainDate(now);
  const [period, setPeriod] = useState<Period>(() => ({ from: shiftDay(today, -29), to: today, meetingType: "all" }));
  const [section, setSection] = useState<Breakdown>("weeks");
  const [query, setQuery] = useState("");
  const [meetingQuery, setMeetingQuery] = useState("");
  const [meetingId, setMeetingId] = useState("");
  const [showWeeklyTable, setShowWeeklyTable] = useState(false);
  const [showMeetingColumns, setShowMeetingColumns] = useState(false);
  const focusMeeting = useRef(false);
  const meetingHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (meetingId && focusMeeting.current) {
      meetingHeading.current?.focus();
      focusMeeting.current = false;
    }
  }, [meetingId]);
  const [needsReview, setNeedsReview] = useState(false);
  const [selectedId, setSelectedId] = useState("");
  const [limit, setLimit] = useState(20);
  const rangeInvalid = !!period.from && !!period.to && period.from > period.to;
  const out = useMemo(() => buildAttendanceData(data, period, now), [data, period, now]);
  const { overall } = out;
  const [openingResult, setOpeningResult] = useState<{ forData: Data; rows: MeetingOpening[] | null }>();
  const [openingAttempt, setOpeningAttempt] = useState(0);
  useEffect(() => {
    const control = new AbortController();
    void loadMeetingOpenings(control.signal).then(rows => {
      if (!control.signal.aborted) setOpeningResult({ forData: data, rows });
    }).catch(() => {
      if (!control.signal.aborted) setOpeningResult({ forData: data, rows: null });
    });
    return () => control.abort();
  }, [data, openingAttempt]);
  const openingRows = openingResult?.forData === data ? openingResult.rows : undefined;
  const openingState = openingRows === undefined ? "loading" : openingRows === null ? "error" : "loaded";
  const timing = useMemo(() => buildAttendanceTiming(data, out.meetings.map(row => row.meeting), openingRows ?? []), [data, out, openingRows]);
  const types = [...new Set(data.meetings.map(m => m.meeting_type))].sort();
  const update = (patch: Partial<Period>) => { setPeriod(p => ({ ...p, ...patch })); setLimit(20); setSelectedId(""); setMeetingId(""); };
  const members = out.members.filter(m => m.name.toLowerCase().includes(query.trim().toLowerCase()));
  const selected = members.find(m => m.memberId === selectedId);
  const meetings = out.meetings.filter(({ meeting, totals }) => !needsReview
    || totals.requests || totals.incomplete || totals.missingCheckout
    || (meeting.status !== "finalized" && Date.parse(meeting.ends_at) <= now));
  const searchWords = meetingQuery.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const meetingMatches = meetings.filter(({ meeting }) => {
    const terms = [meeting.title, stamp.format(new Date(meeting.starts_at)), meetingDay.format(new Date(meeting.starts_at)),
      mountainDate(meeting.starts_at), label(meeting.meeting_type)].join(" ").toLowerCase();
    return searchWords.every(word => terms.includes(word));
  });
  const activeMeeting = meetingMatches.find(({ meeting }) => meeting.id === meetingId);
  const meetingTiming = activeMeeting ? timing.byMeeting.get(activeMeeting.meeting.id) : undefined;
  const activeIndex = meetingMatches.findIndex(({ meeting }) => meeting.id === meetingId);
  const count = section === "weeks" ? out.weekly.length : section === "meetings" ? meetingMatches.length : members.length;
  return <div className="att-data">
    <div className="att-dashboard-heading">
      <div><h2><BarChart3 size={22} aria-hidden="true"/> Attendance data</h2>
        <p>See who showed up, when they arrived or left, and what still needs review.</p></div>
      <span className="att-badge">Private leadership view</span>
    </div>
    <WeeklyShiftHours data={data} team openMeeting={openMeeting}/>
    <section className="att-panel" aria-label="Attendance data filters">
      <div className="att-data-filters">
        <label>From (Mountain)<input type="date" value={period.from} onChange={e => update({ from: e.target.value })}/></label>
        <label>Through (Mountain)<input type="date" value={period.to} onChange={e => update({ to: e.target.value })}/></label>
        <label>Meeting type<select aria-label="Meeting type" value={period.meetingType} onChange={e => update({ meetingType: e.target.value })}>
          <option value="all">Team meetings (excludes outreach)</option>
          {types.map(type => <option value={type} key={type}>{meetingTypeLabel(type)}</option>)}
        </select></label>
      </div>
      <div className="att-data-toggle" style={{ marginTop: 12, marginBottom: 0 }} role="group" aria-label="Quick date ranges">
        {datePresets.map(days => {
          const from = shiftDay(today, 1 - days);
          return <button key={days} className="att-secondary" aria-pressed={period.from === from && period.to === today}
            onClick={() => update({ from, to: today })}>Last {days} days</button>;
        })}
        <button className="att-secondary" aria-pressed={!period.from && !period.to} onClick={() => update({ from: "", to: "" })}>All dates</button>
      </div>
      <p className="att-muted">Charts and tables use these filters. Dates are based on the meeting start time in Mountain Time.</p>
    </section>
    {rangeInvalid ? <p className="att-attention" role="alert">The start date must be on or before the end date.</p> : <>
      {section !== "comparison" && <dl className="att-data-metrics" aria-label="Attendance totals">
        {metrics(overall, out.finalized).slice(0, 4).map(m => <div className="att-panel" key={m.label}>
          <dt>{m.label}</dt><dd>{m.value}</dd><small>{m.note}</small>
        </div>)}
      </dl>}
      {section !== "comparison" && (out.unfinished > 0 || overall.incomplete > 0 || overall.missingCheckout > 0) &&
        <section className="att-panel att-data-quality" aria-label="Data quality">
          <h3>Records to check</h3>
          <p>{out.unfinished} ended meetings not finalized · {overall.incomplete} incomplete participant records · {overall.missingCheckout} missing checkouts</p>
          <button className="att-secondary" onClick={() => { setSection("meetings"); setNeedsReview(true); setMeetingQuery(""); setMeetingId(""); setLimit(20); }}>See meeting records</button>
        </section>}
      <section className="att-panel" aria-label="Attendance breakdown">
        <div className="att-data-toggle" role="group" aria-label="Breakdown">
          {sections.map(([id, name]) => <button className={section !== id ? "att-secondary" : ""} key={id}
            aria-pressed={section === id} onClick={() => { setSection(id); setLimit(20); }}>{name}</button>)}
        </div>
        {section === "meetings" && <>
          <div className="att-data-meeting-controls">
            <label>Find a meeting
              <input type="search" value={meetingQuery} onChange={e => { setMeetingQuery(e.target.value); setMeetingId(""); setLimit(20); }}
                placeholder="Name or date"/>
            </label>
            <label>Meeting
              <select value={activeMeeting?.meeting.id ?? ""} aria-label="Select a meeting" onChange={e => setMeetingId(e.target.value)}>
                <option value="">Compare matching meetings ({meetingMatches.length})</option>
                {meetingMatches.map(({ meeting }) => <option key={meeting.id} value={meeting.id}>
                  {stamp.format(new Date(meeting.starts_at))} MT · {meeting.title}
                </option>)}
              </select>
            </label>
          </div>
          <div className="att-data-toggle">
            <button className="att-secondary" aria-pressed={needsReview} onClick={() => { setNeedsReview(v => !v); setMeetingId(""); setLimit(20); }}>
              Only meetings needing review
            </button>
            {activeMeeting && <button className="att-secondary" onClick={() => setMeetingId("")}>Compare all matches</button>}
          </div>
          {activeMeeting && <section className="att-data-meeting-card" aria-label="Selected meeting summary">
            <div className="att-data-meeting-heading">
              <div><h3 ref={meetingHeading} tabIndex={-1} aria-live="polite">{activeMeeting.meeting.title}</h3>
                <p className="att-muted">{stamp.format(new Date(activeMeeting.meeting.starts_at))} MT · {finalized(activeMeeting.meeting.status, activeMeeting.meeting.ends_at, now)}</p>
              </div>
              <button className="att-secondary" onClick={() => openMeeting(activeMeeting.meeting.id)}>Open meeting record</button>
            </div>
            <div className="att-data-meeting-rate"><strong>{percent(activeMeeting.totals)}</strong> required attendance</div>
            <OutcomeBar totals={activeMeeting.totals}/>
            <dl className="att-data-meeting-stats">
              {[
                ["Excused", activeMeeting.totals.excused], ["Optional visits", activeMeeting.totals.optionalVisits],
                ["Recorded time", duration(activeMeeting.totals.minutes)], ["Pending requests", activeMeeting.totals.requests],
                ["Missing checkouts", activeMeeting.totals.missingCheckout], ["Incomplete records", activeMeeting.totals.incomplete],
                ["Late (15+ min after opening)", openingState === "loaded" && meetingTiming?.comparable ? meetingTiming.late : "—"],
                ["Early (before scheduled end)", meetingTiming?.checkouts ? meetingTiming.early : "—"],
                ["Notices", activeMeeting.totals.activeNotices],
              ].map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}
            </dl>
            <div className="att-data-toggle att-data-meeting-nav">
              <button className="att-secondary" disabled={activeIndex <= 0} onClick={() => setMeetingId(meetingMatches[activeIndex - 1].meeting.id)}>Newer meeting</button>
              <button className="att-secondary" disabled={activeIndex >= meetingMatches.length - 1} onClick={() => setMeetingId(meetingMatches[activeIndex + 1].meeting.id)}>Older meeting</button>
            </div>
          </section>}
        </>}
        {section === "members" && <label className="att-data-search">Find a member
          <input type="search" value={query} onChange={e => { setQuery(e.target.value); setLimit(20); }} placeholder="Search by name"/>
        </label>}
        {section === "comparison" ? <KickoffComparison data={data} now={now} meetingType={period.meetingType === "all" ? "other" : period.meetingType}
          meetingLabel={period.meetingType === "all" ? "Team Hub meeting type: Other (includes build and competition)" : meetingTypeLabel(period.meetingType)} openings={openingRows ?? undefined}/> :
          !count ? <p className="att-empty">{section === "members" && query ? "No matching members." : section === "meetings" ? "No matching meetings. Try a different search or date range." : "No records match these filters."}</p> :
          section === "weeks" ? <>
            <div className="att-data-chart-grid" key={`${period.from}/${period.to}/${period.meetingType}`}>
              <WeeklyChart weeks={out.weekly} period={period}/>
              <TimingChart timing={timing} openingState={openingState} retry={() => { setOpeningResult(undefined); setOpeningAttempt(v => v + 1); }}/>
            </div>
            <details className="att-data-method" open={showWeeklyTable} onToggle={e => setShowWeeklyTable(e.currentTarget.open)}>
              <summary>Weekly data table</summary>
              {showWeeklyTable && <Table title="Weekly attendance trend" headers={["Week of", ...breakdownHeaders]}>
                {out.weekly.slice(0, limit).map(({ week, totals }) => <tr key={week}>
                  <th scope="row">{formatDay(week)}</th><RowTotals t={totals}/>
                </tr>)}
              </Table>}
              {showWeeklyTable && count > limit && <button className="att-secondary" onClick={() => setLimit(n => n + 20)}>Show 20 more of {count - limit}</button>}
            </details>
          </> : section === "meetings" ? !activeMeeting && <>
            <div className="att-data-toggle">
              <button className="att-secondary" aria-pressed={showMeetingColumns} onClick={() => setShowMeetingColumns(v => !v)}>Show detailed columns</button>
            </div>
            <Table title="Attendance by meeting" headers={["Meeting", "State", ...(showMeetingColumns
              ? breakdownHeaders : ["Required rate", "Attended / counted", "Excused", "Optional visits"])]}>
            {meetingMatches.slice(0, limit).map(({ meeting, totals }) => <tr key={meeting.id}>
              <th scope="row"><button className="att-secondary" onClick={() => { focusMeeting.current = true; setMeetingId(meeting.id); }}>{meeting.title}</button>
                <small>{stamp.format(new Date(meeting.starts_at))} MT</small></th>
              <td>{finalized(meeting.status, meeting.ends_at, now)}</td>{showMeetingColumns ? <RowTotals t={totals}/> :
                <><td>{percent(totals)}</td><td>{totals.attended}/{totals.attended + totals.absent}</td><td>{totals.excused}</td><td>{totals.optionalVisits}</td></>}
            </tr>)}
            </Table></> : <Table title="Attendance by member" headers={["Member", ...breakdownHeaders]}>
            {members.slice(0, limit).map(m => <tr key={m.memberId}><th scope="row">
              <button className="att-secondary" aria-expanded={selected?.memberId === m.memberId}
                onClick={() => setSelectedId(selectedId === m.memberId ? "" : m.memberId)}>{m.name}</button>
            </th><RowTotals t={m.totals}/></tr>)}
          </Table>}
        {section !== "weeks" && section !== "comparison" && (section !== "meetings" || !activeMeeting) && count > limit && <button className="att-secondary" onClick={() => setLimit(n => n + 20)}>Show 20 more of {count - limit}</button>}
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
      {section !== "comparison" && <details className="att-panel att-data-method">
        <summary>More attendance totals</summary>
        <dl className="att-data-metrics" aria-label="Additional attendance totals">
          {metrics(overall, out.finalized).slice(4).map(m => <div key={m.label}>
            <dt>{m.label}</dt><dd>{m.value}</dd><small>{m.note}</small>
          </div>)}
        </dl>
      </details>}
      <details className="att-panel att-data-method"><summary>How these numbers are counted</summary>
        <p>The attendance rate counts recorded present, late, or early departures against recorded absences on finalized, individually required meeting rosters. Excused, optional, pending, and incomplete records stay out of that rate. A required slot with missing data is not an absence.</p>
        <p>Recorded time is the difference between actual check-in and checkout at finalized meetings, including optional visits. It does not estimate missing time or measure compliance with a weekly commitment. The detailed tables’ “Marked late” and “Marked left early” columns follow saved statuses. The timing chart uses recorded timestamps instead: 15 minutes or more after the first logged opening, or checkout before the scheduled end. Missing timestamps are not guessed.</p>
        <p>Notices show unrescinded and rescinded totals tied to the selected meetings, not the current policy-year balance. For policy follow-ups, use <a href="#attendance/strikes">Attendance Notices</a>.</p>
      </details>
    </>}
  </div>;
}
