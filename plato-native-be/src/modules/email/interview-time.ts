import * as chrono from 'chrono-node';

// When the interview is: from the calendar invite inside the email when there is one, else from the words, by rules
// only (private mail is never sent to an AI model). Anything unclear gives null and the seeker sets the time.

const ZONES: Record<string, string> = {
  EG: 'Africa/Cairo',
  SA: 'Asia/Riyadh',
  AE: 'Asia/Dubai',
};
export const zoneOf = (countries: string[] | null | undefined) =>
  ZONES[countries?.find((c) => ZONES[c]) ?? 'EG'];

// The names Outlook writes in an invite.
const WINDOWS: Record<string, string> = {
  'egypt standard time': 'Africa/Cairo',
  'arab standard time': 'Asia/Riyadh',
  'arabian standard time': 'Asia/Dubai',
  'gmt standard time': 'Europe/London',
  'w. europe standard time': 'Europe/Berlin',
  'romance standard time': 'Europe/Paris',
  'india standard time': 'Asia/Kolkata',
  'eastern standard time': 'America/New_York',
  'central standard time': 'America/Chicago',
  'pacific standard time': 'America/Los_Angeles',
  utc: 'UTC',
};

/** Minutes ahead of UTC in a zone at a moment; null for a zone nobody knows. */
function offsetAt(zone: string, at: Date): number | null {
  try {
    const p = Object.fromEntries(
      new Intl.DateTimeFormat('en-US', {
        timeZone: zone,
        hourCycle: 'h23',
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        hour: 'numeric',
        minute: 'numeric',
      })
        .formatToParts(at)
        .map((x) => [x.type, Number(x.value)]),
    );
    const local = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
    return Math.round((local - at.getTime()) / 60_000);
  } catch {
    return null;
  }
}

/** A wall-clock time in a zone, as a moment. */
function inZone(wallUtcMs: number, zone: string): Date | null {
  const first = offsetAt(zone, new Date(wallUtcMs));
  if (first === null) return null;
  // once more at the answer: the offset can change that very day
  const o = offsetAt(zone, new Date(wallUtcMs - first * 60_000)) ?? first;
  return new Date(wallUtcMs - o * 60_000);
}

/** The start in a text/calendar part. */
export function inviteStart(ics: string, zone: string): Date | null {
  if (/^METHOD:\s*(CANCEL|REPLY)/im.test(ics)) return null;
  const event = ics
    .replace(/\r?\n[ \t]/g, '') // folded lines
    .match(/BEGIN:VEVENT([\s\S]*?)END:VEVENT/i)?.[1];
  const m = event?.match(
    /^DTSTART([^:\r\n]*):(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)?(Z)?/im,
  );
  if (!m) return null; // none, or a whole day
  const [, params, y, mo, d, h, mi, , z] = m;
  const wall = Date.UTC(+y, +mo - 1, +d, +h, +mi);
  if (z) return new Date(wall);
  const named = /TZID=(?:"([^"]+)"|([^;:]+))/i.exec(params);
  const tz = (named?.[1] ?? named?.[2])?.trim();
  if (!tz) return inZone(wall, zone);
  return inZone(wall, WINDOWS[tz.toLowerCase()] ?? tz);
}

const AHEAD_MS = 120 * 86_400_000;
// "05/01/2027" is January in Cairo and May in New York.
const ambiguous = (s: string) => {
  const m = /\b(\d{1,2})[/.-](\d{1,2})[/.-]\d{2,4}\b/.exec(s);
  return !!m && +m[1] <= 12 && +m[2] <= 12 && m[1] !== m[2];
};

/** The one future day and hour the email names; null when it names none, or offers several. */
export function timeInText(
  text: string,
  receivedAt: Date,
  zone: string,
): Date | null {
  const found = new Set<number>();
  for (const r of chrono.en.GB.parse(text.slice(0, 20_000), {
    instant: receivedAt,
    timezone: offsetAt(zone, receivedAt) ?? 0,
  })) {
    const s = r.start;
    const day = s.isCertain('day') || s.isCertain('weekday');
    const near = /\b(today|tomorrow)\b/i.test(r.text);
    if (!s.isCertain('hour') || !(day || near) || ambiguous(r.text)) continue;
    const at = s.isCertain('timezoneOffset')
      ? s.date()
      : inZone(
          Date.UTC(
            s.get('year')!,
            s.get('month')! - 1,
            s.get('day')!,
            s.get('hour')!,
            s.get('minute') ?? 0,
          ),
          zone,
        );
    if (!at) continue;
    const ahead = at.getTime() - receivedAt.getTime();
    if (ahead > 0 && ahead < AHEAD_MS) found.add(at.getTime());
  }
  return found.size === 1 ? new Date([...found][0]) : null;
}
