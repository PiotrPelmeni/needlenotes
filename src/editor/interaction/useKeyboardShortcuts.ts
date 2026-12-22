import { useEffect, useRef } from 'react';
import { useProjectStore } from '@/core/store';

export function useKeyboardShortcuts(): void {
  const arrowMovedRef = useRef(false);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const tag = (e.target as HTMLElement | null)?.tagName ?? '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      // Canvas shortcuts must not fire behind an open dialog (e.g. Backspace on a focused button there).
      if ((e.target as HTMLElement | null)?.closest?.('.modal-overlay')) return;

      const store = useProjectStore.getState();

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        store.undo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) {
        e.preventDefault();
        store.redo();
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (store.selectedId) {
          e.preventDefault();
          store.deleteTattoo(store.selectedId);
        }
        return;
      }

      const sel = store.tattoos.find((t) => t.id === store.selectedId);
      if (sel && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const patch = { x: sel.transform.x, y: sel.transform.y };
        if (e.key === 'ArrowUp') patch.y -= step;
        if (e.key === 'ArrowDown') patch.y += step;
        if (e.key === 'ArrowLeft') patch.x -= step;
        if (e.key === 'ArrowRight') patch.x += step;
        store.updateTransform(sel.id, patch);
        arrowMovedRef.current = true;
      }
    }

    function onKeyUp(e: KeyboardEvent) {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key) && arrowMovedRef.current) {
        arrowMovedRef.current = false;
        useProjectStore.getState().pushHistory();
      }
    }

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);
}
