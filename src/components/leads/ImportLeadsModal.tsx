import React, { useState } from 'react';
import {
  X,
  UploadSimple,
  FileXls,
  CheckCircle,
  Warning,
  CircleNotch,
  ArrowRight,
  ArrowLeft,
  Table,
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

  // Column Mapping State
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

  // Duplicate Check Result
  const [duplicateScan, setDuplicateScan] = useState<{
    duplicateCount: number;
    cleanCount: number;
    details: Array<{ row: number; reason: string; name: string }>;
  } | null>(null);

  if (!isOpen) return null;

  const handleReset = () => {
    setStep('upload');
    setFileName('');
    setRawHeaders([]);
    setParsedRows([]);
    setDuplicateScan(null);
    setLoading(false);
  };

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
          showToast('The uploaded sheet is empty or contains no data rows.', 'error');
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

        // Auto-detect columns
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

        // Fallbacks
        if (!autoMap.name && headers.length > 0) autoMap.name = headers[0];
        if (!autoMap.company_name && headers.length > 1) autoMap.company_name = headers[1];
        if (!autoMap.phone && headers.length > 2) autoMap.phone = headers[2];

        setMapping(autoMap);
        setStep('mapping');
      } catch (err) {
        console.error('File parse error:', err);
        showToast('Failed to parse Excel or CSV file. Check formatting.', 'error');
      } finally {
        setLoading(false);
      }
    };

    reader.readAsBinaryString(file);
  };

  const handleRunDuplicateScan = async () => {
    if (!mapping.name) {
      showToast('Please map the Contact Name column.', 'error');
      return;
    }
    if (!mapping.phone && !mapping.email) {
      showToast('Please map either Phone or Email column for duplicate checking.', 'error');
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
      showToast('Failed to complete duplicate check scan.', 'error');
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
        `Imported ${result.importedCount} leads successfully! (${result.skippedCount} duplicates/invalid rows skipped)`,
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

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs transition-opacity animate-in fade-in duration-200">
      <div className="relative w-full max-w-2xl max-h-[90vh] overflow-hidden rounded-2xl bg-white shadow-2xl border border-slate-200 flex flex-col">
        {/* Modal Header */}
        <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4 bg-slate-50/50">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-600 border border-blue-100 shadow-xs">
              <UploadSimple weight="bold" className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900 tracking-tight">Import Leads from CSV / Excel</h3>
              <p className="text-xs text-slate-700">Column mapping with duplicate check on Phone, Email, &amp; PAN</p>
            </div>
          </div>
          <button
            onClick={() => {
              handleReset();
              onClose();
            }}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition-colors"
          >
            <X weight="bold" className="h-4 w-4" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {/* Step 1: Upload */}
          {step === 'upload' && (
            <div className="space-y-4">
              <div className="flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-slate-300 p-8 hover:border-blue-400 transition-colors bg-slate-50/50">
                <FileXls weight="duotone" className="h-16 w-16 text-blue-500 mb-3" />
                <p className="text-sm font-semibold text-slate-800">
                  Select a CSV or Excel spreadsheet to import
                </p>
                <p className="text-xs text-slate-600 mt-1 max-w-sm text-center">
                  Supports Google Sheets exports, Excel (.xlsx, .xls), and CSV files. Columns can be mapped in the next step.
                </p>
                <label className="mt-4 flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-blue-700 cursor-pointer transition-colors">
                  <UploadSimple weight="bold" className="h-4 w-4" />
                  <span>Choose Spreadsheet File</span>
                  <input
                    type="file"
                    accept=".csv,.xlsx,.xls"
                    className="hidden"
                    onChange={handleFileUpload}
                  />
                </label>
              </div>

              <div className="rounded-xl bg-blue-50/70 border border-blue-100 p-3.5 text-xs text-blue-900">
                <div className="font-semibold mb-1 flex items-center gap-1.5">
                  <CheckCircle weight="fill" className="text-blue-600 h-4 w-4" />
                  Supported Lead Columns:
                </div>
                <p className="text-blue-800 leading-relaxed text-[11px]">
                  Name, Company Name, Phone (+977), Email, City, Company PAN, Source (WhatsApp, Website, Referral), and Solution Interest (AWS, DevOps, Training, HulakZen).
                </p>
              </div>
            </div>
          )}

          {/* Step 2: Column Mapping */}
          {step === 'mapping' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between bg-slate-50 px-3.5 py-2.5 rounded-lg border border-slate-200 text-xs">
                <div>
                  <span className="font-semibold text-slate-800">File: {fileName}</span>
                  <span className="text-slate-600 ml-2">({parsedRows.length} rows found)</span>
                </div>
                <button
                  onClick={handleReset}
                  className="text-blue-600 hover:underline font-medium text-[11px]"
                >
                  Change File
                </button>
              </div>

              <p className="text-xs text-slate-600 font-medium">
                Map the column headers from your spreadsheet to the corresponding Digo CRM lead fields:
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 max-h-72 overflow-y-auto p-1">
                {/* Name */}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Contact Name <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={mapping.name}
                    onChange={(e) => setMapping({ ...mapping, name: e.target.value })}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-800 bg-white focus:border-blue-500 outline-hidden"
                  >
                    <option value="">-- Select Column --</option>
                    {rawHeaders.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Company */}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Company / Organization <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={mapping.company_name}
                    onChange={(e) => setMapping({ ...mapping, company_name: e.target.value })}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-800 bg-white focus:border-blue-500 outline-hidden"
                  >
                    <option value="">-- Select Column --</option>
                    {rawHeaders.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Phone */}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Phone (+977 Nepal) <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={mapping.phone}
                    onChange={(e) => setMapping({ ...mapping, phone: e.target.value })}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-800 bg-white focus:border-blue-500 outline-hidden"
                  >
                    <option value="">-- Select Column --</option>
                    {rawHeaders.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Email */}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Email Address
                  </label>
                  <select
                    value={mapping.email}
                    onChange={(e) => setMapping({ ...mapping, email: e.target.value })}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-800 bg-white focus:border-blue-500 outline-hidden"
                  >
                    <option value="">-- Select Column --</option>
                    {rawHeaders.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                </div>

                {/* City */}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    City / Address
                  </label>
                  <select
                    value={mapping.city}
                    onChange={(e) => setMapping({ ...mapping, city: e.target.value })}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-800 bg-white focus:border-blue-500 outline-hidden"
                  >
                    <option value="">-- Select Column --</option>
                    {rawHeaders.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                </div>

                {/* PAN */}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Company PAN (Tax ID)
                  </label>
                  <select
                    value={mapping.pan}
                    onChange={(e) => setMapping({ ...mapping, pan: e.target.value })}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-800 bg-white focus:border-blue-500 outline-hidden"
                  >
                    <option value="">-- Select Column (Optional) --</option>
                    {rawHeaders.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Source */}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Lead Source
                  </label>
                  <select
                    value={mapping.source}
                    onChange={(e) => setMapping({ ...mapping, source: e.target.value })}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-800 bg-white focus:border-blue-500 outline-hidden"
                  >
                    <option value="">-- Select Column (Optional) --</option>
                    {rawHeaders.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Interests */}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Solution Interests
                  </label>
                  <select
                    value={mapping.interests}
                    onChange={(e) => setMapping({ ...mapping, interests: e.target.value })}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-800 bg-white focus:border-blue-500 outline-hidden"
                  >
                    <option value="">-- Select Column (Optional) --</option>
                    {rawHeaders.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
          )}

          {/* Step 3: Duplicate Scan & Preview */}
          {step === 'preview' && duplicateScan && (
            <div className="space-y-4">
              {/* Scan Summary Banner */}
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/80 p-3.5 text-xs text-emerald-900">
                  <div className="flex items-center gap-2 font-bold text-sm text-emerald-800">
                    <CheckCircle weight="fill" className="h-5 w-5 text-emerald-600" />
                    <span>{duplicateScan.cleanCount} Clean Rows</span>
                  </div>
                  <p className="mt-1 text-emerald-700 text-[11px]">
                    No duplicate phone, email, or PAN matches in Digo CRM. Ready to import.
                  </p>
                </div>

                <div className="rounded-xl border border-amber-200 bg-amber-50/80 p-3.5 text-xs text-amber-900">
                  <div className="flex items-center gap-2 font-bold text-sm text-amber-800">
                    <Warning weight="fill" className="h-5 w-5 text-amber-600" />
                    <span>{duplicateScan.duplicateCount} Duplicates Flagged</span>
                  </div>
                  <p className="mt-1 text-amber-700 text-[11px]">
                    Matched against registered clients or leads. Protected from overwriting.
                  </p>
                </div>
              </div>

              {/* Duplicate Handling Option */}
              <div className="rounded-lg border border-slate-200 p-3 bg-slate-50 text-xs flex items-center justify-between">
                <div>
                  <div className="font-semibold text-slate-800">Duplicate Handling Strategy</div>
                  <div className="text-[11px] text-slate-700">
                    Skip existing accounts to preserve current salesperson deal ownership.
                  </div>
                </div>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={skipDuplicates}
                    onChange={(e) => setSkipDuplicates(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                  />
                  <span className="font-semibold text-slate-700 text-xs">Skip Duplicates</span>
                </label>
              </div>

              {/* Sample Data Table Preview */}
              <div>
                <div className="text-xs font-semibold text-slate-700 mb-2 flex items-center gap-1.5">
                  <Table className="h-4 w-4 text-slate-500" />
                  <span>Parsed Data Sample (First 5 Rows)</span>
                </div>
                <div className="border border-slate-200 rounded-lg overflow-x-auto text-[11px]">
                  <table className="w-full text-left">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="px-3 py-2 font-semibold">Row</th>
                        <th className="px-3 py-2 font-semibold">Contact</th>
                        <th className="px-3 py-2 font-semibold">Company</th>
                        <th className="px-3 py-2 font-semibold">Phone</th>
                        <th className="px-3 py-2 font-semibold">Email</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-slate-700">
                      {parsedRows.slice(0, 5).map((row, idx) => (
                        <tr key={idx} className="hover:bg-slate-50/50">
                          <td className="px-3 py-1.5 font-mono text-slate-400">{idx + 1}</td>
                          <td className="px-3 py-1.5 font-medium">{String(row[mapping.name] || '—')}</td>
                          <td className="px-3 py-1.5">{String(row[mapping.company_name] || '—')}</td>
                          <td className="px-3 py-1.5 font-mono">{String(row[mapping.phone] || '—')}</td>
                          <td className="px-3 py-1.5 font-mono">{String(row[mapping.email] || '—')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="flex items-center justify-between border-t border-slate-100 px-6 py-4 bg-slate-50/50">
          <div>
            {step !== 'upload' && (
              <button
                type="button"
                onClick={() => setStep(step === 'preview' ? 'mapping' : 'upload')}
                disabled={loading}
                className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900 transition-colors"
              >
                <ArrowLeft weight="bold" className="h-3.5 w-3.5" />
                <span>Back</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                handleReset();
                onClose();
              }}
              disabled={loading}
              className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition-colors"
            >
              Cancel
            </button>

            {step === 'mapping' && (
              <button
                type="button"
                onClick={handleRunDuplicateScan}
                disabled={loading || !mapping.name}
                className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-blue-700 transition-colors disabled:opacity-50"
              >
                {loading ? (
                  <>
                    <CircleNotch weight="bold" className="h-4 w-4 animate-spin" />
                    <span>Scanning Duplicates...</span>
                  </>
                ) : (
                  <>
                    <span>Next: Scan Duplicates</span>
                    <ArrowRight weight="bold" className="h-4 w-4" />
                  </>
                )}
              </button>
            )}

            {step === 'preview' && (
              <button
                type="button"
                onClick={handleExecuteImport}
                disabled={loading}
                className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-emerald-700 transition-colors disabled:opacity-50"
              >
                {loading ? (
                  <>
                    <CircleNotch weight="bold" className="h-4 w-4 animate-spin" />
                    <span>Importing...</span>
                  </>
                ) : (
                  <>
                    <UploadSimple weight="bold" className="h-4 w-4" />
                    <span>Confirm &amp; Import Leads</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
