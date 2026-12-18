/** Small clock hooks used by the call screen. Each clears its interval when it stops, so nothing leaks. */
import { useEffect, useState } from 'react';

/** Seconds left of a countdown that (re)starts whenever `running` becomes true. */
export function useCountdown(running: boolean, totalMs: number): number {
  const [left, setLeft] = useState(Math.round(totalMs / 1000));
  useEffect(() => {
    if (!running) return undefined;
    const deadline = Date.now() + totalMs;
    const tick = () =>
      setLeft(Math.max(0, Math.ceil((deadline - Date.now()) / 1000)));
    tick();
    const id = setInterval(tick, 500);
    return () => clearInterval(id);
  }, [running, totalMs]);
  return left;
}

/** "mm:ss" since the call became active; keeps the last value after the call ends. null = never started. */
export function useCallTimer(running: boolean): string | null {
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return undefined;
    setStartedAt(s => s ?? Date.now());
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [running]);
  if (startedAt === null) return null;
  const secs = Math.max(0, Math.floor((now - startedAt) / 1000));
  const mm = String(Math.floor(secs / 60)).padStart(2, '0');
  const ss = String(secs % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}
