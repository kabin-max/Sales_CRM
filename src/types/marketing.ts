/**
 * Digital Marketing workspace types (projects, Jira-like tasks, social content).
 *
 * Kept free of path aliases and browser APIs so the same definitions are used
 * by the browser service, the dev-server API (server/marketingApi.ts) and the
 * pure domain/permission module (src/lib/marketing/dmDomain.ts).
 */
import type { ContentAiStatus, SocialAiGeneration, SocialPublishTarget } from '../../supabase/functions/_shared/marketing/socialTypes.ts';

export {
  AI_GENERATION_OUTCOMES,
  AUTOMATED_SOCIAL_PLATFORMS,
  CONTENT_AI_STATUS_LABELS,
  PUBLISH_TARGET_STATUSES,
  PUBLISH_TARGET_STATUS_LABELS,
  SERVER_PUBLISH_STATUSES,
  SOCIAL_BRAND_KEYS,
  SUPPORTED_SOCIAL_BRANDS,
} from '../../supabase/functions/_shared/marketing/socialTypes.ts';
export type {
  AiGenerationOutcome,
  AiGenerationStatus,
  AiIntegrationStatus,
  ContentAiStatus,
  SocialAiGeneration,
  AutomatedSocialPlatform,
  PublishIntegrationStatus,
  PublishTargetStatus,
  SocialPublishTarget,
  SupportedSocialBrand,
} from '../../supabase/functions/_shared/marketing/socialTypes.ts';

export type DmPriority = 'low' | 'medium' | 'high' | 'critical';

export type DmProjectStatus = 'planning' | 'active' | 'on_hold' | 'completed' | 'cancelled';

export type DmTaskStatus =
  | 'backlog'
  | 'todo'
  | 'in_progress'
  | 'in_review'
  | 'changes_requested'
  | 'completed';

export type SocialContentStatus =
  | 'idea'
  | 'planned'
  | 'content_creation'
  | 'internal_review'
  | 'changes_requested'
  | 'approved'
  | 'rejected'
  | 'scheduled'
  /** Set only by the server publishing service. */
  | 'queued'
  | 'publishing'
  | 'published'
  | 'partially_published'
  | 'failed';

export type SocialPlatform =
  | 'facebook'
  | 'instagram'
  | 'linkedin'
  | 'x'
  | 'tiktok'
  | 'youtube'
  | 'other';

export const DM_PRIORITIES: readonly DmPriority[] = ['low', 'medium', 'high', 'critical'];

export const DM_PRIORITY_LABELS: Record<DmPriority, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  critical: 'Critical',
};

export const DM_PROJECT_STATUSES: readonly DmProjectStatus[] = [
  'planning',
  'active',
  'on_hold',
  'completed',
  'cancelled',
];

