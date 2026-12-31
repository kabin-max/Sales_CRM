import React, { useState } from 'react';
import { supabase } from '@/lib/supabase';
import { crmStore } from '@/lib/crmStore';
import { countBrowserRecords, readBrowserRecords, uploadBrowserRecords, type UploadResult } from '@/lib/browserRecords';

/** Offers to move records that were only saved in this browser into the database. */
export const BrowserRecordsNotice: React.FC = () => {
  const [records, setRecords] = useState(() => (supabase ? readBrowserRecords() : null));
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<UploadResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!supabase || (!records && !result)) return null;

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
    <section role="status" className="border-b border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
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
