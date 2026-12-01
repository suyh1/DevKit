import { initSync, checkClipboardText } from './clipboard.js';
import binary from './clipboard_bg.wasm?url&inline';
import { embeddedWasm } from './bytes';
import { desktopTextLimit, gatewayTextLimit, type ClipboardProtocol } from '../clipboard-formats';

initSync({ module: embeddedWasm(binary) });

export function checkText(text: string, protocol: ClipboardProtocol): string {
  // Each UTF-16 unit contributes at least one UTF-8 byte, even within a surrogate pair.
  // One unit beyond the largest accepted payload is sufficient to reproduce the first error.
  const byteLimit = protocol === 'desktop-vnc' ? desktopTextLimit : gatewayTextLimit;
  const units = new Uint16Array(Math.min(text.length, byteLimit + 1));
  for (let i = 0; i < units.length; i++) units[i] = text.charCodeAt(i);
  return checkClipboardText(units, protocol);
}
