import React from 'react';
import { Navigate, useLocation, useParams } from 'react-router-dom';
import { hrmsAvailable } from '@/lib/hrms/availability';
import { lazyPage } from '@/lib/lazyPage';

const JobApplicationsPage = lazyPage(() => import('../JobApplicationsPage'), 'JobApplicationsPage');
const EmployeeDirectoryPage = lazyPage(() => import('../workspace/EmployeeDirectoryPage'), 'EmployeeDirectoryPage');
const HrLeavePage = lazyPage(() => import('../workspace/LeavePages'), 'HrLeavePage');
const MyLeavePage = lazyPage(() => import('../workspace/LeavePages'), 'MyLeavePage');

/**
 * /hr/applications: once the HRMS backend is live the old page must not be
 * used (its stage dropdown writes the legacy status column, which migration
 * 027 makes read-only), so it forwards to Recruitment. Before that it stays.
 */
export const HrApplicationsEntry: React.FC = () => {
  const { careerId } = useParams<{ careerId?: string }>();
  if (!hrmsAvailable()) return <JobApplicationsPage />;
  const q = careerId ? `?job=${encodeURIComponent(careerId)}` : '';
  return <Navigate to={`/hr/recruitment/applications${q}`} replace />;
};

/** Recruitment needs the HRMS backend; without it, fall back to the old page. */
export const RecruitmentGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { pathname } = useLocation();
  if (hrmsAvailable()) return <>{children}</>;
  return <Navigate to={pathname.startsWith('/hr/recruitment/applications') ? '/hr/applications' : '/hr'} replace />;
};

/** Gate for Phase 6–10 HRMS screens; falls back when the flag is off. */
export const HrmsFeatureGate: React.FC<{ fallback?: string; children: React.ReactNode }> = ({ fallback = '/hr', children }) => {
  if (hrmsAvailable()) return <>{children}</>;
  return <Navigate to={fallback} replace />;
};

export const HrEmployeesEntry: React.FC<{ legacy: React.ReactNode }> = ({ legacy }) =>
  hrmsAvailable() ? <EmployeeDirectoryPage /> : <>{legacy}</>;

export const HrLeaveEntry: React.FC<{ legacy: React.ReactNode }> = ({ legacy }) =>
  hrmsAvailable() ? <HrLeavePage /> : <>{legacy}</>;

export const MyLeaveEntry: React.FC<{ legacy: React.ReactNode }> = ({ legacy }) =>
  hrmsAvailable() ? <MyLeavePage /> : <>{legacy}</>;
