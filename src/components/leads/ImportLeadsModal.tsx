import React, { useState, useEffect } from 'react';
import {
  X,
  UploadSimple,
  CircleNotch,
  ArrowRight,
  ArrowLeft,
} from '@phosphor-icons/react';
import * as XLSX from 'xlsx';
import { crmStore } from '../../lib/crmStore';
import { useToast } from '../../context/ToastContext';

interface ImportLeadsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onImported: () => void;
}

type Step = 'upload' | 'mapping' | 'preview';

interface ColumnMapping {
  name: string;
  company_name: string;
  phone: string;
  email: string;
  city: string;
  pan: string;
  source: string;
  interests: string;
  notes: string;
}

export const ImportLeadsModal: React.FC<ImportLeadsModalProps> = ({
  isOpen,
  onClose,
  onImported,
}) => {
  const { showToast } = useToast();

  const [step, setStep] = useState<Step>('upload');
  const [fileName, setFileName] = useState('');
  const [rawHeaders, setRawHeaders] = useState<string[]>([]);
  const [parsedRows, setParsedRows] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(false);
  const [skipDuplicates, setSkipDuplicates] = useState(true);

  const [mapping, setMapping] = useState<ColumnMapping>({
    name: '',
    company_name: '',
    phone: '',
    email: '',
    city: '',
    pan: '',
    source: '',
    interests: '',
    notes: '',
  });

  const [duplicateScan, setDuplicateScan] = useState<{
    duplicateCount: number;
    cleanCount: number;
    details: Array<{ row: number; reason: string; name: string }>;
  } | null>(null);

  const handleReset = () => {
    setStep('upload');
    setFileName('');
    setRawHeaders([]);
    setParsedRows([]);
    setDuplicateScan(null);
    setLoading(false);
  };

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !loading) {
        handleReset();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, loading, onClose]);

  if (!isOpen) return null;

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setFileName(file.name);
    setLoading(true);

    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const bstr = evt.target?.result;
        const wb = XLSX.read(bstr, { type: 'binary' });
        const wsname = wb.SheetNames[0];
        const ws = wb.Sheets[wsname];
        const data = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1 });

        if (!data || data.length < 2) {
          showToast('Spreadsheet is empty or contains no data rows.', 'error');
          setLoading(false);
          return;
        }

        const headers = (data[0] || []).map((h) => String(h || '').trim()).filter(Boolean);
        const rows = data.slice(1).map((rowArr) => {
          const rowObj: Record<string, unknown> = {};
          headers.forEach((h, idx) => {
            rowObj[h] = rowArr && rowArr[idx] !== undefined ? rowArr[idx] : '';
          });
          return rowObj;
        });

        setRawHeaders(headers);
        setParsedRows(rows);

        const autoMap: ColumnMapping = {
          name: '',
          company_name: '',
          phone: '',
          email: '',
          city: '',
          pan: '',
          source: '',
          interests: '',
          notes: '',
        };

        headers.forEach((h) => {
          const lower = h.toLowerCase();
          if (lower.includes('name') && !lower.includes('company') && !autoMap.name) autoMap.name = h;
          if ((lower.includes('company') || lower.includes('organization') || lower.includes('org')) && !autoMap.company_name) autoMap.company_name = h;
          if ((lower.includes('phone') || lower.includes('mobile') || lower.includes('contact no')) && !autoMap.phone) autoMap.phone = h;
          if (lower.includes('email') && !autoMap.email) autoMap.email = h;
          if ((lower.includes('city') || lower.includes('address') || lower.includes('location')) && !autoMap.city) autoMap.city = h;
          if (lower.includes('pan') || lower.includes('vat') || lower.includes('tax')) autoMap.pan = h;
          if (lower.includes('source') || lower.includes('channel')) autoMap.source = h;
          if (lower.includes('interest') || lower.includes('service') || lower.includes('product')) autoMap.interests = h;
          if (lower.includes('note') || lower.includes('requirement') || lower.includes('comment')) autoMap.notes = h;
        });

        if (!autoMap.name && headers.length > 0) autoMap.name = headers[0];
        if (!autoMap.company_name && headers.length > 1) autoMap.company_name = headers[1];
        if (!autoMap.phone && headers.length > 2) autoMap.phone = headers[2];

        setMapping(autoMap);
        setStep('mapping');
      } catch (err) {
        console.error('File parse error:', err);
        showToast('Failed to parse file. Check CSV/Excel formatting.', 'error');
      } finally {
        setLoading(false);
      }
    };

    reader.readAsBinaryString(file);
  };

  const handleRunDuplicateScan = async () => {
    if (!mapping.name) {
      showToast('Map the Contact Name column.', 'error');
      return;
    }
    if (!mapping.phone && !mapping.email) {
      showToast('Map either Phone or Email column.', 'error');
      return;
    }

    setLoading(true);
    try {
      let duplicateCount = 0;
      let cleanCount = 0;
      const details: Array<{ row: number; reason: string; name: string }> = [];

      for (let i = 0; i < parsedRows.length; i++) {
        const row = parsedRows[i];
        const nameVal = String(row[mapping.name] || '').trim();
        const phoneVal = mapping.phone ? String(row[mapping.phone] || '').trim() : '';
        const emailVal = mapping.email ? String(row[mapping.email] || '').trim() : '';
        const panVal = mapping.pan ? String(row[mapping.pan] || '').trim() : '';

        if (!nameVal || (!phoneVal && !emailVal)) {
          continue;
        }

        const res = await crmStore.checkDuplicateLead({
          phone: phoneVal || undefined,
          email: emailVal || undefined,
          pan: panVal || undefined,
        });

        if (res.is_duplicate || res.isDuplicate) {
          duplicateCount++;
          details.push({
            row: i + 1,
            reason: `Duplicate ${res.match_field || 'entry'} owned by ${res.owner_name || 'team member'}`,
            name: nameVal,
          });
        } else {
          cleanCount++;
        }
      }

      setDuplicateScan({ duplicateCount, cleanCount, details });
      setStep('preview');
    } catch (err) {
      console.error('Duplicate scan error:', err);
      showToast('Failed to complete duplicate check.', 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleExecuteImport = async () => {
    setLoading(true);
    try {
      const result = await crmStore.importLeads({
        rows: parsedRows,
        columnMapping: {
          name: mapping.name,
          company_name: mapping.company_name,
          phone: mapping.phone,
          email: mapping.email,
          city: mapping.city,
          pan: mapping.pan,
          source: mapping.source,
          interests: mapping.interests,
          notes: mapping.notes,
        },
        skipDuplicates,
      });

      showToast(
        `Imported ${result.importedCount} leads (${result.skippedCount} skipped)`,
        'success'
      );
      window.dispatchEvent(new CustomEvent('crm-data-updated'));
      onImported();
      onClose();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Import failed';
      showToast(message, 'error');
    } finally {
      setLoading(false);
    }
  };

  const mappingFields: Array<{ key: keyof ColumnMapping; label: string; required?: boolean }> = [
    { key: 'name', label: 'Contact Name', required: true },
    { key: 'company_name', label: 'Company', required: true },
    { key: 'phone', label: 'Phone', required: true },
    { key: 'email', label: 'Email' },
    { key: 'city', label: 'City' },
    { key: 'pan', label: 'Company PAN' },
    { key: 'source', label: 'Source' },
    { key: 'interests', label: 'Services' },
  ];

  return (
    <div
      className="crm-modal-backdrop"
      onClick={() => {
        if (!loading) {
          handleReset();
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="import-leads-title"
        className="crm-modal max-w-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="crm-modal-header">
          <div className="flex items-center gap-2.5">
            <h3 id="import-leads-title" className="text-sm font-semibold text-slate-900">
              Import Leads
            </h3>
            <span className="crm-badge crm-badge-neutral">
              {step === 'upload' ? 'Step 1 of 3' : step === 'mapping' ? 'Step 2 of 3' : 'Step 3 of 3'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              handleReset();
              onClose();
            }}
            disabled={loading}
            aria-label="Close modal"
            className="crm-icon-btn"
          >
            <X weight="bold" size={16} />
          </button>
        </div>

        <div className="crm-modal-body space-y-4">
          {step === 'upload' && (
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50/50 p-10 text-center">
              <p className="text-sm font-semibold text-slate-800">
                Upload CSV or Excel file
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Supports .csv, .xlsx, and .xls spreadsheets.
              </p>
              <label className="crm-btn-primary mt-4 cursor-pointer">
                <UploadSimple aria-hidden="true" weight="bold" className="h-3.5 w-3.5" />
                <span>Choose File</span>
                <input
                  type="file"
                  accept=".csv,.xlsx,.xls"
                  className="hidden"
                  onChange={handleFileUpload}
                />
              </label>
            </div>
          )}

          {step === 'mapping' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
                <span className="font-medium text-slate-800 truncate">
                  {fileName} <span className="text-slate-500 tabular-nums">({parsedRows.length} rows)</span>
                </span>
                <button
                  type="button"
                  onClick={handleReset}
                  className="text-xs font-medium text-blue-600 hover:underline shrink-0 ml-2"
                >
                  Change file
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {mappingFields.map((field) => (
                  <div key={field.key}>
                    <label htmlFor={`map-${field.key}`} className="crm-label">
                      {field.label} {field.required && <span className="text-rose-500">*</span>}
                    </label>
                    <select
                      id={`map-${field.key}`}
                      value={mapping[field.key]}
                      onChange={(e) => setMapping({ ...mapping, [field.key]: e.target.value })}
                      className="crm-select w-full"
                    >
                      <option value="">Select column...</option>
                      {rawHeaders.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
            </div>
          )}

          {step === 'preview' && duplicateScan && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div className="crm-kpi-card">
                  <span className="crm-kpi-label">Ready to Import</span>
                  <div className="mt-1 crm-kpi-value text-emerald-700">{duplicateScan.cleanCount}</div>
                </div>
                <div className="crm-kpi-card">
                  <span className="crm-kpi-label">Duplicates Found</span>
                  <div className="mt-1 crm-kpi-value text-amber-700">{duplicateScan.duplicateCount}</div>
                </div>
              </div>

              <label className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-xs cursor-pointer">
                <span className="font-medium text-slate-800">
                  Skip duplicate phone, email, or PAN rows
                </span>
                <input
                  type="checkbox"
                  checked={skipDuplicates}
                  onChange={(e) => setSkipDuplicates(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
              </label>

              <div className="crm-card overflow-x-auto">
                <table className="crm-table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Contact</th>
                      <th>Company</th>
                      <th>Phone</th>
                      <th>Email</th>
                    </tr>
                  </thead>
                  <tbody>
                    {parsedRows.slice(0, 5).map((row, idx) => (
                      <tr key={idx}>
                        <td className="font-mono tabular-nums text-slate-400">{idx + 1}</td>
                        <td className="font-medium text-slate-900">{String(row[mapping.name] || '—')}</td>
                        <td>{String(row[mapping.company_name] || '—')}</td>
                        <td className="font-mono tabular-nums">{String(row[mapping.phone] || '—')}</td>
                        <td>{String(row[mapping.email] || '—')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        <div className="crm-modal-footer justify-between">
          <div>
            {step !== 'upload' && (
              <button
                type="button"
                onClick={() => setStep(step === 'preview' ? 'mapping' : 'upload')}
                disabled={loading}
                className="crm-btn-ghost"
              >
                <ArrowLeft aria-hidden="true" weight="bold" className="h-3.5 w-3.5" />
                <span>Back</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                handleReset();
                onClose();
              }}
              disabled={loading}
              className="crm-btn-secondary"
            >
              Cancel
            </button>

            {step === 'mapping' && (
              <button
                type="button"
                onClick={handleRunDuplicateScan}
                disabled={loading || !mapping.name}
                className="crm-btn-primary"
              >
                {loading ? (
                  <>
                    <CircleNotch aria-hidden="true" weight="bold" className="h-3.5 w-3.5 animate-spin" />
                    <span>Checking...</span>
                  </>
                ) : (
                  <>
                    <span>Check Duplicates</span>
                    <ArrowRight aria-hidden="true" weight="bold" className="h-3.5 w-3.5" />
                  </>
                )}
              </button>
            )}

            {step === 'preview' && (
              <button
                type="button"
                onClick={handleExecuteImport}
                disabled={loading}
                className="crm-btn-primary"
              >
                {loading && <CircleNotch aria-hidden="true" weight="bold" className="h-3.5 w-3.5 animate-spin" />}
                <span>{loading ? 'Importing...' : 'Import Leads'}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
