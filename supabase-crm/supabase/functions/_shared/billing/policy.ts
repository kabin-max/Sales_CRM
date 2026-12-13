/**
 * Partner billing — who may do what. Enforced in BillingCore for every request,
 * so a direct API call cannot bypass the UI.
 *
 *                       view  create  edit                     change status  send to portal  AWS account list
 *   admin                ✓      ✓     any unpaid bill               ✓              ✓               ✓
 *   finance team lead    ✓      ✓     any unpaid bill               ✓              ✓               ✓
 *   finance employee     ✓      ✓     own bills while pending       –              ✓               ✓
 *   anyone else          –      –     –                             –              –               –
 *
 * A bill that has been sent to the partner's portal can no longer be edited.
 *
 * These codes are kept outside src/lib/rbac PERMISSIONS (that list is mirrored in
 * the shared Digo database, which this feature must not change).
 */
import { normalizeDept, normalizeOrgRole } from '../policy.ts';
import type { Actor } from '../types.ts';
import type { BillRow } from './types.ts';

export interface BillingPermissionSet {
  view: boolean;
  create: boolean;
  /** Edit any bill that is not paid. */
  edit_any: boolean;
  /** Edit bills you created, while they are still pending. */
  edit_own_pending: boolean;
  change_status: boolean;
  /** Send a bill to the partner's Partner Portal (and the Digo CMS billing email). */
  send_to_portal: boolean;
  /** Link AWS account IDs to partners. */
  manage_aws_accounts: boolean;
}

const NONE: BillingPermissionSet = {
  view: false,
  create: false,
  edit_any: false,
  edit_own_pending: false,
  change_status: false,
  send_to_portal: false,
  manage_aws_accounts: false,
};
const ALL: BillingPermissionSet = {
  view: true,
  create: true,
  edit_any: true,
  edit_own_pending: true,
  change_status: true,
  send_to_portal: true,
  manage_aws_accounts: true,
};

export function resolveBillingPermissions(actor: Actor): BillingPermissionSet {
  if (actor.status !== 'active') return NONE;
  const dept = normalizeDept(actor.department_code);
  const role = normalizeOrgRole(dept, actor.org_role);
  if (role === 'admin') return ALL;
  if (dept !== 'finance') return NONE;
  if (role === 'team_lead') return ALL;
  return { ...ALL, edit_any: false, change_status: false };
}

/** null = allowed; otherwise the reason it is not. */
export function editBlockReason(actor: Actor, perms: BillingPermissionSet, bill: BillRow): string | null {
  if (bill.portal_bill_id) return 'This bill was sent to the partner\'s portal, so it can no longer be edited.';
  if (bill.payment_status === 'paid') return 'Paid bills are locked. Change the status first if the bill must be corrected.';
  if (perms.edit_any) return null;
  if (!perms.edit_own_pending) return 'You do not have permission to edit bills.';
  if (bill.created_by_email.toLowerCase() !== actor.email.toLowerCase()) return 'You can only edit bills you created.';
  if (bill.payment_status !== 'pending') return 'You can only edit bills that are still pending.';
  return null;
}
