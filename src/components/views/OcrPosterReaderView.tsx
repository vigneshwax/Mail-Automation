import { useRef, useState } from 'react';
import { Upload, RotateCcw, ArrowRight, ScanText } from 'lucide-react';
import { createWorker } from 'tesseract.js';
import * as pdfjsLib from 'pdfjs-dist';
import pdfjsWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { extractJobDetails } from '../../../shared/jdExtractor.ts';
import type { ExtractedJobDetails, Salutation } from '../../../shared/types.ts';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorkerUrl;

interface OcrPosterReaderViewProps {
  onSendToApplication: (details: ExtractedJobDetails) => void;
  onToast: (type: 'success' | 'error', text: string) => void;
}

const EMPTY_RESULT: ExtractedJobDetails = {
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

const ACCEPTED_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'application/pdf'];

export function OcrPosterReaderView({ onSendToApplication, onToast }: OcrPosterReaderViewProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [ocrProgress, setOcrProgress] = useState(0);
  const [ocrStatus, setOcrStatus] = useState('');
  const [processing, setProcessing] = useState(false);
  const [rawText, setRawText] = useState('');
  const [extracted, setExtracted] = useState<ExtractedJobDetails>(EMPTY_RESULT);

  const runOcr = async (file: File) => {
    setProcessing(true);
    setOcrProgress(5);
    setOcrStatus('Preparing local document reader...');
    try {
      let textResult = '';
      let imageSourceForOcr: File | string = file;

      if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
        setOcrStatus('Reading PDF text layer locally...');
        const buffer = await file.arrayBuffer();
        const pdf = await pdfjsLib.getDocument({ data: buffer }).promise;
        const pageTexts: string[] = [];
        const maxPages = Math.min(pdf.numPages, 3);
        for (let i = 1; i <= maxPages; i++) {
          const page = await pdf.getPage(i);
          const content = await page.getTextContent();
          const line = content.items
            .map((item) => ('str' in item ? item.str : ''))
            .join(' ');
          pageTexts.push(line);
        }
        textResult = pageTexts.join('\n').trim();

        // Render page 1 preview
        const firstPage = await pdf.getPage(1);
        const viewport = firstPage.getViewport({ scale: 1.5 });
        const canvas = document.createElement('canvas');
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          await firstPage.render({ canvasContext: ctx, viewport, canvas }).promise;
          const dataUrl = canvas.toDataURL('image/png');
          setPreviewUrl(dataUrl);
          if (textResult.length < 40) {
            imageSourceForOcr = dataUrl;
          }
        }
      }

      if (textResult.length < 40) {
        setOcrStatus('Running local Tesseract.js OCR...');
        const worker = await createWorker('eng', 1, {
          logger: (m) => {
            if (typeof m.progress === 'number') {
              setOcrProgress(Math.round(m.progress * 100));
            }
            if (m.status) setOcrStatus(m.status);
          },
        });
        const { data } = await worker.recognize(imageSourceForOcr);
        await worker.terminate();
        textResult = data.text || '';
      }

      setOcrProgress(100);
      setOcrStatus('Complete');
      setRawText(textResult);
      setExtracted(extractJobDetails(textResult));
      onToast('success', 'Text extracted locally. Review and correct any fields before continuing.');
    } catch (err) {
      setOcrStatus('Failed');
      onToast('error', err instanceof Error ? err.message : 'OCR processing failed.');
    } finally {
      setProcessing(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!ACCEPTED_TYPES.includes(file.type) && !/\.(jpg|jpeg|png|webp|pdf)$/i.test(file.name)) {
      onToast('error', 'Supported formats: JPG, JPEG, PNG, WEBP, and PDF.');
      return;
    }
    if (previewUrl && previewUrl.startsWith('blob:')) URL.revokeObjectURL(previewUrl);
    setSelectedFile(file);
    if (file.type.startsWith('image/')) {
      setPreviewUrl(URL.createObjectURL(file));
    } else {
      setPreviewUrl(null);
    }
    await runOcr(file);
  };

  const handleClear = () => {
    if (previewUrl && previewUrl.startsWith('blob:')) URL.revokeObjectURL(previewUrl);
    setSelectedFile(null);
    setPreviewUrl(null);
    setOcrProgress(0);
    setOcrStatus('');
    setRawText('');
    setExtracted(EMPTY_RESULT);
    if (inputRef.current) inputRef.current.value = '';
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">OCR Job Poster Reader</h1>
        <p className="text-xs text-slate-500 mt-1">
          Runs 100% locally in your browser using Tesseract.js and PDF.js. Files are never sent to external AI services.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="border border-dashed border-slate-300 rounded-lg p-6 text-center bg-slate-50">
            <ScanText className="w-6 h-6 text-slate-400 mx-auto mb-2" />
            <p className="text-sm font-medium text-slate-800">Upload Recruitment Poster or Screenshot</p>
            <p className="text-xs text-slate-500 mt-0.5 mb-3">JPG, JPEG, PNG, WEBP, or PDF</p>
            <input
              ref={inputRef}
              id="ocr-file-input"
              type="file"
              accept=".jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf"
              onChange={handleFileChange}
              disabled={processing}
              className="hidden"
            />
            <div className="flex items-center justify-center gap-2">
              <label
                htmlFor="ocr-file-input"
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-indigo-900 rounded-lg hover:bg-indigo-800 cursor-pointer"
              >
                <Upload className="w-4 h-4" />
                {processing ? 'Processing...' : 'Select File'}
              </label>
              {selectedFile && !processing && (
                <>
                  <button
                    type="button"
                    onClick={() => runOcr(selectedFile)}
                    className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
                  >
                    Retry OCR
                  </button>
                  <button
                    type="button"
                    onClick={handleClear}
                    className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Clear
                  </button>
                </>
              )}
            </div>
          </div>

          {(processing || ocrProgress > 0) && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs text-slate-600">
                <span className="capitalize">{ocrStatus}</span>
                <span className="tabular-nums">{ocrProgress}%</span>
              </div>
              <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-indigo-800 transition-all duration-150"
                  style={{ width: `${ocrProgress}%` }}
                />
              </div>
            </div>
          )}

          {previewUrl && (
            <div className="border border-slate-200 rounded-lg overflow-hidden bg-slate-100">
              <img
                src={previewUrl}
                alt="Uploaded recruitment poster preview"
                className="w-full max-h-[340px] object-contain mx-auto"
              />
            </div>
          )}

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-medium text-slate-700">Raw Extracted Text</label>
              {rawText && (
                <button
                  type="button"
                  onClick={() => setExtracted(extractJobDetails(rawText))}
                  className="text-xs text-indigo-700 hover:underline"
                >
                  Re-parse text
                </button>
              )}
            </div>
            <textarea
              rows={8}
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              placeholder="Extracted OCR text will appear here..."
              className="w-full p-3 text-xs font-mono border border-slate-300 rounded-lg"
            />
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="border-b border-slate-100 pb-3">
            <h2 className="text-sm font-semibold text-slate-900">Verified Details</h2>
            <p className="text-xs text-slate-500">Edit OCR results before opening the application form.</p>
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
              <label className="text-xs font-medium text-slate-700 block mb-1">Phone</label>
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
              <label className="text-xs font-medium text-slate-700 block mb-1">Application Instructions</label>
              <textarea
                rows={3}
                value={extracted.application_instructions}
                onChange={(e) =>
                  setExtracted({ ...extracted, application_instructions: e.target.value })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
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
