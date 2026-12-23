/** Dev server: company-account requests travel between HR's store and the CRM dev DB (one table in Supabase). */
import { describe, expect, it } from 'vitest';
import { MemoryHrRepo } from '../../../supabase/functions/_shared/hrms/memoryRepo';
import { missingEmailRequests, pullEmailDecisions } from '../../../server/hrmsDevPlugin';

describe('dev email request bridge', () => {
  it('shows HR requests to Admin once and brings the decision back', async () => {
    const repo = new MemoryHrRepo();
    const req = await repo.insert<{ id: string }>('email_provisioning_requests', {
      full_name: 'Asha', requested_company_email: 'asha@digosolution.com', personal_email: 'asha@example.com', phone: null, job_title: 'Associate',
      department_id: 'dev-dept-sales', department_code: 'sales', requested_by: 'hr-1', notes: null, status: 'pending', created_at: '2026-11-01T00:00:00Z',
    });
    const db = { profiles: [{ id: 'hr-1', full_name: 'Gita' }] };
    const missing = await missingEmailRequests(repo, db);
    expect(missing).toMatchObject([{ id: req.id, department_id: 'sales', requested_by_name: 'Gita', status: 'pending', org_role: 'employee' }]);
    const shared = { ...db, emailProvisioningRequests: missing };
    expect(await missingEmailRequests(repo, shared)).toEqual([]);

    await pullEmailDecisions(repo, shared); // still pending
    expect(await repo.get('email_provisioning_requests', req.id)).toMatchObject({ status: 'pending' });
    await pullEmailDecisions(repo, { ...db, emailProvisioningRequests: [{ ...missing[0], status: 'provisioned', provisioned_email: 'asha@digosolution.com', provisioned_user_id: 'emp-9' }] });
    expect(await repo.get('email_provisioning_requests', req.id)).toMatchObject({ status: 'provisioned', provisioned_user_id: 'emp-9' });
    await pullEmailDecisions(repo, shared); // an old copy must not undo it
    expect(await repo.get('email_provisioning_requests', req.id)).toMatchObject({ status: 'provisioned' });
  });
});
