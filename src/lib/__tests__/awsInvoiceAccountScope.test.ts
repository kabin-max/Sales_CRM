import { describe, expect, it } from 'vitest';
import {
  buildAccountPageMap,
  findForeignAccountLeaks,
  parseTextBlocks,
  removeForeignRows,
  sectionOwnerSwitch,
  selectPagesForAccount,
  type AccountRef,
} from '@/lib/awsInvoiceAccountScope';

const ACME = '111111111111';
const BETA = '222222222222';
const GAMMA = '333333333333';
const PAYER = '999999999999';

const accounts: AccountRef[] = [
  { id: 'consolidated', name: 'Digo Holdings (Consolidated Account)', accountId: PAYER },
  { id: ACME, name: `Acme Ltd (${ACME})`, accountId: ACME },
  { id: BETA, name: `Beta Traders (${BETA})`, accountId: BETA },
  { id: GAMMA, name: `Gamma Foods (${GAMMA})`, accountId: GAMMA },
];

// Cover, consolidated detail, allocation + Acme, Acme continues + Beta, Gamma alone.
const pageLines: string[][] = [
  ['Invoice Number: 123', `Account number: ${PAYER}`, 'TOTAL AMOUNT DUE USD 0.00'],
  ['Detail for Consolidated Bill', 'Amazon Route 53', 'Charges USD 66.44'],
  [
    'Linked Account Allocation',
    `Acme Ltd (${ACME}) USD 10.00`,
    `Summary for Linked Account Acme Ltd (${ACME})`,
    'Charges USD 10.00',
  ],
  [
    'Invoice Number: 123',
    'Detail for Linked Account',
    'Amazon S3 USD 10.00',
    `Summary for Linked Account Beta Traders (${BETA})`,
    'Charges USD 5.00',
  ],
  [`Summary for Linked Account Gamma Foods (${GAMMA})`, 'Charges USD 7.00'],
];

describe('sectionOwnerSwitch', () => {
  it('detects linked-account and consolidated section headers', () => {
    expect(sectionOwnerSwitch(`Summary for Linked Account Acme Ltd (${ACME})`)).toBe(ACME);
    expect(sectionOwnerSwitch('Detail for Consolidated Bill')).toBe('consolidated');
    expect(sectionOwnerSwitch('LINKED ACCOUNT ALLOCATION')).toBe('consolidated');
    expect(sectionOwnerSwitch('Detail for Linked Account')).toBeNull();
    expect(sectionOwnerSwitch(`Acme Ltd (${ACME}) USD 10.00`)).toBeNull();
  });
});

describe('buildAccountPageMap / selectPagesForAccount', () => {
  const map = buildAccountPageMap(pageLines);

  it('tracks the owner carried over from the previous page', () => {
    expect(map[3].startOwner).toBe(ACME);
    expect(map[4].startOwner).toBe(BETA);
  });

  it('ignores repeated page headers without amounts', () => {
    // Page 4 starts with "Invoice Number: 123" while Acme is active; Acme still has real rows there.
    expect(map[3].owners.sort()).toEqual([ACME, BETA].sort());
    expect(map[4].owners).toEqual([GAMMA]);
  });

  it('keeps the cover plus the section spanning two pages, flagging shared pages', () => {
    expect(selectPagesForAccount(map, ACME)).toEqual({ keep: [0, 2, 3], mixed: [2, 3] });
  });

  it('keeps a page owned by one account without row removal', () => {
    expect(selectPagesForAccount(map, GAMMA)).toEqual({ keep: [0, 4], mixed: [] });
  });

  it('returns null for an account that is not in the invoice', () => {
    expect(selectPagesForAccount(map, '444444444444')).toBeNull();
  });

  it('flags the cover as mixed when it carries other content', () => {
    const coverWithDetail = buildAccountPageMap([
      ['TOTAL USD 1.00', 'Detail for Consolidated Bill', 'Charges USD 1.00'],
      [`Summary for Linked Account Acme Ltd (${ACME})`],
    ]);
    expect(selectPagesForAccount(coverWithDetail, ACME)).toEqual({ keep: [0, 1], mixed: [0] });
  });

  it('handles Summary for Linked Account split across two lines', () => {
    const split = buildAccountPageMap([
      ['TOTAL USD 1.00'],
      ['Summary for Linked Account', `Khalti Private Limited (${ACME})`, 'Charges USD 12.00'],
    ]);
    expect(selectPagesForAccount(split, ACME)).toEqual({ keep: [0, 1], mixed: [] });
  });
});

// --- Content-stream helpers -------------------------------------------------

