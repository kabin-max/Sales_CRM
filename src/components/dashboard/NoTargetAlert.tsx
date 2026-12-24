import React from 'react';
import { WarningCircle } from '@phosphor-icons/react';

/** Shown instead of target progress when no monthly target has been set. */
export const NoTargetAlert: React.FC = () => (
  <div
    role="status"
    className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900"
  >
    <WarningCircle aria-hidden="true" weight="bold" size={15} className="shrink-0 text-amber-600" />
    <span>No target was set.</span>
  </div>
);
