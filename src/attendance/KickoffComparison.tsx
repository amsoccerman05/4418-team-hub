import { useMemo, useState } from "react";
import { kickoffStats, kickoffWindows, perHundred, type KickoffStats } from "./kickoff-comparison-model";
import type { Data } from "./service";
import type { MeetingOpening } from "./attendanceTiming";

const date = new Intl.DateTimeFormat("en-US",{timeZone:"UTC",dateStyle:"medium"});
const range = (from: string,to: string) => `${date.format(new Date(from+"T00:00:00Z"))} to ${date.format(new Date(to+"T00:00:00Z"))}`;
const rows = [
  ["Unexcused absences","Counted required meeting slots","absences"],
  ["Late arrivals","Check-ins with a known opening time","late"],
  ["Early departures","Valid checkouts","early"],
] as const;
function CompareCell({ sample }: { sample?: { n: number; d: number } }) {
  const value = perHundred(sample);
  if (!sample || value===null) return <td>Not enough data</td>;
  return <td><strong>{value} per 100</strong> <small>({sample.n}/{sample.d})</small>
    <div className="att-data-comparison-bar" aria-hidden="true"><span style={{width: value+"%"}}/></div>
  </td>;
}
function Quality({ title, stats }: { title: string; stats?: KickoffStats }) {
  return <div className="att-panel">
    <h4>{title}</h4>
    {stats ? <p>{stats.finalized} finalized meetings · {stats.excused} excused · {stats.incomplete} incomplete · {stats.notices} notice points, including rescinded
      {stats.comparable === undefined ? " · Opening times unavailable" : ` · Opening times for ${stats.comparable} of ${stats.checkIns} recorded check-ins`} · Valid checkouts for {stats.early.d} of {stats.checkIns} recorded check-ins</p> : <p>No completed days after kickoff yet.</p>}
  </div>;
}
export function KickoffComparison({ data, now, meetingType, meetingLabel, openings }: {
  data: Data; now: number; meetingType: string; meetingLabel: string; openings?: MeetingOpening[];
}) {
  const [weeks,setWeeks] = useState(3);
  const windows = kickoffWindows(now,weeks);
  const result = useMemo(() => ({
    prior: kickoffStats(data,windows.baseline,meetingType,now,openings),
    current: windows.current.to ? kickoffStats(data,{ ...windows.current, to: windows.current.to },meetingType,now,openings) : undefined,
  }),[data,now,meetingType,openings,windows.baseline.from,windows.baseline.to,windows.current.from,windows.current.to]);
  return <section className="att-data-comparison" aria-label="Kickoff comparison">
    <h3>Kickoff comparison</h3>
    <p className="att-muted">Compare the same number of days after kickoff in both seasons. This uses the meeting type above, not the Overview date filter.</p>
    <div className="att-data-comparison-controls">
      <label>Weeks after kickoff<select value={weeks} onChange={e=>setWeeks(Number(e.target.value))}>
        {[1,2,3,4,5,6].map(n=><option key={n} value={n}>{n} {n===1?"week":"weeks"}</option>)}
      </select></label>
      <p><strong>{meetingLabel}</strong><br/>{windows.days ? `Comparing ${windows.days} elapsed days in each season.` : "2027 results will appear as attendance is finalized."}</p>
    </div>
    <p className="att-muted"><strong>2026:</strong> {range(windows.baseline.from,windows.baseline.to)}
      {windows.current.to ? <> · <strong>2027:</strong> {range(windows.current.from,windows.current.to)}</> : <> · <strong>2027 kickoff:</strong> {date.format(new Date(windows.current.from+"T00:00:00Z"))}</>}</p>
    <div className="att-data-scroll" role="region" aria-label="Rates since kickoff" tabIndex={0}>
      <table aria-label="Rates since kickoff"><thead><tr><th scope="col">Metric</th><th scope="col">2026</th><th scope="col">2027</th><th scope="col">Change</th></tr></thead>
        <tbody>{rows.map(([name,base,key])=>{
          const before = perHundred(result.prior[key]), after = perHundred(result.current?.[key]);
          const change = before===null || after===null ? null : Math.round((after-before)*10)/10;
          return <tr key={key}><th scope="row">{name}<small>Per 100 {base.toLowerCase()}</small></th>
            <CompareCell sample={result.prior[key]}/><CompareCell sample={result.current?.[key]}/>
            <td>{change===null ? "—" : `${change>0?"+":""}${change} points`}</td></tr>;
        })}</tbody>
      </table>
    </div>
    <div className="att-data-comparison-quality">
      <Quality title="2026 coverage" stats={result.prior}/>
      <Quality title="2027 coverage" stats={result.current}/>
    </div>
    <p className="att-muted">Only finalized attendance is counted in the rates. Missing timestamps aren’t counted as on time. A change in rates doesn’t by itself establish what caused it.</p>
  </section>;
}
