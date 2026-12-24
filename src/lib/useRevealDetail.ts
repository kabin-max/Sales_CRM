import { useCallback, useRef } from 'react';

/**
 * For list + detail pages. Below the `lg` breakpoint the detail sits under the
 * list, so choosing an item must bring the detail into view.
 */
export function useRevealDetail<T extends HTMLElement>() {
  const detailRef = useRef<T>(null);
  const revealDetail = useCallback(() => {
    if (window.innerWidth >= 1024) return;
    // After React has rendered the newly chosen item.
    window.requestAnimationFrame(() => detailRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }));
  }, []);
  return { detailRef, revealDetail };
}
