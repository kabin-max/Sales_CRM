# TASK — Social Media Automation and Blog Creation Automation

**Status:** CRM-side implementation complete and tested (2026-12-16). Live publishing and live AI generation are **blocked on external dependencies** — see *Progress Log & Unresolved External Dependencies* at the end of this file.

## Overall Objective

Improve and implement two automation modules in the existing Digital Marketing CRM:

1. Social Media Content and Publishing Automation.
2. Blog Creation and AI Content Automation.

Analyze the existing project architecture, reuse existing components and Supabase infrastructure, implement the functionality, run tests and update this task file as work progresses.

Do not modify unrelated HR panel functionality.

---

# PART 1 — SOCIAL MEDIA CONTENT AND PUBLISHING AUTOMATION

## 1. Analyze Existing Social Media Module

> **Status:** ✅ **Done.** Reviewed `social_contents` (migration 026), `dmDomain.ts` workflow/permissions, `dmService.ts` (dev API / Supabase / local backends), `SocialContentPage` + `ContentPanels`. Existing Telegram → AI → email approval → Facebook/LinkedIn flow lives only in n8n and was **not** accessed; the CRM previously had no publishing integration (manual "published" only).

Inspect the existing Social Media Content page and all related components.

Analyze:

- Social Media Content page.
- Create and edit post functionality.
- Brand selection.
- Platform selection.
- Caption and hashtag fields.
- Poster/image upload.
- Post preview.
- Draft and approval functionality.
- Scheduling functionality.
- Existing publishing logic.
- Supabase tables and relationships.
- Supabase Storage buckets and media retrieval.
- Related API routes and backend services.
- Existing authentication and permissions.

Understand the complete workflow from creating a post to saving it in the database.

Reuse the existing implementation wherever possible. Avoid creating duplicate pages, tables or services.

## 2. Social Media Management Interface

> **Status:** ✅ **Done & verified.** Multi-brand (HulakZen, Digo Solution, Digo Academy + free-text others) and multi-platform selection, captions, hashtags, poster upload, live Facebook/LinkedIn preview, Save Draft, approve / request changes / **reject**, Publish now, Schedule, Cancel schedule, Retry failed, publishing history view. Files: `ContentPanels.tsx`, `SocialPublishing.tsx`, `SocialContentPage.tsx`. Tests: `marketingAutomationUi.test.tsx`, `socialPublishing.test.ts`.

Improve the existing Social Media Content page while preserving the CRM's current design system.

Support these brands:

- HulakZen
- Digo Solution
- Digo Academy

Support these platforms:

- Facebook
- LinkedIn

Implement:

- Create and edit posts.
- Save drafts.
- Select one or multiple brands where supported.
- Select Facebook, LinkedIn or both.
- Caption and hashtag management.
- Poster/image upload.
- Content preview.
- Approval management.
- Publish immediately.
- Schedule publishing.
- View publishing history.
- View publishing results.

## 3. Publishing Status Management

> **Status:** ✅ **Done & verified.** All 10 statuses (Draft…Rejected) with lifecycle KPIs/filters; per brand × platform `social_publish_targets` rows (CRM post id, brand, platform, external post id, timestamp, error, attempts, last attempt). Facebook success + LinkedIn failure ⇒ **Partially Published** (verified end-to-end against a local signed mock webhook). Duplicate protection: unique (content, brand, platform), compare-and-set transitions, 409 on repeat requests, stable idempotency keys re-sent on retry; max attempts (default 5).

Track each selected platform independently.

Support:

- Draft
- Pending Approval
- Approved
- Scheduled
- Queued
- Publishing
- Published
- Partially Published
- Failed
- Rejected

Store:

- CRM post ID.
- Brand.
- Platform.
- External platform post ID.
- Publishing timestamp.
- Error message.
- Retry attempts.
- Last attempt timestamp.

A post successfully published to Facebook but failing on LinkedIn must show Partially Published.

