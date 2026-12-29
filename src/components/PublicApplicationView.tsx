import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Mail,
  Maximize2,
  Monitor,
  Paperclip,
  RotateCcw,
  Send,
  Smartphone,
  Trash2,
  AlertCircle,
  LogIn,
  X,
} from 'lucide-react';
import type { Salutation } from '../../shared/types.ts';
import {
  createSystemTemplates,
  renderEmailHtml,
  renderSubject,
} from '../../shared/templateEngine.ts';
import { HtmlPreviewFrame } from './HtmlPreviewFrame.tsx';
import { ConfirmSendModal } from './ConfirmSendModal.tsx';

interface PublicConfig {
  directSendConfigured: boolean;
  senderEmail: string;
  fromName: string;
  candidateName: string;
  candidatePhone: string;
  queuedCount: number;
}

interface SentReceipt {
  messageId: string;
  senderEmail: string;
  recipientEmail: string;
  companyName: string;
  jobRole: string;
  subject: string;
  sentAt: string;
  attempts?: number;
  queuedAhead?: number;
  duplicatePrevented?: boolean;
}

interface PublicApplicationViewProps {
  onOwnerSignIn: () => void;
  isSigningIn: boolean;
  authNotice: string | null;
  onToast: (type: 'success' | 'error', text: string) => void;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;

export function PublicApplicationView({
  onOwnerSignIn,
  isSigningIn,
  authNotice,
  onToast,
}: PublicApplicationViewProps) {
  const templates = useMemo(() => createSystemTemplates('public'), []);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [config, setConfig] = useState<PublicConfig | null>(null);
  const [loadingConfig, setLoadingConfig] = useState(true);

  const [salutation, setSalutation] = useState<Salutation>('');
  const [recruiterName, setRecruiterName] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [jobRole, setJobRole] = useState('');
  const [recruiterEmail, setRecruiterEmail] = useState('');
  const [recruiterPhone, setRecruiterPhone] = useState('');
  const [companyLocation, setCompanyLocation] = useState('');
  const [jobSource, setJobSource] = useState('');
  const [companyWebsite, setCompanyWebsite] = useState('');
  const [templateCategory, setTemplateCategory] = useState(templates[0].category);
  const [subjectOverride, setSubjectOverride] = useState<string | null>(null);
  const [attachment, setAttachment] = useState<{ fileName: string; base64: string; size: number } | null>(
    null
  );
  // Anti-bot honeypot (remains hidden from real visitors)
  const [websiteConfirm, setWebsiteConfirm] = useState('');

  const [previewMode, setPreviewMode] = useState<'desktop' | 'mobile'>('desktop');
  const [fullScreenPreview, setFullScreenPreview] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [sending, setSending] = useState(false);
  const [lastReceipt, setLastReceipt] = useState<SentReceipt | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState(
    () => `pub_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`
  );

  const fetchConfig = async () => {
    setLoadingConfig(true);
    try {
      const res = await fetch('/api/public/config');
      if (res.ok) {
        const data = (await res.json()) as PublicConfig;
        setConfig(data);
      }
    } catch {
      // Leave config null and display honest offline state on send
    } finally {
      setLoadingConfig(false);
    }
  };

  useEffect(() => {
    fetchConfig();
  }, []);

  useEffect(() => {
    if (!fullScreenPreview) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFullScreenPreview(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [fullScreenPreview]);

  const selectedTemplate = useMemo(
    () => templates.find((t) => t.category === templateCategory) ?? templates[0],
    [templates, templateCategory]
  );

  const templateContext = useMemo(
    () => ({
      SALUTATION: salutation,
      RECRUITER_NAME: recruiterName,
      COMPANY_NAME: companyName,
      JOB_ROLE: jobRole,
      CANDIDATE_NAME: config?.candidateName || config?.fromName || 'Vigneshwaran',
      PHONE: config?.candidatePhone || '',
      EMAIL: config?.senderEmail || '',
      COMPANY_LOCATION: companyLocation,
      JOB_SOURCE: jobSource || companyWebsite,
    }),
    [
      salutation,
      recruiterName,
      companyName,
      jobRole,
      config?.candidateName,
      config?.fromName,
      config?.candidatePhone,
      config?.senderEmail,
      companyLocation,
      jobSource,
      companyWebsite,
    ]
  );

  const generatedSubject = useMemo(
    () => renderSubject(selectedTemplate.subject_template, templateContext),
    [selectedTemplate.subject_template, templateContext]
  );

  const generatedHtml = useMemo(
    () => renderEmailHtml(selectedTemplate.html_body, templateContext),
    [selectedTemplate.html_body, templateContext]
  );

  const effectiveSubject = subjectOverride !== null ? subjectOverride : generatedSubject;

  const validateForm = () => {
    const errs: Record<string, string> = {};
    if (!salutation) errs.salutation = 'Select Mr or Ms.';
    if (!recruiterName.trim()) errs.recruiterName = 'Recruiter name is required.';
    if (!companyName.trim()) errs.companyName = 'Company name is required.';
    if (!jobRole.trim()) errs.jobRole = 'Job role is required.';
    if (!recruiterEmail.trim()) errs.recruiterEmail = 'Recruiter email is required.';
    else if (!EMAIL_RE.test(recruiterEmail.trim())) {
      errs.recruiterEmail = 'Enter a valid email address.';
    }
    setFieldErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const resetForm = () => {
    setSalutation('');
    setRecruiterName('');
    setCompanyName('');
    setJobRole('');
    setRecruiterEmail('');
    setRecruiterPhone('');
    setCompanyLocation('');
    setJobSource('');
    setCompanyWebsite('');
    setSubjectOverride(null);
    setAttachment(null);
    setWebsiteConfirm('');
    setFieldErrors({});
    setSubmitError(null);
    setLastReceipt(null);
    setIdempotencyKey(`pub_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const lower = file.name.toLowerCase();
    if (!lower.endsWith('.pdf') && !lower.endsWith('.docx')) {
      onToast('error', 'Only PDF and DOCX resume files are supported.');
      e.target.value = '';
      return;
    }
    if (file.size > MAX_ATTACHMENT_BYTES) {
      onToast('error', 'Resume attachment must be 5 MB or smaller.');
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      if (result) {
        setAttachment({ fileName: file.name, base64: result, size: file.size });
      }
    };
    reader.onerror = () => {
      onToast('error', 'Unable to read the selected file.');
    };
    reader.readAsDataURL(file);
  };

  const handleOpenConfirm = (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);
    if (!validateForm()) {
      onToast('error', 'Please fill in all required fields before sending.');
      return;
    }
    setShowConfirmModal(true);
  };

  const handleConfirmSend = async () => {
    setSending(true);
    setSubmitError(null);
    try {
      const res = await fetch('/api/public/send-application', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          salutation,
          recruiter_name: recruiterName.trim(),
          company_name: companyName.trim(),
          job_role: jobRole.trim(),
          recruiter_email: recruiterEmail.trim(),
          recruiter_phone: recruiterPhone.trim(),
          company_location: companyLocation.trim(),
          job_source: jobSource.trim(),
          company_website: companyWebsite.trim(),
          template_category: templateCategory,
          subject_override: subjectOverride !== null ? subjectOverride.trim() : undefined,
          idempotency_key: idempotencyKey,
          confirmed: true,
          website_confirm: websiteConfirm,
          attachment: attachment
            ? {
                file_name: attachment.fileName,
                content_base64: attachment.base64,
              }
            : null,
        }),
      });

      const payload = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        code?: string;
        messageId?: string;
        senderEmail?: string;
        sentAt?: string;
        attempts?: number;
        queuedAhead?: number;
        duplicatePrevented?: boolean;
        queuedCount?: number;
      };

      if (!res.ok || !payload.ok) {
        throw new Error(payload.error || `Send failed (HTTP ${res.status}).`);
      }

      setShowConfirmModal(false);
      setLastReceipt({
        messageId: payload.messageId || 'submitted',
        senderEmail: payload.senderEmail || config?.senderEmail || '',
        recipientEmail: recruiterEmail.trim(),
        companyName: companyName.trim(),
        jobRole: jobRole.trim(),
        subject: effectiveSubject,
        sentAt: payload.sentAt || new Date().toISOString(),
        attempts: payload.attempts,
        queuedAhead: payload.queuedAhead,
        duplicatePrevented: payload.duplicatePrevented,
      });

      if (typeof payload.queuedCount === 'number') {
        setConfig((prev) => (prev ? { ...prev, queuedCount: payload.queuedCount! } : prev));
      }

      onToast(
        'success',
        payload.duplicatePrevented
          ? `Already accepted earlier for ${recruiterEmail.trim()} (duplicate blocked).`
          : `Accepted by Gmail SMTP for ${recruiterEmail.trim()} from ${payload.senderEmail || 'configured Gmail'}.`
      );
    } catch (err) {
      setShowConfirmModal(false);
      const message = err instanceof Error ? err.message : 'Unable to send email right now.';
      setSubmitError(message);
      onToast('error', message);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 h-16 bg-white border-b border-slate-200 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <span className="text-lg font-bold tracking-tight text-slate-900 font-display">
            HRPilot
          </span>
          <span className="text-slate-300 hidden sm:inline">/</span>
          <span className="text-sm font-medium text-slate-600 hidden sm:inline truncate">
            Direct Application Email
          </span>
        </div>

        <button
          type="button"
          onClick={onOwnerSignIn}
          disabled={isSigningIn}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap"
        >
          <LogIn className="w-3.5 h-3.5 text-slate-500" />
          {isSigningIn ? 'Signing in...' : 'Owner Sign-in'}
        </button>
      </header>

      <main className="flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6">
        {authNotice && (
          <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-xs text-red-700 flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
            <span>{authNotice}</span>
          </div>
        )}

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              Send Job Application Email
            </h1>
            <p className="text-sm text-slate-500 mt-1">
              Fill in the recruiter and role details below — no login required. Emails are submitted directly from the configured sender address.
            </p>
          </div>
          <button
            type="button"
            onClick={resetForm}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 self-start sm:self-auto shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Clear Form
          </button>
        </div>

        {/* Sender Status Notice */}
        {!loadingConfig && config && (
          config.directSendConfigured ? (
            <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3 text-xs text-emerald-900 flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 font-medium">
                <Mail className="w-4 h-4 text-emerald-700 shrink-0" />
                Sending from: <strong className="break-all">{config.senderEmail}</strong>
              </span>
              <span className="text-emerald-800">
                {config.queuedCount > 0
                  ? `Queue active (${config.queuedCount} processing)`
                  : 'Queued sending ready · Gmail provider quotas apply'}
              </span>
            </div>
          ) : (
            <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3.5 text-xs text-amber-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <div className="space-y-0.5 leading-relaxed">
                  <p className="font-semibold">Direct sending setup needed</p>
                  <p>
                    To send emails directly without visitor login, add <strong>SMTP_USER</strong> (your Gmail address) and <strong>SMTP_PASS</strong> (a 16-character Gmail App Password) in <strong>Settings → Secrets</strong>.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={fetchConfig}
                className="px-3 py-1.5 text-xs font-medium text-amber-900 bg-white border border-amber-300 rounded-lg hover:bg-amber-100/60 self-start sm:self-auto shrink-0"
              >
                Recheck
              </button>
            </div>
          )
        )}

        {submitError && (
          <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-xs text-red-800 flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
            <span className="leading-relaxed">{submitError}</span>
          </div>
        )}

        {/* Sent Receipt Card */}
        {lastReceipt && (
          <div className="bg-white border border-emerald-200 rounded-xl p-6 space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                <CheckCircle2 className="w-6 h-6 text-emerald-600 shrink-0 mt-0.5" />
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    {lastReceipt.duplicatePrevented
                      ? 'Duplicate submission blocked — already accepted'
                      : 'Accepted by Gmail SMTP'}
                  </h2>
                  <p className="text-xs text-slate-600 mt-1">
                    Submitted from <strong>{lastReceipt.senderEmail}</strong> to{' '}
                    <strong>{lastReceipt.recipientEmail}</strong> for{' '}
                    <strong>{lastReceipt.jobRole}</strong> at <strong>{lastReceipt.companyName}</strong>.
                    {lastReceipt.attempts && lastReceipt.attempts > 1
                      ? ` Completed on attempt ${lastReceipt.attempts} after a temporary retry.`
                      : ''}
                    {' '}Final inbox delivery depends on the recipient mail server.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={resetForm}
                className="px-3.5 py-2 text-xs font-medium text-white bg-indigo-900 rounded-lg hover:bg-indigo-800 shrink-0"
              >
                Send Another
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3 border-t border-slate-100 text-xs">
              <div>
                <p className="text-slate-500">Subject</p>
                <p className="font-medium text-slate-800 truncate">{lastReceipt.subject}</p>
              </div>
              <div>
                <p className="text-slate-500">Message ID</p>
                <p className="font-mono text-slate-700 truncate">{lastReceipt.messageId}</p>
              </div>
              <div>
                <p className="text-slate-500">Submitted At</p>
                <p className="font-medium text-slate-800 tabular-nums">
                  {lastReceipt.sentAt.slice(0, 19).replace('T', ' ')} UTC
                </p>
              </div>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* LEFT: Application Form */}
          <form
            onSubmit={handleOpenConfirm}
            noValidate
            className="xl:col-span-6 bg-white border border-slate-200 rounded-xl p-6 space-y-6 min-w-0"
          >
            {/* Honeypot anti-bot field */}
            <div className="hidden" aria-hidden="true">
              <label htmlFor="pub-website-confirm">Leave empty</label>
              <input
                id="pub-website-confirm"
                type="text"
                tabIndex={-1}
                autoComplete="off"
                value={websiteConfirm}
                onChange={(e) => setWebsiteConfirm(e.target.value)}
              />
            </div>

            <div className="space-y-4">
              <div className="border-b border-slate-100 pb-2">
                <h2 className="text-sm font-semibold text-slate-900">Recruiter &amp; Role</h2>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
                <div className="sm:col-span-1">
                  <label htmlFor="pub-salutation" className="block text-xs font-medium text-slate-700 mb-1">
                    Salutation <span className="text-red-600">*</span>
                  </label>
                  <select
                    id="pub-salutation"
                    value={salutation}
                    onChange={(e) => setSalutation(e.target.value as Salutation)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-indigo-700/20 focus:border-indigo-700"
                  >
                    <option value="">Select</option>
                    <option value="Mr">Mr</option>
                    <option value="Ms">Ms</option>
                  </select>
                  {fieldErrors.salutation && (
                    <p className="text-xs text-red-600 mt-1">{fieldErrors.salutation}</p>
                  )}
                </div>

                <div className="sm:col-span-3">
                  <label htmlFor="pub-recruiter" className="block text-xs font-medium text-slate-700 mb-1">
                    Recruiter Name <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="pub-recruiter"
                    type="text"
                    value={recruiterName}
                    onChange={(e) => setRecruiterName(e.target.value)}
                    placeholder="e.g. Priya Sharma"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-700/20 focus:border-indigo-700"
                  />
                  {fieldErrors.recruiterName && (
                    <p className="text-xs text-red-600 mt-1">{fieldErrors.recruiterName}</p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="pub-company" className="block text-xs font-medium text-slate-700 mb-1">
                    Company Name <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="pub-company"
                    type="text"
                    value={companyName}
                    onChange={(e) => setCompanyName(e.target.value)}
                    placeholder="e.g. Acme Technologies"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-700/20 focus:border-indigo-700"
                  />
                  {fieldErrors.companyName && (
                    <p className="text-xs text-red-600 mt-1">{fieldErrors.companyName}</p>
                  )}
                </div>

                <div>
                  <label htmlFor="pub-role" className="block text-xs font-medium text-slate-700 mb-1">
                    Job Role <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="pub-role"
                    type="text"
                    value={jobRole}
                    onChange={(e) => setJobRole(e.target.value)}
                    placeholder="e.g. HR Executive"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-700/20 focus:border-indigo-700"
                  />
                  {fieldErrors.jobRole && (
                    <p className="text-xs text-red-600 mt-1">{fieldErrors.jobRole}</p>
                  )}
                </div>
              </div>
            </div>

            <div className="space-y-4">
              <div className="border-b border-slate-100 pb-2">
                <h2 className="text-sm font-semibold text-slate-900">Recipient &amp; Location</h2>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="pub-email" className="block text-xs font-medium text-slate-700 mb-1">
                    Recruiter Email Address <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="pub-email"
                    type="email"
                    value={recruiterEmail}
                    onChange={(e) => setRecruiterEmail(e.target.value)}
                    placeholder="recruiter@company.com"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-700/20 focus:border-indigo-700"
                  />
                  {fieldErrors.recruiterEmail && (
                    <p className="text-xs text-red-600 mt-1">{fieldErrors.recruiterEmail}</p>
                  )}
                </div>

                <div>
                  <label htmlFor="pub-phone" className="block text-xs font-medium text-slate-700 mb-1">
                    Recruiter Phone
                  </label>
                  <input
                    id="pub-phone"
                    type="tel"
                    value={recruiterPhone}
                    onChange={(e) => setRecruiterPhone(e.target.value)}
                    placeholder="+91 98765 43210"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-700/20 focus:border-indigo-700"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="pub-location" className="block text-xs font-medium text-slate-700 mb-1">
                    Company Location
                  </label>
                  <input
                    id="pub-location"
                    type="text"
                    value={companyLocation}
                    onChange={(e) => setCompanyLocation(e.target.value)}
                    placeholder="e.g. Chennai, India"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-700/20 focus:border-indigo-700"
                  />
                </div>

                <div>
                  <label htmlFor="pub-source" className="block text-xs font-medium text-slate-700 mb-1">
                    Job Source Link
                  </label>
                  <input
                    id="pub-source"
                    type="url"
                    value={jobSource}
                    onChange={(e) => setJobSource(e.target.value)}
                    placeholder="https://linkedin.com/jobs/..."
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-700/20 focus:border-indigo-700"
                  />
                </div>
              </div>
            </div>

            <div className="space-y-4">
              <div className="border-b border-slate-100 pb-2">
                <h2 className="text-sm font-semibold text-slate-900">Template &amp; Resume Attachment</h2>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="pub-template" className="block text-xs font-medium text-slate-700 mb-1">
                    Email Template
                  </label>
                  <select
                    id="pub-template"
                    value={templateCategory}
                    onChange={(e) => {
                      setTemplateCategory(e.target.value as typeof templateCategory);
                      setSubjectOverride(null);
                    }}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-indigo-700/20 focus:border-indigo-700"
                  >
                    {templates.map((t) => (
                      <option key={t.category} value={t.category}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="pub-resume-file" className="block text-xs font-medium text-slate-700 mb-1">
                    Resume Attachment (PDF or DOCX, max 5 MB)
                  </label>
                  <input
                    ref={fileInputRef}
                    id="pub-resume-file"
                    type="file"
                    accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                  {attachment ? (
                    <div className="flex items-center justify-between gap-2 px-3 py-2 border border-slate-300 rounded-lg bg-slate-50 text-xs">
                      <span className="flex items-center gap-1.5 text-slate-700 truncate">
                        <Paperclip className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                        <span className="truncate">{attachment.fileName}</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setAttachment(null);
                          if (fileInputRef.current) fileInputRef.current.value = '';
                        }}
                        className="text-slate-400 hover:text-red-600 shrink-0"
                        aria-label="Remove attachment"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-dashed border-slate-300 rounded-lg hover:bg-slate-50"
                    >
                      <Paperclip className="w-3.5 h-3.5 text-slate-500" />
                      Choose PDF or DOCX file
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-200">
              <p className="text-xs text-slate-500">
                {config?.senderEmail
                  ? `Will send from ${config.senderEmail}`
                  : 'No visitor login required.'}
              </p>
              <button
                type="submit"
                disabled={sending}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-indigo-900 rounded-lg hover:bg-indigo-800 disabled:opacity-60"
              >
                <Send className="w-4 h-4" />
                Review &amp; Send Email
              </button>
            </div>
          </form>

          {/* RIGHT: Live HTML Email Preview */}
          <div className="xl:col-span-6 xl:sticky xl:top-20 bg-white border border-slate-200 rounded-xl p-6 space-y-4 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Live Email Preview</h2>
                <p className="text-xs text-slate-500">
                  Preview updates live as you type company and recruiter details.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setPreviewMode('desktop')}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                      previewMode === 'desktop'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Monitor className="w-3.5 h-3.5" />
                    Desktop
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewMode('mobile')}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                      previewMode === 'mobile'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Smartphone className="w-3.5 h-3.5" />
                    Mobile
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setFullScreenPreview(true)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                  Full Screen
                </button>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label htmlFor="pub-subject" className="text-xs font-medium text-slate-700">
                  Subject Line
                </label>
                {subjectOverride !== null && (
                  <button
                    type="button"
                    onClick={() => setSubjectOverride(null)}
                    className="text-xs text-indigo-700 hover:underline"
                  >
                    Reset to template
                  </button>
                )}
              </div>
              <input
                id="pub-subject"
                type="text"
                value={effectiveSubject}
                onChange={(e) => setSubjectOverride(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-700/20 focus:border-indigo-700"
              />
            </div>

            <HtmlPreviewFrame
              html={generatedHtml}
              mode={previewMode}
              title="Public Application Email Preview"
              iframeClassName="min-h-[560px] h-[560px]"
            />
          </div>
        </div>
      </main>

      <ConfirmSendModal
        open={showConfirmModal}
        recipientEmail={recruiterEmail.trim()}
        recruiterName={`${salutation ? `${salutation} ` : ''}${recruiterName.trim()}`.trim()}
        companyName={companyName.trim()}
        jobRole={jobRole.trim()}
        subject={effectiveSubject}
        htmlBody={generatedHtml}
        resumeFileName={attachment?.fileName ?? null}
        senderEmail={config?.senderEmail || undefined}
        sending={sending}
        onCancel={() => setShowConfirmModal(false)}
        onConfirm={handleConfirmSend}
      />

      {fullScreenPreview && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex flex-col p-3 sm:p-6">
          <div className="bg-white border border-slate-200 rounded-xl shadow-2xl flex flex-col flex-1 min-h-0 overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-200 shrink-0">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-slate-900 truncate">
                  {effectiveSubject || 'Email Preview'}
                </p>
                <p className="text-xs text-slate-500 truncate">To: {recruiterEmail || '—'}</p>
              </div>
              <button
                type="button"
                onClick={() => setFullScreenPreview(false)}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                <X className="w-3.5 h-3.5" />
                Close
              </button>
            </div>
            <HtmlPreviewFrame
              html={generatedHtml}
              mode={previewMode}
              title="Full Screen Public Email Preview"
              className="flex-1 min-h-0 rounded-none"
              iframeClassName="min-h-0 h-full"
            />
          </div>
        </div>
      )}
    </div>
  );
}
