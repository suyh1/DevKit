// Keep cancellation and phase changes immediate. Chunk callbacks still run
// for every block so the uploader can check cancellation independently.
export function progressReporter(publish: (value: string) => void, now = () => performance.now()) {
  let next = -Infinity;
  return (value: string, immediate = false) => {
    const stamp = now();
    if (!immediate && value && stamp < next) return;
    next = value ? stamp + 100 : -Infinity;
    publish(value);
  };
}
