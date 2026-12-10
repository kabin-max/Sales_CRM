import type { AdminRecord } from './types';
import { dateColumn, ownerColumn, personColumn, statusColumn } from './columnBuilders';
import { createModuleConfig, buildOwnerMap } from './moduleFactory';
import { ownerFields } from './records';

export const marketingBlogsConfig = createModuleConfig({
  id: 'marketing-blogs',
  title: 'All Blogs',
  description: 'All blog posts by author and status: published, draft, and review.',
  route: '/admin/marketing/blogs',
  label: 'blogs',
  columns: [
    personColumn('blog', 'Article',
      (row) => (row.raw as { title?: string }).title || '—',
      (row) => {
        const blog = row.raw as { author_name?: string; category?: string };
        return [blog.author_name, blog.category].filter(Boolean).join(' · ');
      }),
    ownerColumn(),
    statusColumn(),
    dateColumn(),
  ],
  statusOptions: [
    { value: 'all', label: 'All statuses' },
    { value: 'published', label: 'Published' },
    { value: 'awaiting_approval', label: 'Awaiting Approval' },
    { value: 'draft', label: 'Draft' },
  ],
  sourceOptions: [
    { value: 'all', label: 'All categories' },
    { value: 'Product Updates', label: 'Product Updates' },
    { value: 'Industry Insights', label: 'Industry Insights' },
    { value: 'Case Studies', label: 'Case Studies' },
    { value: 'Company News', label: 'Company News' },
  ],
  searchPlaceholder: 'Search title, author, category…',
  loadRows: async () => {
    const [{ cmsService }, map] = await Promise.all([
      import('@/lib/cmsService'),
      buildOwnerMap(),
    ]);
    const blogs = await cmsService.listBlogs();
    return blogs.map((blog) => ({
      id: blog.id,
      raw: blog,
      ...ownerFields(map.get(blog.author_id || '')),
      status: blog.status,
      source: blog.category,
      date: blog.created_at,
      searchText: [blog.title, blog.author_name, blog.category].join(' '),
    }));
  },
});

export const marketingCareersConfig = createModuleConfig({
  id: 'marketing-careers',
  title: 'All Careers',
  description: 'All career vacancies and their active status.',
  route: '/admin/marketing/careers',
  label: 'careers',
  columns: [
    personColumn('career', 'Job Title',
      (row) => (row.raw as { title?: string }).title || '—',
      (row) => {
        const career = row.raw as { type?: string; location?: string };
        return [career.type, career.location].filter(Boolean).join(' · ');
      }),
    statusColumn('Status'),
    dateColumn(),
  ],
  statusOptions: [
    { value: 'all', label: 'All statuses' },
    { value: 'active', label: 'Active' },
    { value: 'inactive', label: 'Inactive' },
  ],
  sourceOptions: [
    { value: 'all', label: 'All types' },
    { value: 'Full-time', label: 'Full-time' },
    { value: 'Part-time', label: 'Part-time' },
    { value: 'Contract', label: 'Contract' },
    { value: 'Internship', label: 'Internship' },
  ],
  searchPlaceholder: 'Search job title, type, location…',
  loadRows: async () => {
    const { cmsService } = await import('@/lib/cmsService');
    const careers = await cmsService.listCareers();
    return careers.map((career) => ({
      id: career.id,
      raw: career,
      ownerId: null,
      ownerName: 'Marketing',
      ownerEmail: '',
      ownerDepartment: 'Marketing',
      status: career.is_active ? 'active' : 'inactive',
      source: career.type,
      date: career.created_at,
      searchText: [career.title, career.type, career.location].join(' '),
    }));
  },
});

export const marketingPartnerListingsConfig = createModuleConfig({
  id: 'marketing-partner-listings',
  title: 'Partner Listings & Reviews',
  description: 'All partner showcase logos and client reviews.',
  route: '/admin/marketing/partner-listings',
  label: 'partner listings',
  columns: [
    personColumn('listing', 'Listing',
      (row) => {
        const raw = row.raw as { name?: string; company_name?: string };
        return raw.name || raw.company_name || '—';
      },
      (row) => {
        const raw = row.raw as { reviewer_name?: string };
        return raw.reviewer_name || 'Partner logo';
      }),
    statusColumn('Type'),
    dateColumn(),
  ],
  statusOptions: [
    { value: 'all', label: 'All types' },
    { value: 'logo', label: 'Partner Logo' },
    { value: 'review', label: 'Client Review' },
  ],
  searchPlaceholder: 'Search partner, reviewer…',
  loadRows: async () => {
    const { cmsService } = await import('@/lib/cmsService');
    const [logos, reviews] = await Promise.all([
      cmsService.listPartnerLogos(),
      cmsService.listPartnerReviews(),
    ]);
    const rows: AdminRecord[] = logos.map((logo) => ({
      id: logo.id,
      raw: logo,
      ownerId: null,
      ownerName: 'Marketing',
      ownerEmail: '',
      ownerDepartment: 'Marketing',
      status: 'logo',
      source: 'partner_logo',
      date: logo.created_at,
      searchText: [logo.name].join(' '),
    }));
    for (const review of reviews) {
      rows.push({
        id: review.id,
        raw: review,
        ownerId: null,
        ownerName: review.reviewer_name,
        ownerEmail: '',
        ownerDepartment: 'Marketing',
        status: 'review',
        source: 'partner_review',
        date: review.created_at,
        searchText: [review.company_name, review.reviewer_name, review.content].join(' '),
      });
    }
    return rows;
  },
});