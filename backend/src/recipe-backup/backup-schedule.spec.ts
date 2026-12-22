import { isBackupDue } from './backup-schedule';
import { validate } from 'class-validator';
import { UpdateBackupDto } from './recipe-backup.dto';

describe('backup schedules in Jakarta', () => {
  it('defaults existing settings to daily midnight WIB', () => {
    expect(isBackupDue({}, new Date('2026-12-22T17:00:00Z'))).toBe(true);
    expect(isBackupDue({}, new Date('2026-12-22T16:59:00Z'))).toBe(false);
  });
  it('matches the selected daily time', () => {
    expect(
      isBackupDue({ time: '09:30' }, new Date('2026-12-22T02:30:00Z')),
    ).toBe(true);
    expect(
      isBackupDue({ time: '09:30' }, new Date('2026-12-22T02:31:00Z')),
    ).toBe(false);
  });
  it('matches the weekly day in WIB across a UTC date boundary', () => {
    const schedule = { frequency: 'weekly' as const, dayOfWeek: 1 };
    expect(isBackupDue(schedule, new Date('2026-12-20T17:00:00Z'))).toBe(true);
    expect(isBackupDue(schedule, new Date('2026-12-21T17:00:00Z'))).toBe(false);
  });
  it('clamps monthly dates to the last day, including leap years', () => {
    const schedule = { frequency: 'monthly' as const, dayOfMonth: 31 };
    expect(isBackupDue(schedule, new Date('2027-02-27T17:00:00Z'))).toBe(true);
    expect(isBackupDue(schedule, new Date('2028-02-28T17:00:00Z'))).toBe(true);
    expect(isBackupDue(schedule, new Date('2028-02-27T17:00:00Z'))).toBe(false);
    expect(isBackupDue(schedule, new Date('2026-04-29T17:00:00Z'))).toBe(true);
    expect(isBackupDue(schedule, new Date('2026-12-30T17:00:00Z'))).toBe(true);
  });
  it('rejects invalid frequency, time and calendar fields', async () => {
    const dto = Object.assign(new UpdateBackupDto(), {
      enabled: false,
      email: '',
      siteMode: 'all',
      sites: [],
      frequency: 'hourly',
      time: '24:00',
      dayOfWeek: 7,
      dayOfMonth: 0,
    });
    const errors = await validate(dto);
    expect(errors.map((error) => error.property)).toEqual(
      expect.arrayContaining(['frequency', 'time', 'dayOfWeek', 'dayOfMonth']),
    );
  });
});
