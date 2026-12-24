import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const EDGE = 8;
const GAP = 6;

interface Box {
  top: number;
  bottom: number;
  right: number;
}

/**
 * Right-aligns the menu under its button, then keeps it on screen: it opens
 * upward when there is no room below and shifts sideways at the edges.
 */
export function placeMenu(
  anchor: Box,
  menu: { width: number; height: number },
  viewport: { width: number; height: number },
): { top: number; left: number } {
  const maxLeft = Math.max(EDGE, viewport.width - menu.width - EDGE);
  const left = Math.min(Math.max(EDGE, anchor.right - menu.width), maxLeft);
  const below = anchor.bottom + GAP;
  const above = anchor.top - GAP - menu.height;
  const fitsBelow = below + menu.height <= viewport.height - EDGE;
  const top = fitsBelow || above < EDGE ? Math.max(EDGE, Math.min(below, viewport.height - menu.height - EDGE)) : above;
  return { top, left };
}

/**
 * Button with a pop-up menu. The menu renders in <body>, so tables, cards and
 * faded rows cannot clip or dim it. Children are `role="menuitem"` buttons; the
 * menu closes after one is chosen.
 */
export const ActionMenu: React.FC<{
  trigger: React.ReactNode;
  triggerClassName: string;
  'aria-label'?: string;
  disabled?: boolean;
  menuClassName?: string;
  children: React.ReactNode;
}> = ({ trigger, triggerClassName, disabled, menuClassName = 'w-44', children, ...rest }) => {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const close = useCallback(() => {
    setOpen(false);
    setPos(null);
  }, []);

  useLayoutEffect(() => {
    if (!open || !buttonRef.current || !menuRef.current) return;
    const menu = menuRef.current;
    setPos(
      placeMenu(
        buttonRef.current.getBoundingClientRect(),
        { width: menu.offsetWidth, height: menu.offsetHeight },
        { width: document.documentElement.clientWidth, height: window.innerHeight },
      ),
    );
  }, [open]);

  // Only a visible element can take focus, so this waits for the position.
  useEffect(() => {
    if (pos) menuRef.current?.focus({ preventScroll: true });
  }, [pos]);

  useEffect(() => {
    if (!open) return;
    const inside = (target: EventTarget | null) =>
      target instanceof Node && (menuRef.current?.contains(target) || buttonRef.current?.contains(target));
    const onPointer = (e: Event) => {
      if (!inside(e.target)) close();
    };
    const onScroll = (e: Event) => {
      if (!(e.target instanceof Node && menuRef.current?.contains(e.target))) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        // Close only the menu, not the pop-up it may be in.
        e.stopPropagation();
        close();
        buttonRef.current?.focus();
        return;
      }
      if (e.key === 'Tab') {
        close();
        buttonRef.current?.focus();
        return;
      }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)') ?? []);
      if (!items.length) return;
      const step = e.key === 'ArrowDown' ? 1 : -1;
      const index = items.indexOf(document.activeElement as HTMLElement);
      items[index === -1 ? (step === 1 ? 0 : items.length - 1) : (index + step + items.length) % items.length].focus();
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', close);
    };
  }, [open, close]);

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        disabled={disabled}
        aria-label={rest['aria-label']}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          if (open) close();
          else setOpen(true);
        }}
        className={triggerClassName}
      >
        {trigger}
      </button>
      {open &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            tabIndex={-1}
            style={{ top: pos?.top ?? 0, left: pos?.left ?? 0, visibility: pos ? 'visible' : 'hidden' }}
            className={`fixed z-[70] max-h-[calc(100dvh-1rem)] max-w-[calc(100vw-1rem)] overflow-y-auto rounded-xl border border-slate-200 bg-white p-1 text-left shadow-lg outline-none ${menuClassName}`}
            onClick={(e) => {
              e.stopPropagation();
              if ((e.target as Element).closest('[role="menuitem"]')) close();
            }}
          >
            {children}
          </div>,
          document.body,
        )}
    </>
  );
};
