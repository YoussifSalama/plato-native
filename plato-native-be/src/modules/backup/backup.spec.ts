import { backupDue, backupKeys } from './backup-rules';

const at = (s: string) => new Date(s);

describe('database backup', () => {
  it('runs once a night, and catches up when one was missed', () => {
    const night = at('2027-01-02T00:10:00Z');
    expect(backupDue(null, at('2027-01-02T15:00:00Z'))).toBe(true);
    expect(backupDue(at('2027-01-01T00:10:00Z'), night)).toBe(true);
    expect(backupDue(night, at('2027-01-02T03:40:00Z'))).toBe(false);
    expect(backupDue(night, at('2027-01-02T20:30:00Z'))).toBe(false);
    expect(backupDue(night, at('2027-01-03T07:00:00Z'))).toBe(true);
  });

  it('keeps one a day, and the first of the month for a year', () => {
    expect(backupKeys(at('2027-01-02T00:10:00Z'))).toEqual([
      'db-backups/day-02.gz',
    ]);
    expect(backupKeys(at('2027-02-01T00:10:00Z'))).toEqual([
      'db-backups/day-01.gz',
      'db-backups/month-02.gz',
    ]);
  });
});
