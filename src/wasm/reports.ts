import { initSync, excel_report, sqlite_report, JsonLogGroups } from './tools.js';
import binary from './tools_bg.wasm?url&inline';
import { embeddedWasm } from './bytes';
import type { FileReport } from '../analysis/file-analysis';
import type { Opt } from '../analysis/tabular';

initSync({ module: embeddedWasm(binary) });

export function excelReport(bytes: ArrayBuffer, sheet: string): FileReport {
  return JSON.parse(excel_report(new Uint8Array(bytes), sheet));
}

export function sqliteReport(bytes: ArrayBuffer, o: Opt): FileReport {
  const offset = Math.max(0, Number.parseInt(o.offset || '0', 10) || 0);
  const limit = Math.min(5000, Math.max(1, Number.parseInt(o.limit || '500', 10) || 500));
  return JSON.parse(sqlite_report(new Uint8Array(bytes), o.sheet || '', o.query || '', Math.min(offset, 0xffffffff), limit));
}

export function jsonLogText(text: string): string | undefined {
  const groups = new JsonLogGroups();
  if (groups.append(text)) return groups.finish();
  groups.free();
}

export async function jsonLogFile(file: Blob): Promise<string | undefined> {
  const groups = new JsonLogGroups();
  const reader = file.stream().getReader();
  const decoder = new TextDecoder();
  let pending = '';
  let finished = false;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      pending += decoder.decode(value, { stream: !done });
      const end = done ? pending.length : pending.lastIndexOf('\n') + 1;
      if (end && !groups.append(pending.slice(0, end))) return;
      pending = pending.slice(end);
      if (done) {
        finished = true;
        return groups.finish();
      }
    }
  } finally {
    if (!finished) {
      groups.free();
      await reader.cancel();
    }
    reader.releaseLock();
  }
}
