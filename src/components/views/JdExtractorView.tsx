import { useState } from 'react';
import { ClipboardPaste, Search, RotateCcw, ArrowRight } from 'lucide-react';
import { extractJobDetails } from '../../../shared/jdExtractor.ts';
import type { ExtractedJobDetails, Salutation } from '../../../shared/types.ts';

interface JdExtractorViewProps {
  onSendToApplication: (details: ExtractedJobDetails) => void;
  onToast: (type: 'success' | 'error', text: string) => void;
}

const EMPTY_EXTRACTION: ExtractedJobDetails = {
  salutation: '',
  recruiter_name: '',
  company_name: '',
  job_role: '',
  recruiter_email: '',
  recruiter_phone: '',
  company_location: '',
  job_source: '',
  company_website: '',
  required_skills: [],
  application_instructions: '',
};

export function JdExtractorView({ onSendToApplication, onToast }: JdExtractorViewProps) {
  const [rawText, setRawText] = useState('');
  const [extracted, setExtracted] = useState<ExtractedJobDetails>(EMPTY_EXTRACTION);
  const [hasRun, setHasRun] = useState(false);

  const handlePaste = async () => {
    try {
      const clip = await navigator.clipboard.readText();
      if (clip) {
        setRawText(clip);
        onToast('success', 'Job description pasted from clipboard.');
      } else {
        onToast('error', 'Clipboard is empty.');
      }
    } catch {
      onToast('error', 'Clipboard permission blocked. Paste directly into the text box (Ctrl/Cmd + V).');
    }
  };

  const handleExtract = () => {
    if (!rawText.trim()) {
      onToast('error', 'Paste a job description first.');
      return;
    }
    const result = extractJobDetails(rawText);
    setExtracted(result);
    setHasRun(true);
    onToast('success', 'Extraction complete. Review and edit fields before using in an application.');
  };

  const handleClear = () => {
    setRawText('');
    setExtracted(EMPTY_EXTRACTION);
    setHasRun(false);
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Job Description Extractor</h1>
        <p className="text-xs text-slate-500 mt-1">
          Deterministic JavaScript regex and rule-based extraction. Zero AI APIs — unknown fields stay blank for manual review.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="jd-raw-input" className="text-sm font-semibold text-slate-900">
              Job Description Text
            </label>
            <button
              type="button"
              onClick={handlePaste}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
            >
              <ClipboardPaste className="w-3.5 h-3.5" />
              Paste Job Description
            </button>
          </div>
          <textarea
            id="jd-raw-input"
            rows={14}
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
            placeholder="Paste job posting text containing company name, role, recruiter email, phone, location, skills, or source link..."
            className="w-full p-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-700/20 focus:border-indigo-700"
          />
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={handleExtract}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-indigo-900 rounded-lg hover:bg-indigo-800"
            >
              <Search className="w-4 h-4" />
              Extract Details
            </button>
            <button
              type="button"
              onClick={handleClear}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
            >
              <RotateCcw className="w-4 h-4" />
              Clear
            </button>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Extracted Fields (Editable Review)</h2>
              <p className="text-xs text-slate-500">Verify all values before opening the application form.</p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="text-xs font-medium text-slate-700 block mb-1">Salutation</label>
              <select
                value={extracted.salutation}
                onChange={(e) => setExtracted({ ...extracted, salutation: e.target.value as Salutation })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="">Unknown</option>
                <option value="Mr">Mr</option>
                <option value="Ms">Ms</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="text-xs font-medium text-slate-700 block mb-1">Recruiter Name</label>
              <input
                type="text"
                value={extracted.recruiter_name}
                onChange={(e) => setExtracted({ ...extracted, recruiter_name: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="sm:col-span-3">
              <label className="text-xs font-medium text-slate-700 block mb-1">Company Name</label>
              <input
                type="text"
                value={extracted.company_name}
                onChange={(e) => setExtracted({ ...extracted, company_name: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="sm:col-span-3">
              <label className="text-xs font-medium text-slate-700 block mb-1">Job Role</label>
              <input
                type="text"
                value={extracted.job_role}
                onChange={(e) => setExtracted({ ...extracted, job_role: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="text-xs font-medium text-slate-700 block mb-1">Recruiter Email</label>
              <input
                type="email"
                value={extracted.recruiter_email}
                onChange={(e) => setExtracted({ ...extracted, recruiter_email: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-slate-700 block mb-1">Phone Number</label>
              <input
                type="text"
                value={extracted.recruiter_phone}
                onChange={(e) => setExtracted({ ...extracted, recruiter_phone: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="sm:col-span-3">
              <label className="text-xs font-medium text-slate-700 block mb-1">Location</label>
              <input
                type="text"
                value={extracted.company_location}
                onChange={(e) => setExtracted({ ...extracted, company_location: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="sm:col-span-3">
              <label className="text-xs font-medium text-slate-700 block mb-1">Job Source Link</label>
              <input
                type="url"
                value={extracted.job_source}
                onChange={(e) => setExtracted({ ...extracted, job_source: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="sm:col-span-3">
              <label className="text-xs font-medium text-slate-700 block mb-1">
                Detected Skills
              </label>
              <p className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                {extracted.required_skills.length > 0
                  ? extracted.required_skills.join(' · ')
                  : hasRun
                  ? 'No matching predefined skills detected.'
                  : 'Run extraction to list detected HR skills.'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onSendToApplication(extracted)}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-indigo-900 rounded-lg hover:bg-indigo-800"
          >
            Load into New Application
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
