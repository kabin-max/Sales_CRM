import { supabase, isSupabaseConfigured } from './supabase';
import { loadLocalDb, saveLocalDb } from './crmStore';
import { formatNpr, getKathmanduDateString } from './formatters';
import { isNepalWorkingDay } from './nepalCalendar';
import { PERMISSIONS, hasPermission, normalizeDepartmentCode, resolvePermissions } from './rbac';
import {
  EMPLOYEE_DOCUMENT_TYPE_LABELS,
  type AllowedEmployeeFileMime,
  type AuditAction,
  type DailyProgressLog,
  type Deal,
  type EmployeeContract,
  type EmployeeDocument,
  type EmployeeDocumentType,
  type EmployeeKpiItem,
  type EmployeeKpiStatus,
  type EmployeeTarget,
  type EmployeeWorkSummary,
  type LeaveBalance,
  type LeaveRequest,
  type LeaveType,
  type Profile,
  type SalesTarget,
} from '@/types/crm';

export const EMPLOYEE_FILES_BUCKET = 'employee-files';
export const MAX_EMPLOYEE_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB

export const ALLOWED_EMPLOYEE_FILE_MIMES: readonly AllowedEmployeeFileMime[] = [
  'application/pdf',
  'image/jpeg',
  'image/png',
] as const;

const EXTENSION_TO_MIME: Record<string, AllowedEmployeeFileMime> = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
};

const VALID_DOCUMENT_TYPES = new Set<EmployeeDocumentType>(
  Object.keys(EMPLOYEE_DOCUMENT_TYPE_LABELS) as EmployeeDocumentType[],
);

// Private module-scoped blob vault for local / test mode (never exported directly;
// all reads require passing server-equivalent actor & ownership checks).
const privateBlobVault = new Map<string, Blob>();
const IDB_NAME = 'digo_private_employee_files_v1';
const IDB_STORE = 'blobs';

function openPrivateIdb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function storePrivateBlob(storagePath: string, blob: Blob): Promise<void> {
  privateBlobVault.set(storagePath, blob);
  const idb = await openPrivateIdb();
  if (!idb) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = idb.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(blob, storagePath);
      tx.oncomplete = () => {
        idb.close();
        resolve();
      };
      tx.onerror = () => {
        idb.close();
        resolve();
      };
    } catch {
      idb.close();
      resolve();
    }
  });
}

async function readPrivateBlob(storagePath: string): Promise<Blob | null> {
  const mem = privateBlobVault.get(storagePath);
  if (mem) return mem;
  const idb = await openPrivateIdb();
  if (!idb) return null;
  return new Promise<Blob | null>((resolve) => {
    try {
      const tx = idb.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(storagePath);
      req.onsuccess = () => {
        const found = req.result instanceof Blob ? req.result : null;
        if (found) privateBlobVault.set(storagePath, found);
        idb.close();
        resolve(found);
      };
      req.onerror = () => {
        idb.close();
        resolve(null);
      };
    } catch {
      idb.close();
      resolve(null);
    }
  });
}

async function deletePrivateBlob(storagePath: string): Promise<void> {
  privateBlobVault.delete(storagePath);
  const idb = await openPrivateIdb();
  if (!idb) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = idb.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(storagePath);
      tx.oncomplete = () => {
        idb.close();
        resolve();
      };
      tx.onerror = () => {
        idb.close();
        resolve();
      };
    } catch {
      idb.close();
      resolve();
    }
  });
}

export function clearPrivateEmployeeFileVault(): void {
  privateBlobVault.clear();
  if (typeof indexedDB !== 'undefined') {
    try {
      indexedDB.deleteDatabase(IDB_NAME);
    } catch {
      // ignore in restricted environments
    }
  }
}

function generateId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function getActiveSessionUserId(): string | null {
  if (typeof window !== 'undefined' && window.localStorage) {
    return (
      window.localStorage.getItem('digo_sales_crm_active_user_v1') ||
      window.localStorage.getItem('digo_active_persona_id')
    );
  }
  return null;
}

function appendLocalAudit(params: {
  tableName: string;
  recordId: string;
  action: AuditAction;
  actorId: string;
  oldData?: Record<string, unknown> | null;
  newData?: Record<string, unknown> | null;
}): void {
  const db = loadLocalDb();
  const nextId = db.auditLogs.reduce((max, item) => Math.max(max, Number(item.id) || 0), 1000) + 1;
  db.auditLogs.unshift({
    id: nextId,
    table_name: params.tableName,
    record_id: params.recordId,
    action: params.action,
    actor_id: params.actorId,
    old_data: params.oldData ? structuredClone(params.oldData) : null,
    new_data: params.newData ? structuredClone(params.newData) : null,
    created_at: new Date().toISOString(),
  });
  saveLocalDb(db);
}

