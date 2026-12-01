import { constants, deflateSync, inflateSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

type RawWebsock = {
  attach(channel: unknown): void;
  _recvMessage(event: { data: ArrayBuffer }): void;
  rQlen(): number;
  rQshift8(): number;
};

let Websock: new () => RawWebsock;
let ClipboardRFB: typeof import('./vnc-rfb').default;
const previousWindow = globalThis.window;
const previousDocument = globalThis.document;
const previousMutationObserver = globalThis.MutationObserver;

beforeAll(async () => {
  if (typeof globalThis.window === 'undefined') {
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: { location: { href: 'http://127.0.0.1/' }, isSecureContext: true, addEventListener() {}, removeEventListener() {} },
    });
  }
  if (typeof globalThis.document === 'undefined') {
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: {
        documentElement: { style: {} },
        createElement: () => ({ style: {}, getContext: () => null }),
        addEventListener() {},
        removeEventListener() {},
      },
    });
  }
  if (typeof globalThis.MutationObserver === 'undefined') {
    Object.defineProperty(globalThis, 'MutationObserver', {
      configurable: true,
      value: class { observe() {} disconnect() {} },
    });
  }
  const websockPath = '../node_modules/@novnc/novnc/core/websock.js';
  ({ default: Websock } = await import(/* @vite-ignore */ websockPath) as { default: new () => RawWebsock });
  ({ default: ClipboardRFB } = await import('./vnc-rfb'));
});

afterAll(() => {
  if (previousWindow === undefined) Reflect.deleteProperty(globalThis, 'window');
  else Object.defineProperty(globalThis, 'window', { configurable: true, value: previousWindow });
  if (previousDocument === undefined) Reflect.deleteProperty(globalThis, 'document');
  else Object.defineProperty(globalThis, 'document', { configurable: true, value: previousDocument });
  if (previousMutationObserver === undefined) Reflect.deleteProperty(globalThis, 'MutationObserver');
  else Object.defineProperty(globalThis, 'MutationObserver', { configurable: true, value: previousMutationObserver });
});

function makeHarness() {
  const sent: Uint8Array[] = [];
  const events: Array<{ type: string; detail: unknown }> = [];
  const fails: string[] = [];
  const sock = new Websock();
  sock.attach({
    readyState: 'open',
    binaryType: 'arraybuffer',
    protocol: '',
    onopen() {},
    onmessage() {},
    onclose() {},
    onerror() {},
    close() {},
    send(bytes: Uint8Array) { sent.push(bytes.slice()); },
  });
  const rfb = Object.create(ClipboardRFB.prototype);
  rfb._sock = sock;
  rfb._viewOnly = false;
  rfb._rfbConnectionState = 'connected';
  rfb.dispatchEvent = (event: CustomEvent) => { events.push({ type: event.type, detail: event.detail }); return true; };
  rfb._fail = (details: string) => { fails.push(details); return false; };

  function pushServerMessage(bytes: Uint8Array) {
    sock._recvMessage({ data: bytes.slice().buffer });
    while (sock.rQlen() > 0) {
      if (rfb._discardClipboardBytes) {
        if (!rfb._drainClipboard()) break;
        continue;
      }
      const msgType = sock.rQshift8();
      if (msgType !== 3) throw new Error('Unexpected test message type ' + msgType);
      if (!rfb._handleServerCutText()) break;
    }
  }
  return { rfb, sock, sent, events, fails, pushServerMessage };
}

function classicCut(payload: Uint8Array) {
  const frame = new Uint8Array(8 + payload.length);
  frame[0] = 3;
  new DataView(frame.buffer).setUint32(4, payload.length);
  frame.set(payload, 8);
  return frame;
}

function extendedCut(flags: number, body = new Uint8Array()) {
  const frame = new Uint8Array(12 + body.length);
  frame[0] = 3;
  const view = new DataView(frame.buffer);
  view.setInt32(4, -4 - body.length);
  view.setUint32(8, flags);
  frame.set(body, 12);
  return frame;
}

