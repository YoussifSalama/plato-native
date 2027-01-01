import { inviteStart, timeInText, zoneOf } from './interview-time';

const got = new Date('2027-01-02T08:00:00Z'); // a Saturday
const iso = (d: Date | null) => d?.toISOString() ?? null;
const ics = (start: string, method = 'REQUEST') =>
  `BEGIN:VCALENDAR\r\nMETHOD:${method}\r\nBEGIN:VTIMEZONE\r\nDTSTART:16010101T000000\r\nEND:VTIMEZONE\r\nBEGIN:VEVENT\r\n${start}\r\nEND:VEVENT\r\nEND:VCALENDAR`;

describe('interview time', () => {
  it.each([
    ['UTC', 'DTSTART:20270105T130000Z', '2027-01-05T13:00:00.000Z'],
    [
      'a zone',
      'DTSTART;TZID=Asia/Dubai:20270105T150000',
      '2027-01-05T11:00:00.000Z',
    ],
    [
      "Outlook's zone name",
      'DTSTART;TZID=Egypt Standard Time:20270705T150000',
      '2027-07-05T12:00:00.000Z', // summer time
    ],
    ['no zone', 'DTSTART:20270105T150000', '2027-01-05T13:00:00.000Z'],
    ['a whole day', 'DTSTART;VALUE=DATE:20270105', null],
    ['an unknown zone', 'DTSTART;TZID=Nowhere:20270105T150000', null],
  ])('reads an invite with %s', (_, line, want) => {
    expect(iso(inviteStart(ics(line), 'Africa/Cairo'))).toBe(want);
  });

  it('a cancelled invite has no time', () => {
    expect(
      inviteStart(ics('DTSTART:20270105T130000Z', 'CANCEL'), 'Africa/Cairo'),
    ).toBeNull();
  });

  it.each([
    [
      'Your interview is on Tuesday, 5 January 2027 at 3:00 PM - 3:30 PM.',
      'Africa/Cairo',
      '2027-01-05T13:00:00.000Z',
    ],
    [
      'Interview: January 6, 2027, 11:30 AM',
      'Asia/Riyadh',
      '2027-01-06T08:30:00.000Z',
    ],
    [
      'We will call you tomorrow at 10am',
      'Asia/Dubai',
      '2027-01-03T06:00:00.000Z',
    ],
    [
      'See you 5 January 2027 at 15:00 GMT',
      'Asia/Dubai',
      '2027-01-05T15:00:00.000Z',
    ],
    // unclear: the seeker sets it
    ['Are you free on Monday?', 'Africa/Cairo', null],
    ['05/01/2027 at 3:00 PM', 'Africa/Cairo', null],
    [
      'Pick one: 5 January 2027 at 3 PM or 6 January 2027 at 4 PM',
      'Africa/Cairo',
      null,
    ],
    ['You applied on 1 January 2027 at 3:00 PM', 'Africa/Cairo', null],
  ])('reads "%s"', (text, zone, want) => {
    expect(iso(timeInText(text, got, zone))).toBe(want);
  });

  it("uses the job's country", () => {
    expect(zoneOf(['SA'])).toBe('Asia/Riyadh');
    expect(zoneOf(['US'])).toBe('Africa/Cairo');
  });
});
