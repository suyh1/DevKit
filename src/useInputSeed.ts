import { useEffect, useRef, type Dispatch, type SetStateAction } from 'react';

export type InputSeed = { text: string; consume?: () => void };

// Each explicit open gets a fresh identity, even for identical text. A delayed
// acknowledgement can only remove the exact selection that produced it.
export function oneTimeSeed<T extends object>(value: T, setSeed: Dispatch<SetStateAction<T | undefined>>) {
  const seed = { ...value, consume: () => setSeed(current => current === seed ? undefined : current) };
  return seed;
}

export function useInputSeed(ready: boolean, seed: InputSeed | undefined, apply: (text: string) => void) {
  const last = useRef<InputSeed | undefined>(undefined);
  useEffect(() => {
    if (!ready || !seed || last.current === seed) return;
    last.current = seed;
    apply(seed.text);
    seed.consume?.();
  }, [ready, seed, apply]);
}
