import RFB from '@novnc/novnc';
import Inflator from '../node_modules/@novnc/novnc/core/inflator.js';
import { bitmapLimit, desktopTextLimit } from './clipboard-formats';

const TEXT = 1, DIB = 8;
const CAPS = 1 << 24, REQUEST = 1 << 25, PEEK = 1 << 26, NOTIFY = 1 << 27, PROVIDE = 1 << 28;
const actions = [CAPS, REQUEST, PEEK, NOTIFY, PROVIDE];
// Keep buffered extended clipboard frames safely under noVNC Websock's 40 MiB receive queue cap.
const extendedWireLimit = 32 * 1024 * 1024;
const word = bytes => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0);

function decodeClassicCutText(bytes) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replaceAll('\r\n', '\n'); }
  catch {
    let text = '';
    for (let i = 0; i < bytes.length; i += 4096) text += String.fromCharCode(...bytes.subarray(i, i + 4096));
    return text.replaceAll('\r\n', '\n');
  }
}

async function providePacket(format, bytes) {
  const block = new Uint8Array(4 + bytes.length);
  new DataView(block.buffer).setUint32(0, bytes.length);
  block.set(bytes, 4);
  const stream = new Blob([block]).stream().pipeThrough(new CompressionStream('deflate'));
  const compressed = new Uint8Array(await new Response(stream).arrayBuffer());
  const packet = new Uint8Array(4 + compressed.length);
  new DataView(packet.buffer).setUint32(0, PROVIDE | format);
  packet.set(compressed, 4);
  return packet;
}

// noVNC handles the display and keyboard. An oversized clipboard frame can span
// several reads, so drain its declared payload before parsing the next RFB message.
export default class ClipboardRFB extends RFB {
  prepareClipboardChord(releaseMeta = false) {
    if (this._rfbConnectionState !== 'connected' || this._viewOnly || !this._keyboard) return;
    // Flush Windows AltGr delayed ControlLeft before sending Ctrl+C / Ctrl+V.
    this._keyboard._interruptAltGrSequence?.();
    if (releaseMeta && this._keyboard._keyDownList) {
      for (const code of ['MetaLeft', 'MetaRight']) {
        if (code in this._keyboard._keyDownList) {
          this._keyboard._sendKeyEvent(this._keyboard._keyDownList[code], code, false);
        }
      }
    }
  }

  isRemoteKeyDown(code) {
    return !!(this._keyboard?._keyDownList && code in this._keyboard._keyDownList);
  }

  _fail(details) {
    this.dispatchEvent(new CustomEvent('protocolerror', { detail: details }));
    return super._fail(details);
  }

  clipboardPasteFrom(text, usable) {
    if (this._clipboardServerCapabilitiesFormats[TEXT] && this._clipboardServerCapabilitiesActions[PROVIDE]) {
      const bytes = new TextEncoder().encode(text.replace(/\r\n|\r|\n/g, '\r\n') + '\0');
      return this._offer(TEXT, bytes, usable);
    }
    this._offerToken = null; this._offerPacket = null;
    if (/[^\u0000-\u00ff]/u.test(text)) throw new Error('此 VNC 服务仅支持 Latin-1 文本，无法粘贴这些字符。');
    super.clipboardPasteFrom(text);
  }

  clipboardPasteDib(bytes, usable) {
    if (!this._clipboardServerCapabilitiesFormats[DIB] || !this._clipboardServerCapabilitiesActions[PROVIDE]) throw new Error('目标 VNC 服务未启用 DIB 位图剪贴板。');
    return this._offer(DIB, bytes, usable);
  }

  async _offer(format, bytes, usable = () => true) {
    const token = this._offerToken = {};
    const maxUnsolicited = this._unsolicitedSize?.[format] || 0;
    const canNotify = !!this._clipboardServerCapabilitiesActions[NOTIFY];
    if (bytes.length > maxUnsolicited && !canNotify) throw new Error('目标不接受此大小的剪贴板数据。');
    const packet = await providePacket(format, bytes);
    if (token !== this._offerToken || this._viewOnly || this._rfbConnectionState !== 'connected' || !usable()) throw new Error('剪贴板操作已取消。');
    const unsolicited = maxUnsolicited > 0 && bytes.length <= maxUnsolicited && packet.length - 4 <= maxUnsolicited;
    if (!unsolicited && !canNotify) throw new Error('目标不接受此大小的剪贴板数据。');
    this._offerPacket = packet;
    this._offerFormat = format;
    if (unsolicited) RFB.messages.clientCutText(this._sock, packet, true);
    else RFB.messages.extendedClipboardNotify(this._sock, [format]);
  }

  _normalMsg() {
    if (this._discardClipboardBytes) return this._drainClipboard();
    return super._normalMsg();
  }

  _drainClipboard() {
    const count = Math.min(this._sock.rQlen(), this._discardClipboardBytes);
    this._sock.rQskipBytes(count);
    this._discardClipboardBytes -= count;
    return this._discardClipboardBytes === 0;
  }

