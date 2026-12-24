import React, { createContext, useContext, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

/**
 * A pop-up provides the element between its scrolling body and its footer.
 * FormAlert renders there, so a failed save is visible next to the Save button
 * wherever the form is scrolled.
 */
export const FormAlertSlotContext = createContext<HTMLElement | null>(null);

/** Marks an inline field error, so FormAlert can bring the first one into view. */
export const FIELD_ERROR_ATTR = 'data-field-error';

export function revealFirstFieldError(root: ParentNode | null | undefined): boolean {
  const first = root?.querySelector<HTMLElement>(`[${FIELD_ERROR_ATTR}], [aria-invalid="true"]`);
  if (!first) return false;
  first.scrollIntoView?.({ block: 'center' });
  return true;
}

/**
 * Error message for a form. Inside a pop-up with a slot it sits above the
 * footer; elsewhere it renders in place and scrolls into view.
 */
export const FormAlert: React.FC<{ message: string | null | undefined; className?: string }> = ({ message, className = '' }) => {
  const slot = useContext(FormAlertSlotContext);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!message || !ref.current) return;
    const root = slot ? slot.parentElement : ref.current.closest('form');
    const revealed = revealFirstFieldError(root);
    if (!slot && !revealed) ref.current.scrollIntoView?.({ block: 'center' });
  }, [message, slot]);

  if (!message) return null;
  const alert = (
    <div
      ref={ref}
      role="alert"
      className={`rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 break-words ${className}`}
    >
      {message}
    </div>
  );
  return slot ? createPortal(alert, slot) : alert;
};
