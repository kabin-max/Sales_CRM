import { crmStore } from '../crmStore';
import { createEmptyDatabaseState } from '../seedData';
import { createEmptyCmsDatabase, resetCmsLocalDb, saveCmsDb } from '../cmsService';
import { getCurrentMonthStartString, getKathmanduDateString, normalizeEmail, normalizePhone } from '../formatters';
import type { Profile } from '@/types/crm';

export const TEST_USERS = {
  ADMIN_AARAV: '11111111-1111-4111-8111-111111111111',
  SALES_SITA: '22222222-2222-4222-8222-222222222222',
  SALES_BIKASH: '33333333-3333-4333-8333-333333333333',
  SALES_RAMESH: '44444444-4444-4444-8444-444444444444',
  OPS_NITESH: '55555555-5555-4555-8555-555555555555',
  ACCOUNTS_SARITA: '66666666-6666-4666-8666-666666666666',
  MARKETING_AAYUSHA: '77777777-7777-4777-8777-777777777777',
  HR_PRAKASH: '88888888-8888-4888-8888-888888888888',
} as const;

export async function seedCrmTestState(): Promise<void> {
  await crmStore.resetLocalDb();
  const db = createEmptyDatabaseState();
  const nowIso = new Date().toISOString();
  const todayStr = getKathmanduDateString();
  const monthStart = getCurrentMonthStartString();
  const tomorrowIso = new Date(Date.now() + 86400000).toISOString();

  const profiles: Profile[] = [
    {
      id: TEST_USERS.ADMIN_AARAV,
      email: 'aarav@digosolution.com',
      full_name: 'Dipak Gautam (MD)',
      role: 'admin',
      status: 'active',
      created_at: nowIso,
      updated_at: nowIso,
    },
    {
      id: TEST_USERS.SALES_SITA,
      email: 'sita.sharma@digosolution.com',
      full_name: 'Sita Sharma',
      role: 'sales',
      status: 'active',
      created_at: nowIso,
      updated_at: nowIso,
    },
    {
      id: TEST_USERS.SALES_BIKASH,
      email: 'bikash.thapa@digosolution.com',
      full_name: 'Bikash Thapa',
      role: 'sales',
      status: 'active',
      created_at: nowIso,
      updated_at: nowIso,
    },
    {
      id: TEST_USERS.SALES_RAMESH,
      email: 'ramesh.kc@digosolution.com',
      full_name: 'Ramesh KC',
      role: 'sales',
      status: 'active',
      created_at: nowIso,
      updated_at: nowIso,
    },
    {
      id: TEST_USERS.OPS_NITESH,
      email: 'nitesh@digosolution.com',
      full_name: 'Er. Nitesh Regmi',
      role: 'ops',
      status: 'active',
      created_at: nowIso,
      updated_at: nowIso,
    },
    {
      id: TEST_USERS.ACCOUNTS_SARITA,
      email: 'sarita@digosolution.com',
      full_name: 'Sarita Aryal (CA)',
      role: 'accounts',
      status: 'active',
      created_at: nowIso,
      updated_at: nowIso,
    },
    {
      id: TEST_USERS.MARKETING_AAYUSHA,
      email: 'aayusha@digosolution.com',
      full_name: 'Aayusha Koirala',
      role: 'marketing',
      status: 'active',
      created_at: nowIso,
      updated_at: nowIso,
    },
    {
      id: TEST_USERS.HR_PRAKASH,
      email: 'prakash@digosolution.com',
      full_name: 'Prakash Joshi',
      role: 'hr',
      status: 'active',
      created_at: nowIso,
      updated_at: nowIso,
    },
  ];

  db.profiles = profiles;
  db.clients = [
    {
      id: 'cli-101',
      owner_id: TEST_USERS.SALES_SITA,
      contact_name: 'Nabin Shrestha',
      company_name: 'Test Alpha FinTech',
      phone: '+977 984-1284910',
      phone_normalized: normalizePhone('+977 984-1284910'),
      email: 'nabin@alphafintech.test',
      email_normalized: normalizeEmail('nabin@alphafintech.test'),
      address: 'Kathmandu',
      source: 'referral',
      tags: ['Enterprise'],
      notes: 'Test client 1',
      last_contacted_at: nowIso,
      is_deleted: false,
      created_by: TEST_USERS.SALES_SITA,
      created_at: nowIso,
      updated_at: nowIso,
    },
    {
      id: 'cli-102',
      owner_id: TEST_USERS.SALES_BIKASH,
      contact_name: 'Suman Maharjan',
      company_name: 'Test Beta Logistics',
      phone: '+977 980-1112233',
      phone_normalized: normalizePhone('+977 980-1112233'),
      email: 'suman@betalogistics.test',
      email_normalized: normalizeEmail('suman@betalogistics.test'),
      address: 'Lalitpur',
      source: 'website',
      tags: ['Cloud'],
      notes: 'Test client 2',
      last_contacted_at: nowIso,
      is_deleted: false,
      created_by: TEST_USERS.SALES_BIKASH,
      created_at: nowIso,
      updated_at: nowIso,
    },
  ];

  db.deals = [
    {
      id: 'deal-101',
      client_id: 'cli-101',
      owner_id: TEST_USERS.SALES_SITA,
      title: 'Alpha Cloud Retainer',
      stage: 'contacted',
      position: 1000,
      currency: 'NPR',
      deal_value: 400000,
      exchange_rate_to_npr: 1,
      deal_value_npr: 400000,
      business_line: 'Digo Solution',
      deal_type: 'monthly_recurring',
      next_step: 'Send AWS sizing review',
      next_step_date: todayStr,
      expected_close_date: todayStr,
      next_followup_date: todayStr,
      notes: '',
      is_deleted: false,
      created_by: TEST_USERS.SALES_SITA,
      created_at: nowIso,
      updated_at: nowIso,
    },
    {
      id: 'deal-102',
      client_id: 'cli-101',
      owner_id: TEST_USERS.SALES_SITA,
      title: 'Alpha Security Audit',
      stage: 'won',
      position: 2000,
      currency: 'NPR',
      deal_value: 300000,
      exchange_rate_to_npr: 1,
      deal_value_npr: 300000,
      business_line: 'Digo Solution',
      deal_type: 'one_time',
      next_step: 'Kickoff',
      next_step_date: todayStr,
      notes: '',
      is_deleted: false,
      created_by: TEST_USERS.SALES_SITA,
      created_at: nowIso,
      updated_at: nowIso,
    },
    {
      id: 'deal-103',
      client_id: 'cli-102',
      owner_id: TEST_USERS.SALES_BIKASH,
      title: 'Beta Kubernetes Migration',
      stage: 'discovery',
      position: 1000,
      currency: 'NPR',
      deal_value: 500000,
      exchange_rate_to_npr: 1,
      deal_value_npr: 500000,
      business_line: 'Digo Solution',
      deal_type: 'one_time',
      next_step: 'Technical discovery call',
      next_step_date: todayStr,
      notes: '',
      is_deleted: false,
      created_by: TEST_USERS.SALES_BIKASH,
      created_at: nowIso,
      updated_at: nowIso,
    },
  ];

  db.activities = [
    {
      id: 'act-101',
      client_id: 'cli-101',
      deal_id: 'deal-101',
      user_id: TEST_USERS.SALES_SITA,
      type: 'follow_up',
      summary: 'Review AWS proposal',
      occurred_at: tomorrowIso,
      is_task: true,
      due_at: tomorrowIso,
      completed_at: null,
      is_deleted: false,
      created_at: nowIso,
      updated_at: nowIso,
    },
    {
      id: 'act-102',
      client_id: 'cli-102',
      deal_id: 'deal-103',
      user_id: TEST_USERS.SALES_BIKASH,
      type: 'call',
      summary: 'Follow up with Beta CTO',
      occurred_at: tomorrowIso,
      is_task: true,
      due_at: tomorrowIso,
      completed_at: null,
      is_deleted: false,
      created_at: nowIso,
      updated_at: nowIso,
    },
  ];

  db.leads = [
    {
      id: 'lead-001',
      name: 'Rupesh Karki',
      company_name: 'Nabil FinTech Test',
      phone: '+977-9851012345',
      phone_normalized: normalizePhone('+977-9851012345'),
      email: 'rupesh.karki@nabilfintech.com.np',
      email_normalized: normalizeEmail('rupesh.karki@nabilfintech.com.np'),
      city: 'Kathmandu',
      pan: '301294821',
      source: 'website',
      interests: ['AWS resale/billing'],
      marketing_consent: true,
      notes: 'Interested in AWS consolidated billing',
      status: 'new',
      owner_id: TEST_USERS.SALES_SITA,
      followup_date: todayStr,
      estimated_value_npr: 250000,
      first_contacted_at: null,
      is_deleted: false,
      created_at: nowIso,
      updated_at: nowIso,
    },
    {
      id: 'lead-002',
      name: 'Dipendra Lama',
      company_name: 'Cloud Trek Test',
      phone: '+977-9849223344',
      phone_normalized: normalizePhone('+977-9849223344'),
      email: 'dipendra@cloudtrek.test',
      email_normalized: normalizeEmail('dipendra@cloudtrek.test'),
      city: 'Pokhara',
      pan: '301294999',
      source: 'referral',
      interests: ['DevOps/migration'],
      marketing_consent: true,
      notes: 'Migration scoping',
      status: 'contacted',
      owner_id: TEST_USERS.SALES_BIKASH,
      followup_date: todayStr,
      estimated_value_npr: 180000,
      first_contacted_at: nowIso,
      is_deleted: false,
      created_at: nowIso,
      updated_at: nowIso,
    },
  ];

  db.handoffTasks = [
    {
      id: 'ht-101',
      deal_id: 'deal-102',
      deal_title: 'Alpha Security Audit',
      client_id: 'cli-101',
      client_name: 'Nabin Shrestha',
      company_name: 'Test Alpha FinTech',
      deal_value_npr: 300000,
      business_line: 'Digo Solution',
      department: 'ops',
      task_type: 'aws_account_setup',
      title: 'Provision AWS Account & IAM',
      description: 'Setup AWS account for client.',
      status: 'pending',
      assigned_to: TEST_USERS.OPS_NITESH,
      assigned_name: 'Er. Nitesh Regmi',
      due_date: todayStr,
      created_at: nowIso,
      updated_at: nowIso,
    },
    {
      id: 'ht-102',
      deal_id: 'deal-102',
      deal_title: 'Alpha Security Audit',
      client_id: 'cli-101',
      client_name: 'Nabin Shrestha',
      company_name: 'Test Alpha FinTech',
      deal_value_npr: 300000,
      business_line: 'Digo Solution',
      department: 'accounts',
      task_type: 'invoice_issuance',
      title: 'Issue 13% VAT Invoice',
      description: 'Generate VAT invoice and track 1.5% TDS.',
      status: 'pending',
      assigned_to: TEST_USERS.ACCOUNTS_SARITA,
      assigned_name: 'Sarita Aryal (CA)',
      due_date: todayStr,
      invoice_amount_npr: 339000,
      tds_amount_npr: 4500,
      payment_status: 'unbilled',
      created_at: nowIso,
      updated_at: nowIso,
    },
  ];

  db.targets = [
    {
      id: 'tgt-sita',
      user_id: TEST_USERS.SALES_SITA,
      period_month: monthStart,
      revenue_target_npr: 1000000,
      clients_target: 5,
      deals_won_target: 5,
      daily_calls_target: 15,
      daily_meetings_target: 3,
      set_by: TEST_USERS.ADMIN_AARAV,
      created_at: nowIso,
      updated_at: nowIso,
    },
  ];

  crmStore.saveLocalDb(db);
  crmStore.setAuthenticatedActorProfile(profiles[0]);
}

