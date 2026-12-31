import { describe, expect, it } from 'vitest';
import { gmailComposeUrl } from '@/lib/emailCompose';
import { fromSalesTargetRow, toSalesTargetRow } from '@/lib/salesTargetRow';

describe('sales target rows', () => {
  it('writes the client goal to the real column, deals_won_target', () => {
    const row = toSalesTargetRow({ user_id: 'u1', revenue_target_npr: 1000, clients_target: 7 });
    expect(row).toEqual({ user_id: 'u1', revenue_target_npr: 1000, deals_won_target: 7 });
  });

  it('reads it back as clients_target', () => {
    const target = fromSalesTargetRow({ id: 't1', user_id: 'u1', deals_won_target: 7 });
    expect(target.clients_target).toBe(7);
    expect(target).not.toHaveProperty('deals_won_target');
  });

  it('leaves the stored client goal alone when none is given', () => {
    expect(toSalesTargetRow<{ user_id: string; clients_target?: number }>({ user_id: 'u1' })).toEqual({ user_id: 'u1' });
  });
});

describe('gmailComposeUrl', () => {
  it('opens a Gmail draft with the recipient and subject filled in', () => {
    const url = new URL(gmailComposeUrl('a+b@example.com', 'Re: R&D quote?'));
    expect(url.origin + url.pathname).toBe('https://mail.google.com/mail/');
    expect(url.searchParams.get('view')).toBe('cm');
    expect(url.searchParams.get('to')).toBe('a+b@example.com');
    expect(url.searchParams.get('su')).toBe('Re: R&D quote?');
  });

  it('omits an empty subject', () => {
    expect(new URL(gmailComposeUrl('a@example.com')).searchParams.has('su')).toBe(false);
  });
});
