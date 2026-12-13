import { useEffect, useState, type FormEvent } from "react";
import { CalendarDays } from "lucide-react";
import { rpc, type Meeting } from "./service";

type Status = "confirmed" | "tentative" | "unavailable";
type Parent = { id: string; name: string; availability: Exclude<Status, "unavailable"> };
type Coverage = { mentors: { name: string; mine: boolean; availability: Status }[]; parents: Parent[] };
const label: Record<Status, string> = { confirmed: "Confirmed", tentative: "Tentative", unavailable: "Unavailable" };
const dateFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Denver", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
});

export function AdultCoverage({ meetings }: { meetings: Meeting[] }) {
  const upcoming = meetings.filter(m => Date.parse(m.ends_at) > Date.now() && !["closed","finalized"].includes(m.status))
    .sort((a,b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));
  const [selected, setSelected] = useState("");
  const meeting = upcoming.find(m => m.id === selected) ?? upcoming[0];
  return <section aria-labelledby="adult-coverage-title">
    <div className="att-toolbar att-view-heading"><div>
      <h2 id="adult-coverage-title"><CalendarDays size={20} aria-hidden="true"/> Adult coverage</h2>
      <p className="att-muted">See who is available for each meeting. Only mentors can see this schedule. It does not affect student attendance.</p>
      <p className="att-muted">Availability does not confirm supervision or school clearance. Log time worked under <a href="#attendance/volunteer-hours">Volunteer hours</a>.</p>
    </div></div>
    {meeting ? <>
      <div className="att-panel"><label htmlFor="coverage-meeting">Meeting</label><select id="coverage-meeting" value={meeting.id} onChange={e => setSelected(e.target.value)}>
        {upcoming.map(m => <option key={m.id} value={m.id}>{dateFormat.format(new Date(m.starts_at))} MT · {m.title}</option>)}
      </select></div>
      <CoverageMeeting key={meeting.id} id={meeting.id}/>
    </> : <p className="att-muted">No upcoming meetings. Add a meeting to the Attendance calendar first.</p>}
  </section>;
}

function CoverageMeeting({ id }: { id: string }) {
  const [data, setData] = useState<Coverage | null>(null);
  const [own, setOwn] = useState<Status | "">("");
  const [editing, setEditing] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [parentStatus, setParentStatus] = useState<Parent["availability"]>("tentative");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");
  const [result, setResult] = useState("");
  function show(value: Coverage) {
    setData(value);
    setOwn(value.mentors.find(m => m.mine)?.availability ?? "");
  }
  const load = async () => await rpc("team_attendance_adult_coverage", { meeting: id }) as Coverage;
  useEffect(() => {
    let ignore = false;
    setLoading(true);
    setError("");
    void load().then(value => { if (!ignore) show(value); },
      () => { if (!ignore) setError("Couldn't load adult coverage. Try again."); })
      .finally(() => { if (!ignore) setLoading(false); });
    return () => { ignore = true; };
  }, [id, attempt]);
  async function save(action: string, payload: Record<string, unknown>, message: string, reset = false) {
    if (busy) return;
    setBusy(true); setError(""); setResult("");
    try {
      await rpc(action, { meeting: id, ...payload });
      if (reset) resetParent();
      setResult(message);
      try { show(await load()); }
      catch { setData(null); setError("Saved, but the schedule couldn't refresh. Try again."); }
    } catch (error) {
      const code = (error as {code?: string})?.code;
      setError(code === "23505" ? "That volunteer is already listed for this meeting."
        : code === "22023" ? "This meeting is no longer open for coverage changes."
        : "Couldn't save the change. Try again.");
    } finally { setBusy(false); }
  }
  function resetParent() { setEditing(null); setName(""); setParentStatus("tentative"); }
  function submitParent(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) { setError("Enter the volunteer’s name."); return; }
    void save("team_attendance_set_parent_coverage", { entry: editing, volunteer: name.trim(), new_availability: parentStatus },
      editing ? "Volunteer updated." : "Volunteer added.", true);
  }
  return <>
    {error && <p role="alert" className="att-error">{error}</p>}
    {result && <p role="status" className="att-success">{result}</p>}
    {loading ? <p role="status">Loading adult coverage…</p> : !data
      ? <button type="button" onClick={() => setAttempt(n => n + 1)}>Retry loading coverage</button> : <>
      <article className="att-panel">
        <h3>Mentor coverage</h3>
        <p>{data.mentors.filter(m => m.availability === "confirmed").length} with confirmed availability</p>
        {data.mentors.length > 0 && <ul>{data.mentors.map((m,i) => <li key={i}>{m.name}{m.mine ? " (you)" : ""} · {label[m.availability]}</li>)}</ul>}
        <form className="att-form" onSubmit={e => {
          e.preventDefault();
          void save("team_attendance_set_mentor_coverage", { new_availability: own || null }, "Your availability was saved.");
        }}>
          <label>My availability<select value={own} disabled={busy} onChange={e => setOwn(e.target.value as Status | "")}>
            <option value="">Not set</option>
            {(Object.keys(label) as Status[]).map(s => <option value={s} key={s}>{label[s]}</option>)}
          </select></label>
          <button disabled={busy || own === (data.mentors.find(m => m.mine)?.availability ?? "")}>Save my availability</button>
        </form>
      </article>
      <article className="att-panel">
        <h3>Parent volunteers</h3>
        <p className="att-muted">Add a parent after coordinating with them. Use their name only. The Hub won’t send them a message.</p>
        <p>{data.parents.filter(p => p.availability === "confirmed").length} with confirmed availability</p>
        {data.parents.length > 0 && <ul>{data.parents.map(p => <li key={p.id}>{p.name} · {label[p.availability]}{" "}
          <button type="button" className="att-secondary" disabled={busy}
            aria-label={`Edit ${p.name}`} onClick={() => { setEditing(p.id); setName(p.name); setParentStatus(p.availability); }}>Edit</button>
        </li>)}</ul>}
        <form className="att-form" onSubmit={submitParent}>
          {editing && <p>Editing volunteer</p>}
          <label>Volunteer name<input required maxLength={80} value={name} disabled={busy}
            onChange={e => setName(e.target.value)} /></label>
          <label>Volunteer status<select value={parentStatus} disabled={busy}
            onChange={e => setParentStatus(e.target.value as Parent["availability"])}>
            <option value="tentative">Tentative</option><option value="confirmed">Confirmed</option>
          </select></label>
          <button disabled={busy || !name.trim()}>{editing ? "Save volunteer" : "Add volunteer"}</button>
          {editing && <>
            <button type="button" className="att-secondary" disabled={busy} onClick={resetParent}>Cancel editing</button>
            <button type="button" className="att-secondary" disabled={busy} onClick={() =>
              void save("team_attendance_set_parent_coverage", { entry: editing, volunteer: null, new_availability: null }, "Volunteer removed.", true)
            }>Remove volunteer</button>
          </>}
        </form>
      </article>
    </>}
  </>;
}
