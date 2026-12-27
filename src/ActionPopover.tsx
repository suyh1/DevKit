import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

function available(element: HTMLElement) {
  return element.getClientRects().length > 0 && !element.closest('[inert], [hidden]') &&
    getComputedStyle(element).visibility === 'visible';
}

export default function ActionPopover({
  label,
  trigger,
  above = false,
  align = 'end',
  children,
  className,
  triggerClassName,
  keepOpen = false,
  followAnchor = false,
  returnFocus,
  error,
  onDismiss,
}: {
  label: string;
  trigger: ReactNode;
  above?: boolean;
  align?: 'start' | 'end';
  children: ReactNode;
  className: string;
  triggerClassName?: string;
  keepOpen?: boolean;
  followAnchor?: boolean;
  returnFocus?: (button: HTMLElement) => HTMLElement | null;
  error?: string;
  onDismiss?: () => void;
}) {
  const id = useId(),
    anchor = useRef<HTMLButtonElement>(null),
    panel = useRef<HTMLDivElement>(null);
  // A close followed immediately by a reopen can produce only one native
  // toggle event. Run placement and initial focus for every opening.
  const [opening, setOpening] = useState(0);
  useLayoutEffect(() => {
    if (!error || !panel.current || panel.current.matches(':popover-open')) return;
    anchor.current?.focus({ preventScroll: true });
    panel.current.showPopover();
  }, [error]);
  useLayoutEffect(() => {
    if (!opening || !anchor.current || !panel.current) return;
    const button = anchor.current,
      menu = panel.current;
    function place() {
      const rect = button.getBoundingClientRect();
      // Without a native top layer the fixed menu can have a containing
      // block (a dialog, transformed surface or query container).
      let x = 0, y = 0;
      if (menu.classList.contains(':popover-open')) {
        menu.style.left = '0px';
        menu.style.top = '0px';
        const base = menu.getBoundingClientRect();
        x = base.left;
        y = base.top;
      }
      menu.style.left =
        Math.max(6, Math.min(innerWidth - menu.offsetWidth - 6, align === 'start' ? rect.left : rect.right - menu.offsetWidth)) - x + 'px';
      menu.style.top =
        Math.max(
          6,
          Math.min(
            innerHeight - menu.offsetHeight - 6,
            above ? rect.top - menu.offsetHeight - 4 : rect.bottom + 4,
          ),
        ) - y + 'px';
    }
    place();
    if (!menu.contains(document.activeElement)) {
      const controls = menu.querySelectorAll<HTMLElement>(
        'button:not(:disabled), select:not(:disabled), input:not(:disabled), [tabindex="0"]:not(:disabled)',
      );
      [...controls].find(available)?.focus({ preventScroll: true });
    }
    const observer = new ResizeObserver(place);
    observer.observe(menu);
    function onScroll(event: Event) {
      if (event.target instanceof Node && event.target.contains(button) && menu.matches(':popover-open')) {
        // A live preview can change its height and scroll its ancestor
        // while a field in the popover is still being edited.
        if (followAnchor) {
          const rect = button.getBoundingClientRect();
          const bounds = event.target instanceof Element
            ? event.target.getBoundingClientRect()
            : { top: 0, left: 0, right: innerWidth, bottom: innerHeight };
          if (rect.bottom > bounds.top && rect.top < bounds.bottom &&
              rect.right > bounds.left && rect.left < bounds.right) {
            place();
            return;
          }
        }
        menu.hidePopover();
      }
    }
    window.addEventListener('scroll', onScroll, { capture: true, passive: true });
    window.addEventListener('resize', place);
    return () => {
      observer.disconnect();
      // Stale coordinates can briefly expand the scroller when reopening in a narrower window.
      menu.style.removeProperty('left');
      menu.style.removeProperty('top');
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', place);
    };
  }, [opening, above, align, followAnchor]);
  return (
    <div className={className}>
      <button
        ref={anchor}
        className={triggerClassName}
        type="button"
        aria-label={label}
        aria-expanded={opening > 0}
        aria-controls={id}
        popoverTarget={id}
      >
        {trigger}
      </button>
      <div
        id={id}
        ref={panel}
        popover="auto"
        className="action-popover"
        role="group"
        aria-label={label}
        onToggle={(event) => {
          if (event.currentTarget !== event.target) return;
          const visible = event.currentTarget.matches(':popover-open');
          setOpening(previous => visible ? previous + 1 : 0);
          if (!visible) onDismiss?.();
          if (!visible && returnFocus && anchor.current &&
            (document.activeElement === anchor.current || document.activeElement === document.body)) {
            returnFocus(anchor.current)?.focus({ preventScroll: true });
          }
        }}
        onKeyDown={event => {
          if (!(event.target instanceof HTMLButtonElement)) return;
          if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
          const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')].filter(available);
          if (!items.length) return;
          event.preventDefault();
          const at = items.indexOf(document.activeElement as HTMLButtonElement);
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
            : (at + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length;
          items[next].focus();
        }}
        onClickCapture={(event) => {
          if (!keepOpen && event.target instanceof Element && event.target.closest('button') &&
            !event.target.closest('[data-keep-open]') && panel.current?.matches(':popover-open')) {
            panel.current.hidePopover();
            anchor.current?.focus({ preventScroll: true });
          }
        }}
      >
        {children}
        {error && <small role="alert">{error}</small>}
      </div>
    </div>
  );
}
