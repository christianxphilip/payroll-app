// Manila uses UTC+8 year-round. Sum exact intervals before rounding to minutes.
export function workedToday(history, now) {
  const offset = 8 * 3600000;
  const midnight = Math.floor((now + offset) / 86400000) * 86400000 - offset;
  return history.reduce((total, { checkIn, checkOut }) => {
    const start = Math.max(midnight, Date.parse(checkIn));
    const end = checkOut ? Math.min(now, Date.parse(checkOut)) : now;
    return total + Math.max(0, end - start);
  }, 0);
}
