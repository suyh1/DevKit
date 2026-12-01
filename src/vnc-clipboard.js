// RFB clipboard negotiation is directional. Server CAPS describe what it can
// receive. Our CAPS describe what we can receive, even for push-only servers.
import RFB from '@novnc/novnc';
import { Deflate } from 'pako/lib/deflate.js';
import constants from 'pako/lib/zlib/constants.js';
import Inflator from '../node_modules/@novnc/novnc/core/inflator.js';
import { bitmapLimit, desktopTextLimit } from './clipboard-formats';

const TEXT = 1, DIB = 8;
const CAPS = 1 << 24, REQUEST = 1 << 25, PEEK = 1 << 26, NOTIFY = 1 << 27, PROVIDE = 1 << 28;
const messages = RFB.messages;
export const wireLimit = 32 * 1024 * 1024;
const classicSendLimit = 1024 * 1024;
const uint32 = bytes => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0);

function encodeProvide(format, bytes) {
  const block = new Uint8Array(4 + bytes.length);
  new DataView(block.buffer).setUint32(0, bytes.length);
  block.set(bytes, 4);

  // A finished zlib stream yields Z_STREAM_END and disconnects LibVNCServer
  // 0.9.14. Each Provide uses a fresh stream with a sync-flushed last block.
  const stream = new Deflate();
  if (!stream.push(block, constants.Z_SYNC_FLUSH)) throw new Error('VNC 剪贴板压缩失败。');
  const packet = new Uint8Array(4 + stream.result.length);
  new DataView(packet.buffer).setUint32(0, PROVIDE | format);
  packet.set(stream.result, 4);
  return packet;
}

function decodeProvide(formats, data) {
  const inflater = new Inflator();
  inflater.setInput(data);
  try {
    let total = 0;
    for (let bit = 1; bit <= DIB; bit <<= 1) {
      if (!(formats & bit)) continue;
      const size = uint32(inflater.inflate(4));
      total += size;
      if (size > (bit === TEXT ? 2 * desktopTextLimit + 1 : bitmapLimit) || total > bitmapLimit + 2 * desktopTextLimit + 1)
        throw new Error('远端剪贴板数据超过容量限制。');
      const chunk = size ? inflater.inflate(size) : new Uint8Array();
      if (bit === TEXT) return new CustomEvent('clipboard', { detail: { text: new TextDecoder().decode(chunk).replace(/\0$/, '').replaceAll('\r\n', '\n') } });
      if (bit === DIB) return new CustomEvent('clipboardimage', { detail: chunk.slice() });
    }
  } finally { inflater.setInput(null); }
}

export class VncClipboard {
  constructor(socket) {
    this.socket = socket;
    this.actions = 0;
    this.limits = new Map();
    this.offer = null;
  }

  sendText(text) {
    if (this.limits.has(TEXT) && (this.actions & PROVIDE)) {
      this.sendExtended(TEXT, new TextEncoder().encode(text.replace(/\r\n|\r|\n/g, '\r\n') + '\0'));
      return;
    }
    if (/[^\u0000-\u00ff]/u.test(text)) throw new Error('此 VNC 服务仅支持 Latin-1 文本，无法粘贴这些字符。');
    if (text.length > classicSendLimit) throw new Error('传统 VNC 剪贴板单次发送最多 1 MiB，请分段粘贴。');
    this.offer = null;
    messages.clientCutText(this.socket, Uint8Array.from(text, c => c.charCodeAt(0)));
  }

  sendDib(bytes) {
    if (!this.limits.has(DIB) || !(this.actions & PROVIDE)) throw new Error('目标 VNC 服务未启用 DIB 位图剪贴板。');
    this.sendExtended(DIB, bytes);
  }

  sendExtended(format, bytes) {
    const limit = this.limits.get(format);
    const canNotify = !!(this.actions & NOTIFY);
    if (bytes.length > limit && !canNotify) throw new Error('内容超过远端剪贴板接收上限。');
    const packet = encodeProvide(format, bytes);
    // Some servers enforce their limit on the complete extended payload as well.
    const push = bytes.length <= limit && packet.length <= limit;
    if (!push && !canNotify) throw new Error('内容超过远端剪贴板接收上限。');
    this.offer = { format, packet };
    if (push) messages.clientCutText(this.socket, packet, true);
    else messages.extendedClipboardNotify(this.socket, [format]);
  }

  receive(payload, viewOnly) {
    const flags = uint32(payload), formats = flags & 0xffff, action = flags & 0xff000000;
    const data = payload.subarray(4);
    if (action & CAPS) {
      const limits = new Map();
      let offset = 0;
      for (let bit = 1; bit <= 0x8000; bit <<= 1) {
        if (!(formats & bit)) continue;
        if (offset + 4 > data.length && (data.length || (action & PROVIDE))) throw new Error('远端剪贴板能力消息不完整。');
        limits.set(bit, data.length ? uint32(data.subarray(offset)) : 0);
        offset += 4;
      }
      this.actions = action;
      this.limits = limits;
      this.offer = null;
      const supported = {};
      if (formats & TEXT) supported[0] = 0;
      if (formats & DIB) supported[3] = 0;
      messages.extendedClipboardCaps(this.socket, [CAPS, REQUEST, PEEK, NOTIFY, PROVIDE], supported);
      return;
    }
    if (viewOnly) return;
    switch (action) {
      case REQUEST:
        if (this.offer && (this.offer.format & formats) && (this.actions & PROVIDE))
          messages.clientCutText(this.socket, this.offer.packet, true);
        break;
      case PEEK:
        if (this.actions & NOTIFY) messages.extendedClipboardNotify(this.socket, this.offer ? [this.offer.format] : []);
        break;
      case NOTIFY: {
        this.offer = null;
        const preferred = [TEXT, DIB].find(bit => (formats & bit) && this.limits.has(bit));
        if (preferred && (this.actions & REQUEST)) messages.extendedClipboardRequest(this.socket, [preferred]);
        break;
      }
      case PROVIDE:
        if (!(formats & (TEXT | DIB))) return;
        this.offer = null;
        return decodeProvide(formats, data);
    }
  }
}