Implement duplicate-publishing prevention and safe retries.

## 4. Prepare n8n Publishing Integration

> **Status:** ✅ **CRM side done & verified; n8n side NOT done (external).** Server-side `SocialPublishingService` (Edge Function `social-publish` + dev route), configurable webhook URL, HMAC-signed requests + optional header token, structured payload, signed short-lived media URLs, signed callback endpoint, idempotency, timeouts, error handling, **Publishing Integration Not Configured** banner, never `published` without an `external_post_id` (service rule + DB CHECK). Production n8n was **not** accessed or modified. Spec for the n8n branch: `docs/social-media-automation.md` §6.

Our existing n8n automation is hosted at:

https://n8n.digosolution.com

Existing workflow ID: `xSf1ITkwZj21cpLf`

The existing automation already handles:

- Telegram image and caption submission.
- AWS Bedrock Nova Lite content generation.
- Content formatting and quality control.
- AI review.
- Email approval.
- Wait node.
- Poster binary restoration.
- Brand-based routing.
- Facebook publishing.
- LinkedIn publishing.

Facebook publishing is working for all three brands. LinkedIn has been tested successfully for HulakZen.

### Important: n8n Integration Is Deferred

Claude Code does not have access to the production n8n instance.

Do not attempt to access, export, modify, import or activate any n8n workflow.

Do not remove or replace any existing Telegram, approval, Facebook or LinkedIn functionality.

Complete the CRM-side implementation and prepare the integration points for later.

Future architecture:

CRM Social Media Content
→ Secure CRM Backend
→ Authenticated n8n Webhook
→ Existing Social Media Publishing Automation
→ Facebook and LinkedIn
→ CRM Publishing Result Update

Implement:

- Server-side publishing service.
- Configurable n8n webhook URL.
- Server-side webhook authentication.
- Structured publishing request payload.
- Secure media retrieval.
- Callback endpoint or result-update service.
- Platform-specific result tracking.
- Idempotency and duplicate-request prevention.
- Error handling and safe retries.

Until n8n is configured, display a clear **Publishing Integration Not Configured** status.

Never mark a post as Published without a verified publishing response.

## 5. Supabase and Future Storage Migration

> **Status:** ✅ **Done.** Uses existing Supabase tables/RLS; migration `031_social_publishing.sql` (+ rollback script). Media goes through a `MediaResolver` interface (Supabase signed URLs today; MinIO/S3 presigned-URL resolver documented). Service-role key only in server code (Edge Function / dev server), never in the frontend.

The CRM currently uses Supabase for database and media storage.

Implement the integration using existing Supabase tables and storage wherever possible.

Do not expose Supabase service-role keys in frontend code.

Keep media storage logic abstracted so that we can migrate to:

- MinIO.
- Amazon S3.

Do not hardcode Supabase-specific storage logic throughout the publishing service.

---

# PART 2 — BLOG CREATION AND AI AUTOMATION

## 6. Analyze Existing Blog Management

> **Status:** ✅ **Done.** Reviewed `BlogEditorPage` (contentEditable HTML editor, SEO panel, focus keyphrase, cover upload, save/submit/publish rules), `cmsService.saveBlog` / `uploadBlogImage`, shared website `blogs` table (HTML `content`, `meta_title`, `meta_description`, `slug`, `featured_image_url`, website toggles; **no cover alt-text column**).

Inspect the existing:

- Blog Manager page.
- Create Blog page.
- Blog editor.
- Blog preview.
- Draft management.
- Publishing functionality.
- Featured image upload.
- SEO metadata fields.
- Supabase database tables.
- Supabase Storage integration.
- Related backend APIs and services.
- Existing public blog rendering.

Understand the existing blog creation and publication process.

Do not create a separate blog management system.

## 7. Add Blog Automation Button

> **Status:** ✅ **Done & verified.** "Blog Automation" button on Create/Edit Blog (hidden in read-only mode) opens a drawer with all requested inputs.

