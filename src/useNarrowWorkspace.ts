import { useSyncExternalStore } from 'react';

const query = '(max-width: 780px)';
function subscribe(update: () => void) {
  const media = window.matchMedia(query);
  media.addEventListener('change', update);
  return () => media.removeEventListener('change', update);
}
export function useNarrowWorkspace() {
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches, () => false);
}
