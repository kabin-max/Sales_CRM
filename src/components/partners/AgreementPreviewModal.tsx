import React from 'react';
import { X } from '@phosphor-icons/react';

export interface AgreementPreviewApplication {
  company_name?: string;
  companyName?: string;
  email?: string;
  company_address?: string;
  address?: string;
  phone_number?: string;
  phone?: string;
  pan_number?: string;
  vat_number?: string;
  full_name?: string;
  fullName?: string;
  contact_name?: string;
  contact_person?: string;
  designation?: string;
  digital_signature_url?: string;
  logo_url?: string;
  proposal_url?: string;
  partner_discount_rate?: number;
  created_at?: string;
  custom_title?: string;
}

interface AgreementPreviewModalProps {
  application?: AgreementPreviewApplication;
  onClose: () => void;
}

export const AgreementPreviewModal: React.FC<AgreementPreviewModalProps> = ({
  application = {},
  onClose,
}) => {
  const currentDate = application.created_at
    ? new Date(application.created_at).toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })
    : new Date().toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      });

  const companyName =
    application.company_name || application.companyName || '[Partner Company Name]';
  const addressText = application.company_address || application.address || '';
  const addressMatch =
    typeof addressText === 'string' ? addressText.match(/Address:\s*([\s\S]*)/) : null;
  const displayAddress = addressMatch
    ? addressMatch[1].trim()
    : addressText || '[Partner Address]';
  const panVatNumber = application.pan_number || application.vat_number || '[VAT/PAN No.]';
  const contactName =
    application.fullName ||
    application.full_name ||
    application.contact_name ||
    application.contact_person ||
    '[Authorized Representative]';
  const designation = application.designation || '[Authorized Signatory]';
  const phone = application.phone_number || application.phone || '[Phone Number]';
  const email = application.email || '[Business Email]';
  const logoUrl = application.logo_url || application.proposal_url || null;
  const signatureUrl = application.digital_signature_url || null;
  const discountRate = application.partner_discount_rate ?? 25;

  return (
    <div className="crm-modal-backdrop z-[60]" role="dialog" aria-modal="true" aria-label="Master Service Agreement Preview">
      <div className="crm-modal max-w-5xl h-[90dvh]">
        <div className="crm-modal-header">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Master Service Agreement Preview
            </h3>
            <p className="text-[11px] text-slate-500">
              {companyName} &bull; AWS Managed Support &amp; Billing
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close preview" className="crm-icon-btn">
            <X weight="bold" size={16} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto bg-slate-100 p-4 sm:p-6">
          <div className="mx-auto max-w-4xl rounded-xl border border-slate-200 bg-white shadow-sm font-serif text-slate-800 text-sm">
            {/* Cover Page */}
            <div className="relative flex min-h-[620px] flex-col items-center justify-center overflow-hidden border-b border-slate-200 bg-white p-8 md:p-12">
              <div
                className="pointer-events-none absolute right-0 top-0 h-full w-full bg-[#45ACDF]"
                style={{ clipPath: 'polygon(85% 0, 100% 0, 100% 45%)' }}
              />
              <div
                className="pointer-events-none absolute right-0 top-0 h-full w-full bg-[#E54D35]"
                style={{ clipPath: 'polygon(79% 0, 81.5% 0, 100% 55.5%, 100% 63%)' }}
              />
              <div
                className="pointer-events-none absolute left-0 top-0 h-full w-full bg-[#45ACDF]"
                style={{ clipPath: 'polygon(0 55%, 0 100%, 15% 100%)' }}
              />
              <div
                className="pointer-events-none absolute left-0 top-0 h-full w-full bg-[#E54D35]"
                style={{ clipPath: 'polygon(0 37%, 0 44.5%, 18.5% 100%, 21% 100%)' }}
              />

              <div className="relative z-10 flex w-full flex-col items-center text-center bg-white/85 md:bg-transparent p-6 rounded-xl">
                <div className="flex items-center justify-center gap-6 mb-16">
                  <img src="/logo.png" alt="Digo Solution" className="h-14 object-contain" />
                  <div className="h-12 w-px bg-[#E54D35]" />
                  {logoUrl ? (
                    <img
                      src={logoUrl}
                      alt={companyName}
                      className="h-12 max-w-[180px] object-contain"
                    />
                  ) : (
                    <span className="text-[#E54D35] font-bold text-lg uppercase tracking-wider font-sans">
                      {companyName}
                    </span>
                  )}
                </div>

                <h1 className="text-3xl md:text-4xl font-black text-[#60B3E0] tracking-wide mb-10 uppercase font-sans">
                  {application.custom_title || 'AWS PARTNERSHIP AGREEMENT'}
                </h1>

                <h3 className="text-[#60B3E0] font-bold text-xs mb-6 uppercase tracking-[0.3em] font-sans">
                  Between
                </h3>

                <h2 className="text-2xl md:text-3xl font-black text-[#E54D35] mb-4 font-sans">
                  Digo Solution Pvt. Ltd.
                </h2>

                <h3 className="text-[#60B3E0] font-bold text-lg mb-4 font-sans">&amp;</h3>

                <h2 className="text-2xl md:text-3xl font-black text-[#E54D35] uppercase font-sans">
                  {companyName}
                </h2>
              </div>
            </div>

            {/* Legal Clauses */}
            <div className="p-8 lg:p-12 space-y-4">
              <h3 className="text-center font-bold text-base uppercase mb-4">
                {application.custom_title ||
                  'AWS Cloud Billing & Managed Support Services Agreement'}
              </h3>

              <p className="text-justify">
                This AWS Cloud Billing &amp; Managed Support Services Agreement (the
                &ldquo;Agreement&rdquo;) is made and entered into on this{' '}
                <strong>{currentDate}</strong> (the &ldquo;Effective Date&rdquo;) by and between:
              </p>

              <p className="text-justify">
                (1) <strong>{companyName}</strong>, a company duly incorporated and existing under
                the laws of Nepal, bearing VAT/PAN Registration No. <strong>{panVatNumber}</strong>,
                having its registered office at <strong>{displayAddress}</strong> (hereinafter
                referred to as the &ldquo;Client&rdquo;); and
              </p>

              <p className="text-justify">
                (2) <strong>Digo Solution Pvt. Ltd.</strong>, a company duly incorporated and
                existing under the laws of Nepal, bearing Tax Registration No. 296483/079/080,
                having its registered office at New Baneshwor, Kathmandu, Nepal (hereinafter
                referred to as &ldquo;Digo Solution&rdquo;).
              </p>

              <h4 className="font-bold pt-2">RECITALS</h4>
              <p className="text-justify">
                WHEREAS, the Client requires reliable, well-managed, and cost-optimized cloud
                infrastructure, and Digo Solution is an AWS consulting partner offering consolidated
                billing, cost optimization, and managed technical support services.
              </p>

              <h4 className="font-bold pt-2">1. DEFINITIONS AND INTERPRETATION</h4>
              <p className="text-justify">
                <strong>1.1</strong> &ldquo;AWS&rdquo; means Amazon Web Services.{' '}
                <strong>1.2</strong> &ldquo;Cloud Resources&rdquo; means AWS infrastructure
                consumed under the consolidated billing arrangement. <strong>1.3</strong>{' '}
                &ldquo;Invoice Due Date&rdquo; means ten (10) days after invoice issuance.
              </p>

              <h4 className="font-bold pt-2">2. SERVICES OVERVIEW &amp; 3. SCOPE OF SERVICES</h4>
              <p className="text-justify">
                Digo Solution shall manage consolidated AWS billing, monthly invoice reconciliation,
                usage and cost optimization reviews, incident and query management, and periodic
                reporting, without modifying resources outside agreed scope without authorization.
              </p>

              <h4 className="font-bold pt-2">4. FEES, INVOICING AND PAYMENT</h4>
              <p className="text-justify">
                <strong>4.1 Service Charge:</strong> Client shall settle the AWS invoice amount
                attributable to its usage.
                {discountRate > 0 &&
                  ` Digo Solution shall apply a standing partner discount of ${discountRate}% on eligible AWS billing.`}
              </p>
              <p className="text-justify">
                <strong>4.2 Value-Added Tax:</strong> Client shall bear statutory VAT (13%) under
                the laws of Nepal. <strong>4.3 Payment Terms:</strong> Payment due within ten (10)
                days; overdue balances accrue 1.5% monthly interest with reminder notices at 20 and
                28 days and suspension rights after 30 days.
              </p>
              <p className="italic text-xs">
                Note: Discount and partner benefits apply under the one-year contract term.
              </p>

              <h4 className="font-bold pt-2">
                5. CONFIDENTIALITY &bull; 6. DATA PROTECTION &bull; 7. INTELLECTUAL PROPERTY
              </h4>
              <p className="text-justify">
                Confidentiality obligations survive termination for three (3) years. All Client
                workloads and data within AWS remain exclusive Client property.
              </p>

              <h4 className="font-bold pt-2">
                8. WARRANTIES &bull; 9. TERM &amp; TERMINATION &bull; 10. LIABILITY &bull; 11.
                GOVERNING LAW
              </h4>
              <p className="text-justify">
                Initial term of one (1) year with automatic renewal unless 30 days&apos; notice is
                provided. Governed by the laws of Nepal with exclusive jurisdiction in Kathmandu.
              </p>

              <h4 className="font-bold pt-2">12. NOTICES</h4>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 bg-slate-50 p-4 border border-slate-200 rounded text-xs">
                <div>
                  <p className="font-sans font-bold uppercase text-blue-700 mb-1.5">
                    To Partner (Client)
                  </p>
                  <p><strong>Company:</strong> {companyName}</p>
                  <p><strong>Address:</strong> {displayAddress}</p>
                  <p><strong>VAT/PAN:</strong> {panVatNumber}</p>
                  <p><strong>Contact:</strong> {contactName} ({designation})</p>
                  <p><strong>Phone:</strong> {phone}</p>
                  <p><strong>Email:</strong> {email}</p>
                </div>
                <div>
                  <p className="font-sans font-bold uppercase text-blue-700 mb-1.5">
                    To Service Provider
                  </p>
                  <p><strong>Company:</strong> Digo Solution Pvt. Ltd.</p>
                  <p><strong>Address:</strong> New Baneshwor, Kathmandu, Nepal</p>
                  <p><strong>Tax Reg No:</strong> 296483/079/080</p>
                  <p><strong>Point of Contact:</strong> Kabin Shrestha (Solutions Architect)</p>
                  <p><strong>Phone:</strong> +977 9810206598</p>
                  <p><strong>Email:</strong> kabin@digosolution.com</p>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-8 pt-6">
                <div className="border border-slate-200 p-4 rounded-lg bg-slate-50/50">
                  <p className="font-sans text-xs font-bold uppercase text-blue-700 mb-3">
                    For {companyName}
                  </p>
                  <div className="min-h-[56px] flex items-center mb-2">
                    {signatureUrl ? (
                      <img
                        src={signatureUrl}
                        alt="Partner Signature"
                        className="max-h-14 object-contain"
                      />
                    ) : (
                      <div className="w-full border-b border-dashed border-slate-300 pt-6 text-xs italic text-slate-400">
                        [Pending Digital Signature]
                      </div>
                    )}
                  </div>
                  <p className="text-xs"><strong>Name:</strong> {contactName}</p>
                  <p className="text-xs"><strong>Designation:</strong> {designation}</p>
                  <p className="text-xs"><strong>Date:</strong> {currentDate}</p>
                </div>

                <div className="border border-slate-200 p-4 rounded-lg bg-slate-50/50">
                  <p className="font-sans text-xs font-bold uppercase text-blue-700 mb-3">
                    For Digo Solution Pvt. Ltd.
                  </p>
                  <div className="min-h-[56px] flex items-center mb-2 font-serif italic text-lg font-bold text-slate-800">
                    Kabin Shrestha
                  </div>
                  <p className="text-xs"><strong>Name:</strong> Kabin Shrestha</p>
                  <p className="text-xs"><strong>Designation:</strong> Solutions Architect</p>
                  <p className="text-xs"><strong>Date:</strong> {currentDate}</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
