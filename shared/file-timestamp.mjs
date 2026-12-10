export function localFileTimestamp(date = new Date(), timeZone) {
  const options = {
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  };
  let formatter;
  if (typeof timeZone === 'string' && timeZone.length <= 100) {
    try { formatter = new Intl.DateTimeFormat('en-US', { ...options, timeZone }); }
    catch (error) { if (!(error instanceof RangeError)) throw error; }
  }
  formatter ??= new Intl.DateTimeFormat('en-US', options);
  const parts = Object.fromEntries(formatter.formatToParts(date).map(({ type, value }) => [type, value]));
  return `${parts.year.padStart(4, '0')}${parts.month}${parts.day}${parts.hour}${parts.minute}${parts.second}`;
}
