import { useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';

/**
 * Opens a page's create form when its address has `?new=1` (the header "New"
 * menu links that way), then drops the parameter so a refresh or Back does not
 * open it again. `allowed` undefined = not known yet, so wait.
 */
export function useOpenFromQuery(open: () => void, allowed: boolean | undefined = true): void {
  const [params, setParams] = useSearchParams();
  const requested = params.get('new') === '1';
  const openRef = useRef(open);
  openRef.current = open;

  useEffect(() => {
    if (!requested || allowed === undefined) return;
    const next = new URLSearchParams(params);
    next.delete('new');
    setParams(next, { replace: true });
    if (allowed) openRef.current();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requested, allowed]);
}
