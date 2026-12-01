import { createElement, type ReactElement } from 'react';
import { skeletonLayouts } from './wasm/home-card';

type Kind = 'editor' | 'projects' | 'list';
type Node = ['div' | 'span' | 'i', Record<string, string> | null, ...(Node | string)[]];
const layouts: Record<Kind, Node> = JSON.parse(skeletonLayouts());

function element([tag, props, ...children]: Node, label?: string): ReactElement {
  return createElement(tag, props, ...children.map(child =>
    typeof child === 'string' ? label ?? child : element(child, label)));
}

export default function Skeleton({ kind = 'editor', label }: { kind?: Kind; label?: string }) {
  return element(layouts[kind], label);
}
