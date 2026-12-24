import { useState } from 'react';
import { Save, UserCog, Code2, FileText, Workflow, PlugZap, LogOut } from 'lucide-react';
import type {
  CandidateProfile,
  EmailLog,
  EmailTemplate,
  IntegrationStatus,
  JobApplication,
  ResumeFile,
  Salutation,
  WorkflowExecutionLog,
  WorkflowSetting,
} from '../../../shared/types.ts';
import { apiRequest } from '../../lib/api.ts';
import { TemplateStudioView } from './TemplateStudioView.tsx';
import { ResumeManagerView } from './ResumeManagerView.tsx';
import { AutomationView } from './AutomationView.tsx';
import { IntegrationsView } from './IntegrationsView.tsx';

export type SettingsTab = 'profile' | 'templates' | 'resumes' | 'automation' | 'integrations';

interface SettingsViewProps {
  profile: CandidateProfile;
  templates: EmailTemplate[];
  resumes: ResumeFile[];
  workflowSettings: WorkflowSetting[];
  workflowLogs: WorkflowExecutionLog[];
  emailLogs: EmailLog[];
  applications: JobApplication[];
  integrations: IntegrationStatus;
  gmailConnectedEmail: string | null;
  gmailTokenReady: boolean;
  activeTab: SettingsTab;
  onTabChange: (tab: SettingsTab) => void;
  onRefresh: () => Promise<void>;
  onOpenTracker: () => void;
  onReconnectGmail: () => void;
  onDisconnectGmail: () => void;
  onToast: (type: 'success' | 'error', text: string) => void;
}

