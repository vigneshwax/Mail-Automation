import { AlertCircle, CheckCircle2, Clock, FileEdit, Loader2 } from 'lucide-react';
import type { EmailStatus } from '../../shared/types.ts';

interface EmailStatusBadgeProps {
  status: EmailStatus;
  errorMessage?: string | null;
  gmailMessageId?: string | null;
  verbose?: boolean;
  className?: string;
}

export function EmailStatusBadge({
  status,
  errorMessage,
  gmailMessageId,
  verbose = false,
  className = '',
}: EmailStatusBadgeProps) {
  if (status === 'Sent') {
    const title = gmailMessageId
      ? `Submitted to Gmail (Message ID: ${gmailMessageId})`
      : 'Submitted to Gmail';
    return (
      <span
        title={title}
        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-medium whitespace-nowrap text-emerald-800 bg-emerald-50 border-emerald-200 ${className}`}
      >
        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
        <span>{verbose ? 'Submitted to Gmail' : 'Sent'}</span>
      </span>
    );
  }

  if (status === 'Failed') {
    return (
      <span
        title={errorMessage || 'Email submission failed'}
        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-medium whitespace-nowrap text-red-800 bg-red-50 border-red-200 ${className}`}
      >
        <AlertCircle className="w-3.5 h-3.5 text-red-600 shrink-0" />
        <span>Failed</span>
      </span>
    );
  }

  if (status === 'Processing') {
    return (
      <span
        title="Submitting via Gmail API..."
        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-medium whitespace-nowrap text-indigo-900 bg-indigo-50 border-indigo-200 ${className}`}
      >
        <Loader2 className="w-3.5 h-3.5 text-indigo-700 animate-spin shrink-0" />
        <span>Sending</span>
      </span>
    );
  }

  if (status === 'Pending') {
    return (
      <span
        title="Ready to send via Gmail"
        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-medium whitespace-nowrap text-amber-800 bg-amber-50 border-amber-200 ${className}`}
      >
        <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
        <span>Pending</span>
      </span>
    );
  }

  return (
    <span
      title="Saved as draft on website"
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-medium whitespace-nowrap text-slate-700 bg-slate-100 border-slate-200 ${className}`}
    >
      <FileEdit className="w-3.5 h-3.5 text-slate-500 shrink-0" />
      <span>Draft</span>
    </span>
  );
}
