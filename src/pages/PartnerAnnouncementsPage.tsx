import React from 'react';
import { PartnerAnnouncementsTab } from '../components/partners/PartnerAnnouncementsTab';

export const PartnerAnnouncementsPage: React.FC = () => {
  return (
    <div className="crm-page">
      <div>
        <h2 className="font-display text-lg font-bold text-slate-900">Partner Announcements</h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Publish portal-wide announcements and updates for onboarded Digo partners.
        </p>
      </div>
      <PartnerAnnouncementsTab />
    </div>
  );
};

export default PartnerAnnouncementsPage;