async function resolveAuthenticatedActor(explicitActorId?: string): Promise<{
  actor: Profile;
  permissions: Set<string>;
}> {
  if (isSupabaseConfigured && supabase) {
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) {
      throw new Error('UNAUTHORIZED: Please sign in to access your profile.');
    }
    if (explicitActorId && explicitActorId !== data.user.id) {
      throw new Error('FORBIDDEN: Actor mismatch with authenticated session.');
    }
    const { data: prof, error: profErr } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', data.user.id)
      .single();
    if (profErr || !prof) {
      throw new Error('UNAUTHORIZED: Employee profile not found.');
    }
    const profile = prof as Profile;
    if (profile.status !== 'active') {
      throw new Error('ACCOUNT_DEACTIVATED: Your account is inactive.');
    }
    const permissions = resolvePermissions(profile);
    if (!hasPermission(permissions, PERMISSIONS.PROFILE_VIEW_OWN)) {
      throw new Error('FORBIDDEN: You do not have permission to view employee profile records.');
    }
    return { actor: profile, permissions };
  }

  const resolvedId = explicitActorId || getActiveSessionUserId();
  if (!resolvedId) {
    throw new Error('UNAUTHORIZED: Please sign in to access your profile.');
  }
  const db = loadLocalDb();
  const actor = db.profiles.find((p) => p.id === resolvedId);
  if (!actor) {
    throw new Error('UNAUTHORIZED: Employee profile not found.');
  }
  if (actor.status !== 'active') {
    throw new Error('ACCOUNT_DEACTIVATED: Your account is deactivated.');
  }
  const permissions = resolvePermissions(actor);
  if (!hasPermission(permissions, PERMISSIONS.PROFILE_VIEW_OWN)) {
    throw new Error('FORBIDDEN: You do not have permission to view employee profile records.');
  }
  return { actor, permissions };
}

function enforceTargetUserAccess(
  actor: Profile,
  permissions: ReadonlySet<string>,
  targetUserId?: string,
  allowEmployeeManage = false,
): string {
  const effectiveUserId = targetUserId || actor.id;
  if (effectiveUserId === actor.id) {
    return effectiveUserId;
  }
  const isAdmin = normalizeDepartmentCode(actor.role) === 'admin';
  const canManage = allowEmployeeManage && hasPermission(permissions, PERMISSIONS.EMPLOYEE_MANAGE);
  if (!isAdmin && !canManage) {
    throw new Error('FORBIDDEN: You can only access your own employee records.');
  }
  return effectiveUserId;
}

async function readHeaderBytes(blob: Blob, count = 16): Promise<Uint8Array> {
  const slice = blob.slice(0, count);
  if (typeof slice.arrayBuffer === 'function') {
    const buf = await slice.arrayBuffer();
    return new Uint8Array(buf);
  }
  if (typeof FileReader !== 'undefined') {
    return new Promise<Uint8Array>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        resolve(new Uint8Array(reader.result as ArrayBuffer));
      };
      reader.onerror = () => reject(new Error('Failed to read file contents.'));
      reader.readAsArrayBuffer(slice);
    });
  }
  return new Uint8Array(0);
}

function startsWithAscii(bytes: Uint8Array, prefix: string): boolean {
  if (bytes.length < prefix.length) return false;
  for (let i = 0; i < prefix.length; i++) {
    if (bytes[i] !== prefix.charCodeAt(i)) return false;
  }
  return true;
}

function sanitizeFileName(rawName: string): { safeDisplayName: string; safeStorageLeaf: string; ext: string } {
  const baseOnly = rawName.replace(/^.*[/\\]/, '').trim();
  if (!baseOnly || baseOnly.length > 255 || baseOnly.includes('..')) {
    throw new Error('Invalid file name.');
  }
  const dotIdx = baseOnly.lastIndexOf('.');
  if (dotIdx <= 0 || dotIdx === baseOnly.length - 1) {
    throw new Error('Unsupported file type. Upload a PDF, JPG or PNG file.');
  }
  const ext = baseOnly.slice(dotIdx + 1).toLowerCase();
  const stem = baseOnly
    .slice(0, dotIdx)
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '')
    .slice(0, 64) || 'document';

  const safeDisplayName = `${baseOnly.slice(0, dotIdx).replace(/[\u0000-\u001f]/g, '').trim() || 'document'}.${ext}`;
  const safeStorageLeaf = `${generateId('f').replace(/[^A-Za-z0-9-]/g, '')}-${stem}.${ext}`;
  return { safeDisplayName, safeStorageLeaf, ext };
}

