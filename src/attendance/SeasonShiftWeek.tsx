import { useMemo } from "react";
import { minutesLabel, weekdayGuidance, weekDays, type Commitment } from "./shift-schedule-model";
import { elapsedMinutes, meetingDay, minimumSeasonDays, seasonPlan, type SeasonSession } from "./season-shift-plan";

const date = new Intl.DateTimeFormat("en-US", {timeZone:"America/Denver", weekday:"short", month:"short", day:"numeric"});
const time = new Intl.DateTimeFormat("en-US", {timeZone:"America/Denver", hour:"numeric",minute:"2-digit"});

export function SeasonShiftWeek({ week, sessions, commitment, selectedDays, onDays, onPlan, busy }: {
  week: string; sessions: SeasonSession[]; commitment: Commitment; selectedDays: number[];
  onDays: (days: number[]) => void; onPlan: (ids: string[]) => void; busy: boolean;
}) {
  const chosenDays = useMemo(() => new Set(selectedDays), [selectedDays]);
  const chosen = useMemo(() => new Set(sessions.filter(m => chosenDays.has(meetingDay(m.starts_at))).map(m=>m.id)), [sessions, chosenDays]);
  const plan = useMemo(() => seasonPlan(week, sessions, chosen, commitment), [week, sessions, chosen, commitment]);
  const offered = seasonPlan(week, sessions, new Set(sessions.map(m=>m.id)), commitment);
  const shortWeek = !offered.saturdayScheduled || offered.missing > 0;
  const days = [...new Set(plan.meetings.map(m => meetingDay(m.start)))];
  const minimum = minimumSeasonDays(week, sessions, chosenDays, commitment);
  const canFill = minimum !== null && plan.missing > 0;
  return <fieldset className="att-shift-card att-season-shift-week">
    <legend>2. Choose your regular days</legend>
    <p className="att-muted">Tap the weekdays you can commit to for the season. Saturday is already included; Wednesday, Sunday and competition trips are separate.</p>
    <div className="att-season-shift-summary" data-target-met={plan.missing === 0}>
      <p className="att-season-shift-total" role="status"><strong>{minutesLabel(plan.minutes)} of {minutesLabel(plan.target)}</strong> planned
        {plan.missing > 0 ? ` · ${minutesLabel(plan.missing)} below your target` : " · Target met"}
        {plan.missing > 0 && <><br/>{weekdayGuidance(plan.needed)}</>}</p>
      <progress value={Math.min(plan.minutes, plan.target)} max={plan.target} aria-hidden="true"/>
      <div className="att-shift-actions att-shift-quick-actions">
        <button type="button" className="att-secondary" disabled={busy || !canFill} onClick={() => minimum && onDays([...new Set([...selectedDays, ...minimum])])}>Pick minimum days</button>
        <button type="button" className="att-secondary" disabled={busy || !plan.selected.some(m => !m.saturday)} onClick={() => onDays([])}>Clear weekdays</button>
      </div>
      {shortWeek && plan.meetings.length > 0 && <p className="att-muted">This week needs leadership review because there’s no Saturday meeting or not enough scheduled hours.</p>}
    </div>
    {!plan.meetings.length ? <p>No build- or competition-season meetings are available for this week.</p> :
      <ul className="att-season-shift-list att-shift-day-cards">
        {days.map(day => {
          const meetings = plan.meetings.filter(m => meetingDay(m.start) === day);
          const saturday = day === 6;
          return <li key={day}>
            <label className="att-shift-check"><input type="checkbox" checked={saturday || chosenDays.has(day)}
              disabled={busy || saturday} onChange={e => onDays(e.target.checked ? [...new Set([...selectedDays,day])] : selectedDays.filter(d=>d!==day))}/>
              <span className="att-season-shift-session"><strong>{weekDays[day-1]}</strong>
                <small>{date.format(meetings[0].start)} · {minutesLabel(elapsedMinutes(meetings))}</small>
                {meetings.map(m => <small key={m.id}>{m.title} · {time.format(m.start)} to {time.format(m.end)} MT</small>)}
              </span>
              {saturday && <span className="att-badge">Saturday included</span>}
            </label>
          </li>;
        })}
      </ul>}
    <div className="att-shift-submit-row">
      <button type="button" disabled={busy || !plan.selected.length || (!shortWeek && plan.missing > 0)}
        onClick={() => onPlan(plan.selected.map(m => m.id))}>Submit season schedule for review</button>
      <p className="att-muted">Your selection becomes your recurring schedule after approval.</p>
    </div>
  </fieldset>;
}
