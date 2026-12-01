import React from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import SessionClipboard from '../../../src/SessionClipboard';
import { bindRemoteClipboard } from '../../../src/remote-clipboard';
import { checkText as original, desktopTextLimit, gatewayTextLimit } from '../../../src/clipboard-formats';

const root = createRoot(document.querySelector('#panel'));
const screen = document.querySelector('#screen');
const settle = () => new Promise(resolve => setTimeout(resolve, 25));
const cases = [
  ['desktop-vnc', '本机\0😀\ud800'], ['desktop-vnc', 'x'.repeat(desktopTextLimit + 1)],
  ['web-vnc', '\udfff'.repeat((gatewayTextLimit - 1) / 3)],
  ['web-vnc', '\udfff'.repeat((gatewayTextLimit - 1) / 3) + '\0'],
  ['web-rdp', '😀'.repeat(65535) + '\ud800'], ['web-rdp', 'a'.repeat(131071) + '\ud800'],
  ['web-rdp', 'a'.repeat(gatewayTextLimit)],
];
let bridge;
let events;
function equal(value, expected, label) {
  if (value !== expected) throw Error(label);
}

export const count = cases.length;
export async function open(index) {
  const [protocol, text] = cases[index];
  const problem = original(text, protocol);
  // External clipboard and transport end here. The actual panel, paste handlers and Wasm run.
  window.devkitDesktop = { platform: 'win32', lanHosts: async action => {
    if (action === 'clipboard-content') return { data: { kind: 'text', text } };
    if (action === 'clipboard-read') return { data: text };
    throw Error('unexpected clipboard operation ' + action);
  } };
  const sent = [];
  flushSync(() => root.render(React.createElement(SessionClipboard, {
    key: index, protocol, remote: '', send: value => sent.push(value),
  })));
  const panel = document.querySelector('details');
  panel.open = true;
  const draft = panel.querySelector('textarea');
  const [read, send] = panel.querySelectorAll('button');
  const status = () => panel.querySelector('[role="status"]').textContent;
  read.click();
  await settle();
  equal(status(), problem, 'panel read notice');
  equal(draft.value, problem ? '' : text, 'panel read payload');
  if (problem) {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(draft, text);
    draft.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
  }
  equal(send.disabled, false, 'panel send enabled');
  send.click();
  await settle();
  equal(status(), problem || '文本已发送到远端剪贴板', 'panel send notice');
  equal(sent.length, problem ? 0 : 1, 'panel send count');
  if (!problem) equal(sent[0], text, 'panel send payload');

  bridge?.dispose();
  events = [];
  bridge = bindRemoteClipboard(screen, {
    protocol, enabled: () => true, sendFiles: () => { throw Error('unexpected file'); },
    sendText: value => events.push(value), key() {}, notice: value => { if (value) events.push(value); },
  });
  screen.focus();
}

export async function checkPaste(index) {
  await settle();
  const [protocol, text] = cases[index];
  equal(events.length, 1, 'expected exactly one paste callback');
  equal(events[0], original(text, protocol) || text, 'paste callback payload');
}
