// Monthly bars are in local calendar order, including days without coffee.
// Use UTC only for weekday and month length so a time zone cannot move the 1st.
export function coffeeCalendar(start: string, bars: readonly { total: number }[]) {
  const month = new Date(start + 'T00:00:00Z');
  const offset = (month.getUTCDay() + 6) % 7;
  month.setUTCMonth(month.getUTCMonth() + 1, 0);
  const days = month.getUTCDate();
  return Array.from({ length: Math.ceil((offset + days) / 7) }, (_, week) =>
    Array.from({ length: 7 }, (_, weekday) => {
      const index = week * 7 + weekday - offset;
      if (index < 0 || index >= days) return null;
      const day = index + 1;
      const date = start.slice(0, 8) + String(day).padStart(2, '0');
      return { day, date, total: bars[index]?.total ?? 0 };
    }),
  );
}
