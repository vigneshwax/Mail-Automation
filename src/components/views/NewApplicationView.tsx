import { useEffect, useMemo, useState } from 'react';
import {
  Monitor,
  Smartphone,
  Send,
  Save,
  RotateCcw,
  Paperclip,
  FileSearch,
  ScanText,
  Maximize2,
  X,
  Pencil,
  Trash2,
} from 'lucide-react';
import type {
  CandidateProfile,
  EmailTemplate,
  ExtractedJobDetails,
  JobApplication,
  NavSection,
  ResumeFile,
  Salutation,
} from '../../../shared/types.ts';
import { renderEmailHtml, renderSubject } from '../../../shared/templateEngine.ts';
import { apiRequest, ApiError } from '../../lib/api.ts';
import { HtmlPreviewFrame } from '../HtmlPreviewFrame.tsx';
import { ConfirmSendModal } from '../ConfirmSendModal.tsx';
import { ConfirmActionModal } from '../ConfirmActionModal.tsx';

interface NewApplicationViewProps {
  profile: CandidateProfile;
  templates: EmailTemplate[];
  resumes: ResumeFile[];
  drafts?: JobApplication[];
  prefill: Partial<ExtractedJobDetails> | null;
  onClearPrefill: () => void;
  onCreatedOrSent: (app: JobApplication) => Promise<void>;
  onRefresh?: () => Promise<void>;
  onToast: (type: 'success' | 'error', text: string) => void;
  onRequireGmailReconnect: () => void;
  onNavigate?: (section: NavSection) => void;
  gmailTokenReady: boolean;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function NewApplicationView({
  profile,
  templates,
  resumes,
  drafts = [],
  prefill,
  onClearPrefill,
  onCreatedOrSent,
  onRefresh,
  onToast,
  onRequireGmailReconnect,
  onNavigate,
  gmailTokenReady,
}: NewApplicationViewProps) {
  const defaultTemplate = useMemo(
    () =>
      templates.find((t) => t.id === profile.default_template_id) ??
      templates.find((t) => t.is_default) ??
      templates[0],
    [templates, profile.default_template_id]
  );

  const defaultResume = useMemo(
    () =>
      resumes.find((r) => r.id === profile.default_resume_id) ??
      resumes.find((r) => r.is_default) ??
      resumes[0] ??
      null,
    [resumes, profile.default_resume_id]
  );

  const [salutation, setSalutation] = useState<Salutation>('');
  const [recruiterName, setRecruiterName] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [jobRole, setJobRole] = useState('');
  const [recruiterEmail, setRecruiterEmail] = useState('');
  const [recruiterPhone, setRecruiterPhone] = useState('');
  const [jobSource, setJobSource] = useState('');
  const [jobDescription, setJobDescription] = useState('');
  const [companyWebsite, setCompanyWebsite] = useState('');
  const [companyLocation, setCompanyLocation] = useState('');
  const [additionalNotes, setAdditionalNotes] = useState('');
  const [templateId, setTemplateId] = useState(defaultTemplate?.id ?? '');
  const [resumeId, setResumeId] = useState(defaultResume?.id ?? '');
  const [followUpDate, setFollowUpDate] = useState(() => {
    const d = new Date(Date.now() + (profile.default_follow_up_days || 5) * 86400_000);
    return d.toISOString().slice(0, 10);
  });

  const [subjectOverride, setSubjectOverride] = useState<string | null>(null);
  const [htmlOverride, setHtmlOverride] = useState<string | null>(null);
  const [editHtmlMode, setEditHtmlMode] = useState(false);
  const [previewMode, setPreviewMode] = useState<'desktop' | 'mobile'>('desktop');
  const [fullScreenPreview, setFullScreenPreview] = useState(false);

  useEffect(() => {
    if (!fullScreenPreview) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFullScreenPreview(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [fullScreenPreview]);

  const [idempotencyKey, setIdempotencyKey] = useState(
    () => `app_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`
  );
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [sending, setSending] = useState(false);
  const [pendingAppForSend, setPendingAppForSend] = useState<JobApplication | null>(null);
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [editingDraftId, setEditingDraftId] = useState<string | null>(null);
  const [directDraftSend, setDirectDraftSend] = useState<JobApplication | null>(null);
  const [deleteDraftTarget, setDeleteDraftTarget] = useState<JobApplication | null>(null);
  const [deletingDraft, setDeletingDraft] = useState(false);

  // Sync default template/resume when loaded
  useEffect(() => {
    if (!templateId && defaultTemplate?.id) setTemplateId(defaultTemplate.id);
  }, [defaultTemplate?.id, templateId]);

  useEffect(() => {
    if (!resumeId && defaultResume?.id) setResumeId(defaultResume.id);
  }, [defaultResume?.id, resumeId]);

  // Apply extracted fields from JD Extractor or OCR Poster Reader
  useEffect(() => {
    if (!prefill) return;
    if (prefill.salutation) setSalutation(prefill.salutation);
    if (prefill.recruiter_name) setRecruiterName(prefill.recruiter_name);
    if (prefill.company_name) setCompanyName(prefill.company_name);
    if (prefill.job_role) setJobRole(prefill.job_role);
    if (prefill.recruiter_email) setRecruiterEmail(prefill.recruiter_email);
    if (prefill.recruiter_phone) setRecruiterPhone(prefill.recruiter_phone);
    if (prefill.company_location) setCompanyLocation(prefill.company_location);
    if (prefill.job_source) setJobSource(prefill.job_source);
    if (prefill.company_website) setCompanyWebsite(prefill.company_website);
    if (prefill.application_instructions) {
      setAdditionalNotes((prev) =>
        prev ? `${prev}\n${prefill.application_instructions}` : prefill.application_instructions ?? ''
      );
    }
    onToast('success', 'Extracted job details loaded into the form. Review before submitting.');
    onClearPrefill();
  }, [prefill, onClearPrefill, onToast]);

  const selectedTemplate = useMemo(
    () => templates.find((t) => t.id === templateId) ?? defaultTemplate,
    [templates, templateId, defaultTemplate]
  );

  const selectedResume = useMemo(
    () => resumes.find((r) => r.id === resumeId) ?? null,
    [resumes, resumeId]
  );

  const templateContext = useMemo(
    () => ({
      SALUTATION: salutation,
      RECRUITER_NAME: recruiterName,
      COMPANY_NAME: companyName,
      JOB_ROLE: jobRole,
      CANDIDATE_NAME: profile.candidate_name,
      PHONE: profile.phone,
      EMAIL: profile.email,
      COMPANY_LOCATION: companyLocation,
      JOB_SOURCE: jobSource,
    }),
    [
      salutation,
      recruiterName,
      companyName,
      jobRole,
      profile.candidate_name,
      profile.phone,
      profile.email,
      companyLocation,
      jobSource,
    ]
  );

  const generatedSubject = useMemo(
    () => renderSubject(selectedTemplate?.subject_template ?? 'Application for {{JOB_ROLE}}', templateContext),
    [selectedTemplate?.subject_template, templateContext]
  );

  const generatedHtml = useMemo(
    () => renderEmailHtml(selectedTemplate?.html_body ?? '', templateContext),
    [selectedTemplate?.html_body, templateContext]
  );

  const effectiveSubject = subjectOverride !== null ? subjectOverride : generatedSubject;
  const effectiveHtml = htmlOverride !== null ? htmlOverride : generatedHtml;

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
    setJobSource('');
    setJobDescription('');
    setCompanyWebsite('');
    setCompanyLocation('');
    setAdditionalNotes('');
    setSubjectOverride(null);
    setHtmlOverride(null);
    setFieldErrors({});
    setPendingAppForSend(null);
    setEditingDraftId(null);
    setDirectDraftSend(null);
    setIdempotencyKey(`app_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`);
  };

  const loadDraftIntoForm = (draft: JobApplication) => {
    setSalutation(draft.salutation || '');
    setRecruiterName(draft.recruiter_name || '');
    setCompanyName(draft.company_name || '');
    setJobRole(draft.job_role || '');
    setRecruiterEmail(draft.recruiter_email || '');
    setRecruiterPhone(draft.recruiter_phone || '');
    setJobSource(draft.job_source || '');
    setJobDescription(draft.job_description || '');
    setCompanyWebsite(draft.company_website || '');
    setCompanyLocation(draft.company_location || '');
    setAdditionalNotes(draft.additional_notes || '');
    if (draft.template_id) setTemplateId(draft.template_id);
    setResumeId(draft.resume_id || '');
    if (draft.follow_up_date) setFollowUpDate(draft.follow_up_date);
    setSubjectOverride(draft.email_subject || null);
    setHtmlOverride(draft.email_html_override || null);
    setEditingDraftId(draft.id);
    setPendingAppForSend(draft);
    setFieldErrors({});
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const getDraftRenderedEmail = (draft: JobApplication) => {
    const tpl =
      templates.find((t) => t.id === draft.template_id) ??
      templates.find((t) => t.is_default) ??
      templates[0];
    const ctx = {
      SALUTATION: draft.salutation,
      RECRUITER_NAME: draft.recruiter_name,
      COMPANY_NAME: draft.company_name,
      JOB_ROLE: draft.job_role,
      CANDIDATE_NAME: profile.candidate_name,
      PHONE: profile.phone,
      EMAIL: profile.email,
      COMPANY_LOCATION: draft.company_location,
      JOB_SOURCE: draft.job_source,
    };
    return {
      subject: draft.email_subject || renderSubject(tpl?.subject_template ?? '', ctx),
      html: draft.email_html_override || renderEmailHtml(tpl?.html_body ?? '', ctx),
      resume: resumes.find((r) => r.id === draft.resume_id) ?? null,
    };
  };

  const persistApplication = async (isDraft: boolean): Promise<JobApplication | null> => {
    const payload = {
      salutation,
      recruiter_name: recruiterName.trim(),
      company_name: companyName.trim(),
      job_role: jobRole.trim(),
      recruiter_email: recruiterEmail.trim(),
      recruiter_phone: recruiterPhone.trim(),
      job_source: jobSource.trim(),
      job_description: jobDescription.trim(),
      company_website: companyWebsite.trim(),
      company_location: companyLocation.trim(),
      additional_notes: additionalNotes.trim(),
      template_id: selectedTemplate?.id ?? null,
      resume_id: resumeId || null,
      email_subject: effectiveSubject,
      email_html_override: htmlOverride,
      follow_up_date: followUpDate || null,
    };

    if (editingDraftId) {
      return apiRequest<JobApplication>(`/api/applications/${encodeURIComponent(editingDraftId)}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
    }

    const res = await apiRequest<{ application: JobApplication; duplicatePrevented: boolean }>(
      '/api/applications',
      {
        method: 'POST',
        body: JSON.stringify({
          ...payload,
          is_draft: isDraft,
          idempotency_key: idempotencyKey,
        }),
      }
    );
    return res.application;
  };

  const handleSaveDraft = async () => {
    if (!companyName.trim() || !jobRole.trim() || !recruiterEmail.trim() || !recruiterName.trim()) {
      validateForm();
      onToast('error', 'Fill in recruiter name, company, job role, and email before saving.');
      return;
    }
    setSaving(true);
    try {
      const saved = await persistApplication(true);
      if (saved) {
        await onCreatedOrSent(saved);
        onToast(
          'success',
          editingDraftId
            ? `Updated draft for ${saved.company_name} (${saved.job_role}).`
            : `Draft saved for ${saved.company_name} (${saved.job_role}).`
        );
        resetForm();
      }
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to save draft.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteDraft = async () => {
    if (!deleteDraftTarget) return;
    setDeletingDraft(true);
    try {
      await apiRequest(`/api/applications/${encodeURIComponent(deleteDraftTarget.id)}`, {
        method: 'DELETE',
      });
      if (editingDraftId === deleteDraftTarget.id) {
        resetForm();
      }
      setDeleteDraftTarget(null);
      if (onRefresh) await onRefresh();
      onToast('success', 'Draft deleted.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to delete draft.');
    } finally {
      setDeletingDraft(false);
    }
  };

  const handleSubmitForPreview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validateForm()) {
      onToast('error', 'Fix the highlighted required fields before continuing.');
      return;
    }
    setSaving(true);
    try {
      const saved = editingDraftId
        ? await persistApplication(false)
        : pendingAppForSend ?? (await persistApplication(false));
      if (saved) {
        setPendingAppForSend(saved);
        setShowConfirmModal(true);
      }
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not save application record.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmSend = async () => {
    const targetApp = directDraftSend ?? pendingAppForSend;
    if (!targetApp) return;
    setSending(true);
    try {
      const rendered = directDraftSend
        ? getDraftRenderedEmail(directDraftSend)
        : { subject: effectiveSubject, html: effectiveHtml, resume: selectedResume };

      const result = await apiRequest<{
        ok: boolean;
        application: JobApplication;
        gmailMessageId: string;
      }>('/api/gmail/send', {
        method: 'POST',
        includeGmailToken: true,
        body: JSON.stringify({
          application_id: targetApp.id,
          confirmed: true,
          subject_override: rendered.subject,
          html_override: rendered.html,
          resume_id: directDraftSend ? directDraftSend.resume_id : resumeId || null,
        }),
      });
      setShowConfirmModal(false);
      setDirectDraftSend(null);
      await onCreatedOrSent(result.application);
      onToast(
        'success',
        `Submitted to Gmail for ${result.application.company_name} (ID: ${result.gmailMessageId}).`
      );
      if (!directDraftSend || editingDraftId === targetApp.id) {
        resetForm();
      }
    } catch (err) {
      setShowConfirmModal(false);
      setDirectDraftSend(null);
      if (err instanceof ApiError && (err.code === 'GOOGLE_AUTH_REQUIRED' || err.code === 'GMAIL_AUTH_REQUIRED')) {
        onRequireGmailReconnect();
      }
      onToast(
        'error',
        err instanceof Error
          ? `${err.message} Your application record has been saved safely.`
          : 'Email submission failed. Record saved safely.'
      );
      if (pendingAppForSend) await onCreatedOrSent(pendingAppForSend);
    } finally {
      setSending(false);
    }
  };

  const editingDraft = useMemo(
    () => (editingDraftId ? drafts.find((d) => d.id === editingDraftId) ?? null : null),
    [editingDraftId, drafts]
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">New Application</h1>
          <p className="text-sm text-slate-500 mt-1">
            Enter recruiter and role details on the left, review the live HTML email on the right, and send or save as a draft.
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

      {!gmailTokenReady && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 text-xs text-amber-800 flex items-center justify-between gap-3">
          <span>
            Gmail permission needs to be refreshed before sending emails. You can still prepare and save applications as drafts.
          </span>
          <button
            type="button"
            onClick={onRequireGmailReconnect}
            className="font-semibold underline whitespace-nowrap shrink-0"
          >
            Reconnect Gmail
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* LEFT: Quick Extract Bar + Sectioned Application Form */}
        <div className="xl:col-span-6 space-y-4 min-w-0">
          {onNavigate && (
            <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <span className="text-xs font-medium text-slate-600 shrink-0">
                Auto-fill details from
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 flex-1 sm:max-w-[420px]">
                <button
                  type="button"
                  onClick={() => onNavigate('jd-extractor')}
                  className="inline-flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-medium text-indigo-900 bg-indigo-50/70 border border-indigo-200 rounded-lg hover:bg-indigo-100/80 transition-colors whitespace-nowrap"
                >
                  <FileSearch className="w-3.5 h-3.5 text-indigo-800 shrink-0" />
                  JD Detail Extract
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('ocr-reader')}
                  className="inline-flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-medium text-indigo-900 bg-indigo-50/70 border border-indigo-200 rounded-lg hover:bg-indigo-100/80 transition-colors whitespace-nowrap"
                >
                  <ScanText className="w-3.5 h-3.5 text-indigo-800 shrink-0" />
                  Image to Detail Extract
                </button>
              </div>
            </div>
          )}

          <form
            onSubmit={handleSubmitForPreview}
            noValidate
            className="bg-white border border-slate-200 rounded-xl p-6 space-y-6"
          >
            {editingDraft && (
              <div className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-lg bg-indigo-50 border border-indigo-200 text-xs text-indigo-900">
                <span className="truncate">
                  Editing saved draft: <strong>{editingDraft.company_name}</strong> · {editingDraft.job_role}
                </span>
                <button
                  type="button"
                  onClick={resetForm}
                  className="font-semibold underline whitespace-nowrap shrink-0"
                >
                  Cancel
                </button>
              </div>
            )}

            <div className="space-y-4">
              <div className="border-b border-slate-100 pb-2">
                <h2 className="text-sm font-semibold text-slate-900">Recruiter &amp; Role</h2>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
            <div className="sm:col-span-1">
              <label htmlFor="app-salutation" className="block text-xs font-medium text-slate-700 mb-1">
                Salutation <span className="text-red-600">*</span>
              </label>
              <select
                id="app-salutation"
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
              <label htmlFor="app-recruiter" className="block text-xs font-medium text-slate-700 mb-1">
                Recruiter Name <span className="text-red-600">*</span>
              </label>
              <input
                id="app-recruiter"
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
              <label htmlFor="app-company" className="block text-xs font-medium text-slate-700 mb-1">
                Company Name <span className="text-red-600">*</span>
              </label>
              <input
                id="app-company"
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
              <label htmlFor="app-role" className="block text-xs font-medium text-slate-700 mb-1">
                Job Role <span className="text-red-600">*</span>
              </label>
              <input
                id="app-role"
                type="text"
                value={jobRole}
                onChange={(e) => setJobRole(e.target.value)}
                placeholder="e.g. Senior HR Executive"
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
              <h2 className="text-sm font-semibold text-slate-900">Contact &amp; Links</h2>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="app-email" className="block text-xs font-medium text-slate-700 mb-1">
                Recruiter Email Address <span className="text-red-600">*</span>
              </label>
              <input
                id="app-email"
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
              <label htmlFor="app-phone" className="block text-xs font-medium text-slate-700 mb-1">
                Recruiter Phone
              </label>
              <input
                id="app-phone"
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
              <label htmlFor="app-location" className="block text-xs font-medium text-slate-700 mb-1">
                Company Location
              </label>
              <input
                id="app-location"
                type="text"
                value={companyLocation}
                onChange={(e) => setCompanyLocation(e.target.value)}
                placeholder="e.g. Bengaluru, India"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-700/20 focus:border-indigo-700"
              />
            </div>

            <div>
              <label htmlFor="app-followup" className="block text-xs font-medium text-slate-700 mb-1">
                Follow-up Date
              </label>
              <input
                id="app-followup"
                type="date"
                value={followUpDate}
                onChange={(e) => setFollowUpDate(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-700/20 focus:border-indigo-700"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="app-source" className="block text-xs font-medium text-slate-700 mb-1">
                Job Source Link
              </label>
              <input
                id="app-source"
                type="url"
                value={jobSource}
                onChange={(e) => setJobSource(e.target.value)}
                placeholder="https://linkedin.com/jobs/..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-700/20 focus:border-indigo-700"
              />
            </div>

            <div>
              <label htmlFor="app-website" className="block text-xs font-medium text-slate-700 mb-1">
                Company Website
              </label>
              <input
                id="app-website"
                type="url"
                value={companyWebsite}
                onChange={(e) => setCompanyWebsite(e.target.value)}
                placeholder="https://company.com"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-700/20 focus:border-indigo-700"
              />
            </div>
          </div>
          </div>

          <div className="space-y-4">
            <div className="border-b border-slate-100 pb-2">
              <h2 className="text-sm font-semibold text-slate-900">Email Template &amp; Resume</h2>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="app-template" className="block text-xs font-medium text-slate-700 mb-1">
                HTML Email Template
              </label>
              <select
                id="app-template"
                value={templateId}
                onChange={(e) => {
                  setTemplateId(e.target.value);
                  setSubjectOverride(null);
                  setHtmlOverride(null);
                }}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-indigo-700/20 focus:border-indigo-700"
              >
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} {t.is_default ? '(Default)' : ''}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="app-resume" className="block text-xs font-medium text-slate-700 mb-1">
                Resume Attachment (PDF or DOCX)
              </label>
              <select
                id="app-resume"
                value={resumeId}
                onChange={(e) => setResumeId(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-indigo-700/20 focus:border-indigo-700"
              >
                <option value="">No attachment</option>
                {resumes.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.display_label} ({r.file_name})
                  </option>
                ))}
              </select>
            </div>
          </div>
          </div>

          <div className="space-y-4">
            <div className="border-b border-slate-100 pb-2">
              <h2 className="text-sm font-semibold text-slate-900">Job Description &amp; Notes</h2>
            </div>
            <div>
            <label htmlFor="app-jd" className="block text-xs font-medium text-slate-700 mb-1">
              Job Description (Optional)
            </label>
            <textarea
              id="app-jd"
              rows={3}
              value={jobDescription}
              onChange={(e) => setJobDescription(e.target.value)}
              placeholder="Paste reference job description..."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-700/20 focus:border-indigo-700"
            />
          </div>

          <div>
            <label htmlFor="app-notes" className="block text-xs font-medium text-slate-700 mb-1">
              Additional Notes
            </label>
            <textarea
              id="app-notes"
              rows={2}
              value={additionalNotes}
              onChange={(e) => setAdditionalNotes(e.target.value)}
              placeholder="Referral name, salary band, interview notes..."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-700/20 focus:border-indigo-700"
            />
          </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-200">
            <p className="text-xs text-slate-500">
              Auto-filled from profile: <span className="font-medium text-slate-700">{profile.candidate_name || profile.email}</span>
            </p>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={handleSaveDraft}
                disabled={saving || sending}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-60"
              >
                <Save className="w-4 h-4" />
                {editingDraftId ? 'Update Draft' : 'Save Draft'}
              </button>
              <button
                type="submit"
                disabled={saving || sending}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-indigo-900 rounded-lg hover:bg-indigo-800 disabled:opacity-60"
              >
                <Send className="w-4 h-4" />
                {saving ? 'Preparing...' : 'Review & Send'}
              </button>
            </div>
          </div>
          </form>
        </div>

        {/* RIGHT: Live Generated HTML Email Preview */}
        <div className="xl:col-span-6 xl:sticky xl:top-20 bg-white border border-slate-200 rounded-xl p-6 space-y-4 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Live HTML Email Preview</h2>
              <p className="text-xs text-slate-500">
                Overrides apply only to this email without altering your saved default template.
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
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors"
                title="Open full screen preview"
              >
                <Maximize2 className="w-3.5 h-3.5" />
                Full Screen
              </button>
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label htmlFor="preview-subject" className="text-xs font-medium text-slate-700">
                Subject Line (editable for this send)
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
              id="preview-subject"
              type="text"
              value={effectiveSubject}
              onChange={(e) => setSubjectOverride(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-700/20 focus:border-indigo-700"
            />
          </div>

          <div className="flex items-center justify-between text-xs text-slate-600 border-b border-slate-100 pb-3">
            <span className="flex items-center gap-1.5 truncate">
              <Paperclip className="w-3.5 h-3.5 text-slate-400" />
              {selectedResume ? selectedResume.file_name : 'No resume attached'}
            </span>
            <div className="flex items-center gap-3 shrink-0">
              {htmlOverride !== null && (
                <button
                  type="button"
                  onClick={() => {
                    setHtmlOverride(null);
                    setEditHtmlMode(false);
                  }}
                  className="text-indigo-700 hover:underline"
                >
                  Reset HTML
                </button>
              )}
              <button
                type="button"
                onClick={() => setEditHtmlMode((v) => !v)}
                className="font-medium text-slate-700 hover:text-indigo-800"
              >
                {editHtmlMode ? 'Show Visual Preview' : 'Edit HTML for this send'}
              </button>
            </div>
          </div>

          {editHtmlMode ? (
            <textarea
              value={effectiveHtml}
              onChange={(e) => setHtmlOverride(e.target.value)}
              rows={24}
              className="w-full p-3 text-xs font-mono border border-slate-300 rounded-lg bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-700/20 focus:border-indigo-700"
            />
          ) : (
            <HtmlPreviewFrame
              html={effectiveHtml}
              mode={previewMode}
              iframeClassName="min-h-[580px] h-[580px]"
            />
          )}
        </div>
      </div>

      {/* Saved Drafts Panel — view, edit, delete, and send drafts right on this page */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Saved Drafts ({drafts.length})
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              All saved drafts appear here so you can edit or send them directly from this page.
            </p>
          </div>
          {editingDraftId && (
            <button
              type="button"
              onClick={resetForm}
              className="text-xs font-medium text-indigo-700 hover:underline whitespace-nowrap"
            >
              Cancel editing draft
            </button>
          )}
        </div>
        {drafts.length === 0 ? (
          <p className="px-5 py-7 text-xs text-slate-500 text-center">
            No saved drafts yet. Click <strong>Save Draft</strong> above to store an application and send it later from here.
          </p>
        ) : (
          <div className="divide-y divide-slate-100">
            {drafts.map((draft) => {
              const info = getDraftRenderedEmail(draft);
              const isEditingThis = editingDraftId === draft.id;
              return (
                <div
                  key={draft.id}
                  className={`px-5 py-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3 ${
                    isEditingThis ? 'bg-indigo-50/50' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900 truncate">
                      {draft.company_name} · {draft.job_role}
                      {isEditingThis ? ' (Editing)' : ''}
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5 truncate">
                      {draft.salutation ? `${draft.salutation} ` : ''}
                      {draft.recruiter_name} ({draft.recruiter_email}) · {info.subject}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => loadDraftIntoForm(draft)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDirectDraftSend(draft);
                        setShowConfirmModal(true);
                      }}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-indigo-900 rounded-lg hover:bg-indigo-800"
                    >
                      <Send className="w-3.5 h-3.5" />
                      Send
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteDraftTarget(draft)}
                      className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-lg"
                      title="Delete draft"
                      aria-label="Delete draft"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <ConfirmSendModal
        open={showConfirmModal}
        recipientEmail={directDraftSend ? directDraftSend.recruiter_email : recruiterEmail}
        recruiterName={
          directDraftSend
            ? `${directDraftSend.salutation ? directDraftSend.salutation + ' ' : ''}${directDraftSend.recruiter_name}`.trim()
            : `${salutation ? salutation + ' ' : ''}${recruiterName}`.trim()
        }
        companyName={directDraftSend ? directDraftSend.company_name : companyName}
        jobRole={directDraftSend ? directDraftSend.job_role : jobRole}
        subject={
          directDraftSend ? getDraftRenderedEmail(directDraftSend).subject : effectiveSubject
        }
        htmlBody={directDraftSend ? getDraftRenderedEmail(directDraftSend).html : effectiveHtml}
        resumeFileName={
          directDraftSend
            ? getDraftRenderedEmail(directDraftSend).resume?.file_name ?? null
            : selectedResume?.file_name ?? null
        }
        sending={sending}
        onCancel={() => {
          setShowConfirmModal(false);
          setDirectDraftSend(null);
        }}
        onConfirm={handleConfirmSend}
      />

      <ConfirmActionModal
        open={Boolean(deleteDraftTarget)}
        title="Delete saved draft?"
        description={`Remove the draft for ${deleteDraftTarget?.company_name ?? ''} (${deleteDraftTarget?.job_role ?? ''})?`}
        confirmLabel="Delete Draft"
        destructive
        busy={deletingDraft}
        onCancel={() => setDeleteDraftTarget(null)}
        onConfirm={handleDeleteDraft}
      />

      {fullScreenPreview && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex flex-col p-3 sm:p-6">
          <div className="bg-white border border-slate-200 rounded-xl shadow-2xl flex flex-col flex-1 min-h-0 overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-200 shrink-0">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-slate-900 truncate">
                  {effectiveSubject || 'Email Preview'}
                </p>
                <p className="text-xs text-slate-500 truncate">
                  To: {recruiterEmail || '—'}
                  {selectedResume ? ` · Attachment: ${selectedResume.file_name}` : ''}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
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
                  onClick={() => setFullScreenPreview(false)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
                >
                  <X className="w-3.5 h-3.5" />
                  Close
                </button>
              </div>
            </div>
            <HtmlPreviewFrame
              html={effectiveHtml}
              mode={previewMode}
              title="Full Screen HTML Email Preview"
              className="flex-1 min-h-0 rounded-none"
              iframeClassName="min-h-0 h-full"
            />
          </div>
        </div>
      )}
    </div>
  );
}
