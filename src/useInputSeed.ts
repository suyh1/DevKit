import { useEffect, useRef } from 'react';

export type InputSeed = { text: string };

export function useInputSeed(ready: boolean, seed: InputSeed | undefined, apply: (text: string) => void) {
  const last = useRef<InputSeed | undefined>(undefined);
  useEffect(() => {
    if (!ready || !seed || last.current === seed) return;
    last.current = seed;
    apply(seed.text);
  }, [ready, seed, apply]);
}
