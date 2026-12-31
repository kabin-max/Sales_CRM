import React, { useState } from 'react';
import { X } from '@phosphor-icons/react';
import { supabase } from '@/lib/supabase';
import { crmStore } from '@/lib/crmStore';
import { countBrowserRecords, readBrowserRecords, uploadBrowserRecords, type UploadResult } from '@/lib/browserRecords';

const HIDDEN_KEY = 'digo_crm_browser_records_notice_hidden';

function wasHidden(): boolean {
  try {
    return window.sessionStorage.getItem(HIDDEN_KEY) === '1';
  } catch {
    return false;
  }
}

/** Offers to move records that were only saved in this browser into the database. */
export const BrowserRecordsNotice: React.FC = () => {
  const [records, setRecords] = useState(() => (supabase ? readBrowserRecords() : null));
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<UploadResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hidden, setHidden] = useState(wasHidden);

  if (!supabase || hidden || (!records && !result)) return null;

  /** Until this tab is closed. The records stay in the browser, so the notice comes back while they do. */
  const hide = () => {
    try {
      window.sessionStorage.setItem(HIDDEN_KEY, '1');
    } catch {
      /* hidden on this page only */
    }
    setHidden(true);
  };

  const upload = async () => {
    if (!records) return;
    setBusy(true);
    setError(null);
    try {
      await crmStore.getProfiles(); // reads the current records first
      const done = await uploadBrowserRecords(supabase!, records, crmStore.loadLocalDb());
      setResult(done);
      setRecords(readBrowserRecords());
      window.dispatchEvent(new Event('crm-data-updated'));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The upload failed. Your records are still in this browser.');
    } finally {
      setBusy(false);
    }
  };

  const download = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(records, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'crm-browser-records.json';
    link.click();
    URL.revokeObjectURL(url);
  };

  const count = records ? countBrowserRecords(records) : null;
  const button = 'rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-60';
  return (
    <section role="status" className="relative border-b border-amber-200 bg-amber-50 py-3 pl-4 pr-12 text-sm text-amber-950">
      <button
        type="button"
        onClick={hide}
        disabled={busy}
        aria-label="Hide this notice"
        title="Hide for now. Your records stay in this browser."
        className="absolute right-3 top-3 rounded p-1 hover:bg-amber-100 disabled:opacity-60"
      >
        <X aria-hidden="true" weight="bold" size={16} />
      </button>
      {result ? (
        <p>
          {result.saved} records uploaded, {result.alreadyThere} were already in the database
          {result.failed.length > 0 ? `, ${result.failed.length} could not be uploaded and are still in this browser.` : '.'}
        </p>
      ) : (
        count && (
          <p>
            This browser holds records that are not in the shared database: {count.leads} leads, {count.clients} clients
            and {count.other} related records. An Administrator can upload everyone&apos;s; others can upload their own.
          </p>
        )
      )}
      {result && result.failed.length > 0 && (
        <ul className="mt-2 max-h-32 list-disc overflow-y-auto pl-5 text-xs">
          {result.failed.map((f, i) => (
            <li key={i}>
              {f.what}: {f.reason}
            </li>
          ))}
        </ul>
      )}
      {error && <p className="mt-2 text-red-700">{error}</p>}
      <div className="mt-2 flex gap-2">
        {records ? (
          <>
            <button type="button" onClick={upload} disabled={busy} className={`${button} bg-amber-900 text-white`}>
              {busy ? 'Uploading…' : result ? 'Try again' : 'Upload to database'}
            </button>
            <button type="button" onClick={download} className={`${button} border border-amber-300`}>
              Download a copy
            </button>
          </>
        ) : (
          <button type="button" onClick={() => setResult(null)} className={`${button} border border-amber-300`}>
            Close
          </button>
        )}
      </div>
    </section>
  );
};