Add a clearly visible **Blog Automation** button to the existing Create Blog page.

The button should open a dedicated automation interface using the existing CRM design system.

It may be implemented as a modal, drawer or integrated panel depending on the existing layout.

The automation interface should support:

- Blog topic.
- Target brand or website.
- Primary SEO keyword.
- Secondary keywords.
- Content instructions.
- Target audience.
- Article language.
- Article outline.
- Article length preference.

## 8. Implement AI Blog Generation Flow

> **Status:** ✅ **Done & verified (with a mocked model).** Titles, outline, sections, SEO package, FAQs, CTA, image prompt + alt text; validation; edit/remove/**regenerate per section**; preview; insert into the existing editor; save/submit/publish only via existing buttons. Draft persists per user in the browser.

Implement the following flow:

1. User opens Create Blog.
2. User clicks Blog Automation.
3. User enters topic, keywords and instructions.
4. User starts generation.
5. AI generates blog title suggestions.
6. AI generates an article outline.
7. AI generates the complete article.
8. AI generates SEO metadata.
9. AI generates URL slug.
10. AI generates relevant headings and subheadings.
11. AI generates FAQs where appropriate.
12. AI generates featured-image descriptions and image prompts.
13. AI generates image alt text.
14. Generated content is validated.
15. User reviews and edits the content.
16. User can regenerate individual sections.
17. User transfers approved content into the existing Blog Editor.
18. User previews the article.
19. User saves it as a draft or publishes using the existing blog publishing functionality.

Do not automatically publish generated content without user approval.

## 9. AI Provider Integration

> **Status:** ⚠️ **Implemented; live calls not verified (no credentials).** Reuses the project's existing AWS Bedrock provider (Converse API, Nova Lite default, configurable) server-side only (Edge Function `blog-ai` + dev route); progress, stop, retry on malformed/busy output, rate limit, clear errors, "AI provider not configured" state. Prompt forbids invented stats/sources; links stripped; possible claims flagged for verification.

Inspect existing AI services and configurations before implementing a new provider.

Reuse an existing configured AI service if suitable.

If no AI provider is configured, implement a provider-independent backend service with configurable credentials and model settings.

Requirements:

- Keep API credentials server-side.
- Never expose AI keys in frontend code.
- Validate generated structured content.
- Handle generation errors.
- Support safe retries.
- Preserve generated content during editing.
- Display generation progress.
- Avoid fabricated statistics, unsupported claims and invented references.

## 10. SEO and Content Quality

> **Status:** ✅ **Done & verified.** Meta title/description (length-checked), slug, keyword in title/meta/slug/intro, density/stuffing check, H1→H2→H3 structure, paragraph length, FAQs, quality score; maps to the editor's existing SEO fields and Focus Keyphrase.

Generated blog articles should support:

- Search-intent alignment.
- Natural keyword placement.
- Logical H1, H2 and H3 hierarchy.
- Readable paragraphs.
- Internal linking suggestions.
- Relevant external source suggestions where appropriate.
- Meta title.
- Meta description.
- SEO-friendly URL slug.
- Featured-image alt text.
- FAQ sections when relevant.
- Appropriate calls to action.

Avoid keyword stuffing.

Ensure generated article content is compatible with the existing public blog renderer.

## 11. Blog Image Handling

> **Status:** ⚠️ **Partly done.** Upload (existing pipeline), editable prompt and alt text: done. AI image generation is implemented but only active when `BLOG_AI_IMAGE_MODEL_ID` is set (not configured, not live-tested). Cover **alt text cannot be saved** — the shared website `blogs` table has no column for it (website-team follow-up).

Integrate with the existing featured-image functionality.

Support:

- Uploading a custom featured image.
- Generating an image prompt from the article.
- Image generation if an appropriate provider is already configured or can be safely integrated.
- Editing image alt text.

Do not assume image generation is already configured.

Keep media storage compatible with the future MinIO/S3 migration.

## 12. Prepare Future Blog Automation Integration

> **Status:** ✅ **Documented only (as required).** Event hook, payload and n8n/Search Console flow in `docs/blog-automation.md` §7. Nothing is submitted to Google Search Console.

The future architecture should support:

Create Blog
→ Blog Automation Service
→ AI Content Generation
→ Content Quality Check
→ Existing Blog Editor
→ User Approval
→ Existing Blog Publishing
→ Search Engine Indexing Workflow

### n8n integration is deferred

Do not access or modify the production n8n instance.

Complete the CRM-side AI generation and blog management functionality independently.

Prepare documentation for connecting n8n later.

Do not automatically submit URLs to Google Search Console unless an authorized integration is already configured.

---

# PART 3 — SHARED DEVELOPMENT AND QUALITY REQUIREMENTS

## 13. Code Quality and Architecture

> **Status:** ✅ **Done.** Follows existing patterns (shared runtime-neutral server code like `hrms`, dev Vite middleware, `dmDomain` commands, `crm-*` UI). Inputs validated server-side; auth/permissions preserved (Marketing/Admin; publish = Lead/Admin/assigned reviewer). No HR functionality changed.

For both modules:

- Follow the existing project architecture.
- Reuse existing components and services.
- Follow current naming conventions.
- Keep business logic in appropriate backend services.
- Validate all inputs.
- Handle errors properly.
- Maintain responsive layouts.
- Preserve existing authentication and permissions.
- Avoid unnecessary dependencies.
- Avoid duplicating database structures.
- Do not hardcode credentials.
- Do not break existing CRM functionality.

## 14. Database Changes

> **Status:** ✅ **Written; NOT applied to any database.** `supabase/migrations/031_social_publishing.sql` (additive: columns, CHECKs, FK, unique, indexes, RLS, guard trigger update) and `supabase/rollback/031_social_publishing_down.sql`.

Inspect existing Supabase tables before making schema changes.

Only create migrations when necessary.

Ensure appropriate:

- Foreign keys.
- Constraints.
- Indexes.
- Row Level Security policies.
- Ownership and access control.

Do not apply destructive migrations without a safe migration and rollback strategy.

## 15. Testing

> **Status:** ✅ **Done.** New: `socialPublishing.test.ts` (26), `blogAutomation.test.ts` (18), `marketingAutomationUi.test.tsx` (4). Full suite: **480 passed, 2 failed** — both failures (`partnerBillingBackend`, `partnerBillingCore`) were failing before this work and are unrelated. Route smoke test (all routes × all roles, incl. HR) passes. `npm run typecheck` and `vite build` pass. End-to-end publish → partial failure → retry verified against a local signed mock n8n.

### Social Media Tests

- Create and edit posts.
- Save drafts.
- Upload posters.
- Select brands.
- Select platforms.
- Approve posts.
- Schedule posts.
- Track platform-specific statuses.
- Test duplicate prevention.
- Test error handling.
- Test publishing-not-configured state.

### Blog Automation Tests

- Open Blog Automation.
- Enter topic and keywords.
- Generate titles.
- Generate article outline.
- Generate article content.
- Generate SEO metadata.
- Edit generated content.
- Regenerate individual sections.
- Transfer content into the existing editor.
- Upload featured images.
- Save drafts.
- Publish using the existing publishing system.
- Test errors and loading states.

### Regression Tests

Ensure:

- Existing Social Media Content functionality remains operational.
- Existing Blog Manager remains operational.
- Existing manual Create Blog functionality remains operational.
- Existing HR panel functionality remains unchanged.
- Existing authentication and permissions continue working.

## 16. Documentation

> **Status:** ✅ **Done.** `docs/social-media-automation.md`, `docs/blog-automation.md`.

Create:

`docs/social-media-automation.md`

Document:

- Social Media module architecture.
- Database tables.
- Media storage.
- Future n8n webhook integration.
- Publishing request payload.
- Callback structure.
- Authentication configuration.
- Publishing status management.

Create:

`docs/blog-automation.md`

Document:

- Blog Automation interface.
- AI generation architecture.
- AI provider configuration.
- Generated content structure.
- SEO metadata handling.
- Image handling.
- Future n8n and Google Search Console integration.

---

# EXECUTION INSTRUCTIONS

1. Read this complete TASK.md before starting.
2. Inspect the existing codebase before making changes.
3. Execute Part 1 and Part 2 sequentially.
4. Complete the CRM-side implementation rather than only providing an analysis report.
5. Do not wait for production n8n access.
6. Do not modify production n8n.
7. Do not modify unrelated HR panel functionality.
8. Do not deploy untested changes.
9. Run relevant tests and fix errors.
10. Update this TASK.md as each section is completed.
11. Clearly identify any external dependencies that remain unresolved.
12. Do not mark tasks complete unless the functionality has actually been implemented and verified.

If an external credential or service is unavailable, complete all independent work and document the remaining dependency.

## FINAL ACCEPTANCE CRITERIA

The combined task is complete when:

- Social Media Content management is fully implemented.
- CRM-side publishing integration is prepared.
- Three brands and two platforms are supported.
- Publishing results can be tracked independently.
- Blog Automation button is available on Create Blog.
- AI blog generation and editing work.
- Generated articles integrate with the existing Blog Editor.
- SEO metadata is correctly handled.
- Existing Supabase architecture is preserved.
- Future MinIO/S3 and n8n integration are documented.
- Existing CRM modules continue working.
- Relevant tests pass.
- Documentation is complete.

Start execution now and work sequentially through both parts.
---

# PROGRESS LOG & UNRESOLVED EXTERNAL DEPENDENCIES

**2026-12-16 — CRM-side implementation complete.** Verified with unit, service, handler and UI tests, typecheck, production build and a local end-to-end run against a signed mock webhook. Nothing was deployed or committed, and no database was migrated.

Acceptance criteria: all met on the CRM side, **except** what depends on the external items below. Live publishing to Facebook/LinkedIn and live AI generation have **not** been verified yet.

| # | Dependency | Owner | Needed for |
|---|---|---|---|
| 1 | Add a webhook entry + signed callback step to n8n workflow `xSf1ITkwZj21cpLf` (spec: `docs/social-media-automation.md` §6) | n8n admin | Automated publishing |
| 2 | Set secrets `N8N_SOCIAL_WEBHOOK_URL`, `N8N_SOCIAL_WEBHOOK_SECRET`, `SOCIAL_PUBLISH_CALLBACK_URL`, `SOCIAL_PUBLISH_CALLBACK_SECRET` (+ optional `N8N_SOCIAL_WEBHOOK_TOKEN`, `SOCIAL_PUBLISH_CRON_SECRET`) | DevOps | Automated publishing |
| 3 | LinkedIn credentials for Digo Solution and Digo Academy (only HulakZen tested on LinkedIn) | Marketing / n8n admin | LinkedIn for 2 brands |
| 4 | Apply migration `031_social_publishing.sql` (staging first) | DevOps | Supabase mode |
| 5 | Deploy Edge Functions `social-publish` and `blog-ai` (`--no-verify-jwt`) and schedule `/run-due` with pg_cron + pg_net | DevOps | Production |
| 6 | AWS Bedrock credentials with model access (`AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `BLOG_AI_REGION`/`AWS_REGION`, optional `BLOG_AI_MODEL_ID`) | DevOps | Blog AI |
| 7 | Optional image model (`BLOG_AI_IMAGE_MODEL_ID`, e.g. Nova Canvas) | DevOps | AI image generation |
| 8 | `featured_image_alt` column on the website `blogs` table + rendering | Website team | Saving cover alt text |
| 9 | Authorized Google Search Console integration + n8n indexing workflow | Future | Indexing automation |
| 10 | MinIO/S3 `MediaResolver` when storage moves | Future | Storage migration |
