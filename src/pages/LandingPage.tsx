import React, { useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import {
  ShieldCheck,
  Kanban,
  Users,
  ArrowsLeftRight,
  DeviceMobile,
  CheckCircle,
  CurrencyCircleDollar,
  ArrowRight,
  CaretDown,
  BuildingOffice,
  Clock,
  LockKey,
  GoogleLogo,
  Handshake,
} from '@phosphor-icons/react';

export const LandingPage: React.FC = () => {
  // FAQ accordion state
  const [openFaq, setOpenFaq] = useState<number | null>(null);

  // Tagline reveal section observer
  const [wordsRevealed, setWordsRevealed] = useState(false);
  const taglineRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setWordsRevealed(true);
        }
      },
      { threshold: 0.3 }
    );

    if (taglineRef.current) {
      observer.observe(taglineRef.current);
    }
    return () => observer.disconnect();
  }, []);

  const taglineWords = [
    'Every',
    'lead.',
    'Every',
    'phone',
    'call.',
    'Every',
    'rupee',
    'closed.',
    'Owned',
    'forever',
    'by',
    'your',
    'company.',
  ];

  const faqs = [
    {
      q: 'What happens to clients and deals when a sales rep leaves Digo?',
      a: 'Zero data is lost. With our 1-click Atomic Portfolio Transfer Wizard, an administrator reassigns 100% of the departing rep’s client accounts, active deals, stage histories, and pending follow-up tasks to another active rep in a single transaction, immediately revoking access to prevent pipeline leakage.',
    },
    {
      q: 'How does the CRM prevent two reps from calling the same client?',
      a: 'The system normalizes all phone numbers (stripping +977 and 0 prefixes) and email addresses in real time. If a rep enters a phone number already registered, a safe collision alert shows who owns the account without leaking private deal notes or financial figures.',
    },
    {
      q: 'Can our team track deals in both Nepali Rupees and US Dollars?',
      a: 'Yes. Every deal supports NPR and USD natively. The system dynamically converts values based on Kathmandu central bank exchange rates (default 1 USD = Rs. 136.50) and computes weighted pipeline totals across both currencies.',
    },
    {
      q: 'Does it eliminate manual end-of-day Excel sales reports?',
      a: 'Completely. Every call, meeting, and stage transition logged during the day is automatically rolled up into your Daily Progress dashboard. Reps simply jot their daily highlights and blockers before signing off.',
    },
    {
      q: 'How is data security and audit compliance enforced?',
      a: 'All actions—deal creation, stage progression, client updates, and portfolio transfers—are written to an append-only, immutable audit trail. Soft-deleted records are preserved in a secure Trash Bin where only authorized administrators can restore them.',
    },
    {
      q: 'Can we try the system right now without setting up database credentials?',
      a: 'Yes! Click "Open Live Pipeline Demo" below to immediately test the full workspace using our built-in high-fidelity demo storage engine featuring 4 pre-configured sales personas.',
    },
  ];

  return (
    <div className="min-h-screen bg-white text-slate-900 font-sans selection:bg-blue-600 selection:text-white">
      {/* Top Announcement Bar */}
      <div className="border-b border-blue-100 bg-blue-50/70 px-4 py-2 text-center text-xs font-medium text-blue-900">
        <span>🇳🇵 Built specifically for Nepali enterprise sales teams and offshore retainers.</span>{' '}
        <Link to="/login" className="font-semibold underline decoration-blue-500 hover:text-blue-700 ml-1">
          Explore Demo Mode &rarr;
        </Link>
      </div>

      {/* Navigation Header */}
      <header className="sticky top-0 z-40 border-b border-slate-200/80 bg-white/95 px-6 py-4 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-600 text-white shadow-sm shadow-blue-500/20">
              <BuildingOffice weight="bold" className="h-5 w-5" />
            </div>
            <div>
              <span className="text-lg font-bold tracking-tight text-slate-900">
                DIGO <span className="text-blue-600 font-semibold">CRM</span>
              </span>
              <span className="hidden sm:inline-block ml-2 text-xs text-slate-700">| Revenue Protection</span>
            </div>
          </div>

          <nav className="hidden md:flex items-center gap-8 text-sm font-medium text-slate-600">
            <a href="#problem" className="hover:text-slate-900 transition-colors">Why It Matters</a>
            <a href="#preview" className="hover:text-slate-900 transition-colors">Monday Board</a>
            <a href="#benefits" className="hover:text-slate-900 transition-colors">Core Safeguards</a>
            <a href="#faq" className="hover:text-slate-900 transition-colors">FAQ</a>
          </nav>

          <div className="flex items-center gap-3">
            <Link
              to="/login"
              className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
            >
              Sign In
            </Link>
            <Link
              to="/dashboard"
              className="flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-blue-700 transition-colors"
            >
              <span>Live Pipeline</span>
              <ArrowRight weight="bold" size={14} />
            </Link>
          </div>
        </div>
      </header>

      {/* Hero Section (B5) */}
      <section className="relative overflow-hidden pt-20 pb-16 px-6 lg:pt-28 lg:pb-24">
        <div className="mx-auto max-w-4xl text-center">
          {/* Badge */}
          <div className="inline-flex items-center gap-2 rounded-full border border-blue-200 bg-blue-50/60 px-3.5 py-1 text-xs font-medium text-blue-700 mb-8">
            <ShieldCheck weight="bold" className="h-4 w-4" />
            <span>Zero Pipeline Loss • Company Owned Revenue Architecture</span>
          </div>

          {/* Heading with strict B5 typography & hero text gradient */}
          <h1 className="heading-1 max-w-3xl mx-auto tracking-tight mb-6">
            Stop losing client deals when{' '}
            <span className="hero-heading-light">sales reps walk out the door.</span>
          </h1>

          {/* Subtitle */}
          <p className="body-1 max-w-2xl mx-auto text-slate-600 mb-10 leading-relaxed">
            Digo Sales CRM turns fragile sales conversations on personal WhatsApp into an immutable company-owned revenue asset. Monday-style pipeline speed reps actually use every morning.
          </p>

          {/* Dual CTAs */}
          <div className="flex flex-col sm:flex-row items-center justify-center gap-4 mb-4">
            <Link
              to="/dashboard"
              className="w-full sm:w-auto flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-6 py-3.5 text-sm font-semibold text-white shadow-md shadow-blue-500/20 hover:bg-blue-700 transition-all hover:shadow-lg"
            >
              <span>Open Sales Pipeline Demo</span>
              <ArrowRight weight="bold" size={16} />
            </Link>
            <Link
              to="/login"
              className="w-full sm:w-auto flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-6 py-3.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
            >
              <GoogleLogo weight="bold" size={18} className="text-red-500" />
              <span>Sign in with Google</span>
            </Link>
          </div>

          {/* Micro-copy Reassurance */}
          <div className="flex items-center justify-center gap-4 text-xs text-slate-700">
            <span className="flex items-center gap-1">
              <CheckCircle weight="fill" className="h-3.5 w-3.5 text-emerald-500" /> Instant Google OAuth
            </span>
            <span>•</span>
            <span className="flex items-center gap-1">
              <CheckCircle weight="fill" className="h-3.5 w-3.5 text-emerald-500" /> Dual NPR & USD
            </span>
            <span>•</span>
            <span className="flex items-center gap-1">
              <CheckCircle weight="fill" className="h-3.5 w-3.5 text-emerald-500" /> 1-Click Handover
            </span>
          </div>
        </div>
      </section>

      {/* Metrics & Social Proof Strip (B6) */}
      <section className="border-y border-slate-200 bg-slate-50/70 py-10 px-6">
        <div className="mx-auto max-w-7xl grid grid-cols-2 md:grid-cols-4 gap-6 text-center">
          <div>
            <div className="font-mono text-3xl font-bold tracking-tight text-slate-900">100%</div>
            <div className="caption-5 text-slate-700 mt-1 uppercase tracking-wider">Company Record Retention</div>
          </div>
          <div>
            <div className="font-mono text-3xl font-bold tracking-tight text-blue-600">Rs. 18.4M+</div>
            <div className="caption-5 text-slate-700 mt-1 uppercase tracking-wider">Active Pipeline Tracked</div>
          </div>
          <div>
            <div className="font-mono text-3xl font-bold tracking-tight text-emerald-600">&lt; 1 Second</div>
            <div className="caption-5 text-slate-700 mt-1 uppercase tracking-wider">Duplicate Phone Protection</div>
          </div>
          <div>
            <div className="font-mono text-3xl font-bold tracking-tight text-purple-600">0 Spreadsheets</div>
            <div className="caption-5 text-slate-700 mt-1 uppercase tracking-wider">Manual Daily Reporting</div>
          </div>
        </div>
      </section>

      {/* Interactive Monday Board Teaser (B8 / Section B preview) */}
      <section id="preview" className="py-20 px-6 bg-white">
        <div className="mx-auto max-w-6xl">
          <div className="text-center mb-12">
            <h2 className="heading-2 text-slate-900 mb-3">
              Fast, clear, and organized like Monday.com
            </h2>
            <p className="body-2 text-slate-600 max-w-2xl mx-auto">
              Switch smoothly between a visual drag-and-drop Kanban board and a consolidated, stage-grouped revenue table.
            </p>
          </div>

          {/* Interactive Preview Container */}
          <div className="rounded-2xl border border-slate-200 bg-slate-900/5 p-3 shadow-xl">
            <div className="rounded-xl border border-slate-200 bg-white overflow-hidden shadow-xs">
              {/* Fake CRM Bar */}
              <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-3">
                <div className="flex items-center gap-2">
                  <span className="h-3 w-3 rounded-full bg-rose-400"></span>
                  <span className="h-3 w-3 rounded-full bg-amber-400"></span>
                  <span className="h-3 w-3 rounded-full bg-emerald-400"></span>
                  <span className="ml-3 text-xs font-semibold text-slate-700">Digo Monday Board — Q4 Corporate Deals</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="rounded bg-blue-100 px-2 py-0.5 text-[10px] font-bold text-blue-700">
                    Kathmandu NPT
                  </span>
                  <span className="font-mono text-xs font-semibold text-slate-800">
                    Total: Rs. 14,800,000
                  </span>
                </div>
              </div>

              {/* Sample Board Columns */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 p-6 bg-slate-50/50">
                {/* Column 1: Contacted */}
                <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-2xs">
                  <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-100">
                    <span className="text-xs font-bold text-blue-700">CONTACTED (3)</span>
                    <span className="font-mono text-xs font-semibold text-slate-600">Rs. 850,000</span>
                  </div>
                  <div className="space-y-2">
                    <div className="rounded-lg border border-slate-200 p-2.5 bg-white hover:border-blue-400 transition-colors">
                      <div className="text-xs font-bold text-slate-900">Bank of Kathmandu Migration</div>
                      <div className="text-[11px] text-slate-700">Nabil Bank PLC • Sita Sharma</div>
                      <div className="mt-2 flex items-center justify-between text-xs">
                        <span className="font-mono font-bold text-slate-900">Rs. 350,000</span>
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">4 days in stage</span>
                      </div>
                    </div>
                    <div className="rounded-lg border border-slate-200 p-2.5 bg-white hover:border-blue-400 transition-colors">
                      <div className="text-xs font-bold text-slate-900">Sanima Life Cloud Support</div>
                      <div className="text-[11px] text-slate-700">Sanima Life • Bikash Thapa</div>
                      <div className="mt-2 flex items-center justify-between text-xs">
                        <span className="font-mono font-bold text-slate-900">Rs. 500,000</span>
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">1 day in stage</span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Column 2: In Negotiation */}
                <div className="rounded-xl border border-amber-200 bg-amber-50/30 p-3 shadow-2xs">
                  <div className="flex items-center justify-between pb-2 mb-2 border-b border-amber-200">
                    <span className="text-xs font-bold text-amber-800">NEGOTIATION (2)</span>
                    <span className="font-mono text-xs font-semibold text-slate-600">Rs. 5,400,000</span>
                  </div>
                  <div className="space-y-2">
                    <div className="rounded-lg border border-amber-300 bg-white p-2.5 shadow-2xs">
                      <div className="text-xs font-bold text-slate-900">Himalayan Bank ERP Expansion</div>
                      <div className="text-[11px] text-slate-700">Himalayan Bank • Aarav Admin</div>
                      <div className="mt-2 flex items-center justify-between text-xs">
                        <span className="font-mono font-bold text-slate-900">Rs. 4,200,000</span>
                        <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">Contract Review</span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Column 3: Won */}
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/30 p-3 shadow-2xs">
                  <div className="flex items-center justify-between pb-2 mb-2 border-b border-emerald-200">
                    <span className="text-xs font-bold text-emerald-800">WON (Closed)</span>
                    <span className="font-mono text-xs font-semibold text-slate-600">Rs. 8,550,000</span>
                  </div>
                  <div className="space-y-2">
                    <div className="rounded-lg border border-emerald-300 bg-white p-2.5 shadow-2xs">
                      <div className="text-xs font-bold text-slate-900">Daraz Nepal Logistics SLA</div>
                      <div className="text-[11px] text-slate-700">Daraz Nepal • Ramesh KC</div>
                      <div className="mt-2 flex items-center justify-between text-xs">
                        <span className="font-mono font-bold text-emerald-700">Rs. 8,550,000</span>
                        <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">Won Oct 24</span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Bottom bar */}
              <div className="border-t border-slate-200 bg-slate-50 px-6 py-3 flex items-center justify-between text-xs text-slate-600">
                <span>Displaying live seed accounts for Kathmandu enterprise sales</span>
                <Link to="/dashboard" className="font-bold text-blue-600 hover:text-blue-700 flex items-center gap-1">
                  Launch Full Interactive Board &rarr;
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Tagline Reveal Section (B11) */}
      <section ref={taglineRef} className="py-24 px-6 bg-slate-900 text-white text-center">
        <div className="mx-auto max-w-4xl">
          <div className="caption-5 text-blue-400 uppercase tracking-widest mb-4">The Digo Guarantee</div>
          <div className="text-3xl sm:text-5xl font-bold tracking-tight leading-tight">
            {taglineWords.map((word, index) => (
              <span
                key={index}
                className={`inline-block mr-3 transition-all duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                  wordsRevealed
                    ? 'opacity-100 translate-y-0 text-white'
                    : 'opacity-20 translate-y-2 text-slate-600'
                }`}
                style={{ transitionDelay: `${index * 45}ms` }}
              >
                {word}
              </span>
            ))}
          </div>
          <p className="mt-8 text-sm text-slate-400 max-w-xl mx-auto">
            Build your team on enterprise stability. When people transition, client relationships and negotiation timelines stay intact inside Digo.
          </p>
        </div>
      </section>

      {/* 4 Outcome-Driven Benefits (B8) */}
      <section id="benefits" className="py-20 px-6 bg-slate-50/50">
        <div className="mx-auto max-w-7xl">
          <div className="text-center mb-16">
            <h2 className="heading-2 text-slate-900 mb-3">
              Engineered to safeguard revenue at every step
            </h2>
            <p className="body-2 text-slate-600 max-w-2xl mx-auto">
              Conventional CRMs make data entry a chore. Digo delivers high-speed workflows reps actually use, while giving company owners unbreakable control.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
            {/* Benefit 1 */}
            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs hover:border-slate-300 transition-all">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-blue-50 text-blue-600 mb-4">
                <ArrowsLeftRight weight="bold" size={24} />
              </div>
              <h3 className="text-base font-bold text-slate-900 mb-2">1-Click Atomic Offboarding</h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                When a sales rep resigns, reassign their entire portfolio of clients, active deals, and upcoming tasks in a single database transaction. Immediately revoke access with zero orphaned leads.
              </p>
            </div>

            {/* Benefit 2 */}
            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs hover:border-slate-300 transition-all">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600 mb-4">
                <DeviceMobile weight="bold" size={24} />
              </div>
              <h3 className="text-base font-bold text-slate-900 mb-2">Nepal Phone De-duplication</h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                Real-time checks strip +977 and 0 prefixes to halt duplicate lead registration before it happens. Informs reps who already owns the account without leaking private deal size or notes.
              </p>
            </div>

            {/* Benefit 3 */}
            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs hover:border-slate-300 transition-all">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-purple-50 text-purple-600 mb-4">
                <Clock weight="bold" size={24} />
              </div>
              <h3 className="text-base font-bold text-slate-900 mb-2">Daily Progress Rollup</h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                Every call logged, meeting held, and stage transition during the day auto-tallies into your daily sales log. Reps add brief end-of-day notes in under 60 seconds.
              </p>
            </div>

            {/* Benefit 4 */}
            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs hover:border-slate-300 transition-all">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-amber-50 text-amber-600 mb-4">
                <CurrencyCircleDollar weight="bold" size={24} />
              </div>
              <h3 className="text-base font-bold text-slate-900 mb-2">Dual NPR / USD Pipeline</h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                Seamlessly manage local corporate retainers in Nepali Rupees alongside offshore software contracts in US Dollars with live Kathmandu exchange conversion.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* 3-Step How It Works (B10) */}
      <section className="py-20 px-6 bg-white border-t border-slate-200">
        <div className="mx-auto max-w-5xl">
          <div className="text-center mb-16">
            <h2 className="heading-2 text-slate-900 mb-3">How Digo Sales CRM Works</h2>
            <p className="body-2 text-slate-600">Start organizing and protecting company pipeline in under 3 minutes.</p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-8 relative">
            <div className="text-center">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-600 font-mono text-xl font-bold text-white mb-4 shadow-sm">
                1
              </div>
              <h3 className="text-base font-bold text-slate-900 mb-2">Sign In with Google</h3>
              <p className="text-xs text-slate-600">
                Single sign-on via your Digo corporate Google workspace account. Immediate role assignment and zero password fatigue.
              </p>
            </div>

            <div className="text-center">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-900 font-mono text-xl font-bold text-white mb-4 shadow-sm">
                2
              </div>
              <h3 className="text-base font-bold text-slate-900 mb-2">Add or Import Leads</h3>
              <p className="text-xs text-slate-600">
                Create client accounts with automated duplicate phone and email detection. Link prospective deals and expected close values.
              </p>
            </div>

            <div className="text-center">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-600 font-mono text-xl font-bold text-white mb-4 shadow-sm">
                3
              </div>
              <h3 className="text-base font-bold text-slate-900 mb-2">Track, Close & Safeguard</h3>
              <p className="text-xs text-slate-600">
                Move cards along the Monday Kanban board. Every stage duration and call note is preserved company property forever.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* FAQ Accordion (B14) */}
      <section id="faq" className="py-20 px-6 bg-slate-50/50 border-t border-slate-200">
        <div className="mx-auto max-w-3xl">
          <div className="text-center mb-14">
            <h2 className="heading-2 text-slate-900 mb-3">Frequently Asked Questions</h2>
            <p className="body-2 text-slate-600">
              Clear answers on data ownership, security, and team workflow.
            </p>
          </div>

          <div className="space-y-3">
            {faqs.map((faq, idx) => {
              const isOpen = openFaq === idx;
              return (
                <div
                  key={idx}
                  className="rounded-xl border border-slate-200 bg-white overflow-hidden transition-colors"
                >
                  <button
                    onClick={() => setOpenFaq(isOpen ? null : idx)}
                    className="flex w-full items-center justify-between p-4 text-left font-semibold text-sm text-slate-900 hover:text-blue-600 transition-colors"
                  >
                    <span>{faq.q}</span>
                    <CaretDown
                      weight="bold"
                      size={14}
                      className={`text-slate-400 transition-transform duration-200 ${isOpen ? 'rotate-180 text-blue-600' : ''}`}
                    />
                  </button>
                  {isOpen && (
                    <div className="px-4 pb-4 pt-1 text-xs text-slate-600 leading-relaxed border-t border-slate-100 bg-slate-50/30">
                      {faq.a}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Final Conversion Section */}
      <section className="py-20 px-6 bg-blue-600 text-white text-center">
        <div className="mx-auto max-w-3xl">
          <h2 className="text-3xl font-bold tracking-tight mb-4">
            Protect your company’s sales relationships today
          </h2>
          <p className="text-sm text-blue-100 max-w-xl mx-auto mb-8">
            Experience the Monday-style pipeline built to ensure client deals, contact records, and revenue never vanish again.
          </p>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-4">
            <Link
              to="/dashboard"
              className="w-full sm:w-auto rounded-xl bg-white px-6 py-3.5 text-sm font-semibold text-blue-700 shadow-lg hover:bg-blue-50 transition-colors"
            >
              Open Live Pipeline Board
            </Link>
            <Link
              to="/login"
              className="w-full sm:w-auto rounded-xl border border-blue-400 bg-blue-700/60 px-6 py-3.5 text-sm font-semibold text-white hover:bg-blue-700 transition-colors"
            >
              Sign In with Team Account
            </Link>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-slate-200 bg-white py-10 px-6 text-xs text-slate-700">
        <div className="mx-auto max-w-7xl flex flex-col md:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <BuildingOffice weight="bold" className="h-4 w-4 text-blue-600" />
            <span className="font-bold text-slate-900">DIGO SALES CRM</span>
            <span>&copy; {new Date().getFullYear()} Digo Solutions Pvt. Ltd. Kathmandu, Nepal.</span>
          </div>
          <div className="flex items-center gap-6 text-slate-600">
            <Link to="/dashboard" className="hover:text-slate-900">Dashboard</Link>
            <Link to="/clients" className="hover:text-slate-900">Clients</Link>
            <Link to="/tasks" className="hover:text-slate-900">Tasks</Link>
            <Link to="/daily-progress" className="hover:text-slate-900">Daily Progress</Link>
            <Link to="/login" className="hover:text-slate-900 font-semibold text-blue-600">Admin Portal</Link>
          </div>
        </div>
      </footer>
    </div>
  );
};
