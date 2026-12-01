import RFB from '@novnc/novnc';
export default class ClipboardRFB extends RFB {
  prepareClipboardChord(releaseMeta?: boolean): void;
  isRemoteKeyDown(code: string): boolean;
  clipboardPasteFrom(text: string, usable?: () => boolean): void;
  clipboardPasteDib(bytes: Uint8Array, usable?: () => boolean): void;
}
