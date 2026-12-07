import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import {
  ArrowLeft,
  TextB,
  TextItalic,
  TextUnderline,
  TextHOne,
  TextHTwo,
  ListBullets,
  ListNumbers,
  LinkSimple,
  UploadSimple,
  ImageSquare,
  Quotes,
  Code,
  ArrowCounterClockwise,
  ArrowClockwise,
  FloppyDisk,
  RocketLaunch,
  PaperPlaneTilt,
  Globe,
  GraduationCap,
  MagnifyingGlass,
  CheckCircle,
  Info,
  X,
  CaretDown,
} from '@phosphor-icons/react';
import { cmsService } from '../../lib/cmsService';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import {
  hasPermission,
  isAdminProfile,
  isEmployeeProfile,
  isTeamLeadProfile,
  normalizeDepartmentCode,
  PERMISSIONS,
  resolvePermissions,
} from '../../lib/rbac';
import type { CmsBlogStatus } from '../../types/cms';

const CALLOUT_PRESETS = [
  { label: 'Architecture status', desc: 'Architecture Status Banner (Default)' },
  { label: 'Note', desc: 'Important contextual note' },
  { label: 'Warning', desc: 'Precaution or requirement' },
  { label: 'Key Takeaway', desc: 'Summary highlight' },
] as const;

function slugifyTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function escapeHtml(raw: string): string {
  return raw.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function buildCodeBoxHtml(code: string, lang?: string): string {
  const escaped = escapeHtml(code);
  return `<div class="blog-code-box" style="background-color:#030712;border:1px solid rgba(255,255,255,0.15);border-left:4px solid #00D4FF;color:#f8fafc;border-radius:0 10px 10px 0;margin:20px 0;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:13px;line-height:1.6;overflow:hidden;"><div style="display:flex;align-items:center;justify-content:space-between;padding:8px 16px;background-color:rgba(255,255,255,0.05);border-bottom:1px solid rgba(255,255,255,0.1);"><span style="font-size:11px;text-transform:uppercase;letter-spacing:0.1em;color:#00D4FF;font-weight:700;">${
    lang ? escapeHtml(lang.toUpperCase()) : 'CODE / COMMAND'
  }</span></div><pre style="margin:0;padding:16px 18px;background:transparent;white-space:pre-wrap;word-break:break-word;overflow-x:auto;"><code style="color:#f8fafc;">${escaped}</code></pre></div>`;
}

function buildCalloutBoxHtml(bodyHtml: string, tag?: string | null): string {
  const tagHtml = tag
    ? `<strong style="color:#ffffff;font-weight:700;font-style:italic;">${escapeHtml(tag)}: </strong>`
    : '';
  return `<div class="blog-callout-box" style="background-color:#071c31;border:1px solid rgba(0,212,255,0.22);border-left:4px solid #00D4FF;color:#ffffff;padding:16px 20px;border-radius:0 10px 10px 0;margin:20px 0;font-style:italic;line-height:1.7;font-size:15px;"><p style="margin:0;color:#ffffff;font-style:italic;">${tagHtml}<span style="color:#ffffff;font-style:italic;">${bodyHtml}</span></p></div>`;
}

function parseMarkdownToHtml(markdown: string): string {
  if (!markdown) return '';

  const codeBlocks: string[] = [];
  const textWithoutCode = markdown.replace(/```([a-zA-Z0-9_-]+)?\s*\n([\s\S]*?)```/g, (_m, lang, code) => {
    const placeholder = `__CODE_BLOCK_${codeBlocks.length}__`;
    codeBlocks.push(buildCodeBoxHtml(code, lang));
    return `\n\n${placeholder}\n\n`;
  });

  const textWithCallouts = textWithoutCode.replace(/^>\s*(.*$)/gim, (_m, q) => `__CALLOUT_LINE__ ${q}`);

  let html = textWithCallouts
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/^###### (.*$)/gim, '<h6>$1</h6>')
    .replace(/^##### (.*$)/gim, '<h5>$1</h5>')
    .replace(/^#### (.*$)/gim, '<h4>$1</h4>')
    .replace(/^### (.*$)/gim, '<h3>$1</h3>')
    .replace(/^## (.*$)/gim, '<h2>$1</h2>')
    .replace(/^# (.*$)/gim, '<h1>$1</h1>')
    .replace(/\*\*\*(.*?)\*\*\*/gim, '<strong><em>$1</em></strong>')
    .replace(/\*\*(.*?)\*\*/gim, '<strong>$1</strong>')
    .replace(/\*(.*?)\*/gim, '<em>$1</em>')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/gim, '<a href="$2">$1</a>')
    .replace(/^---$/gim, '<hr/>');

  // Group consecutive callout lines
  const groupedLines: string[] = [];
  let inCallout = false;
  let currentCallout: string[] = [];
  for (const line of html.split('\n')) {
    if (line.trim().startsWith('__CALLOUT_LINE__')) {
      inCallout = true;
      currentCallout.push(line.replace('__CALLOUT_LINE__', '').trim());
    } else {
      if (inCallout) {
        inCallout = false;
        groupedLines.push(buildCalloutBoxHtml(currentCallout.join(' ')));
        currentCallout = [];
      }
      groupedLines.push(line);
    }
  }
  if (inCallout) {
    groupedLines.push(buildCalloutBoxHtml(currentCallout.join(' ')));
  }

  // Parse Markdown tables
  const tableLines = groupedLines;
  const parsedLines: string[] = [];
  let inTable = false;
  for (let i = 0; i < tableLines.length; i++) {
    const line = tableLines[i].trim();
    if (line.startsWith('|') && line.endsWith('|')) {
      if (!inTable) {
        inTable = true;
        parsedLines.push('<div class="overflow-x-auto my-4"><table class="w-full text-left border-collapse border border-slate-300"><tbody>');
      }
      if (/^\|[-:| ]+\|$/.test(line)) continue;
      const cells = line.split('|').slice(1, -1).map((c) => c.trim());
      const isHeader = i < tableLines.length - 1 && /^\|[-:| ]+\|$/.test(tableLines[i + 1].trim());
      parsedLines.push('<tr class="border-b border-slate-300">');
      cells.forEach((cell) => {
        parsedLines.push(
          isHeader
            ? `<th class="border border-slate-300 px-3 py-2 bg-slate-100 font-bold text-slate-900">${cell}</th>`
            : `<td class="border border-slate-300 px-3 py-2 text-slate-700">${cell}</td>`
        );
      });
      parsedLines.push('</tr>');
    } else {
      if (inTable) {
        inTable = false;
        parsedLines.push('</tbody></table></div>');
      }
      parsedLines.push(tableLines[i]);
    }
  }
  if (inTable) parsedLines.push('</tbody></table></div>');

  html = parsedLines.join('\n');

  let finalHtml = html
    .split(/\n\s*\n/)
    .map((p) => {
      const trimmed = p.trim();
      if (!trimmed) return '';
      if (
        trimmed.startsWith('<h') ||
        trimmed.startsWith('<hr') ||
        trimmed.startsWith('<div class="overflow-x-auto"') ||
        trimmed.startsWith('<div class="blog-callout-box"') ||
        trimmed.startsWith('__CODE_BLOCK_')
      ) {
        return trimmed;
      }
      return `<p>${trimmed.replace(/\n/g, '<br/>')}</p>`;
    })
    .join('');

  codeBlocks.forEach((codeHtml, idx) => {
    finalHtml = finalHtml.replace(new RegExp(`__CODE_BLOCK_${idx}__`, 'g'), codeHtml);
  });

  return finalHtml;
}

export const BlogEditorPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { profile } = useAuth();
  const { showToast } = useToast();

  const canPublish = useMemo(() => {
    if (isEmployeeProfile(profile)) return false;
    const granted = resolvePermissions(profile);
    return (
      isAdminProfile(profile) ||
      (isTeamLeadProfile(profile) && normalizeDepartmentCode(profile?.role) === 'marketing') ||
      hasPermission(granted, PERMISSIONS.BLOG_PUBLISH)
    );
  }, [profile]);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const importFileRef = useRef<HTMLInputElement>(null);
  const inlineImageInputRef = useRef<HTMLInputElement>(null);
  const editorRef = useRef<HTMLDivElement>(null);
  const calloutMenuRef = useRef<HTMLDivElement>(null);
  const isFirstHydrate = useRef(true);

  const [loading, setLoading] = useState(Boolean(id));
  const [saving, setSaving] = useState(false);
  const [uploadingCover, setUploadingCover] = useState(false);
  const [readingTime, setReadingTime] = useState(0);

  const [postData, setPostData] = useState({
    title: '',
    content: '',
    category: 'Product Updates',
    status: 'draft' as CmsBlogStatus,
    featured_image_url:
      'https://images.unsplash.com/photo-1499750310107-5fef28a66643?auto=format&fit=crop&q=80&w=1000',
    meta_title: '',
    meta_description: '',
    author_name: profile?.full_name || 'Marketing',
    slug: '',
    show_on_solution: true,
    show_on_academy: false,
  });

  const [isSlugManual, setIsSlugManual] = useState(false);
  const [activeTab, setActiveTab] = useState<'publishing' | 'seo'>('publishing');
  const [targetKeywords, setTargetKeywords] = useState('');

  // Link Modal
  const [showLinkModal, setShowLinkModal] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const [linkText, setLinkText] = useState('');
  const [openInNewTab, setOpenInNewTab] = useState(true);
  const [savedRange, setSavedRange] = useState<Range | null>(null);
  const [isEditingLink, setIsEditingLink] = useState(false);

  // Callout Modal & Menu
  const [showCalloutMenu, setShowCalloutMenu] = useState(false);
  const [showCalloutModal, setShowCalloutModal] = useState(false);
  const [calloutTag, setCalloutTag] = useState('Architecture status');
  const [customCalloutTag, setCustomCalloutTag] = useState('');
  const [calloutContent, setCalloutContent] = useState('');

  useEffect(() => {
    if (!isSlugManual && postData.title) {
      setPostData((prev) => ({ ...prev, slug: slugifyTitle(prev.title) }));
    }
  }, [postData.title, isSlugManual]);

  useEffect(() => {
    const clean = (postData.content || '').replace(/<[^>]*>/g, '').trim();
    const words = clean ? clean.split(/\s+/).length : 0;
    setReadingTime(words ? Math.ceil(words / 225) : 0);
  }, [postData.content]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (calloutMenuRef.current && !calloutMenuRef.current.contains(e.target as Node)) {
        setShowCalloutMenu(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  useEffect(() => {
    if (!id) {
      setLoading(false);
      return;
    }
    let active = true;
    const load = async () => {
      try {
        setLoading(true);
        const data = await cmsService.getBlog(id);
        if (!active) return;
        if (!data) {
          showToast('Blog post not found', 'error');
          navigate('/marketing/blogs');
          return;
        }
        setPostData({
          title: data.title,
          content: data.content,
          category: data.category || 'Product Updates',
          status: data.status || 'draft',
          featured_image_url: data.featured_image_url || '',
          meta_title: data.meta_title || '',
          meta_description: data.meta_description || '',
          author_name: data.author_name || 'Marketing',
          slug: data.slug || '',
          show_on_solution: data.show_on_solution !== false,
          show_on_academy: Boolean(data.show_on_academy),
        });
        if (data.slug) setIsSlugManual(true);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Could not load post';
        showToast(msg, 'error');
      } finally {
        if (active) setLoading(false);
      }
    };
    load();
    return () => {
      active = false;
    };
  }, [id, navigate, showToast]);

  useEffect(() => {
    if (!loading && postData.content && isFirstHydrate.current && editorRef.current) {
      editorRef.current.innerHTML = postData.content;
      isFirstHydrate.current = false;
    }
  }, [loading, postData.content]);

  const execCmd = (command: string, value?: string) => {
    document.execCommand(command, false, value);
    if (editorRef.current) {
      setPostData((prev) => ({ ...prev, content: editorRef.current!.innerHTML }));
    }
  };

  const insertHtmlIntoEditor = (htmlContent: string, rangeToUse: Range | null = null) => {
    if (!editorRef.current) return;
    editorRef.current.focus();
    const sel = window.getSelection();
    if (rangeToUse && sel) {
      sel.removeAllRanges();
      sel.addRange(rangeToUse);
    }
    const ok =
      sel && (rangeToUse || editorRef.current.contains(sel.anchorNode))
        ? document.execCommand('insertHTML', false, htmlContent)
        : false;
    if (!ok) {
      editorRef.current.innerHTML += htmlContent;
    }
    setPostData((prev) => ({ ...prev, content: editorRef.current!.innerHTML }));
  };

  const handleCoverUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      setUploadingCover(true);
      const url = await cmsService.uploadBlogImage(file, 'blog-posts');
      setPostData((prev) => ({ ...prev, featured_image_url: url }));
      showToast('Cover image uploaded', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error uploading image';
      showToast(msg, 'error');
    } finally {
      setUploadingCover(false);
      e.target.value = '';
    }
  };

  const handleInlineImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      showToast('Uploading inline image...', 'info');
      const url = await cmsService.uploadBlogImage(file, 'blog-posts');
      insertHtmlIntoEditor(`<br/><img src="${url}" alt="Blog visual" class="w-full h-auto rounded-lg my-3" /><br/>`);
      showToast('Image inserted', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error uploading image';
      showToast(msg, 'error');
    } finally {
      e.target.value = '';
    }
  };

  const handleFileImport = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (evt) => {
      const text = String(evt.target?.result || '');
      const formatted = parseMarkdownToHtml(text);
      if (editorRef.current) {
        editorRef.current.innerHTML += (editorRef.current.innerHTML ? '<br/><br/>' : '') + formatted;
        setPostData((prev) => ({ ...prev, content: editorRef.current!.innerHTML }));
        showToast('Markdown/Text file imported', 'success');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleOpenLinkModal = () => {
    const selection = window.getSelection();
    let selectedText = '';
    let range: Range | null = null;
    if (selection && selection.rangeCount > 0) {
      range = selection.getRangeAt(0);
      setSavedRange(range.cloneRange());
      selectedText = selection.toString().trim();
    } else {
      setSavedRange(null);
    }

    let parent: Node | null = range
      ? range.commonAncestorContainer
      : selection?.anchorNode || null;
    if (parent && parent.nodeType !== 1) parent = parent.parentNode;
    const anchor = parent instanceof Element ? parent.closest('a') : null;

    if (anchor) {
      setLinkUrl(anchor.getAttribute('href') || '');
      setLinkText(anchor.textContent || '');
      setOpenInNewTab(anchor.getAttribute('target') === '_blank');
      setIsEditingLink(true);
    } else {
      setLinkUrl('');
      setLinkText(selectedText);
      setOpenInNewTab(true);
      setIsEditingLink(false);
    }
    setShowLinkModal(true);
  };

  const handleInsertLink = (e: React.FormEvent) => {
    e.preventDefault();
    if (!linkUrl.trim()) {
      showToast('Please enter a URL', 'error');
      return;
    }
    let processedUrl = linkUrl.trim();
    if (
      !processedUrl.startsWith('/') &&
      !processedUrl.startsWith('http://') &&
      !processedUrl.startsWith('https://') &&
      !processedUrl.startsWith('mailto:') &&
      !processedUrl.startsWith('tel:') &&
      !processedUrl.startsWith('#')
    ) {
      processedUrl = `https://${processedUrl}`;
    }
    const displayText = escapeHtml(linkText.trim() || processedUrl);
    const targetAttr = openInNewTab ? 'target="_blank" rel="noopener noreferrer"' : '';
    const linkHtml = `<a href="${escapeHtml(processedUrl)}" ${targetAttr}>${displayText}</a>`;
    insertHtmlIntoEditor(linkHtml, savedRange);
    setShowLinkModal(false);
    setSavedRange(null);
  };

  const handleRemoveLink = () => {
    if (savedRange) {
      const sel = window.getSelection();
      if (sel) {
        sel.removeAllRanges();
        sel.addRange(savedRange);
        document.execCommand('unlink', false);
        if (editorRef.current) {
          setPostData((prev) => ({ ...prev, content: editorRef.current!.innerHTML }));
        }
      }
    }
    setShowLinkModal(false);
    setSavedRange(null);
  };

  const handleBeautifyCallout = (presetTag: string | null = null) => {
    setShowCalloutMenu(false);
    const sel = window.getSelection();
    const range = sel && sel.rangeCount > 0 ? sel.getRangeAt(0) : null;
    const selectedText = sel?.toString().trim() || '';

    let finalTag = presetTag;
    let bodyText = selectedText;
    if (selectedText) {
      const colonMatch = selectedText.match(/^([^:\n]{2,35}):\s*([\s\S]*)$/);
      if (colonMatch && !presetTag) {
        finalTag = colonMatch[1].trim();
        bodyText = colonMatch[2].trim();
      }
    } else {
      finalTag = presetTag || 'Architecture status';
      bodyText =
        'This article describes a proposed architecture and practical implementation approach for Digo clients.';
    }

    insertHtmlIntoEditor(`${buildCalloutBoxHtml(escapeHtml(bodyText), finalTag)}<p><br/></p>`, range);
    showToast('Callout box inserted', 'success');
  };

  const handleBeautifyCode = () => {
    setShowCalloutMenu(false);
    const sel = window.getSelection();
    const range = sel && sel.rangeCount > 0 ? sel.getRangeAt(0) : null;
    const selectedText =
      sel?.toString().trim() ||
      'aws ecs update-service --cluster digo-prod --service api-service --force-new-deployment';
    insertHtmlIntoEditor(`${buildCodeBoxHtml(selectedText)}<p><br/></p>`, range);
    showToast('Code block inserted', 'success');
  };

  const handleOpenCustomCalloutModal = () => {
    setShowCalloutMenu(false);
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0) {
      setSavedRange(sel.getRangeAt(0).cloneRange());
      const txt = sel.toString().trim();
      const colonMatch = txt.match(/^([^:\n]{2,35}):\s*([\s\S]*)$/);
      if (colonMatch) {
        setCalloutTag(colonMatch[1].trim());
        setCalloutContent(colonMatch[2].trim());
      } else {
        setCalloutTag('Architecture status');
        setCalloutContent(txt || '');
      }
    } else {
      setSavedRange(null);
      setCalloutTag('Architecture status');
      setCalloutContent('');
    }
    setCustomCalloutTag('');
    setShowCalloutModal(true);
  };

  const handleInsertCustomCallout = (e: React.FormEvent) => {
    e.preventDefault();
    const activeTag = (calloutTag === 'Custom' ? customCalloutTag : calloutTag).trim();
    if (!calloutContent.trim()) {
      showToast('Please enter callout content', 'error');
      return;
    }
    insertHtmlIntoEditor(
      `${buildCalloutBoxHtml(escapeHtml(calloutContent.trim()), activeTag)}<p><br/></p>`,
      savedRange
    );
    setShowCalloutModal(false);
    setSavedRange(null);
    showToast('Custom callout box inserted', 'success');
  };

  const seoAnalysis = useMemo(() => {
    const cleanText = (postData.content || '')
      .replace(/<[^>]*>/g, '')
      .replace(/&nbsp;/g, ' ')
      .trim();
    const words = cleanText ? cleanText.split(/\s+/).filter(Boolean).length : 0;
    const title = postData.meta_title || postData.title || '';
    const desc = postData.meta_description || '';
    const slug = postData.slug || '';

    const checks: Array<{ id: string; label: string; ok: boolean }> = [
      {
        id: 'title-len',
        label:
          title.length >= 50 && title.length <= 60
            ? 'SEO Title length is optimal (50–60 chars).'
            : title.length === 0
              ? 'Please enter an SEO Title or post title.'
              : `SEO Title: ${title.length} chars (recommends 50–60).`,
        ok: title.length >= 50 && title.length <= 60,
      },
      {
        id: 'desc-len',
        label:
          desc.length >= 120 && desc.length <= 160
            ? 'Meta Description length is optimal (120–160 chars).'
            : desc.length === 0
              ? 'Please add a Meta Description.'
              : `Meta Description: ${desc.length} chars (recommends 120–160).`,
        ok: desc.length >= 120 && desc.length <= 160,
      },
      {
        id: 'word-count',
        label:
          words >= 300
            ? `Word count is ${words} (Optimal).`
            : `Word count: ${words} (recommends 300+ words).`,
        ok: words >= 300,
      },
    ];

    if (targetKeywords.trim()) {
      const kw = targetKeywords.trim().toLowerCase();
      checks.push(
        {
          id: 'kw-title',
          label: title.toLowerCase().includes(kw)
            ? `Keyphrase "${targetKeywords}" found in SEO Title.`
            : `Keyphrase "${targetKeywords}" missing from SEO Title.`,
          ok: title.toLowerCase().includes(kw),
        },
        {
          id: 'kw-slug',
          label: slug.toLowerCase().includes(kw.replace(/\s+/g, '-'))
            ? 'Keyphrase found in URL Slug.'
            : 'Keyphrase missing from URL Slug.',
          ok: slug.toLowerCase().includes(kw.replace(/\s+/g, '-')),
        },
        {
          id: 'kw-desc',
          label: desc.toLowerCase().includes(kw)
            ? 'Keyphrase found in Meta Description.'
            : 'Keyphrase missing from Meta Description.',
          ok: desc.toLowerCase().includes(kw),
        },
        {
          id: 'kw-content',
          label: cleanText.toLowerCase().includes(kw)
            ? 'Keyphrase found in body content.'
            : 'Keyphrase missing from body content.',
          ok: cleanText.toLowerCase().includes(kw),
        }
      );
    }

    const passed = checks.filter((c) => c.ok).length;
    const score = checks.length ? Math.round((passed / checks.length) * 100) : 0;
    return { checks, score };
  }, [postData.content, postData.meta_title, postData.title, postData.meta_description, postData.slug, targetKeywords]);

  const handleSave = async (statusOverride?: CmsBlogStatus) => {
    const nextStatus = statusOverride || postData.status;
    if (!postData.title.trim()) {
      showToast('Please enter a post title', 'error');
      return;
    }
    if (
      (nextStatus === 'published' || nextStatus === 'awaiting_approval') &&
      !postData.show_on_solution &&
      !postData.show_on_academy
    ) {
      showToast('Select at least one destination (Digo Solution or Digo Academy)', 'error');
      return;
    }
    const finalContent = editorRef.current ? editorRef.current.innerHTML : postData.content;
    if (!finalContent.replace(/<[^>]*>/g, '').trim()) {
      showToast('Please add some content to your post', 'error');
      return;
    }
    if (nextStatus === 'published' && !canPublish) {
      showToast('Only Admin (blog.publish) can publish directly. Submitting for approval instead.', 'info');
      return;
    }

    try {
      setSaving(true);
      await cmsService.saveBlog(
        {
          id,
          title: postData.title.trim(),
          slug: postData.slug || slugifyTitle(postData.title),
          content: finalContent,
          category: postData.category,
          status: nextStatus,
          featured_image_url: postData.featured_image_url,
          meta_title: postData.meta_title,
          meta_description: postData.meta_description,
          author_name: postData.author_name || profile?.fullName || profile?.full_name || 'Marketing',
          author_id: profile?.id,
          author_email: profile?.email,
          show_on_solution: postData.show_on_solution,
          show_on_academy: postData.show_on_academy,
        },
        profile
      );
      showToast(
        nextStatus === 'published'
          ? 'Post published!'
          : nextStatus === 'awaiting_approval'
            ? 'Submitted for Admin approval'
            : `Post ${id ? 'updated' : 'saved'}!`,
        'success'
      );
      navigate('/marketing/blogs');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error saving post';
      showToast(msg, 'error');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="crm-page">
        <div className="crm-card p-6 space-y-4">
          <div className="h-8 w-1/3 crm-skeleton" />
          <div className="h-96 crm-skeleton" />
        </div>
      </div>
    );
  }

  return (
    <div className="crm-page">
      <div className="flex items-center justify-between">
        <Link
          to="/marketing/blogs"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-blue-600"
        >
          <ArrowLeft weight="bold" size={14} />
          <span>Back to Blog Library</span>
        </Link>

        <div className="flex items-center gap-2 text-xs text-slate-500">
          <span className="crm-badge crm-badge-neutral capitalize">
            Status: {postData.status.replace('_', ' ')}
          </span>
          <span className="font-mono tabular-nums">{readingTime} min read</span>
        </div>
      </div>

      <div className="flex flex-col lg:flex-row gap-5 items-start">
        {/* Main Editor */}
        <section className="flex-1 w-full crm-card p-5 min-w-0">
          <input
            type="file"
            ref={importFileRef}
            onChange={handleFileImport}
            className="hidden"
            accept=".txt,.md,text/plain,text/markdown"
          />
          <input
            type="file"
            ref={inlineImageInputRef}
            onChange={handleInlineImageUpload}
            className="hidden"
            accept="image/*"
          />

          {/* Toolbar */}
          <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 pb-3 mb-4">
            <div className="flex items-center rounded-lg bg-slate-100 p-0.5 gap-0.5">
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => execCmd('bold')}
                title="Bold"
                className="crm-icon-btn h-7 w-7"
              >
                <TextB weight="bold" size={15} />
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => execCmd('italic')}
                title="Italic"
                className="crm-icon-btn h-7 w-7"
              >
                <TextItalic weight="bold" size={15} />
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => execCmd('underline')}
                title="Underline"
                className="crm-icon-btn h-7 w-7"
              >
                <TextUnderline weight="bold" size={15} />
              </button>
            </div>

            <div className="flex items-center rounded-lg bg-slate-100 p-0.5 gap-0.5">
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => execCmd('formatBlock', '<h1>')}
                title="Heading 1"
                className="crm-icon-btn h-7 w-7"
              >
                <TextHOne weight="bold" size={15} />
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => execCmd('formatBlock', '<h2>')}
                title="Heading 2"
                className="crm-icon-btn h-7 w-7"
              >
                <TextHTwo weight="bold" size={15} />
              </button>
            </div>

            <div className="flex items-center rounded-lg bg-slate-100 p-0.5 gap-0.5">
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => execCmd('insertUnorderedList')}
                title="Bullet List"
                className="crm-icon-btn h-7 w-7"
              >
                <ListBullets weight="bold" size={15} />
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => execCmd('insertOrderedList')}
                title="Numbered List"
                className="crm-icon-btn h-7 w-7"
              >
                <ListNumbers weight="bold" size={15} />
              </button>
            </div>

            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={handleOpenLinkModal}
              title="Insert / Edit Link"
              className="crm-btn-secondary h-8 px-2.5"
            >
              <LinkSimple weight="bold" size={14} />
            </button>
            <button
              type="button"
              onClick={() => importFileRef.current?.click()}
              title="Import .md or .txt file"
              className="crm-btn-secondary h-8 px-2.5"
            >
              <UploadSimple weight="bold" size={14} />
              <span className="hidden sm:inline">Import .md</span>
            </button>
            <button
              type="button"
              onClick={() => inlineImageInputRef.current?.click()}
              title="Insert Image"
              className="crm-btn-secondary h-8 px-2.5"
            >
              <ImageSquare weight="bold" size={14} />
            </button>

            {/* Beautify Tools */}
            <div ref={calloutMenuRef} className="relative flex items-center gap-1">
              <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50">
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => handleBeautifyCallout()}
                  className="inline-flex items-center gap-1 px-2.5 h-8 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-l-lg"
                >
                  <Quotes weight="bold" size={14} className="text-blue-600" />
                  <span className="hidden sm:inline">Callout</span>
                </button>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setShowCalloutMenu((p) => !p)}
                  className="px-1.5 h-8 text-slate-500 hover:bg-slate-100 border-l border-slate-200 rounded-r-lg"
                  aria-label="Callout presets"
                >
                  <CaretDown size={12} weight="bold" />
                </button>
              </div>

              {showCalloutMenu && (
                <div className="absolute left-0 top-full mt-1.5 w-60 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg z-40">
                  <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Callout Presets
                  </div>
                  {CALLOUT_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => handleBeautifyCallout(preset.label)}
                      className="w-full rounded-lg px-2.5 py-1.5 text-left hover:bg-slate-50"
                    >
                      <div className="text-xs font-semibold text-slate-800">{preset.label}</div>
                      <div className="text-[11px] text-slate-500">{preset.desc}</div>
                    </button>
                  ))}
                  <div className="my-1 border-t border-slate-100" />
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={handleOpenCustomCalloutModal}
                    className="w-full rounded-lg px-2.5 py-1.5 text-left text-xs font-semibold text-blue-600 hover:bg-blue-50"
                  >
                    Custom Callout...
                  </button>
                </div>
              )}

              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={handleBeautifyCode}
                title="Beautify Code Block"
                className="crm-btn-secondary h-8 px-2.5"
              >
                <Code weight="bold" size={14} className="text-blue-600" />
                <span className="hidden sm:inline">Code</span>
              </button>
            </div>

            <div className="ml-auto flex items-center gap-0.5">
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => execCmd('undo')}
                title="Undo"
                className="crm-icon-btn h-7 w-7"
              >
                <ArrowCounterClockwise weight="bold" size={15} />
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => execCmd('redo')}
                title="Redo"
                className="crm-icon-btn h-7 w-7"
              >
                <ArrowClockwise weight="bold" size={15} />
              </button>
            </div>
          </div>

          {/* Title */}
          <input
            type="text"
            value={postData.title}
            onChange={(e) => setPostData((prev) => ({ ...prev, title: e.target.value }))}
            placeholder="Enter a compelling article title..."
            className="w-full font-display text-2xl font-bold text-slate-900 placeholder:text-slate-300 border-none outline-none bg-transparent mb-2"
          />

          {/* Slug */}
          <div className="flex items-center gap-1.5 text-xs text-slate-500 font-mono pb-3 mb-4 border-b border-slate-100">
            <span>/blog/</span>
            <input
              type="text"
              value={postData.slug}
              onChange={(e) => {
                setIsSlugManual(true);
                setPostData((prev) => ({
                  ...prev,
                  slug: e.target.value.toLowerCase().replace(/\s+/g, '-'),
                }));
              }}
              placeholder="post-slug-url"
              className="flex-1 max-w-md border-b border-slate-200 focus:border-blue-500 outline-none py-0.5 bg-transparent text-slate-700"
            />
            {isSlugManual && (
              <button
                type="button"
                onClick={() => {
                  setIsSlugManual(false);
                  setPostData((prev) => ({ ...prev, slug: slugifyTitle(prev.title) }));
                }}
                className="text-[11px] font-sans font-semibold text-blue-600 hover:underline"
              >
                Auto-generate
              </button>
            )}
          </div>

          {/* Editable Canvas */}
          <div
            ref={editorRef}
            contentEditable
            suppressContentEditableWarning
            onInput={(e) => {
              const html = e.currentTarget.innerHTML;
              setPostData((prev) => ({ ...prev, content: html }));
            }}
            className="min-h-[440px] w-full text-sm leading-relaxed text-slate-800 outline-none prose prose-sm max-w-none"
          />
        </section>

        {/* Right Sidebar Settings & SEO */}
        <aside className="w-full lg:w-88 shrink-0 crm-card overflow-hidden">
          <div className="flex border-b border-slate-200 bg-slate-50">
            <button
              type="button"
              onClick={() => setActiveTab('publishing')}
              className={`flex-1 py-2.5 text-xs font-semibold border-b-2 transition-colors ${
                activeTab === 'publishing'
                  ? 'border-blue-600 text-blue-600 bg-white'
                  : 'border-transparent text-slate-500 hover:text-slate-900'
              }`}
            >
              Publishing
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('seo')}
              className={`flex-1 py-2.5 text-xs font-semibold border-b-2 transition-colors flex items-center justify-center gap-1.5 ${
                activeTab === 'seo'
                  ? 'border-blue-600 text-blue-600 bg-white'
                  : 'border-transparent text-slate-500 hover:text-slate-900'
              }`}
            >
              <span>SEO Tools</span>
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                  seoAnalysis.score >= 80
                    ? 'bg-emerald-100 text-emerald-700'
                    : 'bg-amber-100 text-amber-700'
                }`}
              >
                {seoAnalysis.score}%
              </span>
            </button>
          </div>

          {activeTab === 'publishing' ? (
            <div className="p-4 space-y-4">
              {/* Cover Image */}
              <div>
                <span className="crm-label">Cover Image</span>
                <div
                  onClick={() => fileInputRef.current?.click()}
                  className="relative aspect-video w-full overflow-hidden rounded-lg border border-slate-200 bg-slate-100 cursor-pointer group"
                >
                  {postData.featured_image_url ? (
                    <img
                      src={postData.featured_image_url}
                      alt="Featured cover"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full items-center justify-center text-xs text-slate-400">
                      Click to upload cover
                    </div>
                  )}
                  <div className="absolute inset-0 flex items-center justify-center bg-slate-900/40 opacity-0 group-hover:opacity-100 transition-opacity">
                    <span className="rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-slate-900 shadow">
                      {uploadingCover ? 'Uploading...' : 'Replace Image'}
                    </span>
                  </div>
                </div>
                <input
                  type="file"
                  ref={fileInputRef}
                  onChange={handleCoverUpload}
                  className="hidden"
                  accept="image/*"
                />
              </div>

              <div>
                <label className="crm-label" htmlFor="blog-category">Category</label>
                <select
                  id="blog-category"
                  value={postData.category}
                  onChange={(e) => setPostData((prev) => ({ ...prev, category: e.target.value }))}
                  className="crm-select w-full"
                >
                  <option>Product Updates</option>
                  <option>Industry Insights</option>
                  <option>Case Studies</option>
                  <option>Company News</option>
                </select>
              </div>

              <div>
                <label className="crm-label" htmlFor="blog-author">Author</label>
                <input
                  id="blog-author"
                  type="text"
                  value={postData.author_name}
                  onChange={(e) => setPostData((prev) => ({ ...prev, author_name: e.target.value }))}
                  className="crm-input w-full"
                />
              </div>

              <div className="pt-2 border-t border-slate-100 space-y-2">
                <span className="crm-label">Publishing Destinations</span>

                <label className="flex items-center justify-between rounded-lg border border-slate-200 p-2.5 cursor-pointer hover:bg-slate-50">
                  <div className="flex items-center gap-2">
                    <Globe size={16} className="text-blue-600" />
                    <div>
                      <div className="text-xs font-semibold text-slate-800">Digo Solution Website</div>
                      <div className="text-[11px] text-slate-500">Corporate main site</div>
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={postData.show_on_solution}
                    onChange={(e) =>
                      setPostData((prev) => ({ ...prev, show_on_solution: e.target.checked }))
                    }
                    className="h-4 w-4 rounded border-slate-300 text-blue-600"
                  />
                </label>

                <label className="flex items-center justify-between rounded-lg border border-slate-200 p-2.5 cursor-pointer hover:bg-slate-50">
                  <div className="flex items-center gap-2">
                    <GraduationCap size={16} className="text-amber-600" />
                    <div>
                      <div className="text-xs font-semibold text-slate-800">Digo Academy Portal</div>
                      <div className="text-[11px] text-slate-500">Student portal &amp; LMS</div>
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={postData.show_on_academy}
                    onChange={(e) =>
                      setPostData((prev) => ({ ...prev, show_on_academy: e.target.checked }))
                    }
                    className="h-4 w-4 rounded border-slate-300 text-amber-600"
                  />
                </label>
              </div>
            </div>
          ) : (
            <div className="p-4 space-y-4">
              {/* Google Snippet Preview */}
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1">
                <div className="flex items-center gap-1 text-[11px] text-slate-500 truncate">
                  <MagnifyingGlass size={12} />
                  <span>digosolution.com/blog/{postData.slug || 'post-slug'}</span>
                </div>
                <div className="text-sm font-medium text-blue-700 leading-snug break-words">
                  {postData.meta_title || postData.title || 'Untitled Post - Digo Blog'}
                </div>
                <p className="text-xs text-slate-600 line-clamp-2">
                  {postData.meta_description ||
                    'Add a meta description to preview your search engine snippet.'}
                </p>
              </div>

              <div>
                <label className="crm-label" htmlFor="seo-kw">Focus Keyphrase</label>
                <input
                  id="seo-kw"
                  type="text"
                  value={targetKeywords}
                  onChange={(e) => setTargetKeywords(e.target.value)}
                  placeholder="e.g. cloud security"
                  className="crm-input w-full"
                />
              </div>

              <div>
                <div className="flex items-center justify-between">
                  <label className="crm-label" htmlFor="seo-title">SEO Meta Title</label>
                  <span className="text-[11px] font-mono text-slate-500">
                    {(postData.meta_title || postData.title || '').length}/60
                  </span>
                </div>
                <input
                  id="seo-title"
                  type="text"
                  value={postData.meta_title}
                  onChange={(e) => setPostData((prev) => ({ ...prev, meta_title: e.target.value }))}
                  placeholder="Leave blank to use main title"
                  className="crm-input w-full"
                />
              </div>

              <div>
                <div className="flex items-center justify-between">
                  <label className="crm-label" htmlFor="seo-desc">SEO Meta Description</label>
                  <span className="text-[11px] font-mono text-slate-500">
                    {postData.meta_description.length}/160
                  </span>
                </div>
                <textarea
                  id="seo-desc"
                  rows={3}
                  value={postData.meta_description}
                  onChange={(e) =>
                    setPostData((prev) => ({ ...prev, meta_description: e.target.value }))
                  }
                  placeholder="Short post summary for search listings..."
                  className="crm-textarea"
                />
              </div>

              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
                <div className="flex items-center justify-between text-xs font-semibold text-slate-800">
                  <span>SEO Quality Check</span>
                  <span>{seoAnalysis.score}%</span>
                </div>
                {seoAnalysis.checks.map((chk) => (
                  <div key={chk.id} className="flex items-start gap-1.5 text-[11px]">
                    {chk.ok ? (
                      <CheckCircle weight="fill" size={14} className="text-emerald-600 shrink-0 mt-0.5" />
                    ) : (
                      <Info weight="fill" size={14} className="text-amber-500 shrink-0 mt-0.5" />
                    )}
                    <span className={chk.ok ? 'text-slate-700' : 'text-slate-500'}>{chk.label}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Action Footer */}
          <div className="border-t border-slate-200 bg-slate-50/70 p-4 space-y-2">
            <button
              type="button"
              disabled={saving}
              onClick={() => handleSave('draft')}
              className="crm-btn-secondary w-full"
            >
              <FloppyDisk weight="bold" size={15} />
              <span>{saving ? 'Saving...' : 'Save Draft'}</span>
            </button>

            <button
              type="button"
              disabled={saving}
              onClick={() => handleSave('awaiting_approval')}
              className="crm-btn-secondary w-full border-amber-300 text-amber-800 hover:bg-amber-50"
            >
              <PaperPlaneTilt weight="bold" size={15} />
              <span>Submit for Approval</span>
            </button>

            {canPublish ? (
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSave('published')}
                className="crm-btn-primary w-full"
              >
                <RocketLaunch weight="bold" size={15} />
                <span>Publish Now</span>
              </button>
            ) : (
              <p className="text-[11px] text-center text-slate-500 pt-1">
                Admin (<code className="font-mono">blog.publish</code>) approves and publishes submitted drafts.
              </p>
            )}
          </div>
        </aside>
      </div>

      {/* Insert / Edit Link Modal */}
      {showLinkModal && (
        <div className="crm-modal-backdrop" role="dialog" aria-modal="true" aria-label="Insert Link">
          <div className="crm-modal max-w-md">
            <div className="crm-modal-header">
              <h3 className="text-sm font-semibold text-slate-900">
                {isEditingLink ? 'Edit Link' : 'Insert Link'}
              </h3>
              <button type="button" onClick={() => setShowLinkModal(false)} className="crm-icon-btn">
                <X weight="bold" size={15} />
              </button>
            </div>
            <form onSubmit={handleInsertLink}>
              <div className="crm-modal-body space-y-3">
                <div>
                  <label className="crm-label" htmlFor="link-text">Display Text</label>
                  <input
                    id="link-text"
                    type="text"
                    value={linkText}
                    onChange={(e) => setLinkText(e.target.value)}
                    placeholder="Read more..."
                    className="crm-input w-full"
                  />
                </div>
                <div>
                  <label className="crm-label" htmlFor="link-url">Link URL</label>
                  <input
                    id="link-url"
                    type="text"
                    value={linkUrl}
                    onChange={(e) => setLinkUrl(e.target.value)}
                    placeholder="https://example.com or /blog/slug"
                    className="crm-input w-full"
                    autoFocus
                  />
                </div>
                <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={openInNewTab}
                    onChange={(e) => setOpenInNewTab(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-blue-600"
                  />
                  <span>Open in new tab</span>
                </label>
              </div>
              <div className="crm-modal-footer">
                {isEditingLink && (
                  <button
                    type="button"
                    onClick={handleRemoveLink}
                    className="crm-btn-ghost text-rose-600 mr-auto"
                  >
                    Remove Link
                  </button>
                )}
                <button type="button" onClick={() => setShowLinkModal(false)} className="crm-btn-secondary">
                  Cancel
                </button>
                <button type="submit" className="crm-btn-primary">
                  {isEditingLink ? 'Update' : 'Insert'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Custom Callout Modal */}
      {showCalloutModal && (
        <div className="crm-modal-backdrop" role="dialog" aria-modal="true" aria-label="Custom Callout">
          <div className="crm-modal max-w-lg">
            <div className="crm-modal-header">
              <h3 className="text-sm font-semibold text-slate-900">Beautify Callout Box</h3>
              <button type="button" onClick={() => setShowCalloutModal(false)} className="crm-icon-btn">
                <X weight="bold" size={15} />
              </button>
            </div>
            <form onSubmit={handleInsertCustomCallout}>
              <div className="crm-modal-body space-y-3">
                <div>
                  <span className="crm-label">Callout Label</span>
                  <div className="flex flex-wrap gap-1.5 mb-2">
                    {['Architecture status', 'Note', 'Important', 'Warning', 'Key Takeaway', 'Custom'].map(
                      (preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setCalloutTag(preset)}
                          className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                            calloutTag === preset
                              ? 'bg-slate-900 text-cyan-300'
                              : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                          }`}
                        >
                          {preset}
                        </button>
                      )
                    )}
                  </div>
                  {calloutTag === 'Custom' && (
                    <input
                      type="text"
                      value={customCalloutTag}
                      onChange={(e) => setCustomCalloutTag(e.target.value)}
                      placeholder="e.g. Deployment Alert"
                      className="crm-input w-full"
                    />
                  )}
                </div>

                <div>
                  <label className="crm-label" htmlFor="callout-body">Callout Content</label>
                  <textarea
                    id="callout-body"
                    rows={3}
                    value={calloutContent}
                    onChange={(e) => setCalloutContent(e.target.value)}
                    placeholder="Enter callout text..."
                    className="crm-textarea"
                  />
                </div>
              </div>
              <div className="crm-modal-footer">
                <button
                  type="button"
                  onClick={() => setShowCalloutModal(false)}
                  className="crm-btn-secondary"
                >
                  Cancel
                </button>
                <button type="submit" className="crm-btn-primary">
                  Insert Callout Box
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
