import { describe, expect, it } from 'vitest';
import { emailRequestNote } from '../emailRequestNote';

const REF = 'New hire from onboarding ONB-2026-0001 (APP-2026-00017); joining 2026-12-31.';

describe('emailRequestNote', () => {
  it('hides the generated onboarding reference', () => {
    expect(emailRequestNote(REF)).toBe('');
  });
  it('keeps the Team Lead reminder and notes written by HR', () => {
    expect(emailRequestNote(`${REF} Hired as Team Lead: choose that role when creating the account.`)).toBe(
      'Hired as Team Lead: choose that role when creating the account.',
    );
    expect(emailRequestNote('Needs a laptop. Joining Date: 2026-01-15')).toBe('Needs a laptop. Joining Date: 2026-01-15');
    expect(emailRequestNote(null)).toBe('');
  });
});