  _clipboardError(message) {
    if (!this._viewOnly) this.dispatchEvent(new CustomEvent('clipboarderror', { detail: message }));
    return true;
  }

  _handleServerCutText() {
    const sock = this._sock;
    if (sock.rQwait('clipboard header', 7, 1)) return false;
    const length = word(sock.rQpeekBytes(7, false).subarray(3)) | 0;
    if (length > desktopTextLimit || (length < 0 && (length > -4 || -length > extendedWireLimit))) {
      sock.rQskipBytes(7);
      this._discardClipboardBytes = Math.abs(length);
      this._clipboardError(length > 0 ? '远端 VNC 文本超过 4 MiB。' :
        length > -4 ? '远端剪贴板消息不完整。' : '远端剪贴板数据超过传输上限。');
      return this._drainClipboard();
    }
    if (length >= 0) {
      if (sock.rQwait('clipboard text', 7 + length, 1)) return false;
      sock.rQskipBytes(7);
      const raw = sock.rQshiftBytes(length, false);
      if (this._viewOnly) return true;
      try {
        const text = decodeClassicCutText(raw);
        this.dispatchEvent(new CustomEvent('clipboard', { detail: { text } }));
      } catch (error) { this._clipboardError(error.message || '远端剪贴板文本解码失败。'); }
      return true;
    }
    if (sock.rQwait('extended clipboard', 7 - length, 1)) return false;
    sock.rQskipBytes(7);
    const flags = sock.rQshift32(), format = flags & 0xffff, action = flags & 0xff000000;
    const data = sock.rQshiftBytes(-length - 4, false);
    try {
      if (action & CAPS) {
        const sizes = {};
        let offset = 0;
        if ((action & PROVIDE) || data.length > 0) {
          for (let bit = 1; bit <= 0x8000; bit <<= 1) {
            if (!(format & bit)) continue;
            if (offset + 4 > data.length) return this._clipboardError('远端剪贴板能力消息不完整。');
            sizes[bit] = word(data.subarray(offset)); offset += 4;
          }
        }
        this._unsolicitedSize = sizes;
        this._clipboardServerCapabilitiesFormats = { [TEXT]: !!(format & TEXT), [DIB]: !!(format & DIB) };
        this._clipboardServerCapabilitiesActions = Object.fromEntries(actions.map(a => [a, !!(action & a)]));
        const clientActions = [CAPS, ...actions.slice(1).filter(a => action & a)];
        const clientFormats = {};
        if (format & TEXT) clientFormats[0] = 0;
        if (format & DIB) clientFormats[3] = 0;
        RFB.messages.extendedClipboardCaps(sock, clientActions, clientFormats);
        return true;
      }
      if (this._viewOnly) return true;
      const can = this._clipboardServerCapabilitiesActions;
      const formats = this._clipboardServerCapabilitiesFormats;
      const localFormat = this._offerPacket ? this._offerFormat : 0;
      if (action === NOTIFY && can[REQUEST]) {
        const preferred = (format & TEXT && formats[TEXT] ? TEXT : 0) || (format & DIB && formats[DIB] ? DIB : 0);
        if (preferred) RFB.messages.extendedClipboardRequest(sock, [preferred]);
      } else if (action === REQUEST && can[PROVIDE] && (localFormat & format)) {
        RFB.messages.clientCutText(sock, this._offerPacket, true);
      } else if (action === PEEK && can[NOTIFY]) {
        RFB.messages.extendedClipboardNotify(sock, localFormat ? [localFormat] : []);
      } else if (action === PROVIDE && (format & (TEXT | DIB))) {
        const inflater = new Inflator();
        inflater.setInput(data);
        let text, image, total = 0;
        try {
          for (let bit = 1; bit <= DIB; bit <<= 1) {
            if (!(bit & format)) continue;
            const size = word(inflater.inflate(4));
            total += size;
            if (total > bitmapLimit + 2 * desktopTextLimit + 1 || size > (bit === TEXT ? 2 * desktopTextLimit + 1 : bitmapLimit)) throw new Error('远端剪贴板数据超过容量限制。');
            const chunk = size ? inflater.inflate(size) : new Uint8Array();
            if (bit === TEXT) { text = new TextDecoder().decode(chunk).replace(/\0$/, '').replaceAll('\r\n', '\n'); break; }
            if (bit === DIB && text === undefined) image = chunk.slice();
          }
        } finally { inflater.setInput(null); }
        this._offerPacket = null; this._offerToken = null;
        if (image) this.dispatchEvent(new CustomEvent('clipboardimage', { detail: image }));
        else if (text !== undefined) this.dispatchEvent(new CustomEvent('clipboard', { detail: { text } }));
      }
    } catch (error) { this._clipboardError(error.message || '远端剪贴板消息处理失败。'); }
    return true;
  }
}
