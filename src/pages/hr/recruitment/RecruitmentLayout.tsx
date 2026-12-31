import React, { useMemo } from 'react';
import { Navigate, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '@/context/AuthContext';
import { hrApi, type HrMe, type Person } from '@/lib/hrms/api';
import { isTeamLeadProfile } from '@/lib/rbac/permissions';
import { ErrorState, Loading, RecruitmentContext, useHrLoad, type RecruitmentSession } from './ui';

interface Tab {
  to: string;
  label: string;
  show: (s: RecruitmentSession) => boolean;
}

const TABS: Tab[] = [
  { to: '/hr/recruitment', label: 'Overview', show: () => true },
  { to: '/hr/recruitment/applications', label: 'Candidates', show: (s) => s.me.can.manage_recruitment },
  { to: '/hr/recruitment/jobs', label: 'Job Openings', show: (s) => s.me.can.manage_recruitment },
  { to: '/hr/recruitment/interviews', label: 'Interviews', show: () => true },
  { to: '/hr/recruitment/onboarding', label: 'Onboarding', show: (s) => s.me.can.manage_recruitment },
  { to: '/hr/recruitment/approvals', label: 'Approvals', show: () => true },
  { to: '/hr/recruitment/templates', label: 'Email Templates', show: (s) => s.me.can.manage_recruitment },
  { to: '/hr/recruitment/settings', label: 'Settings', show: (s) => s.me.can.administer_hr },
];

/**
 * Who may open recruitment: HR (recruiters), admins, approvers / finance, and
 * department team leads (interviewers and hiring managers). Regular employees
 * do not get interviews and hiring.
 */
export function canOpenRecruitment(me: HrMe, isTeamLead: boolean): boolean {
  return isTeamLead || me.can.manage_recruitment || me.can.admin || me.can.final_approve || me.can.finance;
}

/**
 * Shell for every recruitment screen. What each person can see and do inside
 * is decided by the server (`/me` only mirrors it).
 */
export const RecruitmentLayout: React.FC = () => {
  const { profile } = useAuth();
  const { pathname } = useLocation();
  const isTeamLead = isTeamLeadProfile(profile);
  const { data, error, loading, reload } = useHrLoad(async () => {
    const me = await hrApi.me();
    const people: Person[] = me.can.manage_recruitment ? await hrApi.people() : [];
    return { me, people };
  }, []);

  const session = useMemo<RecruitmentSession | null>(() => {
    if (!data) return null;
    const byId = new Map(data.people.map((p) => [p.id, p.full_name]));
    return { ...data, personName: (id) => (id ? byId.get(id) ?? 'Unknown' : '—') };
  }, [data]);

  if (session && !canOpenRecruitment(session.me, isTeamLead)) return <Navigate to="/" replace />;

  // A hidden tab's address must not open its screen either: send the person
  // home, as for any other page they may not open. The "new job" form follows its
  // tab, but single records stay open: interviewers and hiring managers reach
  // their own, and the server checks each one.
  const tabPath = pathname.replace(/\/+$/, '').replace(/\/new$/, '');
  const tab = TABS.find((t) => t.to === tabPath);
  if (session && tab && !tab.show(session)) return <Navigate to="/" replace />;

  if (!session) {
    return (
      <div className="crm-page">
        <div className="crm-card">
          {error && !loading ? (
            <ErrorState message={error} onRetry={reload} />
          ) : (
            <>
              <p role="status" className="px-4 pt-4 text-xs text-slate-500">Checking your access…</p>
              <Loading />
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <RecruitmentContext.Provider value={session}>
      <div className="crm-page">
        <nav aria-label="Recruitment" className="-mx-1 flex gap-1 overflow-x-auto border-b border-slate-200 pb-px">
          {TABS.filter((t) => t.show(session)).map((t) => (
            <NavLink
              key={t.to}
              to={t.to}
              end={t.to === '/hr/recruitment'}
              className={({ isActive }) =>
                `whitespace-nowrap rounded-t-md px-3 py-2 text-xs font-semibold transition-colors ${
                  isActive ? 'border-b-2 border-blue-600 text-blue-700' : 'text-slate-500 hover:text-slate-800'
                }`
              }
            >
              {t.label}
            </NavLink>
          ))}
        </nav>
        <Outlet />
      </div>
    </RecruitmentContext.Provider>
  );
};
