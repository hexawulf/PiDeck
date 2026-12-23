// A crontab schedule in words (4.1). Works on the times a schedule stands for, not on
// how it is written, so "0,15,30,45 * * * *" and "*/15 * * * *" read the same.
// What it can't read (a macro it doesn't know, "~", a sixth field) is null: show it as it is.
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const names = (list: readonly string[], first: number) => new Map(list.map((n, i) => [n.slice(0, 3).toLowerCase(), i + first]));
const FIELDS = [
  { min: 0, max: 59 }, { min: 0, max: 23 }, { min: 1, max: 31 },
  { min: 1, max: 12, names: names(MONTHS, 1) }, { min: 0, max: 7, names: names(DAYS, 0) },
] as const;
const MACROS: Record<string, string> = {
  "@hourly": "0 * * * *", "@daily": "0 0 * * *", "@midnight": "0 0 * * *", "@weekly": "0 0 * * 0", "@monthly": "0 0 1 * *", "@yearly": "0 0 1 1 *", "@annually": "0 0 1 1 *",
};

type Schedule = {
  minutes: number[]; hours: number[]; days: number[]; months: number[]; weekdays: number[];
  /** Cron runs when the day of the month OR the weekday fits, but only if neither field starts with "*". */
  eitherDay: boolean;
};

function readField(text: string, { min, max, names: known }: { min: number; max: number; names?: ReadonlyMap<string, number> }): number[] | null {
  const number = (s: string) => (/^\d{1,2}$/.test(s) ? Number(s) : (known?.get(s.toLowerCase()) ?? NaN));
  const out = new Set<number>();
  for (const part of text.split(",")) {
    const m = /^(\*|[a-z\d]+(?:-[a-z\d]+)?)(?:\/(\d{1,2}))?$/i.exec(part);
    if (!m) return null;
    const [from, to = m[2] === undefined ? from : ""] = m[1] === "*" ? [String(min), String(max)] : m[1].split("-");
    const [a, b, step] = [number(from), number(to), Number(m[2] ?? 1)]; // "5/10" is not the same in every cron: b is NaN
    if (!(a >= min && b <= max && a <= b && step >= 1)) return null;
    for (let v = a; v <= b; v += step) out.add(v);
  }
  return [...out].sort((x, y) => x - y);
}

export function parseCron(schedule: string): Schedule | null {
  const parts = (MACROS[schedule.trim().toLowerCase()] ?? schedule.trim()).split(/\s+/);
  if (parts.length !== 5) return null;
  const f = parts.map((p, i) => readField(p, FIELDS[i]));
  if (f.some((v) => v === null)) return null;
  const [minutes, hours, days, months, dow] = f as number[][];
  return {
    minutes, hours, days, months, weekdays: [...new Set(dow.map((d) => d % 7))].sort((a, b) => a - b),
    eitherDay: !parts[2].startsWith("*") && !parts[4].startsWith("*"),
  };
}

