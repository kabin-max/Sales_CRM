import React, { useState } from 'react';
import { ArrowSquareOut, GoogleLogo } from '@phosphor-icons/react';
import { useToast } from '../../context/ToastContext';
import {
  publicPostUrl,
  searchConsoleClient,
  searchConsoleUrl,
  type IndexStatus,
  type SearchConsoleStatus,
} from '../../lib/marketing/searchConsoleClient';

interface Props {
  title: string;
  /** Public path of the post, e.g. /blog/my-post. */
  path: string;
  /** null while loading or when the server could not be reached. */
  connection: SearchConsoleStatus | null;
}

/** "Check Google status" and "Request indexing" for one published post. */
export const GoogleIndexing: React.FC<Props> = ({ title, path, connection }) => {
  const { showToast } = useToast();
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<IndexStatus | null>(null);
  const connected = connection?.configured === true;

  const check = async () => {
    setChecking(true);
    try {
      setResult(await searchConsoleClient.inspect(path));
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'The Google status check failed.', 'error');
    } finally {
      setChecking(false);
    }
  };

  // Google only accepts this request inside Search Console, so open it with the address ready to paste.
  const request = async () => {
    const url = publicPostUrl(path, connection);
    const opensReport = Boolean(result?.search_console_url);
    const copied = navigator.clipboard?.writeText(url);
    window.open(searchConsoleUrl(connection, result), '_blank', 'noopener,noreferrer');
    if (opensReport) {
      showToast('In Search Console, click "Request indexing".', 'info');
      return;
    }
    try {
      if (!copied) throw new Error('Clipboard unavailable');
      await copied;
      showToast('Blog address copied. Paste it in the top search bar of Search Console, then click "Request indexing".', 'info');
    } catch {
      showToast(`Paste ${url} in the top search bar of Search Console, then click "Request indexing".`, 'info');
    }
  };

  return (
    <div className="mt-1.5 flex flex-col items-start gap-1">
      <div className="flex flex-wrap items-center gap-2 text-[11px] font-medium">
        {connected ? (
          <button type="button" onClick={check} disabled={checking} aria-label={`Check Google status of ${title}`} className="inline-flex items-center gap-1 text-blue-600 hover:underline disabled:opacity-60">
            <GoogleLogo weight="bold" size={12} />
            {checking ? 'Checking…' : 'Check Google status'}
          </button>
        ) : (
          <span className="inline-flex items-center gap-1 text-slate-400" title={connection ? 'Google Search Console is not connected to the CRM yet.' : undefined}>
            <GoogleLogo weight="bold" size={12} />
            {connection ? 'Google status: not connected' : 'Google status: unavailable'}
          </span>
        )}
        <button type="button" onClick={request} aria-label={`Request indexing of ${title}`} className="inline-flex items-center gap-1 text-blue-600 hover:underline">
          <ArrowSquareOut weight="bold" size={12} />
          Request indexing
        </button>
      </div>
      {result && (
        <div role="status" className="text-[11px] text-slate-500">
          <span className={`crm-badge ${result.indexed ? 'crm-badge-emerald' : 'crm-badge-amber'}`}>
            {result.indexed ? 'On Google' : 'Not on Google yet'}
          </span>{' '}
          {result.detail}
          {result.last_crawled_at && ` · last crawled ${new Date(result.last_crawled_at).toLocaleDateString()}`}
        </div>
      )}
    </div>
  );
};
