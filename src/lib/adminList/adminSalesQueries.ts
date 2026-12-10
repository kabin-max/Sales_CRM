import { getFollowUpDueStatus, type FollowUpDueStatus } from '@/lib/formatters';
import type { Activity, Client, Lead, Profile } from '@/types/crm';
import { crmStore } from '@/lib/crmStore';
import { ownerFields } from './records';

export interface AdminSalesSnapshot {
  leads: Lead[];
  clients: Client[];
  followUps: Activity[];
  profiles: Profile[];
  owners: Map<string, Profile>;
  totalLeads: number;
  waitingCallLeads: number;
  convertedLeads: number;
  conversionRatePct: number;
  totalClients: number;
  convertedClients: number;
  openFollowUps: number;
  upcomingFollowUps: number;
  overdueFollowUps: number;
  dueTodayFollowUps: number;
  completedFollowUps: number;
}

export function isFollowUpTask(activity: Activity): boolean {
  return Boolean(activity.is_task) && !activity.is_deleted;
}

export function isOpenFollowUp(activity: Activity): boolean {
  return isFollowUpTask(activity) && !activity.completed_at;
}

export function followUpDueStatus(activity: Activity, now?: Date): FollowUpDueStatus {
  return getFollowUpDueStatus(activity, now);
}

export function computeAdminSalesCounts(input: {
  leads: readonly Lead[];
  clients: readonly Client[];
  activities: readonly Activity[];
  now?: Date;
}): Omit<
  AdminSalesSnapshot,
  'leads' | 'clients' | 'followUps' | 'profiles' | 'owners'
> {
  const activeLeads = input.leads.filter((lead) => !lead.is_deleted);
  const activeClients = input.clients.filter((client) => !client.is_deleted);
  const followUps = input.activities.filter(isFollowUpTask);
  const open = followUps.filter(isOpenFollowUp);

  const totalLeads = activeLeads.length;
  const convertedLeads = activeLeads.filter((lead) => lead.status === 'converted').length;
  const waitingCallLeads = activeLeads.filter((lead) => lead.status === 'new').length;
  const totalClients = activeClients.length;
  const convertedClients = activeClients.filter((client) => Boolean(client.source_lead_id)).length;

  let overdueFollowUps = 0;
  let dueTodayFollowUps = 0;
  let upcomingFollowUps = 0;
  let completedFollowUps = 0;
  for (const activity of followUps) {
    const status = getFollowUpDueStatus(activity, input.now);
    if (status === 'completed') completedFollowUps += 1;
    else if (status === 'overdue') overdueFollowUps += 1;
    else if (status === 'today') dueTodayFollowUps += 1;
    else upcomingFollowUps += 1;
  }

  return {
    totalLeads,
    waitingCallLeads,
    convertedLeads,
    conversionRatePct: totalLeads > 0 ? Math.round((convertedLeads / totalLeads) * 100) : 0,
    totalClients,
    convertedClients,
    openFollowUps: open.length,
    upcomingFollowUps: dueTodayFollowUps + upcomingFollowUps,
    overdueFollowUps,
    dueTodayFollowUps,
    completedFollowUps,
  };
}

/**
 * Single source of truth for every Admin Sales surface:
 * /admin/sales/dashboard, /admin/sales/leads, /admin/sales/clients,
 * /admin/sales/follow-ups, and the /admin Sales summary card.
 */
export async function loadAdminSalesSnapshot(): Promise<AdminSalesSnapshot> {
  const [leads, clients, activities, profiles] = await Promise.all([
    crmStore.getAdminLeads(),
    crmStore.getAdminClients(),
    crmStore.getAdminActivities(),
    crmStore.getAdminProfiles(),
  ]);
  const owners = new Map(profiles.map((profile) => [profile.id, profile]));
  const counts = computeAdminSalesCounts({
    leads,
    clients,
    activities,
    now: new Date(),
  });
  return {
    leads,
    clients,
    followUps: activities.filter(isFollowUpTask),
    profiles,
    owners,
    ...counts,
  };
}

export function ownerFor(snapshot: AdminSalesSnapshot, ownerId?: string | null) {
  return ownerFields(ownerId ? snapshot.owners.get(ownerId) : undefined);
}

export const ADMIN_SALES_LINKS = {
  dashboard: '/admin/sales/dashboard',
  leads: '/admin/sales/leads',
  clients: '/admin/sales/clients',
  followUps: '/admin/sales/follow-ups',
  deals: '/admin/sales/deals',
} as const;