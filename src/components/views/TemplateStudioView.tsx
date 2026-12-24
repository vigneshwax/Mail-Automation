import { useEffect, useMemo, useState } from 'react';
import {
  Copy,
  Monitor,
  Smartphone,
  Plus,
  RotateCcw,
  Save,
  Star,
  Trash2,
  Send,
  AlertCircle,
  CheckCircle2,
} from 'lucide-react';
import {
  PLACEHOLDER_TOKENS,
  TEMPLATE_CATEGORIES,
  type CandidateProfile,
  type EmailTemplate,
} from '../../../shared/types.ts';
import { renderEmailHtml, renderSubject } from '../../../shared/templateEngine.ts';
import { apiRequest } from '../../lib/api.ts';
import { HtmlPreviewFrame } from '../HtmlPreviewFrame.tsx';
import { ConfirmActionModal } from '../ConfirmActionModal.tsx';
import { ConfirmSendModal } from '../ConfirmSendModal.tsx';

interface TemplateStudioViewProps {
  templates: EmailTemplate[];
  profile: CandidateProfile;
  onRefresh: () => Promise<void>;
  onToast: (type: 'success' | 'error', text: string) => void;
  onRequireGmailReconnect: () => void;
  embedded?: boolean;
}

export function TemplateStudioView({
  templates,
  profile,
  onRefresh,
  onToast,
  onRequireGmailReconnect,
  embedded = false,
}: TemplateStudioViewProps) {
  const [selectedId, setSelectedId] = useState<string>(
    templates.find((t) => t.is_default)?.id ?? templates[0]?.id ?? ''
  );

  const activeTemplate = useMemo(
    () => templates.find((t) => t.id === selectedId) ?? templates[0] ?? null,
    [templates, selectedId]
  );

  const [name, setName] = useState(activeTemplate?.name ?? '');
  const [category, setCategory] = useState<EmailTemplate['category']>(
    activeTemplate?.category ?? 'HR Executive'
  );
  const [subject, setSubject] = useState(activeTemplate?.subject_template ?? '');
  const [htmlBody, setHtmlBody] = useState(activeTemplate?.html_body ?? '');
  const [previewMode, setPreviewMode] = useState<'desktop' | 'mobile'>('desktop');
  const [busy, setBusy] = useState(false);
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<EmailTemplate | null>(null);
  const [showTestModal, setShowTestModal] = useState(false);
  const [testRecipient, setTestRecipient] = useState(profile.email);

  const selectTemplate = (tpl: EmailTemplate) => {
    setSelectedId(tpl.id);
    setName(tpl.name);
    setCategory(tpl.category);
    setSubject(tpl.subject_template);
    setHtmlBody(tpl.html_body);
    setInlineError(null);
    setLastSavedAt(null);
  };

  // Keep selectedId & editor fields synced if templates load later or selected template is removed
  useEffect(() => {
    if (templates.length === 0) return;
    const stillExists = templates.find((t) => t.id === selectedId);
    if (!stillExists) {
      const next = templates.find((t) => t.is_default) ?? templates[0];
      setSelectedId(next.id);
      setName(next.name);
      setCategory(next.category);
      setSubject(next.subject_template);
      setHtmlBody(next.html_body);
      setInlineError(null);
    }
  }, [templates, selectedId]);

  const isDirty = Boolean(
    activeTemplate &&
      (name !== activeTemplate.name ||
        category !== activeTemplate.category ||
        subject !== activeTemplate.subject_template ||
        htmlBody !== activeTemplate.html_body)
  );

  const sampleContext = useMemo(
    () => ({
      SALUTATION: 'Ms',
      RECRUITER_NAME: 'Ananya Nair',
      COMPANY_NAME: 'Northstar Systems',
      JOB_ROLE: category === 'General Job Application' ? 'HR Executive' : category,
      CANDIDATE_NAME: profile.candidate_name || 'Your Name',
      PHONE: profile.phone || '+91 90000 00000',
      EMAIL: profile.email || 'candidate@example.com',
      COMPANY_LOCATION: 'Chennai',
      JOB_SOURCE: 'LinkedIn Jobs',
    }),
    [category, profile.candidate_name, profile.phone, profile.email]
  );

  const previewHtml = useMemo(() => renderEmailHtml(htmlBody, sampleContext), [htmlBody, sampleContext]);
  const previewSubject = useMemo(() => renderSubject(subject, sampleContext), [subject, sampleContext]);

  const handleSave = async () => {
    setInlineError(null);
    if (!activeTemplate) {
      setInlineError('No template selected. Click "New Template" first.');
      return;
    }
    const cleanName = name.trim();
    const cleanSubject = subject.trim();
    const cleanHtml = htmlBody.trim();
    if (!cleanName) {
      setInlineError('Template name cannot be empty.');
      return;
    }
    if (!cleanSubject) {
      setInlineError('Subject template cannot be empty.');
      return;
    }
    if (!cleanHtml) {
      setInlineError('HTML body cannot be empty.');
      return;
    }

    setBusy(true);
    try {
      const updated = await apiRequest<EmailTemplate>(`/api/templates/${activeTemplate.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: cleanName,
          category,
          subject_template: cleanSubject,
          html_body: cleanHtml,
        }),
      });
      setName(updated.name);
      setCategory(updated.category);
      setSubject(updated.subject_template);
      setHtmlBody(updated.html_body);
      setLastSavedAt(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
      await onRefresh();
      onToast('success', `Template "${updated.name}" saved successfully.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to save template.';
      setInlineError(msg);
      onToast('error', msg);
    } finally {
      setBusy(false);
    }
  };

  const handleSetDefault = async () => {
    if (!activeTemplate) return;
    setInlineError(null);
    setBusy(true);
    try {
      await apiRequest(`/api/templates/${activeTemplate.id}`, {
        method: 'PUT',
        body: JSON.stringify({ is_default: true }),
      });
      await onRefresh();
      onToast('success', `"${activeTemplate.name}" is now your default template.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update default template.';
      setInlineError(msg);
      onToast('error', msg);
    } finally {
      setBusy(false);
    }
  };

  const handleDuplicate = async () => {
    if (!activeTemplate) return;
    setInlineError(null);
    setBusy(true);
    try {
      const created = await apiRequest<EmailTemplate>('/api/templates', {
        method: 'POST',
        body: JSON.stringify({
          name: `${name.trim() || activeTemplate.name} (Copy)`,
          category,
          subject_template: subject.trim() || activeTemplate.subject_template,
          html_body: htmlBody.trim() || activeTemplate.html_body,
          is_default: false,
        }),
      });
      await onRefresh();
      selectTemplate(created);
      onToast('success', `Created copy "${created.name}".`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to duplicate template.';
      setInlineError(msg);
      onToast('error', msg);
    } finally {
      setBusy(false);
    }
  };

  const handleCreateNew = async () => {
    setInlineError(null);
    setBusy(true);
    try {
      const created = await apiRequest<EmailTemplate>('/api/templates', {
        method: 'POST',
        body: JSON.stringify({
          name: `Custom Template ${templates.length + 1}`,
          category: 'General Job Application',
          subject_template: 'Enthusiastic HR Professional Application for {{JOB_ROLE}} – {{COMPANY_NAME}}',
          html_body: activeTemplate?.html_body ?? '<p>Dear {{SALUTATION}} {{RECRUITER_NAME}},</p>',
          is_default: false,
        }),
      });
      await onRefresh();
      selectTemplate(created);
      onToast('success', 'New template created.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to create template.';
      setInlineError(msg);
      onToast('error', msg);
    } finally {
      setBusy(false);
    }
  };

  const handleRestore = async () => {
    if (!activeTemplate) return;
    setInlineError(null);
    setBusy(true);
    try {
      const restored = await apiRequest<EmailTemplate>(`/api/templates/${activeTemplate.id}/restore`, {
        method: 'POST',
        body: JSON.stringify({ category }),
      });
      await onRefresh();
      selectTemplate(restored);
      setLastSavedAt(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
      onToast('success', 'Original master template restored.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to restore template.';
      setInlineError(msg);
      onToast('error', msg);
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setInlineError(null);
    setBusy(true);
    try {
      await apiRequest(`/api/templates/${deleteTarget.id}`, { method: 'DELETE' });
      setDeleteTarget(null);
      await onRefresh();
      onToast('success', 'Template deleted.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to delete template.';
      setInlineError(msg);
      onToast('error', msg);
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmTestSend = async () => {
    setBusy(true);
    try {
      const res = await apiRequest<{ ok: boolean; gmailMessageId: string }>('/api/gmail/test', {
        method: 'POST',
        includeGmailToken: true,
        body: JSON.stringify({
          to_email: testRecipient.trim() || profile.email,
          subject: previewSubject,
          html_body: previewHtml,
          confirmed: true,
        }),
      });
      setShowTestModal(false);
      await onRefresh();
      onToast('success', `Test email submitted to Gmail (ID: ${res.gmailMessageId}).`);
    } catch (err) {
      setShowTestModal(false);
      if (err instanceof Error && /reconnect|expired|token/i.test(err.message)) {
        onRequireGmailReconnect();
      }
      onToast('error', err instanceof Error ? err.message : 'Test email failed.');
    } finally {
      setBusy(false);
    }
  };

  const insertToken = (token: string) => {
    setHtmlBody((prev) => `${prev}${token}`);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          {embedded ? (
            <h2 className="text-base font-semibold text-slate-900">HTML Template Studio</h2>
          ) : (
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">HTML Template Studio</h1>
          )}
          <p className="text-xs text-slate-500 mt-1">
            All dynamic values are HTML-escaped and sanitized automatically. No arbitrary scripts are executed.
          </p>
        </div>
        <button
          type="button"
          onClick={handleCreateNew}
          disabled={busy}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-indigo-900 rounded-lg hover:bg-indigo-800 self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" />
          New Template
        </button>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Template Library List */}
        <aside className="xl:col-span-3 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50">
            <h2 className="text-xs font-semibold text-slate-700">Saved Templates ({templates.length})</h2>
          </div>
          <div className="divide-y divide-slate-100 max-h-[600px] overflow-y-auto">
            {templates.map((tpl) => {
              const isSelected = tpl.id === activeTemplate?.id;
              return (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => selectTemplate(tpl)}
                  className={`w-full text-left px-4 py-3 transition-colors ${
                    isSelected ? 'bg-indigo-50/70' : 'hover:bg-slate-50'
                  }`}
                >
                  <p className="text-sm font-medium text-slate-900 truncate">{tpl.name}</p>
                  <p className="text-xs text-slate-500 mt-0.5 truncate">
                    {tpl.category}
                    {tpl.is_default ? ' · Default' : ''}
                  </p>
                </button>
              );
            })}
          </div>
        </aside>

        {/* Editor & Live Preview */}
        <div className="xl:col-span-9 space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleSave}
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-indigo-900 rounded-lg hover:bg-indigo-800 disabled:opacity-60"
                >
                  <Save className="w-3.5 h-3.5" />
                  {busy ? 'Saving...' : isDirty ? 'Save Changes *' : 'Save Changes'}
                </button>
                <button
                  type="button"
                  onClick={handleSetDefault}
                  disabled={busy || activeTemplate?.is_default}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50"
                >
                  <Star className="w-3.5 h-3.5" />
                  {activeTemplate?.is_default ? 'Default Template' : 'Set as Default'}
                </button>
                <button
                  type="button"
                  onClick={handleDuplicate}
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
                >
                  <Copy className="w-3.5 h-3.5" />
                  Duplicate
                </button>
                <button
                  type="button"
                  onClick={handleRestore}
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Restore Original
                </button>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setTestRecipient(profile.email);
                    setShowTestModal(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-indigo-800 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100"
                >
                  <Send className="w-3.5 h-3.5" />
                  Test Send
                </button>
                {activeTemplate && !activeTemplate.is_default && (
                  <button
                    type="button"
                    onClick={() => setDeleteTarget(activeTemplate)}
                    className="p-2 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-lg"
                    title="Delete template"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>

            {inlineError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                <span>{inlineError}</span>
              </div>
            )}

            {!inlineError && lastSavedAt && !isDirty && (
              <div className="flex items-center gap-1.5 text-xs text-emerald-700">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span className="tabular-nums">All changes saved at {lastSavedAt}.</span>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Template Name</label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Role Category</label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as EmailTemplate['category'])}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  {TEMPLATE_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div className="md:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Subject Template</label>
                <input
                  type="text"
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div>
              <p className="text-xs font-medium text-slate-600 mb-1.5">
                Insert dynamic placeholder token into HTML editor
              </p>
              <div className="flex flex-wrap gap-1.5">
                {PLACEHOLDER_TOKENS.map((tok) => (
                  <button
                    key={tok}
                    type="button"
                    onClick={() => insertToken(tok)}
                    className="px-2 py-1 text-[11px] font-mono bg-slate-100 hover:bg-slate-200 text-slate-800 rounded border border-slate-200"
                  >
                    {tok}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-2">
              <div className="space-y-2">
                <label className="text-xs font-medium text-slate-700 block">HTML Source Editor</label>
                <textarea
                  value={htmlBody}
                  onChange={(e) => setHtmlBody(e.target.value)}
                  rows={20}
                  spellCheck={false}
                  className="w-full p-3 text-xs font-mono leading-relaxed bg-slate-900 text-slate-100 rounded-lg border border-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-700">Live Preview (Sample Values)</span>
                  <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-md">
                    <button
                      type="button"
                      onClick={() => setPreviewMode('desktop')}
                      className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded ${
                        previewMode === 'desktop' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                      }`}
                    >
                      <Monitor className="w-3 h-3" />
                      Desktop
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewMode('mobile')}
                      className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded ${
                        previewMode === 'mobile' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                      }`}
                    >
                      <Smartphone className="w-3 h-3" />
                      Mobile
                    </button>
                  </div>
                </div>
                <HtmlPreviewFrame html={previewHtml} mode={previewMode} />
              </div>
            </div>
          </div>
        </div>
      </div>

      <ConfirmActionModal
        open={Boolean(deleteTarget)}
        title="Delete email template?"
        description={`Remove "${deleteTarget?.name ?? ''}" permanently from your Template Studio?`}
        confirmLabel="Delete Template"
        destructive
        busy={busy}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
      />

      <ConfirmSendModal
        open={showTestModal}
        recipientEmail={testRecipient || profile.email}
        recruiterName="Template Test Preview"
        companyName="Northstar Systems"
        jobRole={category}
        subject={`[Test] ${previewSubject}`}
        htmlBody={previewHtml}
        resumeFileName={null}
        sending={busy}
        onCancel={() => setShowTestModal(false)}
        onConfirm={handleConfirmTestSend}
      />
    </div>
  );
}
