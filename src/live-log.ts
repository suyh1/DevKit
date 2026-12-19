import type { LogCursor, LogRead } from './logs-api';

export function nextLogDelay(refreshSeconds: number, catchUp: boolean) {
  return catchUp ? (refreshSeconds > 2 ? 300 : 100) : refreshSeconds * 1000;
}

// Each host read already has a size cap and is shared with the other panes.
// Stop between chunks on slow links and publish one update per burst.
export async function readLogBurst(
  cursor: LogCursor | null,
  read: (cursor: LogCursor | null) => Promise<LogRead>,
  active: () => boolean,
  now = () => performance.now(),
) {
  const deadline = now() + 200;
  let item: LogRead | undefined;
  let bytes = 0;
  let catchUp = false;
  for (let count = 0; count < 4 && active(); count++) {
    let next: LogRead;
    try {
      next = await read(cursor);
    } catch (failure) {
      return { item, error: (failure as Error).message, catchUp: false };
    }
    if (next.error) return { item, error: next.error, catchUp: false };
    const end = next.cursor;
    const reset = next.reset || !!(cursor && end && (end.kind !== cursor.kind || end.identity !== cursor.identity));
    const advance = end && !reset ? end.offset - (cursor?.offset ?? 0) : 0;
    // A split character at EOF can report more without consuming any bytes.
    // Never spin on it, or replace the new generation with the old prefix.
    item = reset ? { ...next, reset: true } : {
      ...next, text: (item?.text ?? '') + (next.text ?? ''),
    };
    cursor = end ?? null;
    bytes += advance;
    catchUp = !!next.more && advance > 0;
    if (!catchUp || bytes >= 256 * 1024 || now() >= deadline) break;
  }
  return { item, catchUp };
}
