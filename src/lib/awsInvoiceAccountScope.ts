/**
 * Splits a consolidated AWS invoice into one company's pages.
 *
 * AWS consolidated invoices are laid out as: cover page, "Detail for Consolidated Bill",
 * "Linked Account Allocation", then one "Summary for Linked Account <Name> (<12-digit id>)"
 * section per linked account. A section can start part-way down a page.
 *
 * Everything here is pure (no pdf.js / pdf-lib) so it can be unit-tested.
 */

/** Who a piece of the invoice belongs to: the cover page, the organisation-wide part, or one linked account id. */
export type InvoiceOwner = 'cover' | 'consolidated' | string;

export interface PageOwnership {
  /** Owner in effect at the top of the page (carried over from the previous page). */
  startOwner: InvoiceOwner;
  /** Owners with real content on this page (a section header or a USD amount). */
  owners: InvoiceOwner[];
}

export interface AccountRef {
  id: string;
  name: string;
  accountId: string;
}

const ACCOUNT_ID_RE = /\((\d{12})\)/;
const USD_AMOUNT_RE = /USD\s+-?[\d,]+\.\d{2}/i;

/**
 * Returns the owner a line switches to, or null when the line does not start a new section.
 * Used for both pdf.js text lines and content-stream rows, so the two stay consistent.
 */
export function sectionOwnerSwitch(text: string): InvoiceOwner | null {
  const t = text.trim();
  if (/summary for linked account/i.test(t)) {
    const m = t.match(ACCOUNT_ID_RE);
    return m ? m[1] : null;
  }
  if (/detail for consolidated bill|linked account allocation/i.test(t)) {
    return 'consolidated';
  }
  return null;
}

/** Works out which owners have content on each page, from per-page text lines (top to bottom). */
export function buildAccountPageMap(pageLines: readonly (readonly string[])[]): PageOwnership[] {
  const pages: PageOwnership[] = [];
  let owner: InvoiceOwner = 'cover';
  let pendingSummaryHeader = false;

  for (const lines of pageLines) {
    const startOwner = owner;
    const owners = new Set<InvoiceOwner>();
    for (const line of lines) {
      const t = line.trim();
      if (pendingSummaryHeader) {
        const m = t.match(ACCOUNT_ID_RE);
        if (m) {
          owner = m[1];
          owners.add(owner);
          pendingSummaryHeader = false;
          continue;
        }
        if (t.length > 0) pendingSummaryHeader = false;
      }

      const next = sectionOwnerSwitch(line);
      if (next) {
        owner = next;
        owners.add(owner);
        continue;
      }
      if (/summary for linked account/i.test(t) && !ACCOUNT_ID_RE.test(t)) {
        pendingSummaryHeader = true;
        continue;
      }
      // Repeated page headers/footers carry no amounts; only count lines with money on them.
      if (USD_AMOUNT_RE.test(line)) owners.add(owner);
    }
    pages.push({ startOwner, owners: Array.from(owners) });
  }
  return pages;
}

export interface AccountPageSelection {
  /** 0-based page indexes to keep, in order. Page 0 (the cover) is always kept. */
  keep: number[];
  /** Kept pages that also hold content of other owners and need row removal. */
  mixed: number[];
}

/** Picks the pages that belong to one linked account. Returns null when the account has no pages. */
export function selectPagesForAccount(
  map: readonly PageOwnership[],
  accountId: string,
): AccountPageSelection | null {
  const keep: number[] = [];
  const mixed: number[] = [];

  map.forEach((page, index) => {
    const isCover = index === 0;
    const hasTarget = page.owners.includes(accountId);
    if (!isCover && !hasTarget) return;
    keep.push(index);
    const allowed = isCover ? ['cover', accountId] : [accountId];
    if (page.owners.some((o) => !allowed.includes(o))) mixed.push(index);
  });

  return keep.some((i) => i !== 0) ? { keep, mixed } : null;
}

// ---------------------------------------------------------------------------
// Content-stream row removal
// ---------------------------------------------------------------------------

export interface StreamTextBlock {
  start: number;
  end: number;
  x: number;
  y: number;
  text: string;
}

