import React from 'react';
import { PartnerAnnouncementsTab } from '../components/partners/PartnerAnnouncementsTab';

export const PartnerAnnouncementsPage: React.FC = () => {
  return (
    <div className="crm-page">
      <p className="text-xs text-slate-500">
        Publish portal-wide announcements and updates for onboarded Digo partners.
      </p>
      <PartnerAnnouncementsTab />
    </div>
  );
};

export default PartnerAnnouncementsPage;
