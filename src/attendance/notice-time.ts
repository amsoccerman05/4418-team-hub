const mountain = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Denver", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit",
});

export function noticeTimeInput(value: number | string) {
  const date = new Date(value);
  if (!Number.isFinite(+date)) return "";
  const at = Object.fromEntries(mountain.formatToParts(date).map(({type,value}) => [type,value]));
  return `${at.year}-${at.month}-${at.day}T${at.hour}:${at.minute}`;
}

export function defaultNoticeTime(start: string, end: string, kind: "late" | "early", saved?: string | null, now=Date.now()) {
  if (saved) return noticeTimeInput(saved);
  const from = Math.max(Date.parse(start), now), to = Date.parse(end);
  if (!(to > from)) return "";
  const buffer = Math.min(15 * 60_000,(to-from)/2);
  return noticeTimeInput(kind === "late" ? from+buffer : to-buffer);
}

export function resolveNoticeTime(input: string, start: string, end: string, saved?: string | null, now=Date.now()) {
  const wall = Date.parse(input+"Z"), from = Date.parse(start), to = Date.parse(end);
  const allowed = (v: number) => v > from && v < to && v >= now;
  if (saved && noticeTimeInput(saved) === input && allowed(Date.parse(saved))) return saved;
  // Denver alternates between UTC−6 and UTC−7. Only accept offsets that
  // round-trip to the input, and only times inside this particular meeting.
  const options = [6,7].map(h => wall+h*3_600_000)
    .filter(t => allowed(t) && noticeTimeInput(t) === input);
  if (options.length !== 1) throw new Error(options.length
    ? "That time occurs twice in Mountain Time. Choose an unambiguous time during the meeting."
    : "Choose a future time during this meeting, in Mountain Time.");
  return new Date(options[0]).toISOString();
}
