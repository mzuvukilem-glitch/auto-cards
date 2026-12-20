import { useEffect, useState } from 'react';

/** Screens this wide or narrower (phones and small tablets) get the slide-in menu; wider ones keep the menu fixed in place. */
export const NARROW_QUERY = '(max-width: 900px)';

/** True while the browser window matches the CSS media query, and follows it as the window is resized or turned. */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const list = window.matchMedia(query);
    const update = () => setMatches(list.matches);
    update();
    list.addEventListener('change', update);
    return () => list.removeEventListener('change', update);
  }, [query]);
  return matches;
}

/** A swipe starting within this many pixels of the left edge of the screen opens the menu. */
export const EDGE_ZONE = 24;
/** A swipe must travel at least this far sideways. */
export const SWIPE_DISTANCE = 60;
/** ...and be at least this many times further sideways than up or down, so scrolling is never taken for a swipe. */
export const SWIPE_SLOPE = 1.5;

/**
 * Slide-in menu gestures. While `enabled`: a swipe to the right that starts at the left edge calls `onOpen`, and
 * while `open`, a swipe to the left anywhere calls `onClose`. Nothing moves until the finger lifts, then the menu slides.
 */
export function useEdgeSwipe({ enabled, open, onOpen, onClose }: { enabled: boolean; open: boolean; onOpen: () => void; onClose: () => void }) {
  useEffect(() => {
    if (!enabled) return;
    let start: { x: number; y: number } | null = null;

    const begin = (e: TouchEvent) => {
      const touch = e.touches[0]!;
      // Only one finger counts, and a swipe to open has to begin at the edge.
      start = e.touches.length === 1 && (open || touch.clientX <= EDGE_ZONE) ? { x: touch.clientX, y: touch.clientY } : null;
    };
    const finish = (e: TouchEvent) => {
      if (!start) return;
      const touch = e.changedTouches[0]!;
      const dx = touch.clientX - start.x;
      const dy = touch.clientY - start.y;
      start = null;
      if (Math.abs(dx) < SWIPE_DISTANCE || Math.abs(dx) < Math.abs(dy) * SWIPE_SLOPE) return;
      if (dx > 0 && !open) onOpen();
      else if (dx < 0 && open) onClose();
    };
    const cancel = () => {
      start = null;
    };

    document.addEventListener('touchstart', begin, { passive: true });
    document.addEventListener('touchend', finish, { passive: true });
    document.addEventListener('touchcancel', cancel, { passive: true });
    return () => {
      document.removeEventListener('touchstart', begin);
      document.removeEventListener('touchend', finish);
      document.removeEventListener('touchcancel', cancel);
    };
  }, [enabled, open, onOpen, onClose]);
}
