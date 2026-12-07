import RFB from '@novnc/novnc';
import { desktopTextLimit } from './clipboard-formats';
import { VncClipboard, wireLimit } from './vnc-clipboard';

function decodeClassicCutText(bytes) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replaceAll('\r\n', '\n'); }
  catch {
    let text = '';
    for (let i = 0; i < bytes.length; i += 4096) text += String.fromCharCode(...bytes.subarray(i, i + 4096));
    return text.replaceAll('\r\n', '\n');
  }
}

// noVNC handles the display and keyboard. An oversized clipboard frame can span
// several reads, so drain its declared payload before parsing the next RFB message.
export default class ClipboardRFB extends RFB {
  _connect() {
    super._connect();
    // On touch-capable devices noVNC paints the cursor in a fixed canvas
    // under body. Only descendants of the fullscreen element are visible.
    const layer = this._cursor._canvas;
    if (layer.parentNode !== document.body) return;
    const place = () => {
      const parent = document.fullscreenElement?.contains(this._target) ? this._target : document.body;
      if (layer.parentNode !== parent) parent.appendChild(layer);
    };
    place();
    document.addEventListener('fullscreenchange', place);
    this._releaseCursorLayer = () => {
      document.removeEventListener('fullscreenchange', place);
      // noVNC detaches its cursor from body on disconnect.
      if (layer.parentNode !== document.body) document.body.appendChild(layer);
    };
  }

  _disconnect() {
    this._releaseCursorLayer?.();
    super._disconnect();
  }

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

  get clipboardProtocol() {
    return this._clipboardProtocol ??= new VncClipboard(this._sock);
  }

  clipboardPasteFrom(text, usable = () => true) {
    if (this._rfbConnectionState === 'connected' && !this._viewOnly && usable()) this.clipboardProtocol.sendText(text);
  }

  clipboardPasteDib(bytes, usable = () => true) {
    if (this._rfbConnectionState === 'connected' && !this._viewOnly && usable()) this.clipboardProtocol.sendDib(bytes);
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
    const header = sock.rQpeekBytes(7, false);
    const length = new DataView(header.buffer, header.byteOffset, 7).getInt32(3);
    if (length > desktopTextLimit || (length < 0 && (length > -4 || -length > wireLimit))) {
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
    const payload = sock.rQshiftBytes(-length, false);
    try {
      const event = this.clipboardProtocol.receive(payload, this._viewOnly);
      if (event) this.dispatchEvent(event);
    } catch (error) { this._clipboardError(error.message || '远端剪贴板消息处理失败。'); }
    return true;
  }
}
