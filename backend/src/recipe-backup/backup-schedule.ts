export const defaultBackupSchedule = {
  frequency: 'daily' as 'daily' | 'weekly' | 'monthly',
  time: '00:00',
  dayOfWeek: 1,
  dayOfMonth: 1,
};

export function isBackupDue(
  schedule: Partial<typeof defaultBackupSchedule>,
  now: Date,
) {
  const settings = { ...defaultBackupSchedule, ...schedule };
  // Shift to Jakarta before reading the calendar fields with UTC accessors.
  const jakarta = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  const time = `${String(jakarta.getUTCHours()).padStart(2, '0')}:${String(jakarta.getUTCMinutes()).padStart(2, '0')}`;
  if (time !== settings.time) return false;
  if (settings.frequency === 'weekly')
    return jakarta.getUTCDay() === settings.dayOfWeek;
  if (settings.frequency === 'monthly') {
    const lastDay = new Date(
      Date.UTC(jakarta.getUTCFullYear(), jakarta.getUTCMonth() + 1, 0),
    ).getUTCDate();
    return jakarta.getUTCDate() === Math.min(settings.dayOfMonth, lastDay);
  }
  return true;
}
