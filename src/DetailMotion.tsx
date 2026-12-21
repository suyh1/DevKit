import { useLayoutEffect, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { AnimatedBackground } from '../build/ui-sources/animated-background';
import { Expandable, ExpandableContent } from '../build/ui-sources/expandable';
export { SlidingNumber } from '@animate-ui/react/primitives/texts/sliding-number';

export function Expand({open, children}: {open:boolean; children: ReactNode}) {
  return <Expandable expanded={open} expandDirection="vertical" transitionDuration={0.18}>
    <ExpandableContent inert={!open} aria-hidden={!open}>{children}</ExpandableContent>
  </Expandable>;
}

function Paint({target, children}: {target:HTMLElement; 'data-id':string; children?: ReactNode}) {
  // AnimatedBackground clones its children and supplies click handlers. Only
  // forward the painted layer. The host owns selection and keyboard focus.
  return createPortal(<span className="detail-marker" aria-hidden="true">{children}</span>, target);
}

export function TabMarker({group, value}: {group:RefObject<HTMLElement | null>; value:string}) {
  const [tabs, setTabs] = useState<HTMLElement[]>([]);
  useLayoutEffect(() => {
    const element = group.current;
    if (element) setTabs(Array.from(element.querySelectorAll<HTMLElement>(':scope > button[data-view]')));
  }, [group]);
  return <AnimatedBackground className="detail-marker-fill" defaultValue={value}
    transition={{duration:0.16, ease:'easeOut'}}>
    {tabs.map(target => <Paint key={target.dataset.view} data-id={target.dataset.view!} target={target} />)}
  </AnimatedBackground>;
}
