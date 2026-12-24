import React, { useMemo, useState } from 'react';
import { Plus } from '@phosphor-icons/react';
import { hrApi, TEMPLATE_VARIABLES, type EmailTemplate } from '@/lib/hrms/api';
import { useToast } from '@/context/ToastContext';
import { Badge, ErrorState, Field, fmtDateTime, FormError, Loading, Modal, PageHeader, useHrLoad, useRecruitment, useSubmit } from './ui';

type Row = EmailTemplate & { is_default: boolean };

const CATEGORY_LABEL: Record<string, string> = { recruitment: 'Recruitment', onboarding: 'Onboarding', leave: 'Leave', payroll: 'Payroll', performance: 'Performance' };

export const TemplatesPage: React.FC = () => {
  const { me } = useRecruitment();
  const { data, error, loading, reload } = useHrLoad(() => hrApi.templates(), []);
  const [editing, setEditing] = useState<Partial<Row> | null>(null);
  const grouped = useMemo(() => {
    const g = new Map<string, Row[]>();
    for (const t of data ?? []) g.set(t.category, [...(g.get(t.category) ?? []), t]);
    return [...g.entries()];
  }, [data]);

  return (
    <>
      <PageHeader
        title="Email templates"
        subtitle="Every message sent to candidates and employees uses these templates. {{variables}} are filled in automatically; internal notes can never be inserted."
        actions={
          me.can.administer_hr && (
            <button className="crm-btn-secondary" onClick={() => setEditing({ key: 'rejection', name: '', subject: '', body: '', is_active: true })}>
              <Plus size={14} weight="bold" /> Add rejection variant
            </button>
          )
        }
      />
      {error ? (
        <div className="crm-card">
          <ErrorState message={error} onRetry={reload} />
        </div>
      ) : loading && !data ? (
        <div className="crm-card">
          <Loading rows={6} />
        </div>
      ) : (
        grouped.map(([category, rows]) => (
          <section key={category} className="crm-card overflow-hidden">
            <div className="crm-section-header">
              <h3 className="crm-section-title">{CATEGORY_LABEL[category] ?? category}</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="crm-table crm-table-actions">
                <thead>
                  <tr>
                    <th>Template</th>
                    <th>Subject</th>
                    <th>Status</th>
                    <th className="text-right" />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((t) => (
                    <tr key={t.id}>
                      <td className="font-medium text-slate-900">{t.name}</td>
                      <td className="max-w-sm truncate text-slate-600" title={t.subject}>
                        {t.subject}
                      </td>
                      <td>
                        {t.is_default ? <Badge>Default</Badge> : <Badge tone={t.is_active ? 'emerald' : 'neutral'}>{t.is_active ? 'Customised' : 'Inactive'}</Badge>}
                        {!t.is_default && t.updated_at && <div className="text-[10px] text-slate-400">{fmtDateTime(t.updated_at)}</div>}
                      </td>
                      <td className="text-right">
                        <button className="crm-btn-ghost h-7 px-2.5 text-[11px]" onClick={() => setEditing(t)}>
                          {me.can.administer_hr ? 'Edit' : 'View'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ))
      )}
      {editing && <TemplateDialog template={editing} readOnly={!me.can.administer_hr} onClose={() => setEditing(null)} />}
    </>
  );
};

const TemplateDialog: React.FC<{ template: Partial<Row>; readOnly: boolean; onClose: () => void }> = ({ template, readOnly, onClose }) => {
  const [form, setForm] = useState({ name: template.name ?? '', subject: template.subject ?? '', body: template.body ?? '', is_active: template.is_active ?? true });
  const { busy, error, fields, submit } = useSubmit();
  const { showToast } = useToast();
  const isNew = !template.id;
  return (
    <Modal
      open
      size="lg"
      title={isNew ? 'New rejection template' : form.name}
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <button type="button" className="crm-btn-secondary" onClick={onClose} disabled={busy}>
            {readOnly ? 'Close' : 'Cancel'}
          </button>
          {!readOnly && (
            <button type="submit" form="tpl-form" className="crm-btn-primary" disabled={busy}>
              {busy ? 'Saving…' : 'Save template'}
            </button>
          )}
        </>
      }
    >
      <form
        id="tpl-form"
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          const ok = await submit(() => hrApi.saveTemplate(isNew ? null : template.id!, { key: template.key, ...form }));
          if (ok) {
            showToast('Template saved');
            onClose();
          }
        }}
      >
        <FormError message={error} />
        <Field label="Name" required error={fields.name}>
          <input className="crm-input w-full" value={form.name} disabled={readOnly} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </Field>
        <Field label="Subject" required error={fields.subject}>
          <input className="crm-input w-full" value={form.subject} disabled={readOnly} onChange={(e) => setForm({ ...form, subject: e.target.value })} />
        </Field>
        <Field label="Message" required error={fields.body}>
          <textarea className="crm-textarea w-full font-mono" rows={12} value={form.body} disabled={readOnly} onChange={(e) => setForm({ ...form, body: e.target.value })} />
        </Field>
        {!readOnly && (
          <>
            <label className="flex items-center gap-2 text-xs text-slate-700">
              <input type="checkbox" checked={form.is_active} onChange={(e) => setForm({ ...form, is_active: e.target.checked })} /> Active
            </label>
            <div className="text-[11px] text-slate-500">
              Available variables:{' '}
              {TEMPLATE_VARIABLES.map((v) => (
                <code key={v} className="mr-1 rounded bg-slate-100 px-1">{`{{${v}}}`}</code>
              ))}
            </div>
          </>
        )}
      </form>
    </Modal>
  );
};
