import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import Original from '/src/Skeleton.tsx?skeleton-original';
import Candidate from '/src/Skeleton.tsx';

const root = createRoot(document.querySelector('#root'));
let previous;
export function inspect(candidate, props, time) {
  flushSync(() => root.render(createElement(candidate ? Candidate : Original, props)));
  const element = document.querySelector('#root').firstElementChild;
  if (previous && previous !== element) throw Error('React root element was remounted');
  previous = element;
  const animations = element.getAnimations({ subtree: true });
  for (const animation of animations) {
    animation.pause();
    animation.currentTime = time;
  }
  const text = element.querySelector('.sr-only').textContent;
  return { html: element.outerHTML, role: element.getAttribute('role'), busy: element.getAttribute('aria-busy'),
    textUnits: Array.from({ length: text.length }, (_,i) => text.charCodeAt(i)),
    hidden: [...element.querySelectorAll('[aria-hidden]')].map(e => [e.className,e.getAttribute('aria-hidden'),e.childElementCount]),
    rects: [element, ...element.querySelectorAll('*')].map(e => e.getBoundingClientRect().toJSON()),
    animations: animations.map(animation => animation.animationName) };
}