describe('ClipboardRFB protocol hardening', () => {
  it('decodes UTF-8 Chinese and falls back to ISO-8859-1 for classic ServerCutText', () => {
    const { events, fails, pushServerMessage } = makeHarness();
    pushServerMessage(classicCut(new TextEncoder().encode('你好，VNC\r\n第二行')));
    pushServerMessage(classicCut(new Uint8Array([0xe9, 0xf1])));
    expect(fails).toEqual([]);
    expect(events).toEqual([
      { type: 'clipboard', detail: { text: '你好，VNC\n第二行' } },
      { type: 'clipboard', detail: { text: 'éñ' } },
    ]);
  });

  it('negotiates only mutually supported extended clipboard formats and ignores unsupported NOTIFY', () => {
    const { sent, events, fails, pushServerMessage } = makeHarness();
    // Server advertises TEXT only (bit 0) with 64 KiB unsolicited limit.
    const sizes = new Uint8Array(4);
    new DataView(sizes.buffer).setUint32(0, 65536);
    pushServerMessage(extendedCut(0x1f000001, sizes));
    expect(fails).toEqual([]);
    expect(events).toEqual([]);
    expect(sent).toHaveLength(1);
    const capsFlags = new DataView(sent[0].buffer, sent[0].byteOffset, sent[0].byteLength).getUint32(8);
    expect(capsFlags).toBe(0x1f000001);
    expect(sent[0].byteLength).toBe(16);

    // Server sends NOTIFY for DIB only; client must not request DIB since server did not advertise it.
    sent.length = 0;
    pushServerMessage(extendedCut((1 << 27) | 8));
    expect(sent).toEqual([]);

    // Server sends NOTIFY for TEXT | DIB; client requests TEXT only.
    pushServerMessage(extendedCut((1 << 27) | 9));
    expect(sent).toHaveLength(1);
    expect(new DataView(sent[0].buffer, sent[0].byteOffset, sent[0].byteLength).getUint32(8)).toBe((1 << 25) | 1);
  });

  it('pastes to a LibVNCServer 0.9.14 push-only peer and accepts its reverse notification', () => {
    const { rfb, sent, pushServerMessage } = makeHarness();
    // Actual server CAPS: text, 1 MiB, Request/Peek/Provide, no Notify.
    pushServerMessage(extendedCut(0x17000001, Uint8Array.of(0, 16, 0, 0)));
    const caps = Buffer.from(sent.shift()!);
    expect(caps.readUInt32BE(8)).toBe(0x1f000001);
    rfb.clipboardPasteFrom('剪贴板🙂\n第二行');
    const frame = Buffer.from(sent.shift()!);
    expect(frame[0]).toBe(6);
    expect(frame.readInt32BE(4)).toBe(8 - frame.length);
    expect(frame.readUInt32BE(8)).toBe(0x10000001);
    const compressed = frame.subarray(12);
    // 0.9.14 closes the socket on Z_STREAM_END. A normal round-trip test
    // accepts finished streams and would miss the actual disconnect.
    expect(() => inflateSync(compressed)).toThrow();
    const block = inflateSync(compressed, { finishFlush: constants.Z_SYNC_FLUSH });
    expect(block.readUInt32BE(0)).toBe(block.length - 4);
    expect(block.subarray(4).toString()).toBe('剪贴板🙂\r\n第二行\0');
    expect(() => rfb.clipboardPasteFrom('x'.repeat(1024 * 1024))).toThrow(/上限/);
    expect(sent).toHaveLength(0);
    pushServerMessage(extendedCut(0x08000001));
    expect(Buffer.from(sent.shift()!).readUInt32BE(8)).toBe(0x02000001);
  });

  it('retains a text offer until a pull-based peer asks for it', () => {
    const { rfb, sent, pushServerMessage } = makeHarness();
    pushServerMessage(extendedCut(0x1f000001, new Uint8Array(4)));
    sent.length = 0;
    rfb.clipboardPasteFrom('下拉读取');
    expect(sent).toHaveLength(1);
    expect(Buffer.from(sent.shift()!).readUInt32BE(8)).toBe(0x08000001);
    pushServerMessage(extendedCut(0x02000001));
    const frame = Buffer.from(sent.shift()!);
    expect(inflateSync(frame.subarray(12), { finishFlush: constants.Z_SYNC_FLUSH }).subarray(4).toString()).toBe('下拉读取\0');
  });

  it('accepts CAPS without PROVIDE and extracts TEXT from multi-format PROVIDE without disconnecting', () => {
    const { events, fails, pushServerMessage } = makeHarness();
    pushServerMessage(extendedCut(0x0f000001));
    expect(fails).toEqual([]);
    expect(events).toEqual([]);

    const textBytes = new TextEncoder().encode('远端复制内容\0');
    const block = new Uint8Array(4 + textBytes.length);
    new DataView(block.buffer).setUint32(0, textBytes.length);
    block.set(textBytes, 4);
    const compressed = new Uint8Array(deflateSync(block));
    pushServerMessage(extendedCut((1 << 28) | 0x09, compressed));
    expect(fails).toEqual([]);
    expect(events).toEqual([{ type: 'clipboard', detail: { text: '远端复制内容' } }]);
  });

  it('drains oversized extended clipboard frames safely below Websock 40 MiB limit without failing', () => {
    const { events, fails, pushServerMessage } = makeHarness();
    const oversized = 33 * 1024 * 1024;
    const header = new Uint8Array(8);
    header[0] = 3;
    new DataView(header.buffer).setInt32(4, -oversized);
    pushServerMessage(header);
    const chunk = new Uint8Array(1024 * 1024);
    for (let i = 0; i < 33; i++) pushServerMessage(chunk);
    // Subsequent valid clipboard message must still parse cleanly.
    pushServerMessage(classicCut(new TextEncoder().encode('still alive')));
    expect(fails).toEqual([]);
    expect(events[0].type).toBe('clipboarderror');
    expect(events[1]).toEqual({ type: 'clipboard', detail: { text: 'still alive' } });
  });

  it('flushes deferred Windows AltGr ControlLeft and releases macOS Meta keys before clipboard chords', () => {
    const { rfb } = makeHarness();
    const calls: Array<[number, string, boolean]> = [];
    let altGrFlushed = false;
    rfb._keyboard = {
      _keyDownList: { MetaLeft: 0xffe9 } as Record<string, number>,
      _interruptAltGrSequence() {
        altGrFlushed = true;
        this._keyDownList.ControlLeft = 0xffe3;
      },
      _sendKeyEvent(keysym: number, code: string, down: boolean) {
        calls.push([keysym, code, down]);
        if (!down) delete this._keyDownList[code];
      },
    };
    expect(rfb.isRemoteKeyDown('ControlLeft')).toBe(false);
    rfb.prepareClipboardChord(true);
    expect(altGrFlushed).toBe(true);
    expect(rfb.isRemoteKeyDown('ControlLeft')).toBe(true);
    expect(rfb.isRemoteKeyDown('MetaLeft')).toBe(false);
    expect(calls).toEqual([[0xffe9, 'MetaLeft', false]]);
  });
});
