import React from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { ProtectedRoute } from './components/auth/ProtectedRoute';
import { RoleGuard } from './components/auth/RoleGuard';
import { AppLayout } from './components/layout/AppLayout';
import { LandingPage } from './pages/LandingPage';
import { LoginPage } from './pages/LoginPage';
import { LeadsPage } from './pages/LeadsPage';
import { HandoffTasksPage } from './pages/HandoffTasksPage';
import { PipelinePage } from './pages/PipelinePage';
import { ClientsPage } from './pages/ClientsPage';
import { TasksPage } from './pages/TasksPage';
import { DailyProgressPage } from './pages/DailyProgressPage';
import { QuotationsPage } from './pages/QuotationsPage';
import { PublicQuoteAcceptancePage } from './pages/PublicQuoteAcceptancePage';
import { TeamPage } from './pages/admin/TeamPage';
import { AuditSecurityPage } from './pages/admin/AuditSecurityPage';
import { UserRole } from './types/crm';

export const App: React.FC = () => {
  return (
    <Routes>
      {/* Public Routes */}
      <Route path="/" element={<LandingPage />} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/quote/:token" element={<PublicQuoteAcceptancePage />} />

      {/* Authenticated Workspace */}
      <Route
        element={
          <ProtectedRoute>
            <AppLayout />
          </ProtectedRoute>
        }
      >
        <Route path="/leads" element={<LeadsPage />} />
        <Route path="/pipeline" element={<PipelinePage />} />
        <Route path="/clients" element={<ClientsPage />} />
        <Route path="/quotations" element={<QuotationsPage />} />
        <Route path="/tasks" element={<TasksPage />} />
        <Route path="/handoff" element={<HandoffTasksPage />} />
        <Route path="/daily-progress" element={<DailyProgressPage />} />

        {/* Protected Admin Routes */}
        <Route
          path="/admin/team"
          element={
            <RoleGuard requiredRole={UserRole.ADMIN}>
              <TeamPage />
            </RoleGuard>
          }
        />
        <Route
          path="/admin/audit-security"
          element={
            <RoleGuard requiredRole={UserRole.ADMIN}>
              <AuditSecurityPage />
            </RoleGuard>
          }
        />
      </Route>

      {/* 404 Catch-All */}
      <Route path="*" element={<Navigate to="/pipeline" replace />} />
    </Routes>
  );
};

export default App;