export function SettingsView({
  profile,
  templates,
  resumes,
  workflowSettings,
  workflowLogs,
  emailLogs,
  applications,
  integrations,
  gmailConnectedEmail,
  gmailTokenReady,
  activeTab,
  onTabChange,
  onRefresh,
  onOpenTracker,
  onReconnectGmail,
  onDisconnectGmail,
  onToast,
}: SettingsViewProps) {
  const [form, setForm] = useState({
    candidate_name: profile.candidate_name,
    preferred_salutation: profile.preferred_salutation as Salutation,
    phone: profile.phone,
    email: profile.email,
    portfolio_url: profile.portfolio_url,
    linkedin_url: profile.linkedin_url,
    professional_summary: profile.professional_summary,
    email_signature: profile.email_signature,
    default_template_id: profile.default_template_id ?? '',
    default_resume_id: profile.default_resume_id ?? '',
    time_zone: profile.time_zone,
    default_follow_up_days: profile.default_follow_up_days,
    notify_overdue_follow_ups: profile.notify_overdue_follow_ups,
    notify_failed_emails: profile.notify_failed_emails,
    notify_sent_confirmations: profile.notify_sent_confirmations,
    auto_create_follow_up: profile.auto_create_follow_up,
  });
  const [saving, setSaving] = useState(false);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiRequest('/api/profile', {
        method: 'PUT',
        body: JSON.stringify({
          ...form,
          default_template_id: form.default_template_id || null,
          default_resume_id: form.default_resume_id || null,
          default_follow_up_days: Number(form.default_follow_up_days) || 5,
        }),
      });
      await onRefresh();
      onToast('success', 'Candidate profile and preferences saved.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to save settings.');
    } finally {
      setSaving(false);
    }
  };

  const tabs: Array<{ id: SettingsTab; label: string; icon: typeof UserCog }> = [
    { id: 'profile', label: 'Profile & Preferences', icon: UserCog },
    { id: 'templates', label: 'HTML Template Studio', icon: Code2 },
    { id: 'resumes', label: 'Resume Manager', icon: FileText },
    { id: 'automation', label: 'Email Automation', icon: Workflow },
    { id: 'integrations', label: 'Integration Centre', icon: PlugZap },
  ];

  return (
    <div className="space-y-6">
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">Settings</h1>
            <p className="text-xs text-slate-500 mt-1">
              Manage your profile, email templates, resumes, automation pipeline, and Google account.
            </p>
          </div>
          <div className="flex items-center gap-3 self-start sm:self-auto shrink-0">
            {gmailConnectedEmail && (
              <span className="text-xs text-slate-500 hidden md:inline truncate max-w-[220px]">
                {gmailConnectedEmail}
              </span>
            )}
            <button
              type="button"
              onClick={onDisconnectGmail}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-red-700 bg-white border border-red-200 rounded-lg hover:bg-red-50 transition-colors whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign out
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1 border-b border-slate-200">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onTabChange(tab.id)}
                className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors whitespace-nowrap -mb-px ${
                  active
                    ? 'border-indigo-900 text-indigo-900'
                    : 'border-transparent text-slate-600 hover:text-slate-900 hover:border-slate-300'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {activeTab === 'profile' && (
      <form onSubmit={handleSave} className="space-y-5 max-w-4xl">
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <h2 className="text-sm font-semibold text-slate-900 border-b border-slate-100 pb-3">
            Candidate Profile
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
            <div className="sm:col-span-1">
              <label className="block text-xs font-medium text-slate-700 mb-1">Preferred Salutation</label>
              <select
                value={form.preferred_salutation}
                onChange={(e) => setForm({ ...form, preferred_salutation: e.target.value as Salutation })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="">None</option>
                <option value="Mr">Mr</option>
                <option value="Ms">Ms</option>
              </select>
            </div>
            <div className="sm:col-span-3">
              <label className="block text-xs font-medium text-slate-700 mb-1">Candidate Name</label>
              <input
                type="text"
                value={form.candidate_name}
                onChange={(e) => setForm({ ...form, candidate_name: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Phone Number</label>
              <input
                type="tel"
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Email Address</label>
              <input
                type="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Portfolio URL</label>
              <input
                type="url"
                value={form.portfolio_url}
                onChange={(e) => setForm({ ...form, portfolio_url: e.target.value })}
                placeholder="https://..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">LinkedIn URL</label>
              <input
                type="url"
                value={form.linkedin_url}
                onChange={(e) => setForm({ ...form, linkedin_url: e.target.value })}
                placeholder="https://linkedin.com/in/..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="sm:col-span-4">
              <label className="block text-xs font-medium text-slate-700 mb-1">Professional Summary</label>
              <textarea
                rows={3}
                value={form.professional_summary}
                onChange={(e) => setForm({ ...form, professional_summary: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="sm:col-span-4">
              <label className="block text-xs font-medium text-slate-700 mb-1">Email Signature</label>
              <textarea
                rows={2}
                value={form.email_signature}
                onChange={(e) => setForm({ ...form, email_signature: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <h2 className="text-sm font-semibold text-slate-900 border-b border-slate-100 pb-3">
            Application &amp; Notification Preferences
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Default HTML Template</label>
              <select
                value={form.default_template_id}
                onChange={(e) => setForm({ ...form, default_template_id: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Default Resume</label>
              <select
                value={form.default_resume_id}
                onChange={(e) => setForm({ ...form, default_resume_id: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="">None selected</option>
                {resumes.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.display_label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Time Zone</label>
              <input
                type="text"
                value={form.time_zone}
                onChange={(e) => setForm({ ...form, time_zone: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Default Follow-up Interval (days)
              </label>
              <input
                type="number"
                min={1}
                max={90}
                value={form.default_follow_up_days}
                onChange={(e) =>
                  setForm({ ...form, default_follow_up_days: Number(e.target.value) || 5 })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums"
              />
            </div>
          </div>

          <div className="space-y-2.5 pt-2 text-xs text-slate-700">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={form.auto_create_follow_up}
                onChange={(e) => setForm({ ...form, auto_create_follow_up: e.target.checked })}
                className="rounded border-slate-300 text-indigo-800"
              />
              Automatically create a follow-up reminder after submitting an application email
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={form.notify_sent_confirmations}
                onChange={(e) => setForm({ ...form, notify_sent_confirmations: e.target.checked })}
                className="rounded border-slate-300 text-indigo-800"
              />
              Add notification when Gmail accepts an application email
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={form.notify_failed_emails}
                onChange={(e) => setForm({ ...form, notify_failed_emails: e.target.checked })}
                className="rounded border-slate-300 text-indigo-800"
              />
              Alert when an email fails to submit
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={form.notify_overdue_follow_ups}
                onChange={(e) => setForm({ ...form, notify_overdue_follow_ups: e.target.checked })}
                className="rounded border-slate-300 text-indigo-800"
              />
              Show overdue follow-up reminders in the Notification Centre
            </label>
          </div>
        </div>

        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-indigo-900 rounded-lg hover:bg-indigo-800 disabled:opacity-60"
        >
          <Save className="w-4 h-4" />
          {saving ? 'Saving...' : 'Save Settings'}
        </button>
      </form>
      )}

      {activeTab === 'templates' && (
        <TemplateStudioView
          embedded
          templates={templates}
          profile={profile}
          onRefresh={onRefresh}
          onToast={onToast}
          onRequireGmailReconnect={onReconnectGmail}
        />
      )}

      {activeTab === 'resumes' && (
        <ResumeManagerView
          embedded
          resumes={resumes}
          onRefresh={onRefresh}
          onToast={onToast}
        />
      )}

      {activeTab === 'automation' && (
        <AutomationView
          embedded
          workflowSettings={workflowSettings}
          workflowLogs={workflowLogs}
          emailLogs={emailLogs}
          applications={applications}
          onRefresh={onRefresh}
          onToast={onToast}
          onOpenTracker={onOpenTracker}
        />
      )}

      {activeTab === 'integrations' && (
        <IntegrationsView
          embedded
          integrations={integrations}
          gmailConnectedEmail={gmailConnectedEmail}
          gmailTokenReady={gmailTokenReady}
          onRefreshStatus={onRefresh}
          onReconnectGmail={onReconnectGmail}
          onDisconnectGmail={onDisconnectGmail}
          onToast={onToast}
        />
      )}
    </div>
  );
}