export async function validateEmployeeFile(file: File | null | undefined): Promise<{
  mimeType: AllowedEmployeeFileMime;
  safeDisplayName: string;
  safeStorageLeaf: string;
  sizeBytes: number;
}> {
  if (!file) {
    throw new Error('Select a PDF, JPG or PNG file to upload.');
  }
  if (file.size <= 0) {
    throw new Error('The selected file is empty.');
  }
  if (file.size > MAX_EMPLOYEE_FILE_SIZE_BYTES) {
    throw new Error('File exceeds the 5 MB size limit.');
  }

  const { safeDisplayName, safeStorageLeaf, ext } = sanitizeFileName(file.name);
  const expectedMime = EXTENSION_TO_MIME[ext];
  if (!expectedMime) {
    throw new Error('Unsupported file type. Only PDF, JPG and PNG files are accepted.');
  }

  const normalizedMime =
    file.type.toLowerCase() === 'image/jpg' ? 'image/jpeg' : file.type.toLowerCase();

  if (!ALLOWED_EMPLOYEE_FILE_MIMES.includes(normalizedMime as AllowedEmployeeFileMime)) {
    throw new Error('Unsupported file type. Only PDF, JPG and PNG files are accepted.');
  }
  if (normalizedMime !== expectedMime) {
    throw new Error('File extension does not match its content type.');
  }

  const header = await readHeaderBytes(file, 16);
  if (header.length > 0) {
    const asciiSample = Array.from(header)
      .map((b) => String.fromCharCode(b))
      .join('')
      .toLowerCase()
      .trimStart();

    // Block executables, archives, scripts, and HTML/SVG payloads disguised with allowed extensions
    const isExecutableOrArchive =
      startsWithAscii(header, 'MZ') ||
      (header.length >= 4 &&
        header[0] === 0x7f &&
        header[1] === 0x45 &&
        header[2] === 0x4c &&
        header[3] === 0x46) ||
      (header.length >= 4 &&
        header[0] === 0x50 &&
        header[1] === 0x4b &&
        header[2] === 0x03 &&
        header[3] === 0x04) ||
      startsWithAscii(header, '#!/');

    const isMarkupOrScript =
      asciiSample.startsWith('<!doctype') ||
      asciiSample.startsWith('<html') ||
      asciiSample.startsWith('<script') ||
      asciiSample.startsWith('<svg') ||
      asciiSample.startsWith('<?xml');

    if (isExecutableOrArchive || isMarkupOrScript) {
      throw new Error('Invalid file content. Only genuine PDF, JPG and PNG files are allowed.');
    }

    const hasPdfMagic = startsWithAscii(header, '%PDF-');
    const hasPngMagic =
      header.length >= 4 &&
      header[0] === 0x89 &&
      header[1] === 0x50 &&
      header[2] === 0x4e &&
      header[3] === 0x47;
    const hasJpegMagic =
      header.length >= 3 && header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff;

    if (
      (expectedMime === 'application/pdf' && (hasPngMagic || hasJpegMagic)) ||
      (expectedMime === 'image/png' && (hasPdfMagic || hasJpegMagic)) ||
      (expectedMime === 'image/jpeg' && (hasPdfMagic || hasPngMagic))
    ) {
      throw new Error('File content does not match its declared file type.');
    }
  }

  return {
    mimeType: expectedMime,
    safeDisplayName,
    safeStorageLeaf,
    sizeBytes: file.size,
  };
}

function createBlobAccessHandle(
  blob: Blob,
  fileName: string,
  mimeType: AllowedEmployeeFileMime,
): {
  url: string;
  fileName: string;
  mimeType: AllowedEmployeeFileMime;
  revoke: () => void;
} {
  if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    const objectUrl = URL.createObjectURL(blob);
    return {
      url: objectUrl,
      fileName,
      mimeType,
      revoke: () => {
        if (typeof URL.revokeObjectURL === 'function') {
          URL.revokeObjectURL(objectUrl);
        }
      },
    };
  }
  const ephemeralUrl = `blob:private/${encodeURIComponent(fileName)}#${Date.now()}`;
  return {
    url: ephemeralUrl,
    fileName,
    mimeType,
    revoke: () => {},
  };
}

function computeScheduledNepalWorkingDays(year: number, month1To12: number): number {
  const daysInMonth = new Date(Date.UTC(year, month1To12, 0)).getUTCDate();
  let count = 0;
  for (let day = 1; day <= daysInMonth; day++) {
    const d = new Date(Date.UTC(year, month1To12 - 1, day, 12, 0, 0));
    if (isNepalWorkingDay(d)) {
      count += 1;
    }
  }
  return count;
}

function deriveKpiStatus(current: number, target: number): EmployeeKpiStatus {
  if (target > 0 && current >= target) return 'achieved';
  if (current > 0) return 'in_progress';
  return 'not_started';
}

function targetCoversMonth(target: EmployeeTarget, year: number, month1To12: number, monthStr: string): boolean {
  if (target.period_type === 'month') {
    return target.period_start.slice(0, 7) === monthStr;
  }
  const [tYearStr, tMonthStr] = target.period_start.split('-');
  const tYear = Number(tYearStr);
  const tMonth = Number(tMonthStr);
  if (target.period_type === 'year') {
    return tYear === year;
  }
  if (target.period_type === 'quarter') {
    return tYear === year && month1To12 >= tMonth && month1To12 < tMonth + 3;
  }
  return false;
}

