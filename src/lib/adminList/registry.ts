import { crmStore } from '@/lib/crmStore';
import { salesLeadsConfig } from './salesLeads';
import { salesClientsConfig, salesDealsConfig, salesFollowUpsConfig } from './salesModules';
import { salesInquiriesConfig, salesPartnersConfig } from './salesMoreModules';
import { supportInquiriesConfig, supportTicketsConfig } from './supportModules';
import { supportConsultationsConfig, supportOpsHandoffsConfig } from './supportMoreModules';
import { marketingBlogsConfig, marketingCareersConfig, marketingPartnerListingsConfig } from './marketingModules';
import { hrApplicationsConfig, hrLeaveRequestsConfig } from './hrModules';
import { hrEmailRequestsConfig, hrEmployeesConfig } from './hrMoreModules';
import { financeAccountsHandoffsConfig, financeBillingConfig } from './financeModules';
import { workspaceDailyLogsConfig, workspaceLeaveConfig, workspaceRequestsConfig } from './workspaceModules';
import type { AdminModuleConfig } from './types';

export const ADMIN_MODULES: Record<string, AdminModuleConfig<any>> = {
  'sales-leads': salesLeadsConfig,
  'sales-clients': salesClientsConfig,
  'sales-follow-ups': salesFollowUpsConfig,
  'sales-deals': salesDealsConfig,
  'sales-partners': salesPartnersConfig,
  'sales-inquiries': salesInquiriesConfig,
  'support-tickets': supportTicketsConfig,
  'support-inquiries': supportInquiriesConfig,
  'support-consultations': supportConsultationsConfig,
  'support-ops-handoffs': supportOpsHandoffsConfig,
  'marketing-blogs': marketingBlogsConfig,
  'marketing-careers': marketingCareersConfig,
  'marketing-partner-listings': marketingPartnerListingsConfig,
  'hr-applications': hrApplicationsConfig,
  'hr-leave-requests': hrLeaveRequestsConfig,
  'hr-email-requests': hrEmailRequestsConfig,
  'hr-employees': hrEmployeesConfig,
  'finance-billing': financeBillingConfig,
  'finance-accounts-handoffs': financeAccountsHandoffsConfig,
  'workspace-daily-logs': workspaceDailyLogsConfig,
  'workspace-leave': workspaceLeaveConfig,
  'workspace-requests': workspaceRequestsConfig,
};

export function getAdminModuleConfig(id: string): AdminModuleConfig<any> | undefined {
  return ADMIN_MODULES[id];
}

export { crmStore };