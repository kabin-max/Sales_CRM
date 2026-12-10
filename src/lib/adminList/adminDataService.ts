import type { Profile } from '@/types/crm';
import { crmStore } from '@/lib/crmStore';
import type { AdminListQuery, AdminListResult, AdminRecord } from './types';
import { finish, ownerFields, profileMap } from './records';

export type { AdminRecord } from './types';
export {
  applyFilters,
  finish,
  makeSummary,
  ownerFields,
  ownerFilterOptions,
  profileMap,
  sourceOptions,
  statusOptions,
} from './records';

export async function loadAdminRawData() {
  const [profiles, leads, clients, deals, activities, handoffs, dailyLogs, emailRequests] =
    await Promise.all([
      crmStore.getAdminProfiles(),
      crmStore.getAdminLeads(),
      crmStore.getAdminClients(),
      crmStore.getAdminDeals(),
      crmStore.getAdminActivities(),
      crmStore.getAdminHandoffTasks(),
      crmStore.getAdminDailyProgressLogs(),
      crmStore.getAdminEmailProvisioningRequests(),
    ]);
  return { profiles, leads, clients, deals, activities, handoffs, dailyLogs, emailRequests };
}

export async function loadAdminRecords(
  module: 'leads' | 'clients' | 'activities' | 'deals',
  query: AdminListQuery
): Promise<AdminListResult<AdminRecord>> {
  const all = await loadAdminRawData();
  const profiles = profileMap(all.profiles);
  let rows: AdminRecord[] = [];

  if (module === 'leads') {
    rows = all.leads.map((lead) => ({
      id: lead.id,
      raw: lead,
      ...ownerFields(profiles.get(lead.owner_id)),
      status: lead.status,
      source: lead.source,
      date: lead.created_at,
      searchText: [lead.name, lead.company_name, lead.email, lead.phone, lead.city].join(' '),
    }));
  } else if (module === 'clients') {
    rows = all.clients.map((client) => ({
      id: client.id,
      raw: client,
      ...ownerFields(profiles.get(client.owner_id)),
      status: client.is_deleted ? 'deleted' : 'active',
      source: client.source,
      date: client.created_at,
      searchText: [client.contact_name, client.company_name, client.email, client.phone].join(' '),
    }));
  } else if (module === 'activities') {
    rows = all.activities
      .filter((activity) => activity.is_task && !activity.is_deleted)
      .map((activity) => ({
        id: activity.id,
        raw: activity,
        ...ownerFields(profiles.get(activity.user_id)),
        status: activity.completed_at ? 'completed' : 'open',
        source: activity.type,
        date: activity.due_at || activity.occurred_at || activity.created_at,
        searchText: [activity.summary, activity.outcome, activity.type].join(' '),
      }));
  } else {
    rows = all.deals.map((deal) => ({
      id: deal.id,
      raw: deal,
      ...ownerFields(profiles.get(deal.owner_id)),
      status: deal.stage,
      source: deal.business_line || '',
      date: deal.created_at,
      searchText: [deal.title, deal.business_line, deal.stage].join(' '),
    }));
  }

  return finish(rows, query, module);
}

export type { Profile };