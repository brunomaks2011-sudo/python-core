import { useEffect, type RefObject } from 'react';

/**
 * React registers wheel listeners as passive, so `preventDefault()` inside `onWheel` is
 * ignored. Canvases that use Ctrl/Alt+wheel for zooming attach this native listener to
 * stop the browser from zooming or scrolling the page at the same time.
 */
export function useBlockBrowserWheelZoom(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const handler = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) e.preventDefault();
    };
    el.addEventListener('wheel', handler, { passive: false });
    return () => el.removeEventListener('wheel', handler);
  }, [ref]);
}

