const assert = require('node:assert/strict');
const { createServer } = require('node:net');
const { once } = require('node:events');
const { constants, deflateSync, inflateSync } = require('node:zlib');
const { clipboard, ClipboardItem, nativeImage } = require('electron');
const { preserveClipboard, pressClipboardKey } = require('./remote-clipboard-smoke.cjs');

function extendedCut(flags, body = Buffer.alloc(0)) {
  const header = Buffer.alloc(12);
  header[0] = 3; header.writeInt32BE(-4 - body.length, 4); header.writeUInt32BE(flags, 8);
  return Buffer.concat([header, body]);
}

// Minimal RFB 3.8 peer, with a VNC authentication challenge and one raw red pixel.
module.exports = async function checkVncSession(window, waitFor) {
  const wait = expression => waitFor('Boolean(' + expression + ')');
  const sockets = new Set(), keys = [], pasted = [];
  let connections = 0, rejectPassword = false;
  const longText = 'long-line '.repeat(64000), selection = 'selected-remote'.repeat(4000);
  const applications = [], terminalChords = [];
  let offeredDib, remoteDib, bitmapPaste = false, supportsDib = false;
  let holdCopyReply = false, delayedCopyReply;
  const imageNotify = (1 << 27) | 8, imageRequest = (1 << 25) | 8, imageProvide = (1 << 28) | 8;
  const server = createServer(socket => {
    connections++; sockets.add(socket);
    socket.on('error', () => {});
    socket.on('close', () => sockets.delete(socket));
    socket.write('RFB 003.008\n');
    let ctrl = false, shift = false, clipboardText = '';
    let buffer = Buffer.alloc(0), step = 0, painted = false;
    socket.on('data', chunk => {
      buffer = Buffer.concat([buffer, chunk]);
      while (buffer.length) {
        let size = [12, 1, 16, 1][step];
        const type = buffer[0];
        if (step >= 4) {
          if (type === 2 && buffer.length < 4 || type === 6 && buffer.length < 8) return;
          size = { 0: 20, 2: type === 2 ? 4 + 4 * buffer.readUInt16BE(2) : 0, 3: 10, 4: 8, 5: 6, 6: type === 6 ? 8 + Math.abs(buffer.readInt32BE(4)) : 0 }[type];
        }
        if (!size || buffer.length < size) return;
        const data = buffer.subarray(0, size);
        buffer = buffer.subarray(size);
        if (step === 0) socket.write(Buffer.from([1, 2]));
        else if (step === 1) socket.write(Buffer.alloc(16, 42));
        else if (step === 2 && rejectPassword) {
          rejectPassword = false;
          const reason = Buffer.from('Password changed');
          const error = Buffer.alloc(8);
          error.writeUInt32BE(1); error.writeUInt32BE(reason.length, 4);
          socket.end(Buffer.concat([error, reason]));
          return;
        } else if (step === 2) socket.write(Buffer.alloc(4));
        else if (step === 3) {
          const init = Buffer.alloc(24);
          init.writeUInt16BE(64); init.writeUInt16BE(48, 2);
          Buffer.from([32, 24, 0, 1, 0, 255, 0, 255, 0, 255, 0, 8, 16]).copy(init, 4);
          socket.write(init);
        } else if (type === 3 && !painted) {
          painted = true;
          socket.write(Buffer.from([0,0,0,1, 0,0,0,0, 0,1,0,1, 0,0,0,0, 220,80,50,255]));
          socket.write(Buffer.concat([Buffer.from([3,0,0,0,0,0,0,6]), Buffer.from('remote')]));
        } else if (type === 4) {
          const symbol = data.readUInt32BE(4), down = data[1] === 1;
          keys.push(symbol);
          if (symbol === 0xffe3) ctrl = down;
          if (symbol === 0xffe1) shift = down;
          if (ctrl && shift && down && [67, 86].includes(symbol)) terminalChords.push(symbol);
          if (ctrl && down && symbol === 118) {
            if (supportsDib) bitmapPaste = true;
            else applications.push(clipboardText);
          }
          if (ctrl && down && symbol === 99 && remoteDib) socket.write(extendedCut(imageNotify));
          else if (ctrl && down && symbol === 99) {
            const selected = Buffer.from(selection), header = Buffer.alloc(8);
            header[0] = 3; header.writeUInt32BE(selected.length, 4);
            const reply = Buffer.concat([header, selected]);
            if (holdCopyReply) delayedCopyReply = reply;
            else socket.write(reply);
          }
        } else if (type === 6 && data.readInt32BE(4) < 0) {
          const flags = data.readUInt32BE(8);
          if (flags & (1 << 24)) supportsDib = !!(flags & 8);
          else if (flags === imageNotify) socket.write(extendedCut(imageRequest));
          else if (flags === imageProvide) offeredDib = inflateSync(data.subarray(12), { finishFlush: constants.Z_SYNC_FLUSH });
          else if (flags === imageRequest && remoteDib) socket.write(extendedCut(imageProvide, deflateSync(remoteDib)));
        } else if (type === 6) { clipboardText = data.subarray(8).toString(); pasted.push(clipboardText); }
        step++;
      }
    });
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const js = code => window.webContents.executeJavaScript(code, true);
  const button = (root, label) => `[...document.querySelectorAll(${JSON.stringify(root + ' button')})].find(b => b.textContent.trim() === ${JSON.stringify(label)})`;
  async function click(root, label) {
    const target = button(root, label);
    await wait(target + ' && !' + target + '.disabled');
    await js(target + '.click()');
  }
  const waitConnected = async () => {
    await wait('document.querySelector(".lan-vnc-session [role=status]")?.textContent === "VNC 已连接"');
    await wait('document.querySelector(".lan-vnc-screen canvas")?.getContext("2d").getImageData(0,0,1,1).data[0] === 220');
  };
  const submitPassword = async (remember = false) => {
    await wait('document.querySelector(".lan-vnc-login input[name=password]")');
    if (remember) await js('document.querySelector(".lan-vnc-login input[name=remember]").click()');
    await js('document.querySelector(".lan-vnc-login input").value = "fixture"; document.querySelector(".lan-vnc-login").requestSubmit()');
    await waitConnected();
  };
  try {
    const port = server.address().port;
    const { openWorkspace } = require('./navigation-helpers.cjs')(window);
    await openWorkspace('远程主机与终端');
    await click('.lan-heading-actions', '添加主机');
    await js('document.querySelector(".lan-protocol input[value=vnc]").click()');
    assert.equal(await js('document.querySelector(".lan-port input").value'), '5900');
    await js(`for (const [selector,value] of Object.entries({".lan-address input":"127.0.0.1",".lan-port input":"${port}",".lan-host-name input":"VNC fixture"})) {
      const field = document.querySelector(selector);
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(field,value);
      field.dispatchEvent(new Event("input",{bubbles:true}));
    }`);
    await click('.lan-host-form', '保存并连接');
    await wait('!document.querySelector(".lan-host-dialog[open]") && document.querySelector(".lan-connection-select")');
    await submitPassword();
    const cursor = `(() => {
      const display = document.querySelector('.lan-vnc-screen canvas');
      const style = getComputedStyle(display).cursor;
      if (style.startsWith('url(')) return style;
      const root = document.fullscreenElement || document.body;
      const layer = [...root.querySelectorAll('canvas')].find(c => c.style.position === 'fixed' && c.style.pointerEvents === 'none');
      return layer?.width && layer.checkVisibility({visibilityProperty:true}) ? layer.toDataURL() : '';
    })()`;
    async function pointAtDisplay() {
      const point = await js(`(() => {
        const r = document.querySelector('.lan-vnc-screen canvas').getBoundingClientRect();
        return {x:r.x+r.width/2, y:r.y+r.height/2};
      })()`);
      const zoom = window.webContents.getZoomFactor();
      window.webContents.sendInputEvent({type:'mouseMove', x:Math.round(point.x*zoom), y:Math.round(point.y*zoom)});
      await wait(cursor);
    }
    await pointAtDisplay();
    const dot = await js(cursor);
    await click('.lan-session-controls', '会话全屏');
    await wait('document.fullscreenElement && document.querySelector(".lan-dock-tools [role=status]")?.textContent === "VNC 已连接"');
    assert.ok(await js('document.querySelector(".lan-vnc-screen").clientHeight >= innerHeight - 1'));
    await pointAtDisplay();
    assert.equal(await js(cursor), dot);
    const socket = [...sockets][0];
    // RFB Cursor rectangle: one white pixel followed by its visibility mask.
    const shape = Buffer.alloc(21);
    shape.writeUInt16BE(1, 2);
    shape.writeUInt16BE(1, 8);
    shape.writeUInt16BE(1, 10);
    shape.writeInt32BE(-239, 12);
    shape.fill(255, 16, 19);
    shape[20] = 0x80;
    socket.write(shape);
    await wait(cursor + ' && ' + cursor + ' !== ' + JSON.stringify(dot));
    const transparent = Buffer.from(shape);
    transparent[20] = 0;
    socket.write(transparent);
    await wait(cursor + ' === ' + JSON.stringify(dot));
    const dockHidden = 'document.querySelector(".lan-dock-panel").inert && getComputedStyle(document.querySelector(".lan-dock-handle")).opacity === "0"';
    await wait(dockHidden);
    const topCenter = await js('Math.round(innerWidth/2)');
    const zoom = window.webContents.getZoomFactor();
    const move = y => window.webContents.sendInputEvent({type:'mouseMove', x:Math.round(topCenter*zoom), y:Math.round(y*zoom)});
    if (!await js("matchMedia('(any-pointer: coarse)').matches")) {
      assert.ok(await js('!!document.elementFromPoint(innerWidth/2, 2)?.closest(".lan-vnc-session")'), 'A hidden mouse handle passes the top edge through to VNC');
    }
    move(2); move(60);
    await new Promise(resolve => setTimeout(resolve, 240));
    assert.ok(await js(dockHidden), 'Crossing the edge briefly keeps the dock hidden');
    move(2);
    await wait('!document.querySelector(".lan-dock-panel").inert');
    move(220);
    await wait(dockHidden);
    const debug = window.webContents.debugger;
    debug.attach('1.3');
    try {
      await debug.sendCommand('Emulation.setTouchEmulationEnabled', {enabled:true});
      const tap = async y => {
        await debug.sendCommand('Input.dispatchTouchEvent', {type:'touchStart', touchPoints:[{x:topCenter, y}]});
        await debug.sendCommand('Input.dispatchTouchEvent', {type:'touchEnd', touchPoints:[]});
      };
      await tap(6);
      await wait('!document.querySelector(".lan-dock-panel").inert');
      await tap(220);
      await wait(dockHidden);
    } finally {
      await debug.sendCommand('Emulation.setTouchEmulationEnabled', {enabled:false});
      debug.detach();
    }
    move(2);
    await wait('!document.querySelector(".lan-dock-panel").inert');
    await js('document.querySelector(".lan-dock-exits [aria-label=退出全屏]").click()');
    await waitConnected();
    await require('./remote-clipboard-smoke.cjs').checkClipboard(window, '.lan-vnc-screen canvas', {
      text: longText, selection,
      pasted: () => applications.length === 1 && applications[0] === longText,
    });
    assert.equal(await js('!!document.querySelector(".lan-session-clipboard")'), false);
    assert.deepEqual(pasted, [longText]);
    // Clipboard errors must leave the screen usable.
    const truncatedCaps = extendedCut(0x1f000001);
    socket.write(truncatedCaps.subarray(0, 6));
    await new Promise(resolve => setTimeout(resolve, 30));
    socket.write(truncatedCaps.subarray(6));
    await wait('document.querySelector(".lan-vnc-session [role=status]")?.textContent.includes("能力消息不完整")');
    const oversized = 40 * 1024 * 1024, header = Buffer.alloc(8), chunk = Buffer.alloc(1024 * 1024);
    header[0] = 3; header.writeUInt32BE(oversized, 4);
    socket.write(header);
    for (let sent = 0; sent < oversized; sent += chunk.length) {
      if (!socket.write(chunk)) await once(socket, 'drain');
    }
    await wait('document.querySelector(".lan-vnc-session [role=status]")?.textContent.includes("超过 4 MiB")');
    await require('./remote-clipboard-smoke.cjs').checkClipboard(window, '.lan-vnc-screen canvas', {
      text: 'after oversized clipboard', selection, pasted: () => applications.at(-1) === 'after oversized clipboard',
    });
    const terminalMode = 'document.querySelectorAll(".lan-vnc-session input[type=checkbox]")[1]';
    await js(terminalMode + '.click()');
    const restoreTerminalClipboard = await preserveClipboard();
    try {
      await clipboard.writeText('terminal paste');
      pressClipboardKey(window, 'C');
      pressClipboardKey(window, 'V');
      for (let i = 0; i < 100 && terminalChords.length < 2; i++) await new Promise(resolve => setTimeout(resolve, 25));
      assert.deepEqual(terminalChords, [67, 86]);
      assert.equal(connections, 1);
    } finally { await restoreTerminalClipboard(); }
    await js(terminalMode + '.click()');
    // Switching focus with a classic clipboard reply in flight must not drop the selection.
    const restoreUtf8 = await preserveClipboard();
    try {
      await js('document.querySelector(".lan-vnc-screen canvas").focus()');
      await clipboard.writeText('before-remote-copy');
      // sendInputEvent is asynchronous. Hold the peer's reply until the actual
      // Ctrl+C reached the server and the browser has moved focus off the canvas.
      holdCopyReply = true;
      try {
        pressClipboardKey(window, 'C');
        for (let i = 0; i < 100 && !delayedCopyReply; i++) await new Promise(resolve => setTimeout(resolve, 20));
        assert.ok(delayedCopyReply, 'VNC peer should receive Ctrl+C before focus leaves the session');
        await js('document.querySelector(".lan-search input").focus()');
        assert.ok(await js('document.activeElement === document.querySelector(".lan-search input")'));
        assert.equal(await clipboard.readText(), 'before-remote-copy');
        socket.write(delayedCopyReply);
        for (let i = 0; i < 80 && await clipboard.readText() !== selection; i++) await new Promise(resolve => setTimeout(resolve, 25));
        assert.ok(await clipboard.readText() === selection, 'in-flight VNC Ctrl+C should still reach OS clipboard after focus moves');
      } finally { holdCopyReply = false; delayedCopyReply = undefined; }
      assert.equal(connections, 1);
      // Verify text-only server CAPS receives text-only client CAPS (no DIB bit).
      supportsDib = true;
      socket.write(extendedCut(0x1f000001, Buffer.alloc(4)));
      for (let i = 0; i < 80 && supportsDib; i++) await new Promise(resolve => setTimeout(resolve, 20));
      assert.equal(supportsDib, false, 'text-only server should receive text-only client CAPS');
    } finally { await restoreUtf8(); }
    // Real OS PNG -> negotiated DIBv5 -> a different remote selection -> OS PNG.
    const restoreImage = await preserveClipboard();
    try {
      [...sockets][0].write(extendedCut(0x1f000009, Buffer.alloc(8)));
      for (let i = 0; i < 80 && !supportsDib; i++) await new Promise(resolve => setTimeout(resolve, 20));
      assert.ok(supportsDib, 'peer should receive DIB capabilities');
      const png = nativeImage.createFromBitmap(Buffer.from([11,22,33,255]), { width: 1, height: 1 }).toPNG();
      await clipboard.write([new ClipboardItem({ 'image/png': new Blob([png], { type: 'image/png' }) })]);
      await js('document.querySelector(".lan-vnc-screen canvas").focus()');
      pressClipboardKey(window, 'V');
      for (let i = 0; i < 100 && !(offeredDib && bitmapPaste); i++) await new Promise(resolve => setTimeout(resolve, 25));
      assert.ok(bitmapPaste && offeredDib, 'paste should transmit the PNG as DIB and deliver Ctrl+V');
      assert.equal(offeredDib.readUInt32BE(), 128);
      assert.deepEqual([...offeredDib.subarray(-4)], [11,22,33,255]);
      remoteDib = Buffer.from(offeredDib);
      Buffer.from([77,66,55,255]).copy(remoteDib, remoteDib.length - 4);
      pressClipboardKey(window, 'C');
      let pixel;
      for (let i = 0; i < 100 && pixel?.[0] !== 77; i++) {
        await new Promise(resolve => setTimeout(resolve, 25));
        const image = (await clipboard.read()).find(item => item.types.includes('image/png'));
        if (image) pixel = nativeImage.createFromBuffer(Buffer.from(await (await image.getType('image/png')).arrayBuffer())).toBitmap();
      }
      assert.deepEqual([...pixel], [77,66,55,255]);
    } finally { await restoreImage(); }
    await click('.lan-vnc-session', '发送 Ctrl+Alt+Del');
    for (let attempt = 0; attempt < 40 && !keys.includes(0xffff); attempt++) await new Promise(resolve => setTimeout(resolve, 25));
    assert.ok(keys.includes(0xffff));
    await js('document.querySelector(".lan-vnc-session input[type=checkbox]").click()');
    assert.ok(await js(button('.lan-vnc-session', '发送 Ctrl+Alt+Del') + '.disabled'));
    await js('document.querySelector(".lan-vnc-screen canvas").focus()');
    const readOnlyKeys = keys.length;
    for (const keyCode of ['C','V']) for (const type of ['keyDown','keyUp']) {
      window.webContents.sendInputEvent({ type, keyCode, modifiers: ['control'] });
    }
    await new Promise(resolve => setTimeout(resolve, 80));
    assert.equal(keys.length, readOnlyKeys);
    assert.deepEqual(pasted, [longText, 'after oversized clipboard', 'terminal paste']);
    await click('.lan-vnc-session', '断开连接');
    await click('.lan-vnc-session', '重新连接');
    await submitPassword(true);
    assert.equal(connections, 2);
    await js('document.querySelector(".lan-terminal-tabs .icon-button").click()');
    try { await wait('document.activeElement.matches(".lan-connection-select")'); }
    catch (error) { throw new Error(error.message + ': ' + await js('JSON.stringify({ focused: document.activeElement.outerHTML.slice(0, 240), rows: document.querySelectorAll(".lan-connection-select").length, tabs: document.querySelectorAll(".lan-terminal-tabs [role=tab]").length })')); }
    await js('[...document.querySelectorAll(".lan-connection-select")].find(el => el.querySelector("strong").textContent === "VNC fixture").focus()');
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' });
    window.webContents.sendInputEvent({ type: 'char', keyCode: '\r' });
    window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });
    await waitConnected();
    assert.equal(connections, 3);
    rejectPassword = true;
    await click('.lan-vnc-session', '断开连接');
    await click('.lan-vnc-session', '重新连接');
    await wait('document.querySelector(".lan-vnc-session [role=status]")?.textContent.includes("Password changed")');
    await click('.lan-vnc-session', '重新连接');
    await submitPassword(true);
    assert.equal(connections, 5);
    await js('document.querySelector(".lan-terminal-tabs .icon-button").click()');
    const records = await js('window.devkitDesktop.lanHosts("list")');
    const record = records.data.find(host => host.name === 'VNC fixture');
    assert.equal(record.hasPassword, true);
    await js(`window.devkitDesktop.lanHosts("remove", ${JSON.stringify(record.id)})`);
    const ftp = await (await import('./ftp-fixture.mjs')).ftpFixture();
    const consoleServer = createServer(socket => {
      sockets.add(socket); socket.on('close', () => sockets.delete(socket));
      socket.write('Telnet session ready'); socket.pipe(socket);
    }).listen(0, '127.0.0.1');
    await once(consoleServer, 'listening');
    try {
      for (const [mode, address, port] of [['telnet','127.0.0.1',consoleServer.address().port], ['ftp','127.0.0.1',ftp.port], ['serial','COM99999',0]]) {
        await click('.lan-heading-actions', '添加主机');
        await js('document.querySelector(".lan-protocol input[value=' + mode + ']").click()');
        const fields = { '.lan-address input': address, '.lan-host-name input': 'fixture-' + mode };
        if (port) fields['.lan-port input'] = String(port);
        await js('for (const [selector,value] of Object.entries(' + JSON.stringify(fields) + ')) { const field=document.querySelector(selector); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(field,value);field.dispatchEvent(new Event("input",{bubbles:true})); }');
        if (mode === 'serial') assert.equal(await js('!!document.querySelector(".lan-port input")'), false);
        await click('.lan-host-form', '保存并连接');
        await wait('document.querySelector(".lan-terminal-tabs [aria-selected=true]")?.textContent.includes("fixture-' + mode + '")');
        if (mode === 'telnet') await wait('document.querySelector(".xterm-rows")?.textContent.includes("Telnet session ready")');
        if (mode === 'ftp') await wait('document.querySelector(".lan-file-session")?.textContent.includes("readme.txt")');
        if (mode === 'serial') await wait('document.querySelector("[role=tabpanel]:not([hidden]) [role=status]")?.textContent.includes("串口")');
      }
      assert.equal(await js('document.querySelectorAll(".lan-terminal-tabs [role=tab]").length'), 3);
      await js('document.querySelector(".lan-terminal-tabs [role=tab]").click()');
      await wait('document.querySelector("[role=tabpanel]:not([hidden]) .xterm-rows")?.textContent.includes("Telnet session ready")');
      while (await js('!!document.querySelector(".lan-terminal-tabs .icon-button")')) await js('document.querySelector(".lan-terminal-tabs .icon-button").click()');
    } finally {
      for (const socket of sockets) socket.destroy();
      await new Promise(resolve => consoleServer.close(resolve)); await ftp.close();
    }
    console.log('Telnet, FTP and serial settings, save-and-connect and simultaneous tabs passed.');
    console.log('VNC session passed: saved profile, RFB authentication, framebuffer, input, view-only, reconnect and focus.');
  } finally {
    for (const socket of sockets) socket.destroy();
    await new Promise(resolve => server.close(resolve));
  }
};
