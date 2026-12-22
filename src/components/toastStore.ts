type Listener = (msg: string | null) => void;

let current: string | null = null;
let timer: number | undefined;
const listeners = new Set<Listener>();

export function showToast(msg: string): void {
  current = msg;
  for (const fn of listeners) fn(current);
  window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    current = null;
    for (const fn of listeners) fn(null);
  }, 4200);
}

export function subscribeToast(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
