import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CaretDown, CaretRight, Plus, Trash, X } from '@phosphor-icons/react';
import {
  CustomFieldClientError,
  type AccessRule,
  type CreateFieldInput,
  type CustomFieldClient,
  type FieldView,
  type UpdateFieldInput,
  type UpdatePreview,
} from '@/lib/customFields/client';
import { FIELD_TYPES, FIELD_TYPE_META, suggestApiKey, type FieldType, type FieldValue } from '@/lib/customFields/fieldTypes';
import { FormAlert } from '@/components/common/FormAlert';
import { CustomFieldValueInput } from './CustomFieldValueInput';

interface Props {
  mode: 'create' | 'edit';
  partner: { id: string; company_name: string };
  client: CustomFieldClient;
  field?: FieldView;
  canManage: boolean;
  onClose: () => void;
  onSaved: (message: string) => void;
}

type OptionDraft = { key: string; id?: string; label: string; is_active: boolean; is_default: boolean };

interface RuleDraft {
  min_length: string;
  max_length: string;
  regex: string;
  regex_message: string;
  min: string;
  max: string;
  decimals: string;
  min_date: string;
  max_date: string;
  min_selected: string;
  max_selected: string;
}

const EMPTY_RULES: RuleDraft = {
  min_length: '', max_length: '', regex: '', regex_message: '', min: '', max: '', decimals: '',
  min_date: '', max_date: '', min_selected: '', max_selected: '',
};

const DEPARTMENTS = [
  ['finance', 'Finance'],
  ['sales', 'Sales'],
  ['support', 'Support'],
  ['hr', 'HR'],
  ['marketing', 'Marketing'],
] as const;

let keySeq = 0;
const nextKey = () => `opt-${++keySeq}`;

function rulesToDraft(v: FieldView['validation'] | undefined): RuleDraft {
  const out = { ...EMPTY_RULES };
  for (const [k, val] of Object.entries(v ?? {})) (out as Record<string, string>)[k] = String(val);
  return out;
}

function draftToRules(type: FieldType, d: RuleDraft): Record<string, string | number> {
  const num = (s: string) => (s.trim() === '' ? undefined : Number(s));
  const r: Record<string, string | number | undefined> = {};
  if (type === 'text' || type === 'long_text') {
    r.min_length = num(d.min_length);
    r.max_length = num(d.max_length);
    r.regex = d.regex.trim() || undefined;
    r.regex_message = d.regex_message.trim() || undefined;
  } else if (type === 'number' || type === 'currency' || type === 'percent') {
    r.min = num(d.min);
    r.max = num(d.max);
    r.decimals = num(d.decimals);
  } else if (type === 'date') {
    r.min_date = d.min_date.trim() || undefined;
    r.max_date = d.max_date.trim() || undefined;
  } else if (type === 'multi_picklist') {
    r.min_selected = num(d.min_selected);
    r.max_selected = num(d.max_selected);
  }
  return Object.fromEntries(Object.entries(r).filter(([, v]) => v !== undefined)) as Record<string, string | number>;
}

function principalParts(p: string): { dept: string; role: string } {
  const parts = p.split(':');
  if (parts[0] === 'org_role') return { dept: 'any', role: parts[1] };
  return { dept: parts[1] ?? 'finance', role: parts[2] ?? 'any' };
}

function toPrincipal(dept: string, role: string): string {
  if (dept === 'any') return `org_role:${role === 'any' ? 'employee' : role}`;
  return role === 'any' ? `dept:${dept}` : `dept:${dept}:${role}`;
}