export const employeeProfileService = {
  // ---------------------------------------------------------------------------
  // 1. Employee Documents (Upload, List, Preview, Download, Replace)
  // ---------------------------------------------------------------------------
  async listDocuments(params?: {
    actorId?: string;
    targetUserId?: string;
  }): Promise<EmployeeDocument[]> {
    const { actor, permissions } = await resolveAuthenticatedActor(params?.actorId);
    const effectiveUserId = enforceTargetUserAccess(actor, permissions, params?.targetUserId, true);

    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('employee_documents')
        .select('*')
        .eq('user_id', effectiveUserId)
        .order('uploaded_at', { ascending: false });
      if (error) throw new Error(error.message);
      return (data || []) as EmployeeDocument[];
    }

    const db = loadLocalDb();
    return (db.employeeDocuments || [])
      .filter((doc) => doc.user_id === effectiveUserId)
      .sort((a, b) => b.uploaded_at.localeCompare(a.uploaded_at))
      .map((doc) => structuredClone(doc));
  },

  async uploadDocument(params: {
    file: File;
    documentType: EmployeeDocumentType;
    actorId?: string;
    targetUserId?: string;
    onProgress?: (percent: number) => void;
  }): Promise<EmployeeDocument> {
    const { actor, permissions } = await resolveAuthenticatedActor(params.actorId);
    const effectiveUserId = enforceTargetUserAccess(actor, permissions, params.targetUserId, true);

    if (!VALID_DOCUMENT_TYPES.has(params.documentType)) {
      throw new Error('Select a valid document type.');
    }

    params.onProgress?.(15);
    const validated = await validateEmployeeFile(params.file);
    params.onProgress?.(45);

    const storagePath = `documents/${effectiveUserId}/${validated.safeStorageLeaf}`;

    if (isSupabaseConfigured && supabase) {
      const { error: uploadErr } = await supabase.storage
        .from(EMPLOYEE_FILES_BUCKET)
        .upload(storagePath, params.file, {
          upsert: false,
          contentType: validated.mimeType,
        });
      if (uploadErr) {
        throw new Error(uploadErr.message || 'Failed to upload document to private storage.');
      }
      params.onProgress?.(85);

      const { data, error } = await supabase
        .from('employee_documents')
        .insert({
          user_id: effectiveUserId,
          document_type: params.documentType,
          file_name: validated.safeDisplayName,
          storage_path: storagePath,
          mime_type: validated.mimeType,
          file_size_bytes: validated.sizeBytes,
        })
        .select('*')
        .single();

      if (error || !data) {
        await supabase.storage.from(EMPLOYEE_FILES_BUCKET).remove([storagePath]);
        throw new Error(error?.message || 'Failed to save document record.');
      }

      params.onProgress?.(100);
      return data as EmployeeDocument;
    }

    await storePrivateBlob(storagePath, params.file);
    params.onProgress?.(85);

    const nowIso = new Date().toISOString();
    const created: EmployeeDocument = {
      id: generateId('edoc'),
      user_id: effectiveUserId,
      document_type: params.documentType,
      file_name: validated.safeDisplayName,
      storage_path: storagePath,
      mime_type: validated.mimeType,
      file_size_bytes: validated.sizeBytes,
      status: null,
      uploaded_at: nowIso,
      updated_at: nowIso,
    };

    const db = loadLocalDb();
    db.employeeDocuments = db.employeeDocuments || [];
    db.employeeDocuments.unshift(created);
    saveLocalDb(db);

    appendLocalAudit({
      tableName: 'employee_documents',
      recordId: created.id,
      action: 'INSERT',
      actorId: actor.id,
      newData: created as unknown as Record<string, unknown>,
    });

    params.onProgress?.(100);
    return structuredClone(created);
  },

  async replaceDocument(params: {
    documentId: string;
    file: File;
    actorId?: string;
    onProgress?: (percent: number) => void;
  }): Promise<EmployeeDocument> {
    const { actor, permissions } = await resolveAuthenticatedActor(params.actorId);
    const isAdmin = normalizeDepartmentCode(actor.role) === 'admin';
    const canManage = hasPermission(permissions, PERMISSIONS.EMPLOYEE_MANAGE);

    params.onProgress?.(15);
    const validated = await validateEmployeeFile(params.file);
    params.onProgress?.(45);

    if (isSupabaseConfigured && supabase) {
      const { data: existing, error: fetchErr } = await supabase
        .from('employee_documents')
        .select('*')
        .eq('id', params.documentId)
        .maybeSingle();

      if (fetchErr) throw new Error(fetchErr.message);
      if (!existing) throw new Error('FORBIDDEN: Document not found or access denied.');
      const doc = existing as EmployeeDocument;
      if (doc.user_id !== actor.id && !isAdmin && !canManage) {
        throw new Error('FORBIDDEN: You can only replace your own documents.');
      }

      const nextStoragePath = `documents/${doc.user_id}/${validated.safeStorageLeaf}`;
      const { error: uploadErr } = await supabase.storage
        .from(EMPLOYEE_FILES_BUCKET)
        .upload(nextStoragePath, params.file, {
          upsert: false,
          contentType: validated.mimeType,
        });
      if (uploadErr) {
        throw new Error(uploadErr.message || 'Failed to upload replacement file.');
      }
      params.onProgress?.(80);

      const { data: updated, error: updateErr } = await supabase
        .from('employee_documents')
        .update({
          file_name: validated.safeDisplayName,
          storage_path: nextStoragePath,
          mime_type: validated.mimeType,
          file_size_bytes: validated.sizeBytes,
          uploaded_at: new Date().toISOString(),
        })
        .eq('id', doc.id)
        .select('*')
        .single();

      if (updateErr || !updated) {
        await supabase.storage.from(EMPLOYEE_FILES_BUCKET).remove([nextStoragePath]);
        throw new Error(updateErr?.message || 'Failed to update document record.');
      }

      await supabase.storage.from(EMPLOYEE_FILES_BUCKET).remove([doc.storage_path]);
      params.onProgress?.(100);
      return updated as EmployeeDocument;
    }

    const db = loadLocalDb();
    const doc = (db.employeeDocuments || []).find((d) => d.id === params.documentId);
    if (!doc) {
      throw new Error('Document not found.');
    }
    if (doc.user_id !== actor.id && !isAdmin && !canManage) {
      throw new Error('FORBIDDEN: You can only replace your own documents.');
    }

    const oldSnapshot = structuredClone(doc);
    const oldPath = doc.storage_path;
    const nextStoragePath = `documents/${doc.user_id}/${validated.safeStorageLeaf}`;

    await storePrivateBlob(nextStoragePath, params.file);
    params.onProgress?.(85);

    const nowIso = new Date().toISOString();
    doc.file_name = validated.safeDisplayName;
    doc.storage_path = nextStoragePath;
    doc.mime_type = validated.mimeType;
    doc.file_size_bytes = validated.sizeBytes;
    doc.uploaded_at = nowIso;
    doc.updated_at = nowIso;
    if (doc.status) {
      doc.status = 'pending';
    }

    saveLocalDb(db);
    await deletePrivateBlob(oldPath);

    appendLocalAudit({
      tableName: 'employee_documents',
      recordId: doc.id,
      action: 'UPDATE',
      actorId: actor.id,
      oldData: oldSnapshot as unknown as Record<string, unknown>,
      newData: doc as unknown as Record<string, unknown>,
    });

    params.onProgress?.(100);
    return structuredClone(doc);
  },

  async getDocumentAccessUrl(params: {
    documentId: string;
    mode: 'preview' | 'download';
    actorId?: string;
  }): Promise<{
    url: string;
    fileName: string;
    mimeType: AllowedEmployeeFileMime;
    revoke: () => void;
  }> {
    const { actor, permissions } = await resolveAuthenticatedActor(params.actorId);
    const isAdmin = normalizeDepartmentCode(actor.role) === 'admin';
    const canManage = hasPermission(permissions, PERMISSIONS.EMPLOYEE_MANAGE);

    if (isSupabaseConfigured && supabase) {
      const { data: existing, error } = await supabase
        .from('employee_documents')
        .select('*')
        .eq('id', params.documentId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!existing) throw new Error('FORBIDDEN: Document not found or access denied.');
      const doc = existing as EmployeeDocument;
      if (doc.user_id !== actor.id && !isAdmin && !canManage) {
        throw new Error('FORBIDDEN: You can only access your own documents.');
      }

      const { data: signed, error: signErr } = await supabase.storage
        .from(EMPLOYEE_FILES_BUCKET)
        .createSignedUrl(
          doc.storage_path,
          120,
          params.mode === 'download' ? { download: doc.file_name } : undefined,
        );
      if (signErr || !signed?.signedUrl) {
        throw new Error(signErr?.message || 'Unable to generate secure file link.');
      }
      return {
        url: signed.signedUrl,
        fileName: doc.file_name,
        mimeType: doc.mime_type,
        revoke: () => {},
      };
    }

    const db = loadLocalDb();
    const doc = (db.employeeDocuments || []).find((d) => d.id === params.documentId);
    if (!doc) {
      throw new Error('Document not found.');
    }
    if (doc.user_id !== actor.id && !isAdmin && !canManage) {
      throw new Error('FORBIDDEN: You can only access your own documents.');
    }

    const blob = await readPrivateBlob(doc.storage_path);
    if (!blob) {
      throw new Error('File data is unavailable in local storage. Replace the file to re-upload.');
    }
    return createBlobAccessHandle(blob, doc.file_name, doc.mime_type);
  },

  // ---------------------------------------------------------------------------
  // 2. Employment Contract (Strictly Read-Only for Employees)
  // ---------------------------------------------------------------------------
  async getContract(params?: {
    actorId?: string;
    targetUserId?: string;
  }): Promise<EmployeeContract | null> {
    const { actor, permissions } = await resolveAuthenticatedActor(params?.actorId);
    const effectiveUserId = enforceTargetUserAccess(actor, permissions, params?.targetUserId, true);

    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('employee_contracts')
        .select('*')
        .eq('user_id', effectiveUserId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return (data as EmployeeContract | null) || null;
    }

    const db = loadLocalDb();
    const found = (db.employeeContracts || []).find((c) => c.user_id === effectiveUserId);
    return found ? structuredClone(found) : null;
  },

  async getContractAccessUrl(params: {
    contractId: string;
    mode: 'preview' | 'download';
    actorId?: string;
  }): Promise<{
    url: string;
    fileName: string;
    mimeType: AllowedEmployeeFileMime;
    revoke: () => void;
  }> {
    const { actor, permissions } = await resolveAuthenticatedActor(params.actorId);
    const isAdmin = normalizeDepartmentCode(actor.role) === 'admin';
    const canManage = hasPermission(permissions, PERMISSIONS.EMPLOYEE_MANAGE);

    if (isSupabaseConfigured && supabase) {
      const { data: existing, error } = await supabase
        .from('employee_contracts')
        .select('*')
        .eq('id', params.contractId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!existing) throw new Error('FORBIDDEN: Contract not found or access denied.');
      const contract = existing as EmployeeContract;
      if (contract.user_id !== actor.id && !isAdmin && !canManage) {
        throw new Error('FORBIDDEN: You can only view or download your own employment contract.');
      }

      const { data: signed, error: signErr } = await supabase.storage
        .from(EMPLOYEE_FILES_BUCKET)
        .createSignedUrl(
          contract.storage_path,
          120,
          params.mode === 'download' ? { download: contract.file_name } : undefined,
        );
      if (signErr || !signed?.signedUrl) {
        throw new Error(signErr?.message || 'Unable to generate secure contract link.');
      }
      return {
        url: signed.signedUrl,
        fileName: contract.file_name,
        mimeType: contract.mime_type,
        revoke: () => {},
      };
    }

    const db = loadLocalDb();
    const contract = (db.employeeContracts || []).find((c) => c.id === params.contractId);
    if (!contract) {
      throw new Error('Employment contract not found.');
    }
    if (contract.user_id !== actor.id && !isAdmin && !canManage) {
      throw new Error('FORBIDDEN: You can only view or download your own employment contract.');
    }

    const blob = await readPrivateBlob(contract.storage_path);
    if (!blob) {
      throw new Error('Contract file is unavailable in local storage.');
    }
    return createBlobAccessHandle(blob, contract.file_name, contract.mime_type);
  },

  /**
   * Admin / employee.manage only: provisions or updates an employee's contract.
   * Regular employees attempting to call this are rejected with FORBIDDEN.
   */
  async provisionEmployeeContract(params: {
    actorId?: string;
    targetUserId: string;
    title?: string;
    file: File;
    effectiveFrom?: string | null;
    effectiveTo?: string | null;
  }): Promise<EmployeeContract> {
    const { actor, permissions } = await resolveAuthenticatedActor(params.actorId);
    const isAdmin = normalizeDepartmentCode(actor.role) === 'admin';
    const canManage = hasPermission(permissions, PERMISSIONS.EMPLOYEE_MANAGE);
    if (!isAdmin && !canManage) {
      throw new Error('FORBIDDEN: Employment contracts are read-only for employees.');
    }

    const validated = await validateEmployeeFile(params.file);
    const storagePath = `contracts/${params.targetUserId}/${validated.safeStorageLeaf}`;
    const title = params.title?.trim() || 'Employment Contract';

    if (isSupabaseConfigured && supabase) {
      const { error: uploadErr } = await supabase.storage
        .from(EMPLOYEE_FILES_BUCKET)
        .upload(storagePath, params.file, {
          upsert: false,
          contentType: validated.mimeType,
        });
      if (uploadErr) throw new Error(uploadErr.message);

      const { data, error } = await supabase
        .from('employee_contracts')
        .upsert(
          {
            user_id: params.targetUserId,
            title,
            file_name: validated.safeDisplayName,
            storage_path: storagePath,
            mime_type: validated.mimeType,
            file_size_bytes: validated.sizeBytes,
            effective_from: params.effectiveFrom || null,
            effective_to: params.effectiveTo || null,
            uploaded_by: actor.id,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'user_id' },
        )
        .select('*')
        .single();

      if (error || !data) {
        await supabase.storage.from(EMPLOYEE_FILES_BUCKET).remove([storagePath]);
        throw new Error(error?.message || 'Failed to save contract.');
      }
      return data as EmployeeContract;
    }

    await storePrivateBlob(storagePath, params.file);
    const db = loadLocalDb();
    db.employeeContracts = db.employeeContracts || [];
    const nowIso = new Date().toISOString();
    const existing = db.employeeContracts.find((c) => c.user_id === params.targetUserId);

    if (existing) {
      const oldPath = existing.storage_path;
      existing.title = title;
      existing.file_name = validated.safeDisplayName;
      existing.storage_path = storagePath;
      existing.mime_type = validated.mimeType;
      existing.file_size_bytes = validated.sizeBytes;
      existing.effective_from = params.effectiveFrom ?? existing.effective_from ?? null;
      existing.effective_to = params.effectiveTo ?? existing.effective_to ?? null;
      existing.uploaded_by = actor.id;
      existing.updated_at = nowIso;
      saveLocalDb(db);
      await deletePrivateBlob(oldPath);
      return structuredClone(existing);
    }

    const created: EmployeeContract = {
      id: generateId('ecnt'),
      user_id: params.targetUserId,
      title,
      file_name: validated.safeDisplayName,
      storage_path: storagePath,
      mime_type: validated.mimeType,
      file_size_bytes: validated.sizeBytes,
      effective_from: params.effectiveFrom || null,
      effective_to: params.effectiveTo || null,
      uploaded_by: actor.id,
      created_at: nowIso,
      updated_at: nowIso,
    };
    db.employeeContracts.push(created);
    saveLocalDb(db);
    appendLocalAudit({
      tableName: 'employee_contracts',
      recordId: created.id,
      action: 'INSERT',
      actorId: actor.id,
      newData: created as unknown as Record<string, unknown>,
    });
    return structuredClone(created);
  },

  // ---------------------------------------------------------------------------
  // 3. Work Summary (Working Days, KPIs, Leave — Scoped Strictly to Employee)
  // ---------------------------------------------------------------------------
  async getWorkSummary(params?: {
    month?: string; // YYYY-MM
    actorId?: string;
    targetUserId?: string;
  }): Promise<EmployeeWorkSummary> {
    const { actor, permissions } = await resolveAuthenticatedActor(params?.actorId);
    const effectiveUserId = enforceTargetUserAccess(actor, permissions, params?.targetUserId, false);

    const month = params?.month || getKathmanduDateString().slice(0, 7);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
      throw new Error('Select a valid month (YYYY-MM).');
    }

    const [yearStr, monthNumStr] = month.split('-');
    const year = Number(yearStr);
    const month1To12 = Number(monthNumStr);
    const monthStart = `${month}-01`;
    const lastDay = new Date(Date.UTC(year, month1To12, 0)).getUTCDate();
    const monthEnd = `${month}-${String(lastDay).padStart(2, '0')}`;
    const scheduledWorkingDays = computeScheduledNepalWorkingDays(year, month1To12);

    let targetProfile: Profile = actor;
    let monthDailyLogs: DailyProgressLog[] = [];
    let salesTarget: SalesTarget | null = null;
    let empTargets: EmployeeTarget[] = [];
    let ownDeals: Deal[] = [];
    let ownClientsCountInMonth = 0;
    let leaveTypes: LeaveType[] = [];
    let leaveBalances: LeaveBalance[] = [];
    let leaveRequests: LeaveRequest[] = [];
    let fxRate = 135.5;

    if (isSupabaseConfigured && supabase) {
      if (effectiveUserId !== actor.id) {
        const { data: tp } = await supabase
          .from('profiles')
          .select('*')
          .eq('id', effectiveUserId)
          .maybeSingle();
        if (tp) targetProfile = tp as Profile;
      }

      const [
        logsRes,
        salesTgtRes,
        empTgtRes,
        dealsRes,
        clientsRes,
        ltRes,
        lbRes,
        lrRes,
        settingsRes,
      ] = await Promise.all([
        supabase
          .from('daily_progress_logs')
          .select('*')
          .eq('user_id', effectiveUserId)
          .gte('log_date', monthStart)
          .lte('log_date', monthEnd),
        supabase
          .from('sales_targets')
          .select('*')
          .eq('user_id', effectiveUserId)
          .gte('period_month', monthStart)
          .lte('period_month', monthEnd)
          .maybeSingle(),
        supabase.from('employee_targets').select('*').eq('user_id', effectiveUserId),
        supabase
          .from('deals')
          .select('*')
          .eq('owner_id', effectiveUserId)
          .eq('is_deleted', false),
        supabase
          .from('clients')
          .select('id, created_at')
          .eq('owner_id', effectiveUserId)
          .eq('is_deleted', false),
        supabase.from('leave_types').select('*').eq('is_active', true),
        supabase
          .from('leave_balances')
          .select('*')
          .eq('user_id', effectiveUserId)
          .eq('year', year),
        supabase
          .from('leave_requests')
          .select('*')
          .eq('user_id', effectiveUserId)
          .gte('start_date', `${year}-01-01`)
          .lte('start_date', `${year}-12-31`)
          .order('start_date', { ascending: false }),
        supabase.from('crm_settings').select('default_usd_to_npr').eq('id', 1).maybeSingle(),
      ]);

      if (logsRes.error) throw new Error(logsRes.error.message);
      if (empTgtRes.error) throw new Error(empTgtRes.error.message);
      if (ltRes.error) throw new Error(ltRes.error.message);
      if (lbRes.error) throw new Error(lbRes.error.message);
      if (lrRes.error) throw new Error(lrRes.error.message);

      monthDailyLogs = (logsRes.data || []) as DailyProgressLog[];
      salesTarget = (salesTgtRes.data as SalesTarget | null) || null;
      empTargets = ((empTgtRes.data || []) as EmployeeTarget[]).filter((t) =>
        targetCoversMonth(t, year, month1To12, month),
      );
      ownDeals = (dealsRes.data || []) as Deal[];
      ownClientsCountInMonth = (clientsRes.data || []).filter(
        (c) => typeof c.created_at === 'string' && c.created_at.slice(0, 7) === month,
      ).length;
      leaveTypes = (ltRes.data || []) as LeaveType[];
      leaveBalances = (lbRes.data || []) as LeaveBalance[];
      leaveRequests = (lrRes.data || []) as LeaveRequest[];
      if (settingsRes.data?.default_usd_to_npr) {
        fxRate = Number(settingsRes.data.default_usd_to_npr);
      }
    } else {
      const db = loadLocalDb();
      const foundProf = db.profiles.find((p) => p.id === effectiveUserId);
      if (foundProf) targetProfile = foundProf;
      fxRate = db.settings?.default_usd_to_npr || 135.5;

      monthDailyLogs = (db.dailyLogs || []).filter(
        (l) => l.user_id === effectiveUserId && l.log_date.slice(0, 7) === month,
      );
      salesTarget =
        (db.targets || []).find(
          (t) => t.user_id === effectiveUserId && t.period_month.slice(0, 7) === month,
        ) || null;
      empTargets = (db.employeeTargets || []).filter(
        (t) => t.user_id === effectiveUserId && targetCoversMonth(t, year, month1To12, month),
      );
      ownDeals = (db.deals || []).filter(
        (d) => d.owner_id === effectiveUserId && !d.is_deleted,
      );
      ownClientsCountInMonth = (db.clients || []).filter(
        (c) => c.owner_id === effectiveUserId && !c.is_deleted && c.created_at.slice(0, 7) === month,
      ).length;
      leaveTypes = db.leaveTypes || [];
      leaveBalances = (db.leaveBalances || []).filter(
        (lb) => lb.user_id === effectiveUserId && lb.year === year,
      );
      leaveRequests = (db.leaveRequests || [])
        .filter((lr) => lr.user_id === effectiveUserId && lr.start_date.slice(0, 4) === yearStr)
        .sort((a, b) => b.start_date.localeCompare(a.start_date));
    }

    // 1. Working days (sourced from daily_progress_logs)
    const loggedDates = Array.from(new Set(monthDailyLogs.map((l) => l.log_date))).sort();
    const daysWorked = loggedDates.length;
    const deptCode = normalizeDepartmentCode(targetProfile.role);
    const hasAttendanceSource = deptCode === 'sales' || daysWorked > 0;

    // 2. Assigned KPIs (sales_targets + employee_targets)
    const kpis: EmployeeKpiItem[] = [];

    if (salesTarget) {
      const wonInMonth = ownDeals.filter(
        (d) => d.stage === 'won' && (d.closed_at || d.updated_at).slice(0, 7) === month,
      );
      const wonRevenueNpr = wonInMonth.reduce((sum, d) => {
        const raw = d.deal_value ?? d.value ?? 0;
        const npr = d.deal_value_npr || (d.currency === 'USD' ? raw * fxRate : raw);
        return sum + Math.round(npr);
      }, 0);

      if (salesTarget.revenue_target_npr > 0) {
        const pct = Math.min(100, Math.round((wonRevenueNpr / salesTarget.revenue_target_npr) * 100));
        kpis.push({
          id: `${salesTarget.id}:revenue`,
          label: 'Monthly Revenue',
          formattedTarget: formatNpr(salesTarget.revenue_target_npr),
          formattedProgress: formatNpr(wonRevenueNpr),
          progressPct: pct,
          status: deriveKpiStatus(wonRevenueNpr, salesTarget.revenue_target_npr),
        });
      }

      if (salesTarget.deals_won_target > 0) {
        const wonCount = wonInMonth.length;
        const pct = Math.min(100, Math.round((wonCount / salesTarget.deals_won_target) * 100));
        kpis.push({
          id: `${salesTarget.id}:deals_won`,
          label: 'Deals Won',
          formattedTarget: `${salesTarget.deals_won_target}`,
          formattedProgress: `${wonCount}`,
          progressPct: pct,
          status: deriveKpiStatus(wonCount, salesTarget.deals_won_target),
        });
      }

      if (salesTarget.clients_target && salesTarget.clients_target > 0) {
        const pct = Math.min(
          100,
          Math.round((ownClientsCountInMonth / salesTarget.clients_target) * 100),
        );
        kpis.push({
          id: `${salesTarget.id}:clients`,
          label: 'New Clients',
          formattedTarget: `${salesTarget.clients_target}`,
          formattedProgress: `${ownClientsCountInMonth}`,
          progressPct: pct,
          status: deriveKpiStatus(ownClientsCountInMonth, salesTarget.clients_target),
        });
      }

      if (salesTarget.daily_calls_target > 0) {
        const totalCalls = monthDailyLogs.reduce((s, l) => s + (l.calls_count || 0), 0);
        const avgCalls = daysWorked > 0 ? Math.round((totalCalls / daysWorked) * 10) / 10 : 0;
        const pct = Math.min(
          100,
          Math.round((avgCalls / salesTarget.daily_calls_target) * 100),
        );
        kpis.push({
          id: `${salesTarget.id}:daily_calls`,
          label: 'Daily Calls (Avg)',
          formattedTarget: `${salesTarget.daily_calls_target} / day`,
          formattedProgress: `${avgCalls} / day`,
          progressPct: pct,
          status: deriveKpiStatus(avgCalls, salesTarget.daily_calls_target),
        });
      }

      if (salesTarget.daily_meetings_target > 0) {
        const totalMeetings = monthDailyLogs.reduce((s, l) => s + (l.meetings_count || 0), 0);
        const avgMeetings =
          daysWorked > 0 ? Math.round((totalMeetings / daysWorked) * 10) / 10 : 0;
        const pct = Math.min(
          100,
          Math.round((avgMeetings / salesTarget.daily_meetings_target) * 100),
        );
        kpis.push({
          id: `${salesTarget.id}:daily_meetings`,
          label: 'Daily Meetings (Avg)',
          formattedTarget: `${salesTarget.daily_meetings_target} / day`,
          formattedProgress: `${avgMeetings} / day`,
          progressPct: pct,
          status: deriveKpiStatus(avgMeetings, salesTarget.daily_meetings_target),
        });
      }
    }

    for (const et of empTargets) {
      kpis.push({
        id: et.id,
        label: et.metric,
        formattedTarget: Number(et.target_value).toLocaleString('en-IN'),
        formattedProgress: null,
        progressPct: null,
        status: null,
      });
    }

    // 3. Leave summary (sourced from leave_balances + leave_requests + leave_types)
    const typeMap = new Map(leaveTypes.map((lt) => [lt.id, lt]));
    const hasBalanceAllocation = leaveBalances.length > 0;

    let leaveTakenDays = 0;
    let leaveRemainingDays: number | null = null;

    if (hasBalanceAllocation) {
      let balanceUsed = 0;
      let balanceRemaining = 0;
      for (const bal of leaveBalances) {
        const lt = typeMap.get(bal.leave_type_id);
        if (!lt || lt.requires_balance) {
          balanceUsed += Number(bal.used_days) || 0;
          balanceRemaining += Math.max(0, (Number(bal.allotted_days) || 0) - (Number(bal.used_days) || 0));
        }
      }
      const unpaidApprovedDays = leaveRequests
        .filter((lr) => {
          const lt = typeMap.get(lr.leave_type_id);
          return lr.status === 'approved' && lt && !lt.requires_balance;
        })
        .reduce((s, lr) => s + (Number(lr.days) || 0), 0);

      leaveTakenDays = balanceUsed + unpaidApprovedDays;
      leaveRemainingDays = balanceRemaining;
    } else {
      leaveTakenDays = leaveRequests
        .filter((lr) => lr.status === 'approved')
        .reduce((s, lr) => s + (Number(lr.days) || 0), 0);
      leaveRemainingDays = null;
    }

    const formattedRequests = leaveRequests.map((lr) => ({
      id: lr.id,
      leaveTypeName: typeMap.get(lr.leave_type_id)?.name || 'Leave',
      startDate: lr.start_date,
      endDate: lr.end_date,
      days: Number(lr.days) || 1,
      status: lr.status,
      reason: lr.reason,
    }));

    return {
      month,
      year,
      workingDays: {
        daysWorked,
        scheduledWorkingDays,
        loggedDates,
        hasAttendanceSource,
      },
      kpis,
      leave: {
        year,
        leaveTakenDays,
        leaveRemainingDays,
        hasBalanceAllocation,
        requests: formattedRequests,
      },
    };
  },
};
