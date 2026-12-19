/**
 * Global `Cmd/Ctrl+S` keyboard shortcut hook.
 */
import { useEffect, useRef } from 'react';

/** Invokes `onSave` when the user presses `Cmd+S` or `Ctrl+S` anywhere in the window. */
export function useSaveShortcut(onSave: () => void): void {
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        onSaveRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