export const CustomFieldDrawer: React.FC<Props> = ({ mode, partner, client, field, canManage, onClose, onSaved }) => {
  const isEdit = mode === 'edit' && !!field;
  const [label, setLabel] = useState(field?.label ?? '');
  const [apiKey, setApiKey] = useState(field?.api_key ?? '');
  const [apiKeyTouched, setApiKeyTouched] = useState(isEdit);
  const [type, setType] = useState<FieldType>(field?.field_type ?? 'text');
  const [currency, setCurrency] = useState<'NPR' | 'USD'>((field?.currency_code as 'NPR' | 'USD') ?? 'NPR');
  const [value, setValue] = useState<FieldValue>(null);
  const [options, setOptions] = useState<OptionDraft[]>(
    field?.options.map((o) => ({ key: o.id, id: o.id, label: o.label, is_active: o.is_active, is_default: o.is_default })) ?? [],
  );
  const [optionsText, setOptionsText] = useState('');
  const [replacements, setReplacements] = useState<Record<string, string>>({});
  const [required, setRequired] = useState(field?.is_required ?? false);
  const [helpText, setHelpText] = useState(field?.help_text ?? '');
  const [defaultValue, setDefaultValue] = useState<FieldValue>(field?.default_value ?? null);
  const [rules, setRules] = useState<RuleDraft>(rulesToDraft(field?.validation));
  const [advancedOpen, setAdvancedOpen] = useState(
    isEdit && (Boolean(field?.help_text) || field?.is_required || Object.keys(field?.validation ?? {}).length > 0 || field?.default_value != null),
  );
  const [access, setAccess] = useState<AccessRule[]>(field?.access_rules ?? []);
  /** Version this form was filled from; saving access rules moves it on. */
  const [version, setVersion] = useState(field?.version);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<{ message: string; field?: string } | null>(null);
  const [preview, setPreview] = useState<UpdatePreview | null>(null);
  const labelRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    labelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const isPicklist = type === 'picklist' || type === 'multi_picklist';
  const createOptionLabels = useMemo(
    () => [...new Set(optionsText.split('\n').map((s) => s.trim()).filter(Boolean))],
    [optionsText],
  );
  const effectiveKey = apiKeyTouched ? apiKey : suggestApiKey(label);
  const typeLocked = isEdit && !canManage && field!.value !== null && !(Array.isArray(field!.value) && field!.value.length === 0) && field!.value !== false;
  const removedInUse = isEdit
    ? (field!.options ?? []).filter((o) => {
        const stillThere = options.some((d) => d.id === o.id);
        const used = Array.isArray(field!.value) ? field!.value.includes(o.id) : field!.value === o.id;
        return !stillThere && used;
      })
    : [];

  const errFor = (name: string) => (error?.field === name || error?.field?.startsWith(`${name}.`) ? error.message : null);

  function handleError(err: unknown) {
    if (err instanceof CustomFieldClientError) {
      const name = typeof err.details?.field === 'string' ? err.details.field : undefined;
      // These fields are inside the collapsible section.
      if (name && /^(validation|default_value|help_text|is_required)/.test(name)) setAdvancedOpen(true);
      setError({ message: err.message, field: name });
    } else {
      setError({ message: 'Could not save. Try again.' });
    }
  }

  function buildCreate(): CreateFieldInput {
    const defaultOption = createOptionLabels.find((l) => l === (defaultValue as string));
    return {
      partner_id: partner.id,
      label,
      api_key: effectiveKey,
      field_type: type,
      currency_code: type === 'currency' ? currency : null,
      help_text: helpText || null,
      is_required: required,
      default_value: isPicklist ? undefined : defaultValue,
      validation: draftToRules(type, rules),
      options: isPicklist ? createOptionLabels.map((l) => ({ label: l, is_default: l === defaultOption })) : undefined,
      value: value as unknown,
    };
  }

  function buildPatch(): UpdateFieldInput {
    const patch: UpdateFieldInput = {
      expected_version: version ?? field!.version,
      label,
      help_text: helpText || null,
      is_required: required,
      validation: draftToRules(type, rules) as UpdateFieldInput['validation'],
    };
    if (apiKey !== field!.api_key) patch.api_key = apiKey;
    if (type !== field!.field_type) patch.field_type = type;
    if (type === 'currency') patch.currency_code = currency;
    if (isPicklist) {
      patch.options = options.map((o) => ({ id: o.id, label: o.label, is_active: o.is_active, is_default: o.is_default }));
      if (Object.keys(replacements).length) patch.option_replacements = replacements;
    } else if (JSON.stringify(defaultValue) !== JSON.stringify(field!.default_value)) {
      patch.default_value = defaultValue;
    }
    return patch;
  }

  async function submit(addAnother = false) {
    setError(null);
    setSaving(true);
    try {
      if (!isEdit) {
        const created = await client.create(buildCreate());
        onSaved(`Field "${created.label}" added`);
        if (addAnother) {
          setLabel('');
          setApiKey('');
          setApiKeyTouched(false);
          setValue(null);
          setDefaultValue(null);
          setOptionsText('');
          setRequired(false);
          setHelpText('');
          setRules(EMPTY_RULES);
          labelRef.current?.focus();
        } else {
          onClose();
        }
        return;
      }
      const patch = buildPatch();
      const risky = patch.field_type !== undefined || patch.api_key !== undefined || removedInUse.length > 0 || (patch.validation?.decimals !== undefined && patch.validation.decimals !== field!.validation.decimals);
      if (risky && !preview) {
        setPreview(await client.preview(field!.id, patch));
        return;
      }
      await client.update(field!.id, patch);
      onSaved(`Field "${label}" saved`);
      onClose();
    } catch (err) {
      setPreview(null);
      handleError(err);
    } finally {
      setSaving(false);
    }
  }

  async function saveAccess() {
    setError(null);
    setSaving(true);
    try {
      const saved = await client.setAccess(field!.id, access);
      // One step on is our own save. Any more means someone else changed the
      // field too, so keep the old version and let "Save changes" report it.
      if (saved.version === (version ?? field!.version) + 1) setVersion(saved.version);
      onSaved('Access saved');
    } catch (err) {
      handleError(err);
    } finally {
      setSaving(false);
    }
  }

  const ruleInput = (key: keyof RuleDraft, text: string, placeholder = '') => (
    <div>
      <label className="crm-label" htmlFor={`cf-rule-${key}`}>{text}</label>
      <input
        id={`cf-rule-${key}`}
        className="crm-input w-full"
        value={rules[key]}
        placeholder={placeholder}
        aria-invalid={!!errFor(`validation.${key}`) || undefined}
        onChange={(e) => setRules({ ...rules, [key]: e.target.value })}
      />
    </div>
  );

  const TypeIcon = FIELD_TYPE_META[type].icon;

  return (
    <div className="fixed inset-0 z-[60] overflow-hidden bg-slate-900/45" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="absolute inset-y-0 right-0 flex max-w-full sm:pl-10">
        <form
          role="dialog"
          aria-modal="true"
          aria-labelledby="cf-drawer-title"
          className="flex w-screen max-w-md flex-col border-l border-slate-200 bg-white shadow-2xl"
          onSubmit={(e) => {
            e.preventDefault();
            void submit(false);
          }}
        >
          <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
            <div className="min-w-0">
              <h2 id="cf-drawer-title" className="truncate text-base font-semibold text-slate-900">
                {isEdit ? `Edit ${field!.label}` : 'Add field'}
              </h2>
              <p className="mt-0.5 truncate text-xs text-slate-500">{partner.company_name}</p>
            </div>
            <button type="button" className="crm-icon-btn" onClick={onClose} aria-label="Close">
              <X weight="bold" size={15} />
            </button>
          </div>

          <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
            <div>
              <label className="crm-label" htmlFor="cf-label">Name</label>
              <input
                id="cf-label"
                ref={labelRef}
                className="crm-input w-full"
                value={label}
                maxLength={80}
                placeholder="For example: Credit limit"
                aria-invalid={!!errFor('label') || undefined}
                onChange={(e) => setLabel(e.target.value)}
              />
              {errFor('label') && <p className="mt-1 text-[11px] text-rose-600">{errFor('label')}</p>}
              <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-slate-500">
                <span>API key</span>
                <input
                  aria-label="API key"
                  className="h-6 min-w-0 flex-1 rounded border border-transparent bg-transparent px-1 font-mono text-[11px] text-slate-700 hover:border-slate-200 focus:border-blue-400 focus:outline-none disabled:text-slate-400"
                  value={effectiveKey}
                  disabled={isEdit && !canManage}
                  title={isEdit && !canManage ? 'Only a Finance team lead or an admin can change the API key' : 'Used in exports and integrations'}
                  onChange={(e) => {
                    setApiKeyTouched(true);
                    setApiKey(e.target.value.toLowerCase());
                  }}
                />
              </div>
              {errFor('api_key') && <p className="mt-1 text-[11px] text-rose-600">{errFor('api_key')}</p>}
            </div>

            <div className="grid grid-cols-[1fr_auto] gap-2">
              <div>
                <label className="crm-label" htmlFor="cf-type">Type</label>
                <div className="relative">
                  <TypeIcon size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500" />
                  <select
                    id="cf-type"
                    className="crm-select w-full pl-8"
                    value={type}
                    disabled={typeLocked}
                    title={typeLocked ? 'Only a Finance team lead or an admin can change the type of a field with a value' : undefined}
                    onChange={(e) => {
                      setType(e.target.value as FieldType);
                      setValue(null);
                      setDefaultValue(null);
                      setPreview(null);
                    }}
                  >
                    {FIELD_TYPES.map((t) => (
                      <option key={t} value={t}>{FIELD_TYPE_META[t].label}</option>
                    ))}
                  </select>
                </div>
                <p className="mt-1 text-[11px] text-slate-500">{FIELD_TYPE_META[type].hint}</p>
              </div>
              {type === 'currency' && (
                <div>
                  <label className="crm-label" htmlFor="cf-currency">Currency</label>
                  <select id="cf-currency" className="crm-select" value={currency} onChange={(e) => setCurrency(e.target.value as 'NPR' | 'USD')}>
                    <option value="NPR">NPR</option>
                    <option value="USD">USD</option>
                  </select>
                </div>
              )}
            </div>

            {isPicklist && !isEdit && (
              <div>
                <label className="crm-label" htmlFor="cf-options">Options, one per line</label>
                <textarea
                  id="cf-options"
                  className="crm-input h-auto min-h-[96px] w-full py-2"
                  value={optionsText}
                  placeholder={'Net 30\nNet 45\nNet 60'}
                  aria-invalid={!!errFor('options') || undefined}
                  onChange={(e) => setOptionsText(e.target.value)}
                />
                {errFor('options') && <p className="mt-1 text-[11px] text-rose-600">{errFor('options')}</p>}
              </div>
            )}

            {isPicklist && isEdit && (
              <div>
                <span className="crm-label">Options</span>
                <ul className="space-y-1.5">
                  {options.map((o, i) => (
                    <li key={o.key} className="flex items-center gap-2">
                      <input
                        aria-label={`Option ${i + 1}`}
                        className="crm-input min-w-0 flex-1"
                        value={o.label}
                        onChange={(e) => setOptions(options.map((x) => (x.key === o.key ? { ...x, label: e.target.value } : x)))}
                      />
                      <label className="inline-flex items-center gap-1 text-[11px] text-slate-600" title="Inactive options stay on saved values but cannot be chosen again">
                        <input
                          type="checkbox"
                          checked={o.is_active}
                          onChange={(e) => setOptions(options.map((x) => (x.key === o.key ? { ...x, is_active: e.target.checked, is_default: e.target.checked && x.is_default } : x)))}
                        />
                        Active
                      </label>
                      <label className="inline-flex items-center gap-1 text-[11px] text-slate-600">
                        <input
                          type={type === 'picklist' ? 'radio' : 'checkbox'}
                          name="cf-default-option"
                          checked={o.is_default}
                          disabled={!o.is_active}
                          onChange={(e) =>
                            setOptions(options.map((x) => ({
                              ...x,
                              is_default: x.key === o.key ? e.target.checked : type === 'picklist' ? false : x.is_default,
                            })))
                          }
                        />
                        Default
                      </label>
                      <button
                        type="button"
                        className="crm-icon-btn"
                        aria-label={`Remove ${o.label || 'option'}`}
                        onClick={() => setOptions(options.filter((x) => x.key !== o.key))}
                      >
                        <Trash size={13} />
                      </button>
                    </li>
                  ))}
                </ul>
                <button
                  type="button"
                  className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-700"
                  onClick={() => setOptions([...options, { key: nextKey(), label: '', is_active: true, is_default: false }])}
                >
                  <Plus size={12} weight="bold" /> Add option
                </button>
                {removedInUse.map((o) => (
                  <div key={o.id} className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                    <label htmlFor={`cf-replace-${o.id}`} className="block">
                      &ldquo;{o.label}&rdquo; is in the saved value. Replace it with
                    </label>
                    <select
                      id={`cf-replace-${o.id}`}
                      className="crm-select mt-1 w-full"
                      value={replacements[o.id] ?? ''}
                      onChange={(e) => setReplacements({ ...replacements, [o.id]: e.target.value })}
                    >
                      <option value="">Choose an option…</option>
                      {options.filter((x) => x.is_active && x.label.trim()).map((x) => (
                        <option key={x.key} value={x.id ?? x.label}>{x.label}</option>
                      ))}
                    </select>
                  </div>
                ))}
                {errFor('options') && <p className="mt-1 text-[11px] text-rose-600">{errFor('options')}</p>}
              </div>
            )}

            {!isEdit && (
              <div>
                <label className="crm-label" htmlFor="cf-value">Value for {partner.company_name}</label>
                {isPicklist ? (
                  <CustomFieldValueInput
                    id="cf-value"
                    type={type}
                    value={type === 'picklist' ? (value as string) : (value as string[]) ?? []}
                    options={createOptionLabels.map((l) => ({ id: l, label: l, is_active: true }))}
                    onChange={setValue}
                    invalid={!!errFor('value')}
                  />
                ) : (
                  <CustomFieldValueInput id="cf-value" type={type} value={value} currencyCode={currency} onChange={setValue} invalid={!!errFor('value')} />
                )}
                {errFor('value') && <p className="mt-1 text-[11px] text-rose-600">{errFor('value')}</p>}
              </div>
            )}

            <div className="border-t border-slate-100 pt-3">
              <button
                type="button"
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900"
                aria-expanded={advancedOpen}
                onClick={() => setAdvancedOpen(!advancedOpen)}
              >
                {advancedOpen ? <CaretDown size={12} /> : <CaretRight size={12} />}
                Advanced: required, default, help text, validation
              </button>
              {advancedOpen && (
                <div className="mt-3 space-y-3">
                  {type !== 'checkbox' && (
                    <label className="flex items-center gap-2 text-xs text-slate-700">
                      <input type="checkbox" checked={required} onChange={(e) => setRequired(e.target.checked)} />
                      Required — a value must always be filled in
                    </label>
                  )}
                  {!isPicklist && (
                    <div>
                      <label className="crm-label" htmlFor="cf-default">Default value</label>
                      <CustomFieldValueInput id="cf-default" type={type} value={defaultValue} currencyCode={currency} onChange={setDefaultValue} invalid={!!errFor('default_value')} />
                      <p className="mt-1 text-[11px] text-slate-500">Used only when the field is created or cloned without a value.</p>
                      {errFor('default_value') && <p className="mt-1 text-[11px] text-rose-600">{errFor('default_value')}</p>}
                    </div>
                  )}
                  {isPicklist && !isEdit && createOptionLabels.length > 0 && (
                    <div>
                      <label className="crm-label" htmlFor="cf-default-opt">Default option</label>
                      <select id="cf-default-opt" className="crm-select w-full" value={(defaultValue as string) ?? ''} onChange={(e) => setDefaultValue(e.target.value || null)}>
                        <option value="">None</option>
                        {createOptionLabels.map((l) => <option key={l} value={l}>{l}</option>)}
                      </select>
                    </div>
                  )}
                  <div>
                    <label className="crm-label" htmlFor="cf-help">Help text</label>
                    <input id="cf-help" className="crm-input w-full" maxLength={500} value={helpText} onChange={(e) => setHelpText(e.target.value)} />
                  </div>
                  {(type === 'text' || type === 'long_text') && (
                    <div className="grid grid-cols-2 gap-2">
                      {ruleInput('min_length', 'Min length')}
                      {ruleInput('max_length', 'Max length')}
                      <div className="col-span-2">{ruleInput('regex', 'Pattern (regular expression)', '^[0-9]{9}$')}</div>
                      <div className="col-span-2">{ruleInput('regex_message', 'Message when the pattern does not match', 'VAT number must be 9 digits')}</div>
                    </div>
                  )}
                  {(type === 'number' || type === 'currency' || type === 'percent') && (
                    <div className="grid grid-cols-3 gap-2">
                      {ruleInput('min', 'Minimum')}
                      {ruleInput('max', 'Maximum')}
                      {ruleInput('decimals', 'Decimals', type === 'currency' ? '2' : '6')}
                    </div>
                  )}
                  {type === 'date' && (
                    <div className="grid grid-cols-2 gap-2">
                      {ruleInput('min_date', 'Earliest', 'today or 2026-01-01')}
                      {ruleInput('max_date', 'Latest', 'today+90d')}
                    </div>
                  )}
                  {type === 'multi_picklist' && (
                    <div className="grid grid-cols-2 gap-2">
                      {ruleInput('min_selected', 'Min selections')}
                      {ruleInput('max_selected', 'Max selections')}
                    </div>
                  )}
                  {errFor('validation') && <p className="text-[11px] text-rose-600">{errFor('validation')}</p>}
                </div>
              )}
            </div>

            {isEdit && canManage && (
              <div className="border-t border-slate-100 pt-3">
                <h3 className="text-xs font-semibold text-slate-800">Who can see this field</h3>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  Finance can view and edit by default. Rules can only narrow that, except that another department can be given read access.
                </p>
                <ul className="mt-2 space-y-1.5">
                  {access.map((rule, i) => {
                    const { dept, role } = principalParts(rule.principal);
                    const update = (next: Partial<{ dept: string; role: string; level: AccessRule['level'] }>) =>
                      setAccess(access.map((r, j) => (j === i ? { principal: toPrincipal(next.dept ?? dept, next.role ?? role), level: next.level ?? r.level } : r)));
                    return (
                      <li key={i} className="flex items-center gap-1.5">
                        <select aria-label="Department" className="crm-select flex-1" value={dept} onChange={(e) => update({ dept: e.target.value })}>
                          <option value="any">Any department</option>
                          {DEPARTMENTS.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
                        </select>
                        <select aria-label="Role" className="crm-select" value={role} onChange={(e) => update({ role: e.target.value })}>
                          {dept !== 'any' && <option value="any">Everyone</option>}
                          <option value="employee">Employees</option>
                          <option value="team_lead">Team leads</option>
                        </select>
                        <select aria-label="Access" className="crm-select" value={rule.level} onChange={(e) => update({ level: e.target.value as AccessRule['level'] })}>
                          <option value="edit">Can edit</option>
                          <option value="read">Can view</option>
                          <option value="hidden">Hidden</option>
                        </select>
                        <button type="button" className="crm-icon-btn" aria-label="Remove rule" onClick={() => setAccess(access.filter((_, j) => j !== i))}>
                          <Trash size={13} />
                        </button>
                      </li>
                    );
                  })}
                </ul>
                <div className="mt-2 flex items-center gap-3">
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-700"
                    onClick={() => setAccess([...access, { principal: 'dept:finance:employee', level: 'read' }])}
                  >
                    <Plus size={12} weight="bold" /> Add rule
                  </button>
                  <button type="button" className="crm-btn-secondary h-7 px-2.5" disabled={saving} onClick={() => void saveAccess()}>
                    Save access
                  </button>
                </div>
                {errFor('access') && <p className="mt-1 text-[11px] text-rose-600">{errFor('access')}</p>}
              </div>
            )}

            {preview && (
              <div role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-900">
                <p className="font-semibold">Check these changes before saving</p>
                <ul className="mt-1 list-disc space-y-0.5 pl-4">
                  {preview.notes.length === 0 && <li>No effect on the saved value.</li>}
                  {preview.notes.map((n) => <li key={n}>{n}</li>)}
                </ul>
              </div>
            )}
          </div>

          {error && (
            <div className="shrink-0 border-t border-slate-100 px-5 py-2.5">
              <FormAlert message={error.field ? `Not saved: ${error.message}` : error.message} />
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 bg-slate-50/70 px-5 py-3">
            <button type="button" className="crm-btn-secondary" onClick={onClose} disabled={saving}>Cancel</button>
            {!isEdit && (
              <button type="button" className="crm-btn-secondary" disabled={saving} onClick={() => void submit(true)}>
                Create and add another
              </button>
            )}
            <button type="submit" className="crm-btn-primary" disabled={saving}>
              {saving ? 'Saving…' : isEdit ? (preview ? 'Confirm and save' : 'Save changes') : 'Create field'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
