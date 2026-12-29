import { X, Send, Paperclip, AlertTriangle } from 'lucide-react';
import { HtmlPreviewFrame } from './HtmlPreviewFrame.tsx';

interface ConfirmSendModalProps {
  open: boolean;
  recipientEmail: string;
  recruiterName: string;
  companyName: string;
  jobRole: string;
  subject: string;
  htmlBody: string;
  resumeFileName: string | null;
  senderEmail?: string;
  sending: boolean;
  isRetry?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export function ConfirmSendModal({
  open,
  recipientEmail,
  recruiterName,
  companyName,
  jobRole,
  subject,
  htmlBody,
  resumeFileName,
  senderEmail,
  sending,
  isRetry = false,
  onCancel,
  onConfirm,
}: ConfirmSendModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-send-title"
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden shadow-xl">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
          <div>
            <h2 id="confirm-send-title" className="text-base font-semibold text-slate-900">
              {isRetry ? 'Confirm retry submission via Gmail' : 'Confirm sending email via Gmail'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Review recipient, subject, attachment, and rendered email before submitting.
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={sending}
            className="p-2 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors"
            aria-label="Close confirmation dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm border-b border-slate-200 pb-4">
            {senderEmail && (
              <div className="sm:col-span-2">
                <p className="text-xs text-slate-500">From</p>
                <p className="font-medium text-slate-900 break-all">{senderEmail}</p>
              </div>
            )}
            <div>
              <p className="text-xs text-slate-500">To</p>
              <p className="font-medium text-slate-900 break-all">{recipientEmail}</p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Application</p>
              <p className="font-medium text-slate-900">
                {jobRole} · {companyName}
              </p>
            </div>
            <div className="sm:col-span-2">
              <p className="text-xs text-slate-500">Subject</p>
              <p className="font-medium text-slate-900">{subject}</p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Recruiter</p>
              <p className="text-slate-800">{recruiterName}</p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Attachment</p>
              <p className="text-slate-800 flex items-center gap-1.5">
                <Paperclip className="w-3.5 h-3.5 text-slate-400" />
                {resumeFileName ? resumeFileName : 'No resume attached'}
              </p>
            </div>
          </div>

          <div className="flex items-start gap-2.5 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3.5 py-2.5">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
            <span>
              {senderEmail
                ? `Clicking Confirm & Send submits this message directly from ${senderEmail}. HRPilot records the message ID and blocks accidental duplicate sends.`
                : 'Clicking Confirm & Send submits this message directly through your connected Gmail account. HRPilot records the Gmail message ID and protects against duplicate sends.'}
            </span>
          </div>

          <div>
            <p className="text-xs font-medium text-slate-600 mb-2">Rendered email preview</p>
            <HtmlPreviewFrame html={htmlBody} mode="desktop" title="Final Email Confirmation Preview" />
          </div>
        </div>

        <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-slate-200 bg-slate-50">
          <button
            type="button"
            onClick={onCancel}
            disabled={sending}
            className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={sending}
            className="inline-flex items-center gap-2 px-5 py-2 text-sm font-medium text-white bg-indigo-900 rounded-lg hover:bg-indigo-800 disabled:opacity-60 transition-colors whitespace-nowrap"
          >
            <Send className="w-4 h-4" />
            {sending ? 'Submitting to Gmail...' : 'Confirm & Send'}
          </button>
        </div>
      </div>
    </div>
  );
}