/** Finds `q / 1 0 0 1 X Y cm / ... BT ... ET / Q` text blocks and decodes their hex glyphs. */
export function parseTextBlocks(stream: string, hexToChar: Record<string, string>): StreamTextBlock[] {
  const blockRe = /q\r?\n1 0 0 1 ([\d.]+) ([\d.]+) cm\r?\n[\s\S]*?ET\r?\nQ\r?\n/g;
  const blocks: StreamTextBlock[] = [];
  let m: RegExpExecArray | null;
  while ((m = blockRe.exec(stream)) !== null) {
    const hex = Array.from(m[0].matchAll(/<([0-9a-fA-F]+)>/g)).map((h) => h[1]);
    let text = '';
    for (const h of hex) {
      for (let i = 0; i < h.length; i += 4) {
        text += hexToChar[h.slice(i, i + 4).toLowerCase()] ?? '';
      }
    }
    blocks.push({
      start: m.index,
      end: m.index + m[0].length,
      x: parseFloat(m[1]),
      y: parseFloat(m[2]),
      text,
    });
  }
  return blocks;
}

export interface ForeignRowRemoval {
  stream: string;
  removedRows: number;
}

/**
 * Removes every text row on a page that does not belong to the target account.
 * Rows are blocks sharing a Y (smaller Y is higher on the page in these invoices).
 * A row is also removed if it names another account's id, whatever section it is in.
 */
export function removeForeignRows(params: {
  stream: string;
  hexToChar: Record<string, string>;
  startOwner: InvoiceOwner;
  targetAccountId: string;
  allowCover: boolean;
  foreignAccountIds: readonly string[];
  foreignAccountNames?: readonly string[];
}): ForeignRowRemoval {
  const { stream, hexToChar, targetAccountId, allowCover, foreignAccountIds, foreignAccountNames = [] } = params;
  const blocks = parseTextBlocks(stream, hexToChar);
  const rows = new Map<number, StreamTextBlock[]>();
  for (const b of blocks) {
    const list = rows.get(b.y) ?? [];
    list.push(b);
    rows.set(b.y, list);
  }

  let owner = params.startOwner;
  const toRemove: StreamTextBlock[] = [];
  let removedRows = 0;

  for (const y of Array.from(rows.keys()).sort((a, b) => a - b)) {
    const rowBlocks = rows.get(y)!.sort((a, b) => a.x - b.x);
    const text = rowBlocks.map((b) => b.text).join(' ');
    owner = sectionOwnerSwitch(text) ?? owner;

    const lowerText = text.toLowerCase();
    const allowedOwner = owner === targetAccountId || (allowCover && owner === 'cover');
    const namesForeign =
      foreignAccountIds.some((id) => text.includes(id)) ||
      foreignAccountNames.some((name) => lowerText.includes(name));
    if (!allowedOwner || namesForeign) {
      toRemove.push(...rowBlocks);
      removedRows += 1;
    }
  }

  let out = stream;
  for (const b of toRemove.sort((a, b) => b.start - a.start)) {
    out = out.slice(0, b.start) + out.slice(b.end);
  }
  return { stream: out, removedRows };
}

// ---------------------------------------------------------------------------
// Leak check
// ---------------------------------------------------------------------------

/** "Acme Ltd (123456789012)" -> "Acme Ltd" */
function bareAccountName(account: AccountRef): string {
  return account.name.replace(/\s*\(\d{12}\)\s*$/, '').trim();
}

/**
 * Returns the other linked accounts whose id or name still appears in the output text.
 * The payer (consolidated) account is allowed: it is on the cover page by design.
 */
export function findForeignAccountLeaks(
  text: string,
  accounts: readonly AccountRef[],
  targetAccountId: string,
): AccountRef[] {
  const allowedNames = accounts
    .filter((a) => a.id === targetAccountId || a.id === 'consolidated')
    .map((a) => bareAccountName(a).replace(/\s*\(consolidated account\)\s*$/i, '').toLowerCase());
  const payerId = accounts.find((a) => a.id === 'consolidated')?.accountId;
  const haystack = text.toLowerCase();

  return accounts.filter((a) => {
    if (a.id === 'consolidated' || a.id === targetAccountId || a.accountId === payerId) return false;
    if (text.includes(a.accountId)) return true;
    const name = bareAccountName(a).toLowerCase();
    // Skip short names and names inside an allowed name (e.g. "Digo" inside "Digo Labs").
    if (name.length < 4 || allowedNames.some((allowed) => allowed.includes(name))) return false;
    return haystack.includes(name);
  });
}
