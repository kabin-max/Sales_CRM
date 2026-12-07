import React, { useState, useEffect, useCallback } from 'react';
import { cmsService } from '../../lib/cmsService';
import { supabase, isSupabaseConfigured, cmsRealtimeClient } from '../../lib/supabase';
import { PartnerInquiriesTab } from '../../components/partners/PartnerInquiriesTab';
import { PartnerPortalManagementTab } from '../../components/partners/PartnerPortalManagementTab';
import { PartnerAgreementsTab } from '../../components/partners/PartnerAgreementsTab';
import { PartnerAnnouncementsTab } from '../../components/partners/PartnerAnnouncementsTab';

type OnboardingTab = 'inquiries' | 'portal' | 'agreements' | 'announcements';

export const PartnerOnboardingPage: React.FC = () => {
  const [activeTab, setActiveTab] = useState<OnboardingTab>('inquiries');
  const [pendingAgreementsCount, setPendingAgreementsCount] = useState(0);

  const fetchPendingAgreementsCount = useCallback(async () => {
    try {
      const viewed: string[] = JSON.parse(
        localStorage.getItem('admin_viewed_agreements') || '[]'
      );
      const profiles = await cmsService.listPartnerProfiles();
      let unhandled = 0;
      profiles.forEach((p) => {
        const isPending = ['pending_approval', 'pending_signature', 'draft'].includes(
          p.agreement_status
        );
        if (isPending && !viewed.includes(p.id)) {
          unhandled++;
        }
      });
      setPendingAgreementsCount(unhandled);
    } catch {
      // ignore badge calc errors
    }
  }, []);

  useEffect(() => {
    fetchPendingAgreementsCount();
    window.addEventListener('cms-data-updated', fetchPendingAgreementsCount);

    const rtClient = cmsRealtimeClient ?? (isSupabaseConfigured ? supabase : null);
    let channel: ReturnType<NonNullable<typeof rtClient>['channel']> | null = null;
    if (rtClient) {
      channel = rtClient
        .channel('realtime-agreements-badge')
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'partner_profiles' },
          fetchPendingAgreementsCount
        )
        .subscribe();
    }

    return () => {
      window.removeEventListener('cms-data-updated', fetchPendingAgreementsCount);
      if (channel && rtClient) rtClient.removeChannel(channel);
    };
  }, [fetchPendingAgreementsCount]);

  return (
    <div className="crm-page">
      <div>
        <h2 className="font-display text-lg font-bold text-slate-900">Partner Management</h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Manage partner applications, KYC &amp; portal onboarding, legal agreements, and portal
          announcements.
        </p>
      </div>

      {/* Tab Switcher */}
      <div className="flex flex-wrap border-b border-slate-200 gap-1">
        <button
          type="button"
          onClick={() => setActiveTab('inquiries')}
          className={`border-b-2 px-4 py-2.5 text-xs font-semibold transition-colors ${
            activeTab === 'inquiries'
              ? 'border-blue-600 text-blue-600'
              : 'border-transparent text-slate-500 hover:text-slate-900'
          }`}
        >
          Partner Inquiries
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('portal')}
          className={`border-b-2 px-4 py-2.5 text-xs font-semibold transition-colors ${
            activeTab === 'portal'
              ? 'border-blue-600 text-blue-600'
              : 'border-transparent text-slate-500 hover:text-slate-900'
          }`}
        >
          Partner Portal Management
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('agreements')}
          className={`border-b-2 px-4 py-2.5 text-xs font-semibold transition-colors flex items-center gap-1.5 ${
            activeTab === 'agreements'
              ? 'border-blue-600 text-blue-600'
              : 'border-transparent text-slate-500 hover:text-slate-900'
          }`}
        >
          <span>Agreements</span>
          {pendingAgreementsCount > 0 && (
            <span className="rounded-full bg-rose-500 px-1.5 py-0.5 text-[10px] font-bold text-white tabular-nums">
              {pendingAgreementsCount}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('announcements')}
          className={`border-b-2 px-4 py-2.5 text-xs font-semibold transition-colors ${
            activeTab === 'announcements'
              ? 'border-blue-600 text-blue-600'
              : 'border-transparent text-slate-500 hover:text-slate-900'
          }`}
        >
          Announcements
        </button>
      </div>

      <div>
        {activeTab === 'inquiries' && <PartnerInquiriesTab />}
        {activeTab === 'portal' && <PartnerPortalManagementTab />}
        {activeTab === 'agreements' && (
          <PartnerAgreementsTab onBadgeUpdate={fetchPendingAgreementsCount} />
        )}
        {activeTab === 'announcements' && <PartnerAnnouncementsTab />}
      </div>
    </div>
  );
};
