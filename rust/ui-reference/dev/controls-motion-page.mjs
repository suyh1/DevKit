import React from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { Search } from 'lucide-react';
import CommandPalette from '/src/CommandPalette.tsx';
import NavigationSheet from '/src/NavigationSheet.tsx';
import { Latency } from '/src/MonitorCenter.tsx';
import { MotionButton } from '/src/Motion.tsx';
import '/src/theme.css';
import '/src/workspace-portal.css';

const e = React.createElement;
const root = createRoot(document.querySelector('#root'));
const $ = selector => document.querySelector(selector);
const samples = [11, 37, 88, 123, 254].map((elapsed, i) => ({
  elapsed, ok: true, at: new Date(Date.UTC(2024, 0, 1, 0, i)).toISOString(),
}));
let clock = 10000, handle = 0;
const frames = new Map();
// Drive the real spring solver at reproducible 60 Hz. CSS/WAAPI use Chromium's timeline.
Object.defineProperty(performance, 'now', { value: () => clock });
window.requestAnimationFrame = callback => { frames.set(++handle, callback); return handle; };
window.cancelAnimationFrame = id => frames.delete(id);
export function step(count) {
  for (let i = 0; i < count; i++) {
    clock += 1000 / 60;
    const next = [...frames.values()];
    frames.clear();
    flushSync(() => { for (const callback of next) callback(clock); });
  }
}

export function mount(kind, open = false) {
  let element;
  if (kind === 'button') element = e(MotionButton, { className: 'run-button' }, '运行');
  if (kind === 'chart') element = e(Latency, { monitor: { samples } });
  if (kind === 'drawer') element = e(NavigationSheet, { open, close() {} }, e('nav', null, '共享导航'));
  if (kind === 'capsule') element = e(React.Fragment, null,
    e('button', { 'data-search-capsule': '', className: 'top-search secondary-button',
      onClick: event => { event.currentTarget.focus(); mount('capsule', true); } },
      e(Search, { size: 15 }), e('span', null, '搜索'), e('kbd', null, 'Ctrl K')),
    e(CommandPalette, { open, onClose: () => mount('capsule'), onChoose() {}, favorites: ['json','timestamp'] }));
  flushSync(() => root.render(element));
}

export function bounds(selector) {
  const {x, y, width, height} = $(selector).getBoundingClientRect();
  return {x, y, width, height};
}
export function chart() {
  const point = $('.monitor-chart circle[r="4"]');
  return { index: $('.monitor-chart input').valueAsNumber, target: $('.monitor-chart .sr-only').textContent,
    digits: [...document.querySelectorAll('.monitor-digit > span')].map(d => [d.firstChild.textContent, d.style.transform]),
    cx: +point.getAttribute('cx'), cy: +point.getAttribute('cy'),
    animation: getComputedStyle(point).animationName, filter: getComputedStyle(point).filter };
}
export function drawer() {
  return {height: +parseFloat($('.portal-drawer').style.height).toFixed(3), expanded: $('.sheet-handle').getAttribute('aria-expanded')};
}
export function timeline(selector, properties) {
  const el = $(selector);
  const css = () => Object.fromEntries(properties.map(name => [name, getComputedStyle(el).getPropertyValue(name)]));
  css();
  const animations = el.getAnimations().filter(a => a.effect.target === el && !a.effect.pseudoElement);
  const tracks = animations.map(a => ({
    name: a.transitionProperty || a.animationName || Object.keys(a.effect.getKeyframes()[0]).filter(k => properties.includes(k)).join(','),
    duration: a.effect.getTiming().duration,
  }));
  for (const a of animations) a.pause();
  const samples = [0, .25, .5, .75, 1].map(fraction => {
    for (const a of animations) a.currentTime = a.effect.getTiming().duration * fraction;
    return css();
  });
  for (const a of animations) a.finish();
  return {tracks, samples};
}
