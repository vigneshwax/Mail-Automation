import { useEffect, useRef, useState } from 'react';
import { Upload, Download, Trash2, Star, FileText, Eye, Pencil, X } from 'lucide-react';
import type { ResumeFile } from '../../../shared/types.ts';
import { apiRequest, downloadResumeBlob, previewResumeObjectUrl } from '../../lib/api.ts';
import { ConfirmActionModal } from '../ConfirmActionModal.tsx';

interface ResumeManagerViewProps {
  resumes: ResumeFile[];
  onRefresh: () => Promise<void>;
  onToast: (type: 'success' | 'error', text: string) => void;
  embedded?: boolean;
}

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function fileBadge(mimeType: string, fileName: string): string {
  if (mimeType.includes('wordprocessingml') || fileName.toLowerCase().endsWith('.docx')) {
    return 'DOCX';
  }
  return 'PDF';
}

export function ResumeManagerView({
  resumes,
  onRefresh,
  onToast,
  embedded = false,
}: ResumeManagerViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [label, setLabel] = useState('');
  const [setAsDefault, setSetAsDefault] = useState(resumes.length === 0);
  const [uploading, setUploading] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ResumeFile | null>(null);
  const [busy, setBusy] = useState(false);

  const [previewTarget, setPreviewTarget] = useState<ResumeFile | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const [renameTarget, setRenameTarget] = useState<ResumeFile | null>(null);
  const [renameLabel, setRenameLabel] = useState('');
  const [renameFileName, setRenameFileName] = useState('');

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const lower = file.name.toLowerCase();
    const isPdf = file.type === 'application/pdf' || lower.endsWith('.pdf');
    const isDocx = file.type === DOCX_MIME || lower.endsWith('.docx');
    if (!isPdf && !isDocx) {
      onToast('error', 'Only PDF and DOCX resume files are allowed.');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      onToast('error', 'Resume file must be 10 MB or smaller.');
      return;
    }

    setUploading(true);
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('Unable to read selected file.'));
        reader.readAsDataURL(file);
      });

      await apiRequest('/api/resumes', {
        method: 'POST',
        body: JSON.stringify({
          file_name: file.name,
          display_label: label.trim() || file.name.replace(/\.(pdf|docx)$/i, ''),
          content_base64: base64,
          is_default: setAsDefault,
        }),
      });
      setLabel('');
      if (fileInputRef.current) fileInputRef.current.value = '';
      await onRefresh();
      onToast('success', `Uploaded "${file.name}" privately to Google Drive.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Resume upload failed.');
    } finally {
      setUploading(false);
    }
  };

  const handlePreview = async (resume: ResumeFile) => {
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      setPreviewUrl(null);
    }
    setPreviewTarget(resume);
    const isDocx = resume.mime_type.includes('wordprocessingml') || resume.file_name.toLowerCase().endsWith('.docx');
    if (isDocx) return;

    setPreviewLoading(true);
    try {
      const objUrl = await previewResumeObjectUrl(resume.id);
      setPreviewUrl(objUrl);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Preview failed.');
      setPreviewTarget(null);
    } finally {
      setPreviewLoading(false);
    }
  };

  const closePreview = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(null);
    setPreviewTarget(null);
  };

  const openRename = (resume: ResumeFile) => {
    setRenameTarget(resume);
    setRenameLabel(resume.display_label);
    setRenameFileName(resume.file_name);
  };

  const handleRenameSubmit = async () => {
    if (!renameTarget) return;
    if (!renameLabel.trim() || !renameFileName.trim()) {
      onToast('error', 'Label and file name cannot be empty.');
      return;
    }
    setBusy(true);
    try {
      await apiRequest(`/api/resumes/${renameTarget.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          display_label: renameLabel.trim(),
          file_name: renameFileName.trim(),
        }),
      });
      setRenameTarget(null);
      await onRefresh();
      onToast('success', 'Resume renamed in Google Drive and Google Sheets.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Rename failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSetDefault = async (resume: ResumeFile) => {
    setBusy(true);
    try {
      await apiRequest(`/api/resumes/${resume.id}/default`, { method: 'PATCH' });
      await onRefresh();
      onToast('success', `"${resume.display_label}" set as default resume.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not set default resume.');
    } finally {
      setBusy(false);
    }
  };

  const handleDownload = async (resume: ResumeFile) => {
    try {
      await downloadResumeBlob(resume.id, resume.file_name);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Download failed.');
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      await apiRequest(`/api/resumes/${deleteTarget.id}`, { method: 'DELETE' });
      setDeleteTarget(null);
      await onRefresh();
      onToast('success', 'Resume removed from Google Drive and Google Sheets.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to delete resume.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        {embedded ? (
          <h2 className="text-base font-semibold text-slate-900">Resume Manager</h2>
        ) : (
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Resume Manager</h1>
        )}
        <p className="text-xs text-slate-500 mt-1">
          Store private PDF and DOCX resume versions in your Google Drive folder (HRVerse/Resumes) and attach them automatically via Gmail.
        </p>
      </div>

      {/* Upload Box */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
          <div className="md:col-span-2">
            <label htmlFor="resume-label" className="block text-xs font-medium text-slate-700 mb-1">
              Resume Version Label (optional)
            </label>
            <input
              id="resume-label"
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="e.g. HR Executive — 2026 Updated"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <label className="inline-flex items-center gap-2 text-xs text-slate-700 pb-2 cursor-pointer">
            <input
              type="checkbox"
              checked={setAsDefault}
              onChange={(e) => setSetAsDefault(e.target.checked)}
              className="rounded border-slate-300 text-indigo-800 focus:ring-indigo-700"
            />
            Set as default resume
          </label>
        </div>

        <div className="border border-dashed border-slate-300 rounded-lg p-6 text-center bg-slate-50">
          <Upload className="w-6 h-6 text-slate-400 mx-auto mb-2" />
          <p className="text-sm font-medium text-slate-800">Upload PDF or DOCX Resume (Max 10 MB)</p>
          <p className="text-xs text-slate-500 mt-0.5 mb-3">
            Files are validated by signature and uploaded privately to Google Drive. Only file IDs and metadata are stored in Google Sheets.
          </p>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/pdf,.pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,.docx"
            onChange={handleFileSelected}
            disabled={uploading}
            className="hidden"
            id="resume-file-input"
          />
          <label
            htmlFor="resume-file-input"
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-indigo-900 rounded-lg hover:bg-indigo-800 cursor-pointer"
          >
            {uploading ? 'Uploading to Drive...' : 'Select PDF or DOCX'}
          </label>
        </div>
      </div>

      {/* Stored Resumes List */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200">
          <h2 className="text-sm font-semibold text-slate-900">Uploaded Resumes ({resumes.length})</h2>
        </div>
        {resumes.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No resumes uploaded yet. Upload your first PDF or DOCX above.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {resumes.map((r) => (
              <div
                key={r.id}
                className="px-5 py-4 flex flex-col md:flex-row md:items-center justify-between gap-4 hover:bg-slate-50"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <FileText className="w-5 h-5 text-indigo-800 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900 truncate">
                      {r.display_label}
                      {r.is_default ? ' · Default' : ''}
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5 truncate tabular-nums">
                      {fileBadge(r.mime_type, r.file_name)} · {r.file_name} · {formatBytes(r.size_bytes)} · Google Drive (Private) · {r.created_at.slice(0, 10)}
                    </p>
                    {r.google_drive_file_id && (
                      <p className="text-[11px] font-mono text-slate-400 mt-0.5 truncate">
                        Drive ID: {r.google_drive_file_id}
                      </p>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {!r.is_default && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleSetDefault(r)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
                    >
                      <Star className="w-3.5 h-3.5" />
                      Set Default
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handlePreview(r)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    Preview
                  </button>
                  <button
                    type="button"
                    onClick={() => openRename(r)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    Rename
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDownload(r)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeleteTarget(r)}
                    className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-lg"
                    title="Delete resume"
                    aria-label="Delete resume"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Preview Modal */}
      {previewTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl shadow-2xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-slate-900 truncate">{previewTarget.display_label}</p>
                <p className="text-xs text-slate-500 truncate">{previewTarget.file_name}</p>
              </div>
              <button
                type="button"
                onClick={closePreview}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
                aria-label="Close preview"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 bg-slate-100 min-h-[420px] flex items-center justify-center">
              {fileBadge(previewTarget.mime_type, previewTarget.file_name) === 'DOCX' ? (
                <div className="p-8 text-center space-y-3 max-w-md">
                  <FileText className="w-10 h-10 text-indigo-800 mx-auto" />
                  <p className="text-sm font-semibold text-slate-900">DOCX Preview Not Available Inline</p>
                  <p className="text-xs text-slate-600">
                    Your browser cannot render Word (.docx) files directly inside a preview frame. Download it from Google Drive to review.
                  </p>
                  <button
                    type="button"
                    onClick={() => handleDownload(previewTarget)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-indigo-900 rounded-lg hover:bg-indigo-800"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download DOCX
                  </button>
                </div>
              ) : previewLoading ? (
                <p className="text-xs text-slate-600">Loading PDF preview from Google Drive...</p>
              ) : previewUrl ? (
                <iframe
                  title={previewTarget.display_label}
                  src={previewUrl}
                  className="w-full h-[75vh] bg-white"
                />
              ) : null}
            </div>
          </div>
        </div>
      )}

      {/* Rename Modal */}
      {renameTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl shadow-2xl w-full max-w-md p-6 space-y-4">
            <h2 className="text-base font-semibold text-slate-900">Rename Resume</h2>
            <div className="space-y-3">
              <div>
                <label htmlFor="rename-label" className="block text-xs font-medium text-slate-700 mb-1">
                  Display Label
                </label>
                <input
                  id="rename-label"
                  type="text"
                  value={renameLabel}
                  onChange={(e) => setRenameLabel(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label htmlFor="rename-filename" className="block text-xs font-medium text-slate-700 mb-1">
                  Google Drive File Name
                </label>
                <input
                  id="rename-filename"
                  type="text"
                  value={renameFileName}
                  onChange={(e) => setRenameFileName(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setRenameTarget(null)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleRenameSubmit}
                className="px-3.5 py-2 text-xs font-medium text-white bg-indigo-900 rounded-lg hover:bg-indigo-800 disabled:opacity-50"
              >
                {busy ? 'Saving...' : 'Save Name'}
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmActionModal
        open={Boolean(deleteTarget)}
        title="Delete resume file?"
        description={`Remove "${deleteTarget?.file_name ?? ''}" from Google Drive and Google Sheets? Existing sent email logs keep their recorded filename.`}
        confirmLabel="Delete Resume"
        destructive
        busy={busy}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
      />
    </div>
  );
}
