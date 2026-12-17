import { describe, expect, it } from 'vitest';
import { PDFDocument, PDFName, PDFString } from 'pdf-lib';
import { findCvLinks, parseCvProfile, withCvLinks } from '../../../supabase/functions/_shared/hrms/cvScreening.ts';

describe('parseCvProfile', () => {
  it('keeps stated details and normalises links', () => {
    const p = parseCvProfile({
      email: 'Someone@Mail.com',
      phone: '+977 9800000000',
      address: 'Kathmandu, Nepal',
      education: ['BBA, Tribhuvan University, 2022'],
      experience: 'Marketing Intern, Acme (2022–2023)',
      skills: ['SEO', 'SEO', ' Canva ', ''],
      projects: ['VLAN lab', 'VLAN lab', 'N/A'],
      certifications: ['Network Essentials (Cisco)'],
      languages: ['Nepali', 'English'],
      linkedin_url: 'linkedin.com/in/someone',
      portfolio_url: 'https://github.com/someone',
    });
    expect(p).toEqual({
      email: 'someone@mail.com',
      phone: '+977 9800000000',
      address: 'Kathmandu, Nepal',
      education: 'BBA, Tribhuvan University, 2022',
      experience: 'Marketing Intern, Acme (2022–2023)',
      skills: ['SEO', 'Canva'],
      projects: ['VLAN lab'],
      certifications: ['Network Essentials (Cisco)'],
      languages: ['Nepali', 'English'],
      linkedin_url: 'https://linkedin.com/in/someone',
      portfolio_url: 'https://github.com/someone',
    });
  });

  it('drops placeholders and unsafe links, and returns null when nothing is left', () => {
    expect(parseCvProfile({ phone: 'N/A', address: 'not stated', skills: [], email: 'nope', linkedin_url: 'javascript:alert(1)', portfolio_url: null })).toBeNull();
    expect(parseCvProfile(null)).toBeNull();
    expect(parseCvProfile('text')).toBeNull();
  });
});

async function pdfWithLinks(urls: string[], useObjectStreams: boolean): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage();
  const annots = urls.map((u, i) =>
    doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [0, i * 30, 100, i * 30 + 20], A: { Type: 'Action', S: 'URI', URI: PDFString.of(u) } })),
  );
  page.node.set(PDFName.of('Annots'), doc.context.obj(annots));
  return doc.save({ useObjectStreams });
}

describe('CV links', () => {
  it.each([false, true])('finds LinkedIn and portfolio behind clickable text (compressed: %s)', async (compressed) => {
    const bytes = await pdfWithLinks(['https://www.linkedin.com/in/sushan-aryal/', 'https://credly.com/badge/1', 'https://sushan.dev'], compressed);
    const links = await findCvLinks({ bytes, mime: 'application/pdf' }, null);
    expect(withCvLinks(null, links)).toMatchObject({ linkedin_url: 'https://www.linkedin.com/in/sushan-aryal/', portfolio_url: 'https://sushan.dev/' });
  });

  it('reads links written in the CV text and never overrides what the AI found', async () => {
    const links = await findCvLinks(null, 'Contact: me@mail.com | linkedin.com/in/sita | github.com/sita');
    expect(links).toEqual(['https://linkedin.com/in/sita', 'https://github.com/sita']);
    const ai = parseCvProfile({ phone: '1', portfolio_url: 'https://sita.me' });
    expect(withCvLinks(ai, links)).toMatchObject({ linkedin_url: 'https://linkedin.com/in/sita', portfolio_url: 'https://sita.me/' });
  });
});

describe('CV skills', () => {
  it('splits grouped skills into short items and leaves languages out', () => {
    const p = parseCvProfile({
      languages: ['English', 'Nepali'],
      skills: ['English', 'Negotiation', 'Tools & Frameworks: Burp Suite, Nmap', 'Networking: Tools & Simulations: Cisco Packet Tracer, GNS3; Security: Firewall setup (Cisco ASA), VPN'],
    });
    expect(p?.skills).toEqual(['Negotiation', 'Burp Suite', 'Nmap', 'Cisco Packet Tracer', 'GNS3', 'Firewall setup (Cisco ASA)', 'VPN']);
  });
});
