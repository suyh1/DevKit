import { useEffect, useState } from 'react';

export const trialDuration = 30_000;

// The owner controls the actual trial. Recalculate elapsed time after a
// background-tab pause instead of subtracting a second on each tick.
export function TrialCountdown({ trial }: { trial: object }) {
  const [seconds, setSeconds] = useState(trialDuration / 1000);
  useEffect(() => {
    const end = Date.now() + trialDuration;
    setSeconds(trialDuration / 1000);
    const timer = window.setInterval(() => setSeconds(Math.max(0, Math.ceil((end - Date.now()) / 1000))), 1000);
    return () => window.clearInterval(timer);
  }, [trial]);
  return <span role="timer" aria-live="off">{seconds} 秒后恢复</span>;
}