export const DM_PROJECT_STATUS_LABELS: Record<DmProjectStatus, string> = {
  planning: 'Planning',
  active: 'Active',
  on_hold: 'On Hold',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

export const DM_TASK_STATUSES: readonly DmTaskStatus[] = [
  'backlog',
  'todo',
  'in_progress',
  'in_review',
  'changes_requested',
  'completed',
];

export const DM_TASK_STATUS_LABELS: Record<DmTaskStatus, string> = {
  backlog: 'Backlog',
  todo: 'To Do',
  in_progress: 'In Progress',
  in_review: 'In Review',
  changes_requested: 'Changes Requested',
  completed: 'Completed',
};

export const SOCIAL_CONTENT_STATUSES: readonly SocialContentStatus[] = [
  'idea',
  'planned',
  'content_creation',
  'internal_review',
  'changes_requested',
  'approved',
  'rejected',
  'scheduled',
  'queued',
  'publishing',
  'published',
  'partially_published',
  'failed',
];

export const SOCIAL_CONTENT_STATUS_LABELS: Record<SocialContentStatus, string> = {
  idea: 'Idea',
  planned: 'Planned',
  content_creation: 'Content Creation',
  internal_review: 'Pending Approval',
  changes_requested: 'Changes Requested',
  approved: 'Approved',
  rejected: 'Rejected',
  scheduled: 'Scheduled',
  queued: 'Queued',
  publishing: 'Publishing',
  published: 'Published',
  partially_published: 'Partially Published',
  failed: 'Failed',
};

/** Publishing lifecycle stage shown in summaries (the three working stages count as Draft). */
export type SocialLifecycleStage =
  | 'draft'
  | 'pending_approval'
  | 'approved'
  | 'scheduled'
  | 'queued'
  | 'publishing'
  | 'published'
  | 'partially_published'
  | 'failed'
  | 'rejected';

export const SOCIAL_LIFECYCLE_LABELS: Record<SocialLifecycleStage, string> = {
  draft: 'Draft',
  pending_approval: 'Pending Approval',
  approved: 'Approved',
  scheduled: 'Scheduled',
  queued: 'Queued',
  publishing: 'Publishing',
  published: 'Published',
  partially_published: 'Partially Published',
  failed: 'Failed',
  rejected: 'Rejected',
};

export function socialLifecycleStage(status: SocialContentStatus): SocialLifecycleStage {
  switch (status) {
    case 'idea':
    case 'planned':
    case 'content_creation':
    case 'changes_requested':
      return 'draft';
    case 'internal_review':
      return 'pending_approval';
    default:
      return status;
  }
}

export const SOCIAL_PLATFORMS: readonly SocialPlatform[] = [
  'facebook',
  'instagram',
  'linkedin',
  'x',
  'tiktok',
  'youtube',
  'other',
];

export const SOCIAL_PLATFORM_LABELS: Record<SocialPlatform, string> = {
  facebook: 'Facebook',
  instagram: 'Instagram',
  linkedin: 'LinkedIn',
  x: 'X (Twitter)',
  tiktok: 'TikTok',
  youtube: 'YouTube',
  other: 'Other',
};

export interface DmAttachment {
  id: string;
  name: string;
  url: string;
  content_type?: string | null;
  uploaded_by: string;
  uploaded_at: string;
}

export interface DmProject {
  id: string;
  /** Short uppercase key used to build task identifiers (e.g. "SEO" -> SEO-12). */
  key: string;
  name: string;
  description: string;
  owner_id: string | null;
  member_ids: string[];
  status: DmProjectStatus;
  priority: DmPriority;
  start_date: string | null;
  due_date: string | null;
  /** Monotonic counter for task identifiers within the project. */
  task_seq: number;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface DmTask {
  id: string;
  /** Human readable identifier, e.g. "SEO-4". Unique per project. */
  key: string;
  project_id: string;
  title: string;
  description: string;
  assignee_id: string | null;
  created_by: string;
  priority: DmPriority;
  status: DmTaskStatus;
  /** Self-reported progress (0–100), maintained by the assignee. */
  progress: number;
  start_date: string | null;
  due_date: string | null;
  attachments: DmAttachment[];
  submitted_at: string | null;
  completed_at: string | null;
  reviewed_by: string | null;
  review_note: string | null;
  created_at: string;
  updated_at: string;
}

export type DmCommentEntity = 'task' | 'content';
export type DmCommentKind = 'comment' | 'progress' | 'review';

export interface DmComment {
  id: string;
  entity_type: DmCommentEntity;
  entity_id: string;
  author_id: string;
  author_name: string;
  kind: DmCommentKind;
  body: string;
  created_at: string;
}

export type DmActivityEntity = 'project' | 'task' | 'content';

export interface DmActivity {
  id: string;
  entity_type: DmActivityEntity;
  entity_id: string;
  /** Project the activity belongs to (null for standalone social content). */
  project_id: string | null;
  actor_id: string;
  actor_name: string;
  action: string;
  message: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface SocialContent {
  id: string;
  title: string;
  /** Primary brand (first of `brands`). */
  brand: string;
  /** All brands this post is for. */
  brands: string[];
  /** Primary platform (first of `platforms`). */
  platform: SocialPlatform;
  /** All platforms this post is for. */
  platforms: SocialPlatform[];
  caption: string;
  hashtags: string[];
  asset_url: string | null;
  asset_name: string | null;
  project_id: string | null;
  creator_id: string | null;
  reviewer_id: string | null;
  planned_publish_at: string | null;
  status: SocialContentStatus;
  approved_by: string | null;
  approved_at: string | null;
  review_note: string | null;
  /** First verified publication (automation) or the manually recorded one. */
  published_at: string | null;
  published_url: string | null;
  /**
   * AI draft state, written only by the server AI service (migration 032).
   * null/absent: manually written content (normal workflow).
   */
  ai_status?: ContentAiStatus | null;
  /** Latest AI generation request for this content. */
  ai_generation_id?: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface DmState {
  projects: DmProject[];
  tasks: DmTask[];
  comments: DmComment[];
  activities: DmActivity[];
  contents: SocialContent[];
  /** Per brand × platform publishing results. Written only by the server publishing service. */
  publish_targets: SocialPublishTarget[];
  /** AI generation requests/results (no callback token hashes). Written only by the server AI service. */
  ai_generations: SocialAiGeneration[];
}

/** Public-safe directory entry for a Digital Marketing team member. */
export interface DmMember {
  id: string;
  full_name: string;
  email: string;
  job_title: string | null;
  org_role: 'admin' | 'team_lead' | 'employee';
  department_code: string;
  avatar_url: string | null;
}

export interface DmActor {
  id: string;
  email: string;
  fullName: string;
  departmentCode: string;
  orgRole: 'admin' | 'team_lead' | 'employee';
}

export interface DmCapabilities {
  /** Lead Marketer (marketing Team Lead) or Admin. */
  isLead: boolean;
  isAdmin: boolean;
  canCreateProject: boolean;
  canManageTeam: boolean;
}

export interface DmSnapshot extends DmState {
  members: DmMember[];
  capabilities: DmCapabilities;
  /** Which persistence backend served this snapshot. */
  backend: 'server' | 'supabase' | 'local';
}
