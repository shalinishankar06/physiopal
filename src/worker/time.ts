/** Timezone helpers built on Intl so they work in Workers without Node APIs. */

export interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const partsFormatterCache = new Map<string, Intl.DateTimeFormat>();

function partsFormatter(tz: string): Intl.DateTimeFormat {
  let formatter = partsFormatterCache.get(tz);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    partsFormatterCache.set(tz, formatter);
  }
  return formatter;
}

export function zonedParts(date: Date, tz: string): ZonedParts {
  const parts = partsFormatter(tz).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour') % 24,
    minute: get('minute'),
    second: get('second'),
  };
}

export function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

export function dateKeyFromParts(parts: { year: number; month: number; day: number }): string {
  return `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}`;
}

export function localDateKey(date: Date, tz: string): string {
  return dateKeyFromParts(zonedParts(date, tz));
}

export function localTimeLabel(date: Date, tz: string): { hour: number; minute: number; label: string } {
  const p = zonedParts(date, tz);
  return { hour: p.hour, minute: p.minute, label: `${pad2(p.hour)}:${pad2(p.minute)}` };
}

export function weekdayFromDateKey(dateKey: string): number {
  return new Date(`${dateKey}T00:00:00Z`).getUTCDay();
}

export function addDaysToKey(dateKey: string, days: number): string {
  const d = new Date(`${dateKey}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Monday-based week start for a local date key. */
export function startOfWeekKey(dateKey: string): string {
  const weekday = weekdayFromDateKey(dateKey);
  const offset = weekday === 0 ? -6 : 1 - weekday;
  return addDaysToKey(dateKey, offset);
}

export function startOfMonthKey(dateKey: string): string {
  return `${dateKey.slice(0, 7)}-01`;
}

export function monthKey(dateKey: string): string {
  return dateKey.slice(0, 7);
}

export function monthLabel(month: string): string {
  return new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(`${month}-01T12:00:00Z`),
  );
}

export function shortDateLabel(dateKey: string): string {
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(
    new Date(`${dateKey}T12:00:00Z`),
  );
}

export function weekdayShortLabel(dateKey: string): string {
  return new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'UTC' }).format(
    new Date(`${dateKey}T12:00:00Z`),
  );
}

export function fullDateLabel(dateKey: string): string {
  return new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' }).format(
    new Date(`${dateKey}T12:00:00Z`),
  );
}

/** Difference in whole calendar days from a to b (b - a). */
export function daysBetweenKeys(a: string, b: string): number {
  const start = Date.parse(`${a}T00:00:00Z`);
  const end = Date.parse(`${b}T00:00:00Z`);
  return Math.round((end - start) / 86_400_000);
}

/** Convert a local wall-clock date and HH:MM in a timezone to the UTC instant. */
export function zonedDateTimeToUtc(dateKey: string, time: string, tz: string): Date {
  const [year, month, day] = dateKey.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  const target = Date.UTC(year, month - 1, day, hour, minute, 0);
  let guess = target;
  for (let i = 0; i < 4; i += 1) {
    const p = zonedParts(new Date(guess), tz);
    const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    const diff = target - asUtc;
    if (diff === 0) break;
    guess += diff;
  }
  return new Date(guess);
}

/** Next reminder occurrence strictly after `now`, or null when disabled/no days/no time. */
export function nextReminderAt(now: Date, time: string, days: number[], tz: string): Date | null {
  if (!days.length) return null;
  const todayKey = localDateKey(now, tz);
  for (let offset = 0; offset <= 8; offset += 1) {
    const key = addDaysToKey(todayKey, offset);
    if (!days.includes(weekdayFromDateKey(key))) continue;
    const candidate = zonedDateTimeToUtc(key, time, tz);
    if (candidate.getTime() > now.getTime()) return candidate;
  }
  return null;
}

/** Midnight UTC instant for a local date key (used only for day bucketing). */
export function localDateSortKey(date: Date, tz: string): string {
  return localDateKey(date, tz);
}