const charToHex: Record<string, string> = {};
const hexToChar: Record<string, string> = {};
const alphabet = ' ()-.,:0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
Array.from(alphabet).forEach((c, i) => {
  const hex = (i + 3).toString(16).padStart(4, '0');
  charToHex[c] = hex;
  hexToChar[hex] = c;
});
const enc = (text: string) => Array.from(text).map((c) => charToHex[c]).join('');

function block(x: number, y: number, text: string): string {
  return `q\n1 0 0 1 ${x} ${y} cm\nBT\n1 0 0 -1 0 12.59 Tm [<${enc(text)}>] TJ\nET\nQ\n`;
}
function row(y: number, left: string, right = ''): string {
  return block(0.5, y, left) + (right ? block(405, y, right) : '');
}
const textOf = (stream: string) => parseTextBlocks(stream, hexToChar).map((b) => b.text);

describe('removeForeignRows', () => {
  const sharedPage =
    row(10, 'Invoice Number: 123') +
    row(30, 'Detail for Linked Account') +
    row(50, 'Amazon S3', 'USD 10.00') +
    row(70, `Summary for Linked Account Beta Traders (${BETA})`) +
    row(90, 'Charges', 'USD 5.00');

  it("keeps the carried-over account's rows and drops the next account's section", () => {
    const { stream, removedRows } = removeForeignRows({
      stream: sharedPage,
      hexToChar,
      startOwner: ACME,
      targetAccountId: ACME,
      allowCover: false,
      foreignAccountIds: [BETA, GAMMA],
    });
    expect(removedRows).toBe(2);
    expect(textOf(stream)).toEqual(['Invoice Number: 123', 'Detail for Linked Account', 'Amazon S3', 'USD 10.00']);
  });

  it("keeps only the new account's section when it starts mid-page", () => {
    const { stream } = removeForeignRows({
      stream: sharedPage,
      hexToChar,
      startOwner: ACME,
      targetAccountId: BETA,
      allowCover: false,
      foreignAccountIds: [ACME, GAMMA],
    });
    expect(textOf(stream)).toEqual([`Summary for Linked Account Beta Traders (${BETA})`, 'Charges', 'USD 5.00']);
  });

  it('removes cover rows that name another account but keeps the rest of the cover', () => {
    const cover =
      row(10, 'TOTAL AMOUNT DUE', 'USD 0.00') +
      row(30, `Beta Traders (${BETA})`, 'USD 5.00') +
      row(50, `Acme Ltd (${ACME})`, 'USD 10.00');
    const { stream } = removeForeignRows({
      stream: cover,
      hexToChar,
      startOwner: 'cover',
      targetAccountId: ACME,
      allowCover: true,
      foreignAccountIds: [BETA, GAMMA],
    });
    expect(textOf(stream)).toEqual(['TOTAL AMOUNT DUE', 'USD 0.00', `Acme Ltd (${ACME})`, 'USD 10.00']);
  });

  it('drops consolidated rows that share the page with the target section', () => {
    const page =
      row(10, 'Linked Account Allocation') +
      row(30, `Acme Ltd (${ACME})`, 'USD 10.00') +
      row(50, `Summary for Linked Account Acme Ltd (${ACME})`) +
      row(70, 'Charges', 'USD 10.00');
    const { stream } = removeForeignRows({
      stream: page,
      hexToChar,
      startOwner: 'consolidated',
      targetAccountId: ACME,
      allowCover: false,
      foreignAccountIds: [BETA, GAMMA],
    });
    expect(textOf(stream)).toEqual([`Summary for Linked Account Acme Ltd (${ACME})`, 'Charges', 'USD 10.00']);
  });
});

describe('findForeignAccountLeaks', () => {
  it('passes text that only shows the target and the payer', () => {
    const text = `Digo Holdings ${PAYER}\nSummary for Linked Account Acme Ltd (${ACME})`;
    expect(findForeignAccountLeaks(text, accounts, ACME)).toEqual([]);
  });

  it('reports another account by id or by name', () => {
    expect(findForeignAccountLeaks(`row ${BETA}`, accounts, ACME).map((a) => a.accountId)).toEqual([BETA]);
    expect(findForeignAccountLeaks('Gamma Foods USD 7.00', accounts, ACME).map((a) => a.accountId)).toEqual([GAMMA]);
  });

  it('does not flag a short name contained in the target name', () => {
    const similar: AccountRef[] = [
      { id: ACME, name: `Digo Labs (${ACME})`, accountId: ACME },
      { id: BETA, name: `Digo (${BETA})`, accountId: BETA },
    ];
    expect(findForeignAccountLeaks('Summary for Linked Account Digo Labs', similar, ACME)).toEqual([]);
  });
});
