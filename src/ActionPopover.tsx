import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

export default function ActionPopover({
  label,
  trigger,
  above = false,
  children,
  className,
  triggerClassName,
  keepOpen = false,
}: {
  label: string;
  trigger: ReactNode;
  above?: boolean;
  children: ReactNode;
  className: string;
  triggerClassName?: string;
  keepOpen?: boolean;
}) {
  const id = useId(),
    anchor = useRef<HTMLButtonElement>(null),
    panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    if (!open || !anchor.current || !panel.current) return;
    const button = anchor.current,
      menu = panel.current;
    function place() {
      const rect = button.getBoundingClientRect();
      menu.style.left =
        Math.max(6, Math.min(innerWidth - menu.offsetWidth - 6, rect.right - menu.offsetWidth)) + 'px';
      menu.style.top =
        Math.max(
          6,
          Math.min(
            innerHeight - menu.offsetHeight - 6,
            above ? rect.top - menu.offsetHeight - 4 : rect.bottom + 4,
          ),
        ) + 'px';
    }
    place();
    menu.querySelector<HTMLElement>('button:not(:disabled), select:not(:disabled), input:not(:disabled)')?.focus({ preventScroll: true });
    const observer = new ResizeObserver(place);
    observer.observe(menu);
    function dismissOnScroll(event: Event) {
      if (event.target instanceof Node && event.target.contains(button) && menu.matches(':popover-open')) {
        menu.hidePopover();
      }
    }
    window.addEventListener('scroll', dismissOnScroll, { capture: true, passive: true });
    window.addEventListener('resize', place);
    return () => {
      observer.disconnect();
      window.removeEventListener('scroll', dismissOnScroll, true);
      window.removeEventListener('resize', place);
    };
  }, [open, above]);
  return (
    <div className={className}>
      <button
        ref={anchor}
        className={triggerClassName}
        type="button"
        aria-label={label}
        aria-expanded={open}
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
        onToggle={(event) => setOpen((event.nativeEvent as ToggleEvent).newState === 'open')}
        onKeyDown={event => {
          if (!(event.target instanceof HTMLButtonElement)) return;
          if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
          const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
          if (!items.length) return;
          event.preventDefault();
          const at = items.indexOf(document.activeElement as HTMLButtonElement);
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
            : (at + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length;
          items[next].focus();
        }}
        onClickCapture={(event) => {
          if (!keepOpen && event.target instanceof Element && event.target.closest('button') && panel.current?.matches(':popover-open')) {
            panel.current.hidePopover();
            anchor.current?.focus({ preventScroll: true });
          }
        }}
      >
        {children}
      </div>
    </div>
  );
}
