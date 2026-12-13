import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowCounterClockwise, DotsThree, Plus, Warning, X } from '@phosphor-icons/react';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import {
  CUSTOM_FIELDS_UPDATED_EVENT,
  CustomFieldClientError,
  createCustomFieldClient,
  type AuditRow,
  type FieldView,
} from '@/lib/customFields/client';
import { FIELD_TYPE_META, displayValue, type FieldValue } from '@/lib/customFields/fieldTypes';
import { CustomFieldDrawer } from './CustomFieldDrawer';
import { CustomFieldValueInput } from './CustomFieldValueInput';

interface PartnerRef {
  id: string;
  company_name: string;
}

interface Props {
  partner: PartnerRef;
  /** All partners, for "Clone to partner". */
  partners: PartnerRef[];
}

type Perms = { view: boolean; value_edit: boolean; create: boolean; manage: boolean; erase: boolean };

const ACTION_LABELS: Record<string, string> = {
  'field.create': 'Created the field',
  'field.update': 'Changed the field',
  'field.type_change': 'Changed the type',
  'field.deactivate': 'Deactivated',
  'field.activate': 'Reactivated',
  'field.delete': 'Deleted',
  'field.restore': 'Restored',
  'field.erase': 'Erased',
  'field.purge': 'Permanently removed',
  'field.clone': 'Cloned from another partner',
  'field.orphaned': 'Partner deleted in the CMS',
  'field.reassign': 'Moved to this partner',
  'value.set': 'Changed the value',
  'fls.update': 'Changed who can see it',
};

const daysUntil = (iso?: string | null) => (iso ? Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000)) : 0);

function toInputValue(f: FieldView, v: FieldValue): FieldValue {
  if (typeof v === 'number') return String(v);
  return v;
}

