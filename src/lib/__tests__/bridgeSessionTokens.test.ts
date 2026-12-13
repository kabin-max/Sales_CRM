import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  issueDevSessionToken,
  renewDevSessionTokenIfStale,
  resolveActor,
  verifyDevSessionToken,
} from '../../../server/cmsBridge';

const db = () => ({
  profiles: [
    {
      id: 'u-1',
      email: 'd@digosolution.com',
      full_name: 'Deepa',
      role: 'marketing',
      department_code: 'marketing',
      org_role: 'team_lead',
      status: 'active',
    },
  ],
});

const resolve = (auth: string, devToken: string, devEnabled = true) =>
  resolveActor(auth, devToken, ['digosolution.com'], devEnabled, 'client-id', db as never);

afterEach(() => {
  vi.useRealTimers();
});

describe('CMS bridge identity errors', () => {
  it('reports a missing sign-in token as SIGN_IN_REQUIRED (not a Google requirement)', async () => {
    await expect(resolve('', '')).rejects.toThrow(/UNAUTHORIZED: SIGN_IN_REQUIRED/);
  });

  it('reports an expired dev quick-login token as TOKEN_EXPIRED', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-11T10:00:00Z'));
    const token = issueDevSessionToken('d@digosolution.com');
    vi.setSystemTime(new Date('2026-12-11T10:16:00Z'));
    await expect(resolve('', token)).rejects.toThrow(/UNAUTHORIZED: TOKEN_EXPIRED/);
  });

  it('rejects dev tokens when quick-login is disabled', async () => {
    const token = issueDevSessionToken('d@digosolution.com');
    await expect(resolve('', token, false)).rejects.toThrow(/SIGN_IN_REQUIRED/);
  });

  it('accepts a valid dev token', async () => {
    const token = issueDevSessionToken('d@digosolution.com');
    const actor = await resolve('', token);
    expect(actor.email).toBe('d@digosolution.com');
  });
});

describe('dev session sliding renewal', () => {
  it('renews only valid tokens older than five minutes', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-11T10:00:00Z'));
    const token = issueDevSessionToken('d@digosolution.com');
    expect(renewDevSessionTokenIfStale(token)).toBeNull();

    vi.setSystemTime(new Date('2026-12-11T10:06:00Z'));
    const renewed = renewDevSessionTokenIfStale(token);
    expect(renewed).toBeTruthy();
    expect(verifyDevSessionToken(renewed!)).toBe('d@digosolution.com');

    vi.setSystemTime(new Date('2026-12-11T10:20:00Z'));
    expect(renewDevSessionTokenIfStale(token)).toBeNull(); // expired: no renewal
    expect(renewDevSessionTokenIfStale('garbage')).toBeNull();
    expect(renewDevSessionTokenIfStale('')).toBeNull();
  });
});

describe('blog visibility for marketing employees', () => {
  it('shows all published posts plus the employee’s own drafts', async () => {
    const { filterRowsForActor } = await import('../../../server/cmsBridge');
    const elina = { id: 'e-1', email: 'e@digosolution.com', fullName: 'Elina', departmentCode: 'marketing', orgRole: 'employee' as const, status: 'active' };
    const rows = [
      { id: '1', status: 'published', author_id: 'cms-user', author_email: 'old@digosolution.com' },
      { id: '2', status: 'draft', author_id: 'cms-user', author_email: 'old@digosolution.com' },
      { id: '3', status: 'draft', author_id: 'e-1', author_email: 'e@digosolution.com' },
      { id: '4', status: 'awaiting_approval', author_id: null, author_email: 'E@digosolution.com'.toLowerCase() },
    ];
    expect(filterRowsForActor('blogs', rows, elina).map((r) => r.id)).toEqual(['1', '3', '4']);
    expect(filterRowsForActor('blogs', rows, { ...elina, departmentCode: 'sales' })).toEqual([]);
  });
});

describe('blog review overlay (Digo-CMS status constraint)', () => {
  it('shows a submitted draft as awaiting approval until published in Digo-CMS', async () => {
    const { applyOverlayToRows } = await import('../../../server/cmsBridge');
    const overlay = { blogs: { b1: { review_status: 'awaiting_approval' as const, submitted_at: '2026-12-11T10:00:00Z' } } };
    const [submitted] = applyOverlayToRows('blogs', [{ id: 'b1', status: 'draft' }], overlay);
    expect(submitted.status).toBe('awaiting_approval');
    expect(submitted.submitted_at).toBe('2026-12-11T10:00:00Z');
    expect(submitted).not.toHaveProperty('review_status');

    const [publishedElsewhere] = applyOverlayToRows('blogs', [{ id: 'b1', status: 'published' }], overlay);
    expect(publishedElsewhere.status).toBe('published');
    expect(publishedElsewhere).not.toHaveProperty('submitted_at');
  });
});

describe('pending revisions of live blog posts', () => {
  it('only copies editable content fields into a revision', async () => {
    const { pickBlogRevisionFields } = await import('../../../server/cmsBridge');
    expect(
      pickBlogRevisionFields({ title: 'T', content: '<p>x</p>', status: 'draft', author_email: 'x@y.z', id: '1', show_on_academy: true })
    ).toEqual({ title: 'T', content: '<p>x</p>', show_on_academy: true });
  });

  it('hides another author’s pending revision from employees but not from the author or Lead', async () => {
    const { filterRowsForActor } = await import('../../../server/cmsBridge');
    const base = { fullName: 'X', departmentCode: 'marketing', status: 'active' };
    const row = {
      id: 'p1',
      status: 'published',
      author_email: 'f@digosolution.com',
      pending_revision: { state: 'awaiting_approval', fields: { title: 'Secret edit' } },
    };
    const other = filterRowsForActor('blogs', [row], { ...base, id: 'e', email: 'e@digosolution.com', orgRole: 'employee' });
    expect(other[0]).not.toHaveProperty('pending_revision');
    const author = filterRowsForActor('blogs', [row], { ...base, id: 'f', email: 'f@digosolution.com', orgRole: 'employee' });
    expect(author[0]).toHaveProperty('pending_revision');
    const lead = filterRowsForActor('blogs', [row], { ...base, id: 'd', email: 'd@digosolution.com', orgRole: 'team_lead' });
    expect(lead[0]).toHaveProperty('pending_revision');
  });
});
