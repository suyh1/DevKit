import { useEffect, useState, type RefObject } from 'react';

// Disclosure belongs to a particular edit and active task, never the saved task.
// Hide it again when the user leaves the window, task, or clears the input.
export function useDisclosure(root: RefObject<HTMLElement | null>, revision: number | undefined) {
  const [shown, setShown] = useState<number>();
  const visible = shown !== undefined && shown === (revision ?? 0);
  useHideOnLeave(root, visible, setShown);
  return [visible, () => setShown(visible ? undefined : (revision ?? 0))] as const;
}

function useHideOnLeave(
  root: RefObject<HTMLElement | null>,
  visible: boolean,
  setShown: (next: undefined) => void,
) {
  useEffect(() => {
    if (!visible) return;
    const hide = () => setShown(undefined);
    const hidden = () => {
      if (document.hidden || root.current?.closest('[hidden],[inert]')) hide();
    };
    window.addEventListener('blur', hide);
    document.addEventListener('visibilitychange', hidden);
    const observer = new MutationObserver(hidden);
    for (let node = root.current; node; node = node.parentElement) {
      observer.observe(node, { attributes: true, attributeFilter: ['hidden', 'inert'] });
    }
    return () => {
      observer.disconnect();
      window.removeEventListener('blur', hide);
      document.removeEventListener('visibilitychange', hidden);
    };
  }, [visible, root, setShown]);
}

// At most one result can be visible, and only while this task is active.
export function useTemporaryDisclosure(root: RefObject<HTMLElement | null>) {
  const [shown, setShown] = useState<number>();
  useHideOnLeave(root, shown !== undefined, setShown);
  useEffect(() => {
    if (shown === undefined) return;
    const timer = setTimeout(() => setShown(undefined), 10_000);
    return () => clearTimeout(timer);
  }, [shown]);
  return [shown, setShown] as const;
}
