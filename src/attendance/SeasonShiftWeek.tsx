import { useMemo, useState } from "react";
import { minutesLabel, type Commitment } from "./shift-schedule-model";
import { seasonPlan, type SeasonSession } from "./season-shift-plan";

const date = new Intl.DateTimeFormat("en-US", {timeZone:"America/Denver", weekday:"short", month:"short", day:"numeric"});
const time = new Intl.DateTimeFormat("en-US", {timeZone:"America/Denver", hour:"numeric",minute:"2-digit"});

export function SeasonShiftWeek({ week, sessions, commitment, onPlan, busy }: {
  week: string; sessions: SeasonSession[]; commitment: Commitment; onPlan: (ids: string[]) => void; busy: boolean;
}) {
  const [chosen, setChosen] = useState<Set<string>>(() => new Set());
  const plan = useMemo(() => seasonPlan(week, sessions, chosen, commitment), [week, sessions, chosen, commitment]);
  const offered = seasonPlan(week, sessions, new Set(sessions.map(m=>m.id)), commitment);
  const shortWeek = !offered.saturdayScheduled || offered.missing > 0;
  return <fieldset className="att-shift-card att-season-shift-week">
    <legend>Your meetings this week</legend>
    <p className="att-muted">Saturday is included for both levels when there’s a scheduled meeting. Pick the other meetings you’ll attend.</p>
    {!plan.meetings.length ? <p>No build- or competition-season meetings are available for this week.</p> :
      <ul className="att-season-shift-list">
        {plan.meetings.map(m => <li key={m.id}>
          <label className="att-shift-check"><input type="checkbox" checked={m.saturday || chosen.has(m.id)}
            disabled={m.saturday} onChange={e => {
              const next = new Set(chosen);
              if (e.target.checked) next.add(m.id); else next.delete(m.id);
              setChosen(next);
            }}/>
            <span className="att-season-shift-session"><strong>{m.title}</strong>
              <small>{date.format(m.start)} · {time.format(m.start)} to {time.format(m.end)} MT</small>
            </span>
            {m.saturday && <span className="att-badge">Saturday included</span>}
          </label>
        </li>)}
      </ul>}
    <p className="att-season-shift-total" role="status"><strong>{minutesLabel(plan.minutes)} of {minutesLabel(plan.target)}</strong> planned
      {plan.missing > 0 ? ` · ${minutesLabel(plan.missing)} below your target` : " · Target met"}</p>
    {shortWeek && plan.meetings.length > 0 && <p className="att-muted">This week needs leadership review because there’s no Saturday meeting or not enough scheduled hours.</p>}
    <button type="button" disabled={busy || !plan.selected.length || (!shortWeek && plan.missing > 0)}
      onClick={() => onPlan(plan.selected.map(m => m.id))}>Submit selected meetings for review</button>
  </fieldset>;
}
