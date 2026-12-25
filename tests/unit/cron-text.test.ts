// The cron schedule in words (4.1). The third column of the table, the next four run
// times from 2026-12-24 08:03, was worked out by another program (croniter 6), with
// cron's own rule for "*" in the day fields; it checks what the words are made from.
import { describe, expect, it } from "vitest";
import { cronText, parseCron } from "@/lib/cron-text";

const TABLE: [schedule: string, text: string, next: string][] = [
  ["* * * * *", "Every minute", "2026-12-24T08:04 2026-12-24T08:05 2026-12-24T08:06 2026-12-24T08:07"],
  ["*/5 * * * *", "Every 5 minutes", "2026-12-24T08:05 2026-12-24T08:10 2026-12-24T08:15 2026-12-24T08:20"],
  ["*/15 * * * *", "Every 15 minutes", "2026-12-24T08:15 2026-12-24T08:30 2026-12-24T08:45 2026-12-24T09:00"],
  ["0,15,30,45 * * * *", "Every 15 minutes", "2026-12-24T08:15 2026-12-24T08:30 2026-12-24T08:45 2026-12-24T09:00"],
  ["*/30 * * * *", "Every 30 minutes", "2026-12-24T08:30 2026-12-24T09:00 2026-12-24T09:30 2026-12-24T10:00"],
  ["0,30 * * * *", "Every 30 minutes", "2026-12-24T08:30 2026-12-24T09:00 2026-12-24T09:30 2026-12-24T10:00"],
  ["5-59/15 * * * *", "Every 15 minutes from minute 5", "2026-12-24T08:05 2026-12-24T08:20 2026-12-24T08:35 2026-12-24T08:50"],
  ["2-59/3 * * * *", "Every 3 minutes from minute 2", "2026-12-24T08:05 2026-12-24T08:08 2026-12-24T08:11 2026-12-24T08:14"],
  ["*/7 * * * *", "Every hour, every 7 minutes from minute 0 to 56", "2026-12-24T08:07 2026-12-24T08:14 2026-12-24T08:21 2026-12-24T08:28"],
  ["0-10 * * * *", "Every hour, every minute from minute 0 to 10", "2026-12-24T08:04 2026-12-24T08:05 2026-12-24T08:06 2026-12-24T08:07"],
  ["17 * * * *", "Every hour at minute 17", "2026-12-24T08:17 2026-12-24T09:17 2026-12-24T10:17 2026-12-24T11:17"],
  ["0 * * * *", "Every hour", "2026-12-24T09:00 2026-12-24T10:00 2026-12-24T11:00 2026-12-24T12:00"],
  ["5,20 * * * *", "Every hour at minutes 5 and 20", "2026-12-24T08:05 2026-12-24T08:20 2026-12-24T09:05 2026-12-24T09:20"],
  ["1,2,9 * * * *", "Every hour at minutes 1, 2 and 9", "2026-12-24T08:09 2026-12-24T09:01 2026-12-24T09:02 2026-12-24T09:09"],
  ["0 2 * * *", "Every day at 02:00", "2026-12-25T02:00 2026-12-26T02:00 2026-12-27T02:00 2026-12-28T02:00"],
  ["30 2,14 * * *", "Every day at 02:30 and 14:30", "2026-12-24T14:30 2026-12-25T02:30 2026-12-25T14:30 2026-12-26T02:30"],
  ["0 6,12,18 * * *", "Every day at 06:00, 12:00 and 18:00", "2026-12-24T12:00 2026-12-24T18:00 2026-12-25T06:00 2026-12-25T12:00"],
  ["0 */6 * * *", "Every 6 hours", "2026-12-24T12:00 2026-12-24T18:00 2026-12-25T00:00 2026-12-25T06:00"],
  ["30 */6 * * *", "Every 6 hours at minute 30", "2026-12-24T12:30 2026-12-24T18:30 2026-12-25T00:30 2026-12-25T06:30"],
  ["0 */5 * * *", "Every 5 hours from 00:00 to 20:00", "2026-12-24T10:00 2026-12-24T15:00 2026-12-24T20:00 2026-12-25T00:00"],
  ["0 9-17 * * *", "Every hour from 09:00 to 17:00", "2026-12-24T09:00 2026-12-24T10:00 2026-12-24T11:00 2026-12-24T12:00"],
  ["30 9-17 * * 1-5", "Every hour from 09:30 to 17:30, Monday to Friday", "2026-12-24T09:30 2026-12-24T10:30 2026-12-24T11:30 2026-12-24T12:30"],
  ["*/15 9-17 * * 1-5", "Every 15 minutes from 09:00 to 17:45, Monday to Friday", "2026-12-24T09:00 2026-12-24T09:15 2026-12-24T09:30 2026-12-24T09:45"],
  ["*/10 2 * * *", "Every 10 minutes from 02:00 to 02:50", "2026-12-25T02:00 2026-12-25T02:10 2026-12-25T02:20 2026-12-25T02:30"],
  ["* 2 * * *", "Every minute from 02:00 to 02:59", "2026-12-25T02:00 2026-12-25T02:01 2026-12-25T02:02 2026-12-25T02:03"],
  ["0 8-20/2 * * *", "Every 2 hours from 08:00 to 20:00", "2026-12-24T10:00 2026-12-24T12:00 2026-12-24T14:00 2026-12-24T16:00"],
  ["5,40 1,5,9 * * *", "Every day at minutes 5 and 40, in the hours 1, 5 and 9", "2026-12-24T09:05 2026-12-24T09:40 2026-12-25T01:05 2026-12-25T01:40"],
  ["*/20 1,5,9 * * *", "Every 20 minutes in the hours 1, 5 and 9", "2026-12-24T09:00 2026-12-24T09:20 2026-12-24T09:40 2026-12-25T01:00"],
  ["0,30 9-17 * * *", "Every 30 minutes from 09:00 to 17:30", "2026-12-24T09:00 2026-12-24T09:30 2026-12-24T10:00 2026-12-24T10:30"],
  ["*/15 22,23 * * *", "Every 15 minutes from 22:00 to 23:45", "2026-12-24T22:00 2026-12-24T22:15 2026-12-24T22:30 2026-12-24T22:45"],
  ["0 9 * * 1", "Every Monday at 09:00", "2026-12-28T09:00 2027-01-04T09:00 2027-01-11T09:00 2027-01-18T09:00"],
  ["0 9 * * MON-FRI", "Monday to Friday at 09:00", "2026-12-24T09:00 2026-12-25T09:00 2026-12-28T09:00 2026-12-29T09:00"],
  ["0 9 * * 0,6", "Every Saturday and Sunday at 09:00", "2026-12-26T09:00 2026-12-27T09:00 2027-01-02T09:00 2027-01-03T09:00"],
  ["0 9 * * 6,7", "Every Saturday and Sunday at 09:00", "2026-12-26T09:00 2026-12-27T09:00 2027-01-02T09:00 2027-01-03T09:00"],
  ["0 9 * * 1,4", "Every Monday and Thursday at 09:00", "2026-12-24T09:00 2026-12-28T09:00 2026-12-31T09:00 2027-01-04T09:00"],
  ["0 2 * * 0", "Every Sunday at 02:00", "2026-12-27T02:00 2027-01-03T02:00 2027-01-10T02:00 2027-01-17T02:00"],
  ["0 2 * * 7", "Every Sunday at 02:00", "2026-12-27T02:00 2027-01-03T02:00 2027-01-10T02:00 2027-01-17T02:00"],
  ["15 10 * * tue-thu", "Tuesday to Thursday at 10:15", "2026-12-24T10:15 2026-12-29T10:15 2026-12-30T10:15 2026-12-31T10:15"],
  ["0 9 * * 1-5/2", "Every Monday, Wednesday and Friday, at 09:00", "2026-12-25T09:00 2026-12-28T09:00 2026-12-30T09:00 2027-01-01T09:00"],
  ["0 0 1 * *", "On day 1 of every month at 00:00", "2027-01-01T00:00 2027-02-01T00:00 2027-03-01T00:00 2027-04-01T00:00"],
  ["0 0 1,15 * *", "On days 1 and 15 of every month at 00:00", "2027-01-01T00:00 2027-01-15T00:00 2027-02-01T00:00 2027-02-15T00:00"],
  ["0 0 */2 * *", "On every 2nd day from 1 to 31 of every month at 00:00", "2026-12-25T00:00 2026-12-27T00:00 2026-12-29T00:00 2026-12-31T00:00"],
  ["0 1 1-31/3 * *", "On every 3rd day from 1 to 31 of every month at 01:00", "2026-12-25T01:00 2026-12-28T01:00 2026-12-31T01:00 2027-01-01T01:00"],
  ["0 3 1-7 * *", "On days 1 to 7 of every month at 03:00", "2027-01-01T03:00 2027-01-02T03:00 2027-01-03T03:00 2027-01-04T03:00"],
  ["10 4 28-31 * *", "On days 28 to 31 of every month at 04:10", "2026-12-28T04:10 2026-12-29T04:10 2026-12-30T04:10 2026-12-31T04:10"],
  ["0 0 1 1 *", "On 1 January at 00:00", "2027-01-01T00:00 2028-01-01T00:00 2029-01-01T00:00 2030-01-01T00:00"],
  ["0 0 1 */3 *", "On day 1 of January, April, July and October, at 00:00", "2027-01-01T00:00 2027-04-01T00:00 2027-07-01T00:00 2027-10-01T00:00"],
  ["0 4 * 6-8 *", "Every day from June to August at 04:00", "2027-06-01T04:00 2027-06-02T04:00 2027-06-03T04:00 2027-06-04T04:00"],
  ["0 4 * jan,jul mon", "Every Monday in January and July at 04:00", "2027-01-04T04:00 2027-01-11T04:00 2027-01-18T04:00 2027-01-25T04:00"],
  ["0 0 13 * 5", "On day 13 of every month, and every Friday, at 00:00", "2026-12-25T00:00 2027-01-01T00:00 2027-01-08T00:00 2027-01-13T00:00"],
  ["0 0 */2 * 1", "On every 2nd day from 1 to 31 of every month, only on Monday, at 00:00", "2027-01-11T00:00 2027-01-25T00:00 2027-02-01T00:00 2027-02-15T00:00"],
  ["0 0 1-31 * 1", "Every day at 00:00", "2026-12-25T00:00 2026-12-26T00:00 2026-12-27T00:00 2026-12-28T00:00"],
  ["0 12 29 2 *", "On 29 February at 12:00", "2028-02-29T12:00 2032-02-29T12:00 2036-02-29T12:00 2040-02-29T12:00"],
  ["@hourly", "Every hour", "2026-12-24T09:00 2026-12-24T10:00 2026-12-24T11:00 2026-12-24T12:00"],
  ["@daily", "Every day at 00:00", "2026-12-25T00:00 2026-12-26T00:00 2026-12-27T00:00 2026-12-28T00:00"],
  ["@midnight", "Every day at 00:00", "2026-12-25T00:00 2026-12-26T00:00 2026-12-27T00:00 2026-12-28T00:00"],
  ["@weekly", "Every Sunday at 00:00", "2026-12-27T00:00 2027-01-03T00:00 2027-01-10T00:00 2027-01-17T00:00"],
  ["@monthly", "On day 1 of every month at 00:00", "2027-01-01T00:00 2027-02-01T00:00 2027-03-01T00:00 2027-04-01T00:00"],
  ["@yearly", "On 1 January at 00:00", "2027-01-01T00:00 2028-01-01T00:00 2029-01-01T00:00 2030-01-01T00:00"],
  ["@annually", "On 1 January at 00:00", "2027-01-01T00:00 2028-01-01T00:00 2029-01-01T00:00 2030-01-01T00:00"],
];