export const PartnerCustomFieldsTab: React.FC<Props> = ({ partner, partners }) => {
  const { profile } = useAuth();
  const { showToast } = useToast();
  const client = useMemo(() => createCustomFieldClient(profile), [profile]);

  const [fields, setFields] = useState<FieldView[]>([]);
  const [perms, setPerms] = useState<Perms | null>(null);
  const [myEmail, setMyEmail] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [showInactive, setShowInactive] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<FieldValue>(null);
  const [rowError, setRowError] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [drawer, setDrawer] = useState<{ mode: 'create' | 'edit'; field?: FieldView } | null>(null);
  const [menuId, setMenuId] = useState<string | null>(null);
  const [cloneField, setCloneField] = useState<FieldView | null>(null);
  const [history, setHistory] = useState<{ field: FieldView; rows: AuditRow[] } | null>(null);
  const [trash, setTrash] = useState<FieldView[] | null>(null);
  const [trashOpen, setTrashOpen] = useState(false);
  const addButtonRef = useRef<HTMLButtonElement>(null);

  const load = useCallback(async () => {
    try {
      setLoadError(null);
      const [me, list] = await Promise.all([client.me(), client.listFields(partner.id, showInactive)]);
      setPerms(me.set);
      setMyEmail(me.email.toLowerCase());
      setFields(list);
      if (me.set.manage) setTrash(await client.trash(partner.id));
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Could not load custom fields.');
    } finally {
      setLoading(false);
    }
  }, [client, partner.id, showInactive]);

  useEffect(() => {
    void load();
    const refresh = () => void load();
    window.addEventListener(CUSTOM_FIELDS_UPDATED_EVENT, refresh);
    return () => window.removeEventListener(CUSTOM_FIELDS_UPDATED_EVENT, refresh);
  }, [load]);

  useEffect(() => {
    if (!menuId) return;
    const close = () => setMenuId(null);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [menuId]);

  const canEditDefinition = (f: FieldView) => !!perms && (perms.manage || (perms.create && f.created_by_email.toLowerCase() === myEmail));
  const missing = fields.filter((f) => f.missing_required).length;
  const active = fields.filter((f) => f.is_active).length;

  function startEdit(f: FieldView) {
    if (f.access_level !== 'edit' || !f.is_active) return;
    setEditingId(f.id);
    setDraft(toInputValue(f, f.value));
    setRowError(null);
  }

  async function saveValue(f: FieldView) {
    setSavingId(f.id);
    setRowError(null);
    try {
      await client.setValue(f.id, draft, f.value_version);
      setEditingId(null);
      showToast(`${f.label} saved`, 'success');
    } catch (err) {
      if (err instanceof CustomFieldClientError && err.code === 'VERSION_CONFLICT') {
        showToast(err.message, 'error');
        setEditingId(null);
        await load();
      } else {
        setRowError(err instanceof Error ? err.message : 'Could not save.');
      }
    } finally {
      setSavingId(null);
    }
  }

  async function run(action: () => Promise<unknown>, success: string) {
    try {
      await action();
      showToast(success, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Something went wrong.', 'error');
    }
  }

  async function confirmDelete(f: FieldView) {
    if (!window.confirm(`Delete "${f.label}"? Its value is kept for 15 days and a Finance team lead can restore it until then.`)) return;
    await run(() => client.remove(f.id), `${f.label} deleted`);
  }

  async function openHistory(f: FieldView) {
    try {
      setHistory({ field: f, rows: await client.audit({ fieldId: f.id }) });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not load history.', 'error');
    }
  }

  async function restore(f: FieldView) {
    try {
      await client.restore(f.id);
      showToast(`${f.label} restored`, 'success');
    } catch (err) {
      if (err instanceof CustomFieldClientError && err.code === 'API_KEY_TAKEN') {
        const key = window.prompt(`${err.message}\n\nNew API key:`, `${f.api_key}_restored`);
        if (key) await run(() => client.restore(f.id, key), `${f.label} restored`);
      } else {
        showToast(err instanceof Error ? err.message : 'Could not restore.', 'error');
      }
    }
  }

  async function erase(f: FieldView) {
    const typed = window.prompt(`Erase "${f.label}" permanently? This cannot be undone.\n\nType the API key "${f.api_key}" to confirm.`);
    if (typed === null) return;
    await run(() => client.erase(f.id, typed), `${f.label} erased`);
  }

  if (loading) {
    return <div className="crm-empty text-xs text-slate-500">Loading custom fields…</div>;
  }
  if (loadError) {
    return (
      <div role="alert" className="flex items-center justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
        <span>{loadError}</span>
        <button type="button" className="crm-btn-secondary h-7 px-2.5" onClick={() => void load()}>Try again</button>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-slate-600">
          {active === 0 ? 'No custom fields yet' : `${active} ${active === 1 ? 'field' : 'fields'}`}
          {missing > 0 && <span className="text-amber-700">, {missing} missing a required value</span>}
        </p>
        <div className="flex items-center gap-3">
          <label className="inline-flex items-center gap-1.5 text-xs text-slate-600">
            <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
            Show inactive
          </label>
          {perms?.create && (
            <button ref={addButtonRef} type="button" className="crm-btn-primary h-8" onClick={() => setDrawer({ mode: 'create' })}>
              <Plus weight="bold" size={13} /> Add field
            </button>
          )}
        </div>
      </div>

      {fields.length === 0 ? (
        <div className="crm-empty rounded-lg border border-dashed border-slate-200">
          <p className="text-xs text-slate-500">
            {perms?.create
              ? `Add a field to record anything Finance tracks for ${partner.company_name}, such as a credit limit or VAT number.`
              : 'There are no custom fields you can see for this partner.'}
          </p>
        </div>
      ) : (
        <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white">
          {fields.map((f) => {
            const Icon = FIELD_TYPE_META[f.field_type].icon;
            const editing = editingId === f.id;
            const editable = f.access_level === 'edit' && f.is_active;
            const savedIds = Array.isArray(f.value) ? f.value : typeof f.value === 'string' && f.field_type === 'picklist' ? [f.value] : [];
            return (
              <li key={f.id} className={`grid grid-cols-[minmax(0,11rem)_1fr_auto] items-start gap-3 px-3 py-2.5 ${f.is_active ? '' : 'bg-slate-50/70'}`}>
                <div className="min-w-0 pt-1.5">
                  <div className="flex items-center gap-1.5">
                    <Icon size={13} className="shrink-0 text-slate-400" aria-label={FIELD_TYPE_META[f.field_type].label} />
                    <span className={`truncate text-xs font-medium ${f.is_active ? 'text-slate-800' : 'text-slate-500'}`} title={f.help_text ?? undefined}>
                      {f.label}
                    </span>
                  </div>
                  <div className="mt-0.5 truncate pl-5 font-mono text-[10px] text-slate-400">{f.api_key}</div>
                </div>

                <div className="min-w-0">
                  {editing ? (
                    <div className="space-y-1.5">
                      <CustomFieldValueInput
                        id={`cf-inline-${f.id}`}
                        type={f.field_type}
                        value={draft}
                        onChange={setDraft}
                        options={f.options}
                        savedOptionIds={savedIds}
                        currencyCode={f.currency_code}
                        autoFocus
                        invalid={!!rowError}
                        describedBy={rowError ? `cf-err-${f.id}` : undefined}
                        onEnter={() => void saveValue(f)}
                        onEscape={() => setEditingId(null)}
                      />
                      {rowError && <p id={`cf-err-${f.id}`} className="text-[11px] text-rose-600">{rowError}</p>}
                      <div className="flex gap-1.5">
                        <button type="button" className="crm-btn-primary h-7 px-2.5" disabled={savingId === f.id} onClick={() => void saveValue(f)}>
                          {savingId === f.id ? 'Saving…' : 'Save'}
                        </button>
                        <button type="button" className="crm-btn-secondary h-7 px-2.5" onClick={() => setEditingId(null)}>Cancel</button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={!editable}
                      onClick={() => startEdit(f)}
                      className={`w-full rounded-md px-2 py-1.5 text-left text-xs ${
                        editable ? 'text-slate-900 hover:bg-slate-50 focus:bg-slate-50' : 'cursor-default text-slate-600'
                      }`}
                      aria-label={editable ? `Edit value of ${f.label}` : `${f.label}: ${displayValue(f, f.value)}`}
                    >
                      <span className="whitespace-pre-wrap break-words">{displayValue(f, f.value)}</span>
                    </button>
                  )}
                  <div className="mt-1 flex flex-wrap gap-1 pl-2">
                    {f.is_required && <span className="crm-badge crm-badge-neutral">Required</span>}
                    {!f.is_active && <span className="crm-badge crm-badge-neutral">Inactive</span>}
                    {f.access_level === 'read' && <span className="crm-badge crm-badge-neutral">View only</span>}
                    {f.missing_required && <span className="crm-badge crm-badge-amber">Missing required value</span>}
                    {f.non_compliant && !f.missing_required && (
                      <span className="crm-badge crm-badge-amber" title="The value was saved before the current validation rules. It must comply the next time it changes.">
                        Doesn&rsquo;t meet current rules
                      </span>
                    )}
                  </div>
                </div>

                <div className="relative pt-0.5">
                  <button
                    type="button"
                    className="crm-icon-btn"
                    aria-label={`Actions for ${f.label}`}
                    aria-haspopup="menu"
                    aria-expanded={menuId === f.id}
                    onClick={(e) => {
                      e.stopPropagation();
                      setMenuId(menuId === f.id ? null : f.id);
                    }}
                  >
                    <DotsThree weight="bold" size={16} />
                  </button>
                  {menuId === f.id && (
                    <div role="menu" className="absolute right-0 z-10 mt-1 w-44 overflow-hidden rounded-lg border border-slate-200 bg-white py-1 text-xs shadow-lg">
                      {canEditDefinition(f) && (
                        <button role="menuitem" type="button" className="block w-full px-3 py-1.5 text-left hover:bg-slate-50" onClick={() => setDrawer({ mode: 'edit', field: f })}>
                          Edit field
                        </button>
                      )}
                      {perms?.create && (
                        <button role="menuitem" type="button" className="block w-full px-3 py-1.5 text-left hover:bg-slate-50" onClick={() => setCloneField(f)}>
                          Clone to partner…
                        </button>
                      )}
                      {canEditDefinition(f) && (
                        <button
                          role="menuitem"
                          type="button"
                          className="block w-full px-3 py-1.5 text-left hover:bg-slate-50"
                          onClick={() => void run(() => client.setActive(f.id, !f.is_active, f.version), f.is_active ? `${f.label} deactivated` : `${f.label} reactivated`)}
                        >
                          {f.is_active ? 'Deactivate' : 'Reactivate'}
                        </button>
                      )}
                      <button role="menuitem" type="button" className="block w-full px-3 py-1.5 text-left hover:bg-slate-50" onClick={() => void openHistory(f)}>
                        History
                      </button>
                      {canEditDefinition(f) && (
                        <button role="menuitem" type="button" className="block w-full px-3 py-1.5 text-left text-rose-600 hover:bg-rose-50" onClick={() => void confirmDelete(f)}>
                          Delete
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {perms?.manage && trash && trash.length > 0 && (
        <div className="text-xs">
          <button type="button" className="font-medium text-slate-600 hover:text-slate-900" aria-expanded={trashOpen} onClick={() => setTrashOpen(!trashOpen)}>
            Recently deleted ({trash.length})
          </button>
          {trashOpen && (
            <ul className="mt-2 divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white">
              {trash.map((f) => (
                <li key={f.id} className="flex items-center justify-between gap-3 px-3 py-2">
                  <div className="min-w-0">
                    <span className="font-medium text-slate-700">{f.label}</span>
                    <span className="ml-2 text-slate-500">
                      Permanently removed in {daysUntil(f.purge_after)} {daysUntil(f.purge_after) === 1 ? 'day' : 'days'}
                    </span>
                  </div>
                  <div className="flex shrink-0 gap-1.5">
                    <button type="button" className="crm-btn-secondary h-7 px-2.5" onClick={() => void restore(f)}>
                      <ArrowCounterClockwise size={12} /> Restore
                    </button>
                    {perms.erase && (
                      <button type="button" className="crm-btn-secondary h-7 px-2.5 text-rose-600" onClick={() => void erase(f)}>
                        Erase now
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {drawer && (
        <CustomFieldDrawer
          mode={drawer.mode}
          field={drawer.field}
          partner={partner}
          client={client}
          canManage={!!perms?.manage}
          onClose={() => {
            setDrawer(null);
            addButtonRef.current?.focus();
          }}
          onSaved={(msg) => showToast(msg, 'success')}
        />
      )}

      {cloneField && (
        <CloneDialog
          field={cloneField}
          partners={partners.filter((p) => p.id !== partner.id)}
          onClose={() => setCloneField(null)}
          onClone={async (targetId, apiKey) => {
            await client.clone(cloneField.id, targetId, apiKey);
            const target = partners.find((p) => p.id === targetId);
            showToast(`${cloneField.label} cloned to ${target?.company_name ?? 'partner'}`, 'success');
            setCloneField(null);
          }}
        />
      )}

      {history && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/45 p-4" role="dialog" aria-modal="true" aria-label={`History of ${history.field.label}`}>
          <div className="crm-modal max-w-lg">
            <div className="crm-modal-header">
              <h3 className="text-sm font-semibold text-slate-900">History of {history.field.label}</h3>
              <button type="button" className="crm-icon-btn" aria-label="Close" onClick={() => setHistory(null)}>
                <X weight="bold" size={15} />
              </button>
            </div>
            <div className="crm-modal-body">
              {history.rows.length === 0 ? (
                <p className="text-xs text-slate-500">No changes recorded yet.</p>
              ) : (
                <ol className="space-y-2">
                  {history.rows.map((r) => (
                    <li key={r.id} className="text-xs">
                      <div className="text-slate-800">{ACTION_LABELS[r.action] ?? r.action}</div>
                      <div className="text-[11px] text-slate-500">
                        {r.actor_email}, {new Date(r.created_at).toLocaleString()}
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

const CloneDialog: React.FC<{
  field: FieldView;
  partners: PartnerRef[];
  onClose: () => void;
  onClone: (targetId: string, apiKey?: string) => Promise<void>;
}> = ({ field, partners, onClose, onClone }) => {
  const [target, setTarget] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [needsKey, setNeedsKey] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!target) return;
    setBusy(true);
    setError(null);
    try {
      await onClone(target, needsKey ? apiKey : undefined);
    } catch (err) {
      if (err instanceof CustomFieldClientError && err.code === 'API_KEY_TAKEN') {
        setNeedsKey(true);
        setApiKey(`${field.api_key}_2`);
      }
      setError(err instanceof Error ? err.message : 'Could not clone.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/45 p-4" role="dialog" aria-modal="true" aria-label={`Clone ${field.label}`}>
      <form className="crm-modal max-w-sm" onSubmit={submit}>
        <div className="crm-modal-header">
          <h3 className="text-sm font-semibold text-slate-900">Clone {field.label}</h3>
          <button type="button" className="crm-icon-btn" aria-label="Close" onClick={onClose}>
            <X weight="bold" size={15} />
          </button>
        </div>
        <div className="crm-modal-body space-y-3">
          <p className="text-xs text-slate-600">Copies the field and its options. The new field starts with the default value, not this partner&rsquo;s value.</p>
          <div>
            <label className="crm-label" htmlFor="cf-clone-target">Partner</label>
            <select id="cf-clone-target" className="crm-select w-full" value={target} onChange={(e) => setTarget(e.target.value)} autoFocus>
              <option value="">Choose a partner…</option>
              {partners.map((p) => <option key={p.id} value={p.id}>{p.company_name}</option>)}
            </select>
          </div>
          {needsKey && (
            <div>
              <label className="crm-label" htmlFor="cf-clone-key">New API key</label>
              <input id="cf-clone-key" className="crm-input w-full font-mono" value={apiKey} onChange={(e) => setApiKey(e.target.value.toLowerCase())} />
            </div>
          )}
          {error && (
            <p role="alert" className="flex gap-1.5 text-[11px] text-rose-600">
              <Warning size={12} weight="fill" className="mt-0.5" /> {error}
            </p>
          )}
        </div>
        <div className="crm-modal-footer">
          <button type="button" className="crm-btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="crm-btn-primary" disabled={!target || busy}>{busy ? 'Cloning…' : 'Clone field'}</button>
        </div>
      </form>
    </div>
  );
};