export function seedCmsTestState(): void {
  resetCmsLocalDb();
  const db = createEmptyCmsDatabase();
  const nowIso = new Date().toISOString();
  const partnerId = 'partner-test-001';
  const ticketId = 'tck-test-1042';

  db.partnerProfiles = [
    {
      id: partnerId,
      company_name: 'Alpha Partner Test',
      email: 'billing@alphapartner.test',
      company_address: 'Kathmandu',
      onboarding_status: 'approved',
      agreement_status: 'approved',
      partner_discount_rate: 10,
      created_at: nowIso,
      partner_kyc: [],
      partner_contracts: [],
      partner_billing: [],
    },
  ];

  db.inquiries = [
    {
      id: 'inq-test-1',
      name: 'Nirmal Shrestha',
      company: 'Test Commerce',
      email: 'nirmal@testcommerce.np',
      subject: 'AWS Consolidated Billing Inquiry',
      message: 'Looking for NPR VAT billing.',
      status: 'new',
      assigned_to: null,
      created_at: nowIso,
    },
    {
      id: 'inq-test-2',
      name: 'Reema Thapa',
      company: 'Test FinServe',
      email: 'reema@testfinserve.np',
      subject: 'EKS Corporate Training',
      message: 'Need 4-week workshop.',
      status: 'new',
      assigned_to: null,
      created_at: nowIso,
    },
  ];

  db.supportTickets = [
    {
      id: ticketId,
      ticket_number: 'TKT-1042',
      partner_id: partnerId,
      subject: 'IAM Identity Center SSO setup',
      category: 'AWS / Cloud',
      priority: 'high',
      status: 'escalated',
      handler_mode: 'ai',
      escalation_reason: 'Architect review requested.',
      escalated_at: nowIso,
      last_message_at: nowIso,
      created_at: nowIso,
      partner_profiles: {
        id: partnerId,
        company_name: 'Alpha Partner Test',
        email: 'billing@alphapartner.test',
      },
    },
  ];

  db.supportMessages = [
    {
      id: 'msg-test-1',
      ticket_id: ticketId,
      sender_type: 'partner',
      sender_name: 'Alpha Partner Test',
      message: 'Need SSO permission set setup.',
      created_at: nowIso,
    },
  ];

  saveCmsDb(db);
}
