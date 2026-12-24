import React, { useEffect, useState } from 'react';
import { X } from '@phosphor-icons/react';
import type { AdminModuleConfig, AdminRowAction } from '@/lib/adminList/types';

export function AdminDetailDrawer<T>({
  config,
  row,
  renderDetail,
  onClose,
  onAction,
}: {
  config: AdminModuleConfig<T>;
  row: T;
  renderDetail?: (row: T) => React.ReactNode;
  onClose: () => void;
  onAction: (action: AdminRowAction<T>) => Promise<void>;
}) {
  const [busyId, setBusyId] = useState<string | null>(null);

  const runAction = async (action: AdminRowAction<T>) => {
    setBusyId(action.id);
    try {
      await onAction(action);
    } finally {
      setBusyId(null);
    }
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/40" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${config.title} detail`}
        className="flex h-full w-full max-w-xl flex-col bg-white shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">{config.title}</h2>
            <p className="mt-0.5 text-[11px] text-slate-500">Record detail</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close detail" className="crm-icon-btn">
            <X weight="bold" size={15} />
          </button>
        </div>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
          {renderDetail ? (
            renderDetail(row)
          ) : (
            <div className="space-y-2">
              {config.columns.map((column) => (
                <div
                  key={column.key}
                  className="grid grid-cols-[140px_1fr] gap-3 border-b border-slate-100 pb-2 text-xs"
                >
                  <span className="font-semibold text-slate-500">{column.label}</span>
                  <span className="min-w-0 text-slate-800">{column.render(row)}</span>
                </div>
              ))}
            </div>
          )}

          {config.actions?.some((action) => !action.isVisible || action.isVisible(row)) && (
            <div className="border-t border-slate-200 pt-4">
              <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Actions
              </p>
              <div className="flex flex-wrap gap-2">
                {config.actions
                  .filter((action) => !action.isVisible || action.isVisible(row))
                  .map((action) => (
                    <button
                      key={action.id}
                      type="button"
                      disabled={busyId !== null}
                      onClick={() => void runAction(action)}
                      className={
                        action.tone === 'danger'
                          ? 'crm-btn-danger h-8 text-xs'
                          : 'crm-btn-secondary h-8 text-xs'
                      }
                    >
                      {busyId === action.id ? 'Saving…' : action.label}
                    </button>
                  ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}