/** The next run times, by trying every day, hour and minute that parseCron names. */
function nextRuns(schedule: string, from: Date, count: number): string {
  const s = parseCron(schedule)!;
  const out: string[] = [];
  for (let day = Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()); out.length < count; day += 86_400_000) {
    const d = new Date(day);
    const [ofMonth, ofWeek] = [s.days.includes(d.getUTCDate()), s.weekdays.includes(d.getUTCDay())];
    if (!s.months.includes(d.getUTCMonth() + 1) || !(s.eitherDay ? ofMonth || ofWeek : ofMonth && ofWeek)) continue;
    for (const h of s.hours) for (const m of s.minutes) {
      const at = new Date(day + h * 3_600_000 + m * 60_000);
      if (at > from && out.length < count) out.push(at.toISOString().slice(0, 16));
    }
  }
  return out.join(" ");
}

describe("cron schedules in words", () => {
  it("has a table of at least 40", () => expect(TABLE.length).toBeGreaterThanOrEqual(40));
  it.each(TABLE)("%s = %s", (schedule, text, next) => {
    expect(cronText(schedule)).toBe(text);
    expect(nextRuns(schedule, new Date("2026-12-24T08:03:00Z"), 4)).toBe(next);
  });
  it("different times never get the same words", () => {
    const fields = [["*", "*/15", "0", "30", "5,20", "5-59/15", "0-10", "1,2,9"], ["*", "2", "*/6", "*/5", "9-17", "1,5,9", "22,23", "2,14"], ["*", "1", "1-7", "*/2", "13", "1,15"], ["*", "1", "6-8", "1,7"], ["*", "1", "1-5", "0,6", "1-5/2"]];
    const seen = new Map<string, string>();
    const all = fields.reduce<string[]>((acc, f) => acc.flatMap((a) => f.map((x) => `${a} ${x}`.trim())), [""]);
    for (const schedule of all) {
      const s = parseCron(schedule)!;
      // "day 1-31 or Monday" and "every day" are the same times
      const times = JSON.stringify([s.minutes, s.hours, s.months, s.days, s.weekdays, s.eitherDay && s.days.length < 31 && s.weekdays.length < 7]);
      const text = cronText(schedule)!;
      expect(seen.get(text) ?? times, `${schedule}: ${text}`).toBe(times);
      seen.set(text, times);
    }
    expect(seen.size).toBeGreaterThan(3000);
  });
  it.each(["", "* * * *", "* * * * * *", "60 * * * *", "0 24 * * *", "0 0 0 * *", "0 0 * 13 *", "0 0 * * 8", "5/10 * * * *", "*/0 * * * *", "0 5-3 * * *", "0 ~ * * *", "@every 5m", "@reboot-later", "0 0 * * funday", "1,,2 * * * *", "-5 * * * *", "0 0 L * *"])("does not guess: %j", (schedule) => {
    expect(cronText(schedule)).toBeNull();
  });
  it("@reboot has no time", () => expect(cronText("@reboot")).toBe("When the system starts"));
});