const list = (items: readonly (string | number)[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);
const two = (n: number) => String(n).padStart(2, "0");
const plural = (n: number, unit: string) => (n === 1 ? unit : `${n} ${unit}s`);
/** The step between values that are all the same distance apart, from three values on. */
function stepOf(v: readonly number[]): number | null {
  return v.length >= 3 && v.every((x, i) => i === 0 || x - v[i - 1] === v[1] - v[0]) ? v[1] - v[0] : null;
}
/** Goes on in the next hour or day without a jump. */
const wraps = (v: readonly number[], step: number, size: number) => size % step === 0 && v[v.length - 1] + step - size === v[0];

/** "at …" for a few fixed times a day, else "every …". */
function timeText(m: readonly number[], h: readonly number[]): string {
  const [allHours, first, last] = [h.length === 24, h[0], h[h.length - 1]];
  const [m0, m1] = [m[0], m[m.length - 1]];
  const mStep = m.length === 2 && m1 - m0 === 30 ? 30 : stepOf(m); // minute 0 and 30: every 30 minutes
  const hStep = stepOf(h);
  const inHours = `in the ${h.length === 1 ? "hour" : "hours"} ${list(h)}`;
  if (m.length === 1) {
    const atMinute = m0 === 0 ? "" : ` at minute ${m0}`;
    if (allHours) return `every hour${atMinute}`;
    if (hStep !== null && first === 0 && wraps(h, hStep, 24)) return `every ${plural(hStep, "hour")}${atMinute}`;
    if (hStep !== null && h.length > 3) return `every ${plural(hStep, "hour")} from ${two(first)}:${two(m0)} to ${two(last)}:${two(m0)}`;
    return `at ${list(h.map((x) => `${two(x)}:${two(m0)}`))}`;
  }
  if (mStep !== null) {
    const every = `every ${plural(mStep, "minute")}`;
    const smooth = wraps(m, mStep, 60);
    if (allHours) return smooth ? (m0 === 0 || mStep === 1 ? every : `${every} from minute ${m0}`) : `every hour, ${every} from minute ${m0} to ${m1}`;
    if (h.length === 1 || (smooth && (hStep === 1 || (h.length === 2 && last === first + 1)))) return `${every} from ${two(first)}:${two(m0)} to ${two(last)}:${two(m1)}`;
    return smooth && m0 === 0 ? `${every} ${inHours}` : `${every} from minute ${m0} to ${m1} ${inHours}`;
  }
  if (allHours) return `every hour at minutes ${list(m)}`;
  if (m.length * h.length <= 4) return `at ${list(h.flatMap((x) => m.map((y) => `${two(x)}:${two(y)}`)))}`;
  return `every hour at minutes ${list(m)}, ${inHours}`.replace("every hour at", "at");
}

function weekdayText(days: readonly number[]): string {
  const week = days.map((d) => (d + 6) % 7).sort((a, b) => a - b); // Monday first
  const name = (d: number) => DAYS[(d + 1) % 7];
  return stepOf(week) === 1 ? `${name(week[0])} to ${name(week[week.length - 1])}` : `every ${list(week.map(name))}`;
}
const monthText = (months: readonly number[]) => (stepOf(months) === 1 ? `${MONTHS[months[0] - 1]} to ${MONTHS[months[months.length - 1] - 1]}` : list(months.map((x) => MONTHS[x - 1])));

function dayText(s: Schedule): string {
  const [allDays, allMonths, allWeek] = [s.days.length === 31, s.months.length === 12, s.weekdays.length === 7];
  const ofMonth = allMonths ? "every month" : monthText(s.months);
  const step = stepOf(s.days);
  const [firstDay, lastDay] = [s.days[0], s.days[s.days.length - 1]];
  const days = s.days.length === 1 && s.months.length === 1
    ? `on ${s.days[0]} ${ofMonth}`
    : step !== null && s.days.length > 3
      ? step === 1 ? `on days ${firstDay} to ${lastDay} of ${ofMonth}` : `on every ${step}${step === 2 ? "nd" : step === 3 ? "rd" : "th"} day from ${firstDay} to ${lastDay} of ${ofMonth}`
      : `on day${s.days.length === 1 ? "" : "s"} ${list(s.days)} of ${ofMonth}`;
  const inMonths = allMonths ? "" : stepOf(s.months) === 1 ? ` from ${ofMonth}` : ` in ${ofMonth}`;
  if (s.eitherDay && !(allDays || allWeek)) return `${days}, and ${weekdayText(s.weekdays)}${inMonths}`;
  if (s.eitherDay || (allDays && allWeek)) return allMonths ? "" : `every day${inMonths}`;
  if (allDays) return `${weekdayText(s.weekdays)}${inMonths}`;
  return allWeek ? days : `${days}, only ${weekdayText(s.weekdays).replace(/^every /, "on ")}`;
}

/** "Every day at 02:00", "Every 15 minutes, Monday to Friday"; null = not understood. */
export function cronText(schedule: string): string | null {
  if (schedule.trim().toLowerCase() === "@reboot") return "When the system starts";
  const s = parseCron(schedule);
  if (!s) return null;
  const time = timeText(s.minutes, s.hours);
  const day = dayText(s);
  const text = time.startsWith("at ") ? `${day || "every day"}${day.includes(", ") ? "," : ""} ${time}` : day ? `${time}, ${day}` : time;
  return text.charAt(0).toUpperCase() + text.slice(1);
}
