import { useMemo, useState } from 'react';
import {
  Search,
  Columns3,
  Grid2x2,
  List,
  Eye,
  Trash2,
  RefreshCw,
  Send,
  CalendarPlus,
  X,
  ArrowUpDown,
  ChevronRight,
  Calendar,
  Mail,
  FileText,
} from 'lucide-react';
import {
  APPLICATION_STAGES,
  type ApplicationStage,
  type CandidateProfile,
  type EmailStatus,
  type EmailTemplate,
  type JobApplication,
  type ResumeFile,
} from '../../../shared/types.ts';
import { renderEmailHtml, renderSubject } from '../../../shared/templateEngine.ts';
import { apiRequest, ApiError } from '../../lib/api.ts';
import { HtmlPreviewFrame } from '../HtmlPreviewFrame.tsx';
import { ConfirmActionModal } from '../ConfirmActionModal.tsx';
import { ConfirmSendModal } from '../ConfirmSendModal.tsx';
import { EmailStatusBadge } from '../EmailStatusBadge.tsx';

interface ApplicationTrackerViewProps {
  applications: JobApplication[];
  templates: EmailTemplate[];
  resumes: ResumeFile[];
  profile: CandidateProfile;
  globalSearch: string;
  onRefresh: () => Promise<void>;
  onToast: (type: 'success' | 'error', text: string) => void;
  onRequireGmailReconnect: () => void;
}

const PAGE_SIZE = 10;

export function ApplicationTrackerView({
  applications,
  templates,
  resumes,
  profile,
  globalSearch,
  onRefresh,
  onToast,
  onRequireGmailReconnect,
}: ApplicationTrackerViewProps) {
  const [viewMode, setViewMode] = useState<'table' | 'cards' | 'kanban'>('cards');
  const [search, setSearch] = useState('');
  const [stageFilter, setStageFilter] = useState<string>('ALL');
  const [emailFilter, setEmailFilter] = useState<string>('ALL');
  const [sortField, setSortField] = useState<'created_at' | 'company_name' | 'follow_up_date'>('created_at');
  const [sortAsc, setSortAsc] = useState(false);
  const [page, setPage] = useState(1);

  const [selectedApp, setSelectedApp] = useState<JobApplication | null>(null);
  const [editingNotes, setEditingNotes] = useState('');
  const [followUpInput, setFollowUpInput] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<JobApplication | null>(null);
  const [retryTarget, setRetryTarget] = useState<JobApplication | null>(null);
  const [busy, setBusy] = useState(false);

  const effectiveSearch = (search || globalSearch).trim().toLowerCase();

  const filtered = useMemo(() => {
    let list = [...applications];
    if (effectiveSearch) {
      list = list.filter((a) =>
        `${a.company_name} ${a.recruiter_name} ${a.job_role} ${a.recruiter_email}`
          .toLowerCase()
          .includes(effectiveSearch)
      );
    }
    if (stageFilter !== 'ALL') {
      list = list.filter((a) => a.application_stage === stageFilter);
    }
    if (emailFilter !== 'ALL') {
      list = list.filter((a) => a.email_status === emailFilter);
    }
    list.sort((a, b) => {
      const av = String(a[sortField] ?? '');
      const bv = String(b[sortField] ?? '');
      return sortAsc ? av.localeCompare(bv) : bv.localeCompare(av);
    });
    return list;
  }, [applications, effectiveSearch, stageFilter, emailFilter, sortField, sortAsc]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const paginated = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const toggleSort = (field: typeof sortField) => {
    if (sortField === field) setSortAsc((v) => !v);
    else {
      setSortField(field);
      setSortAsc(field === 'company_name');
    }
  };

  const openDetails = (app: JobApplication) => {
    setSelectedApp(app);
    setEditingNotes(app.additional_notes);
    setFollowUpInput(app.follow_up_date ?? '');
  };

  const handleStageChange = async (app: JobApplication, stage: ApplicationStage) => {
    try {
      await apiRequest(`/api/applications/${app.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ application_stage: stage }),
      });
      await onRefresh();
      if (selectedApp?.id === app.id) {
        setSelectedApp({ ...selectedApp, application_stage: stage });
      }
      onToast('success', `Stage updated to ${stage}.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to update stage.');
    }
  };

  const handleEmailStatusChange = async (app: JobApplication, nextStatus: 'Draft' | 'Pending') => {
    try {
      const updated = await apiRequest<JobApplication>(`/api/applications/${app.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ email_status: nextStatus }),
      });
      await onRefresh();
      if (selectedApp?.id === app.id) {
        setSelectedApp(updated);
      }
      onToast('success', `Email status updated to ${nextStatus}.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to update email status.');
    }
  };

  const handleSaveNotes = async () => {
    if (!selectedApp) return;
    setBusy(true);
    try {
      const updated = await apiRequest<JobApplication>(`/api/applications/${selectedApp.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ additional_notes: editingNotes }),
      });
      setSelectedApp(updated);
      await onRefresh();
      onToast('success', 'Application notes saved.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to save notes.');
    } finally {
      setBusy(false);
    }
  };

  const handleScheduleFollowUp = async () => {
    if (!selectedApp || !followUpInput) return;
    setBusy(true);
    try {
      await apiRequest('/api/follow-ups', {
        method: 'POST',
        body: JSON.stringify({
          application_id: selectedApp.id,
          due_date: followUpInput,
          notes: `Scheduled follow-up for ${selectedApp.company_name} (${selectedApp.job_role}).`,
        }),
      });
      await onRefresh();
      setSelectedApp({ ...selectedApp, follow_up_date: followUpInput });
      onToast('success', `Follow-up scheduled for ${followUpInput}.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to schedule follow-up.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteConfirm = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      await apiRequest(`/api/applications/${deleteTarget.id}`, { method: 'DELETE' });
      if (selectedApp?.id === deleteTarget.id) setSelectedApp(null);
      setDeleteTarget(null);
      await onRefresh();
      onToast('success', 'Application deleted.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to delete application.');
    } finally {
      setBusy(false);
    }
  };

  const getPreviewHtml = (app: JobApplication) => {
    if (app.email_html_override) return app.email_html_override;
    const tpl =
      templates.find((t) => t.id === app.template_id) ??
      templates.find((t) => t.is_default) ??
      templates[0];
    return renderEmailHtml(tpl?.html_body ?? '', {
      SALUTATION: app.salutation,
      RECRUITER_NAME: app.recruiter_name,
      COMPANY_NAME: app.company_name,
      JOB_ROLE: app.job_role,
      CANDIDATE_NAME: profile.candidate_name,
      PHONE: profile.phone,
      EMAIL: profile.email,
      COMPANY_LOCATION: app.company_location,
      JOB_SOURCE: app.job_source,
    });
  };

  const getPreviewSubject = (app: JobApplication) => {
    if (app.email_subject) return app.email_subject;
    const tpl =
      templates.find((t) => t.id === app.template_id) ??
      templates.find((t) => t.is_default) ??
      templates[0];
    return renderSubject(tpl?.subject_template ?? 'Application for {{JOB_ROLE}}', {
      SALUTATION: app.salutation,
      RECRUITER_NAME: app.recruiter_name,
      COMPANY_NAME: app.company_name,
      JOB_ROLE: app.job_role,
      CANDIDATE_NAME: profile.candidate_name,
      PHONE: profile.phone,
      EMAIL: profile.email,
    });
  };

  const handleConfirmRetry = async () => {
    if (!retryTarget) return;
    setBusy(true);
    try {
      const res = await apiRequest<{ ok: boolean; gmailMessageId: string }>('/api/gmail/send', {
        method: 'POST',
        includeGmailToken: true,
        body: JSON.stringify({
          application_id: retryTarget.id,
          confirmed: true,
          subject_override: getPreviewSubject(retryTarget),
          html_override: getPreviewHtml(retryTarget),
          resume_id: retryTarget.resume_id,
          allow_retry: true,
        }),
      });
      setRetryTarget(null);
      await onRefresh();
      onToast('success', `Submitted to Gmail (Message ID: ${res.gmailMessageId}).`);
    } catch (err) {
      setRetryTarget(null);
      if (err instanceof ApiError && (err.code === 'GOOGLE_AUTH_REQUIRED' || err.code === 'GMAIL_AUTH_REQUIRED')) {
        onRequireGmailReconnect();
      }
      onToast('error', err instanceof Error ? err.message : 'Retry submission failed.');
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Application Tracker</h1>
          <p className="text-xs text-slate-500 mt-1 tabular-nums">
            {filtered.length} of {applications.length} application records shown
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg self-start sm:self-auto">
          <button
            type="button"
            onClick={() => setViewMode('cards')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              viewMode === 'cards' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Grid2x2 className="w-3.5 h-3.5" />
            Summary Cards
          </button>
          <button
            type="button"
            onClick={() => setViewMode('table')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              viewMode === 'table' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <List className="w-3.5 h-3.5" />
            Table View
          </button>
          <button
            type="button"
            onClick={() => setViewMode('kanban')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              viewMode === 'kanban' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Columns3 className="w-3.5 h-3.5" />
            Kanban Board
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col md:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search company, recruiter, job role, or email..."
            className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-700/20 focus:border-indigo-700"
          />
        </div>
        <select
          value={stageFilter}
          onChange={(e) => {
            setStageFilter(e.target.value);
            setPage(1);
          }}
          className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
        >
          <option value="ALL">All Stages</option>
          {APPLICATION_STAGES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <select
          value={emailFilter}
          onChange={(e) => {
            setEmailFilter(e.target.value);
            setPage(1);
          }}
          className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
        >
          <option value="ALL">All Email Statuses</option>
          <option value="Draft">Draft</option>
          <option value="Pending">Pending</option>
          <option value="Processing">Sending</option>
          <option value="Sent">Sent (Gmail)</option>
          <option value="Failed">Failed</option>
        </select>
      </div>

      {filtered.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
          <p className="text-sm font-medium text-slate-900">No applications match your filters.</p>
          <p className="text-xs text-slate-500 mt-1">
            Adjust search criteria or create a new job application.
          </p>
        </div>
      ) : viewMode === 'table' ? (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-3">
                    <button
                      type="button"
                      onClick={() => toggleSort('company_name')}
                      className="inline-flex items-center gap-1 hover:text-slate-900"
                    >
                      Company
                      <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="px-4 py-3">Recruiter</th>
                  <th className="px-4 py-3">Job Role</th>
                  <th className="px-4 py-3">Recruiter Email</th>
                  <th className="px-4 py-3">
                    <button
                      type="button"
                      onClick={() => toggleSort('created_at')}
                      className="inline-flex items-center gap-1 hover:text-slate-900"
                    >
                      Date
                      <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="px-4 py-3">Email Status</th>
                  <th className="px-4 py-3">Application Stage</th>
                  <th className="px-4 py-3">
                    <button
                      type="button"
                      onClick={() => toggleSort('follow_up_date')}
                      className="inline-flex items-center gap-1 hover:text-slate-900"
                    >
                      Follow-up
                      <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {paginated.map((app) => (
                  <tr key={app.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="px-4 py-3 font-medium text-slate-900 whitespace-nowrap">
                      {app.company_name}
                    </td>
                    <td className="px-4 py-3 text-slate-700 whitespace-nowrap">
                      {app.salutation ? `${app.salutation} ` : ''}
                      {app.recruiter_name}
                    </td>
                    <td className="px-4 py-3 text-slate-700 whitespace-nowrap">{app.job_role}</td>
                    <td className="px-4 py-3 text-slate-600 whitespace-nowrap">{app.recruiter_email}</td>
                    <td className="px-4 py-3 text-xs text-slate-500 tabular-nums whitespace-nowrap">
                      {app.created_at.slice(0, 10)}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <div className="space-y-1">
                        <EmailStatusBadge
                          status={app.email_status as EmailStatus}
                          errorMessage={app.last_error}
                          gmailMessageId={app.gmail_message_id}
                        />
                        {app.email_status === 'Sent' && app.sent_at && (
                          <p className="text-[11px] text-slate-400 tabular-nums">
                            {app.sent_at.slice(0, 10)}
                          </p>
                        )}
                        {app.email_status === 'Failed' && app.last_error && (
                          <p
                            className="text-[11px] text-red-600 max-w-[180px] truncate"
                            title={app.last_error}
                          >
                            {app.last_error}
                          </p>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <select
                        value={app.application_stage}
                        onChange={(e) => handleStageChange(app, e.target.value as ApplicationStage)}
                        className="text-xs px-2 py-1 border border-slate-200 rounded-md bg-white text-slate-800"
                        aria-label={`Change stage for ${app.company_name}`}
                      >
                        {APPLICATION_STAGES.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500 tabular-nums whitespace-nowrap">
                      {app.follow_up_date || '—'}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openDetails(app)}
                          className="p-1.5 text-slate-500 hover:text-indigo-800 hover:bg-slate-100 rounded-md"
                          title="View details & email preview"
                        >
                          <Eye className="w-4 h-4" />
                        </button>
                        {app.email_status !== 'Sent' && (
                          <button
                            type="button"
                            onClick={() => setRetryTarget(app)}
                            className="p-1.5 text-indigo-700 hover:bg-indigo-50 rounded-md"
                            title={app.email_status === 'Failed' ? 'Retry via Gmail' : 'Send via Gmail'}
                          >
                            {app.email_status === 'Failed' ? (
                              <RefreshCw className="w-4 h-4" />
                            ) : (
                              <Send className="w-4 h-4" />
                            )}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(app)}
                          className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-md"
                          title="Delete application"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {totalPages > 1 && (
            <div className="flex items-center justify-between px-4 py-3 border-t border-slate-200 text-xs text-slate-600">
              <span className="tabular-nums">
                Page {page} of {totalPages}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={page === 1}
                  onClick={() => setPage((p) => p - 1)}
                  className="px-3 py-1.5 border border-slate-300 rounded-md disabled:opacity-40 hover:bg-slate-50"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={page === totalPages}
                  onClick={() => setPage((p) => p + 1)}
                  className="px-3 py-1.5 border border-slate-300 rounded-md disabled:opacity-40 hover:bg-slate-50"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>
      ) : viewMode === 'cards' ? (
        <div className="space-y-4">
          {/* Compact Application Stats Summary Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="bg-white border border-slate-200 rounded-xl px-4 py-3">
              <p className="text-[11px] font-medium text-slate-500">Total Shown</p>
              <p className="text-xl font-bold text-slate-900 tabular-nums mt-0.5">{filtered.length}</p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl px-4 py-3">
              <p className="text-[11px] font-medium text-slate-500">Sent via Gmail</p>
              <p className="text-xl font-bold text-emerald-700 tabular-nums mt-0.5">
                {filtered.filter((a) => a.email_status === 'Sent').length}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl px-4 py-3">
              <p className="text-[11px] font-medium text-slate-500">Draft / Pending</p>
              <p className="text-xl font-bold text-slate-700 tabular-nums mt-0.5">
                {filtered.filter((a) => a.email_status === 'Draft' || a.email_status === 'Pending' || a.email_status === 'Processing').length}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl px-4 py-3">
              <p className="text-[11px] font-medium text-slate-500">Failed</p>
              <p
                className={`text-xl font-bold tabular-nums mt-0.5 ${
                  filtered.some((a) => a.email_status === 'Failed') ? 'text-red-700' : 'text-slate-900'
                }`}
              >
                {filtered.filter((a) => a.email_status === 'Failed').length}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {filtered.map((app) => {
              const attachedResume = resumes.find((r) => r.id === app.resume_id);
              const stageTone =
                app.application_stage === 'Selected'
                  ? 'text-emerald-800 bg-emerald-50 border-emerald-200'
                  : app.application_stage === 'Rejected'
                  ? 'text-red-700 bg-red-50 border-red-200'
                  : app.application_stage === 'Interview Scheduled' || app.application_stage === 'Interview Completed'
                  ? 'text-indigo-900 bg-indigo-50 border-indigo-200'
                  : 'text-slate-800 bg-slate-50 border-slate-200';

              return (
                <div
                  key={app.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => openDetails(app)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      openDetails(app);
                    }
                  }}
                  className="group bg-white border border-slate-200 rounded-xl p-5 hover:border-indigo-300 hover:shadow-sm transition-all cursor-pointer flex flex-col justify-between gap-4 focus:outline-none focus:ring-2 focus:ring-indigo-700/20"
                >
                  <div className="space-y-3">
                    {/* Company Name */}
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="text-base font-semibold text-slate-900 truncate group-hover:text-indigo-900 transition-colors">
                          {app.company_name}
                        </h3>
                        <p className="text-xs text-slate-500 truncate mt-0.5">{app.job_role}</p>
                      </div>
                      <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-indigo-700 shrink-0 mt-1 transition-colors" />
                    </div>

                    {/* Application Status & Email Status */}
                    <div className="grid grid-cols-2 gap-2.5 pt-2 border-t border-slate-100">
                      <div className="space-y-1 min-w-0">
                        <p className="text-[11px] font-medium text-slate-500">Application Status</p>
                        <p className={`text-xs font-medium px-2.5 py-1 rounded-md border truncate ${stageTone}`}>
                          {app.application_stage}
                        </p>
                      </div>
                      <div className="space-y-1 min-w-0">
                        <p className="text-[11px] font-medium text-slate-500">Email Status</p>
                        <EmailStatusBadge
                          status={app.email_status as EmailStatus}
                          errorMessage={app.last_error}
                          gmailMessageId={app.gmail_message_id}
                          className="w-full"
                        />
                      </div>
                    </div>

                    {app.email_status === 'Failed' && app.last_error && (
                      <p className="text-[11px] text-red-700 bg-red-50 border border-red-200 rounded-md px-2.5 py-1.5 line-clamp-2">
                        {app.last_error}
                      </p>
                    )}

                    {/* Application Stats */}
                    <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-100 text-[11px] text-slate-600">
                      <div className="flex items-center gap-1.5 min-w-0" title="Applied / Created Date">
                        <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span className="tabular-nums truncate">
                          {(app.email_status === 'Sent' && app.sent_at ? app.sent_at : app.created_at).slice(0, 10)}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 min-w-0" title="Follow-up Date">
                        <Mail className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span className="tabular-nums truncate">{app.follow_up_date || 'No F/U'}</span>
                      </div>
                      <div className="flex items-center gap-1.5 min-w-0" title={attachedResume ? attachedResume.file_name : 'No resume attached'}>
                        <FileText className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span className="truncate">{attachedResume ? 'Resume' : 'No file'}</span>
                      </div>
                    </div>
                  </div>

                  {/* Card Footer */}
                  <div className="flex items-center justify-between gap-2 pt-3 border-t border-slate-100 text-xs">
                    <span className="font-medium text-indigo-800 group-hover:underline">
                      Click to view all details
                    </span>
                    <div
                      className="flex items-center gap-1"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {app.email_status !== 'Sent' && (
                        <button
                          type="button"
                          onClick={() => setRetryTarget(app)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-indigo-900 bg-indigo-50 border border-indigo-200 rounded-md hover:bg-indigo-100"
                        >
                          {app.email_status === 'Failed' ? (
                            <>
                              <RefreshCw className="w-3 h-3" />
                              Retry
                            </>
                          ) : (
                            <>
                              <Send className="w-3 h-3" />
                              Send
                            </>
                          )}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(app)}
                        className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-md"
                        title="Delete application"
                        aria-label={`Delete ${app.company_name}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="flex gap-4 overflow-x-auto pb-4">
          {APPLICATION_STAGES.map((stage) => {
            const items = filtered.filter((a) => a.application_stage === stage);
            return (
              <div
                key={stage}
                className="min-w-[260px] w-[260px] shrink-0 bg-slate-100/80 border border-slate-200 rounded-xl p-3 space-y-2.5"
              >
                <div className="flex items-center justify-between px-1">
                  <h3 className="text-xs font-semibold text-slate-800">{stage}</h3>
                  <span className="text-xs text-slate-500 tabular-nums">{items.length}</span>
                </div>
                {items.length === 0 ? (
                  <p className="text-xs text-slate-400 px-1 py-4 text-center">Empty</p>
                ) : (
                  items.map((app) => (
                    <button
                      key={app.id}
                      type="button"
                      onClick={() => openDetails(app)}
                      className="w-full text-left bg-white border border-slate-200 rounded-lg p-3 hover:border-indigo-300 transition-colors"
                    >
                      <p className="text-sm font-semibold text-slate-900 truncate">{app.company_name}</p>
                      <p className="text-xs text-slate-600 truncate mt-0.5">{app.job_role}</p>
                      <p className="text-[11px] text-slate-500 mt-1.5 truncate">{app.recruiter_name}</p>
                      <div className="mt-2">
                        <EmailStatusBadge
                          status={app.email_status as EmailStatus}
                          errorMessage={app.last_error}
                          gmailMessageId={app.gmail_message_id}
                        />
                      </div>
                    </button>
                  ))
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Details Slide-Over Drawer */}
      {selectedApp && (
        <div className="fixed inset-0 z-40 flex justify-end bg-slate-900/40" role="dialog" aria-modal="true">
          <div className="w-full max-w-2xl bg-white h-full overflow-y-auto border-l border-slate-200 shadow-2xl flex flex-col">
            <div className="flex items-start justify-between px-6 py-4 border-b border-slate-200 sticky top-0 bg-white z-10">
              <div className="min-w-0">
                <h2 className="text-lg font-bold text-slate-900 truncate">{selectedApp.company_name}</h2>
                <div className="flex flex-wrap items-center gap-2 mt-1">
                  <span className="text-xs text-slate-600">{selectedApp.job_role}</span>
                  <span className="text-slate-300">·</span>
                  <span className="text-xs font-medium text-slate-700">{selectedApp.application_stage}</span>
                  <EmailStatusBadge
                    status={selectedApp.email_status as EmailStatus}
                    errorMessage={selectedApp.last_error}
                    gmailMessageId={selectedApp.gmail_message_id}
                    verbose
                  />
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedApp(null)}
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100"
                aria-label="Close application details"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-5 flex-1">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm border-b border-slate-100 pb-4">
                <div>
                  <p className="text-xs text-slate-500">Recruiter</p>
                  <p className="font-medium text-slate-900">
                    {selectedApp.salutation ? `${selectedApp.salutation} ` : ''}
                    {selectedApp.recruiter_name}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Email</p>
                  <p className="font-medium text-slate-900 break-all">{selectedApp.recruiter_email}</p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Location</p>
                  <p className="text-slate-800">{selectedApp.company_location || '—'}</p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Gmail Message ID</p>
                  <p className="font-mono text-xs text-slate-700 break-all">
                    {selectedApp.gmail_message_id || 'Not submitted yet'}
                  </p>
                </div>
                {selectedApp.sent_at && (
                  <div className="sm:col-span-2">
                    <p className="text-xs text-slate-500">Submitted At</p>
                    <p className="text-xs font-medium text-emerald-700 tabular-nums">
                      {selectedApp.sent_at.slice(0, 19).replace('T', ' ')} UTC
                    </p>
                  </div>
                )}
              </div>

              {selectedApp.last_error && (
                <div className="bg-red-50 border border-red-200 rounded-lg px-4 py-3 text-xs text-red-800">
                  Last error: {selectedApp.last_error}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs font-medium text-slate-700 block mb-1">Application Stage</label>
                  <select
                    value={selectedApp.application_stage}
                    onChange={(e) => handleStageChange(selectedApp, e.target.value as ApplicationStage)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {APPLICATION_STAGES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-xs font-medium text-slate-700 block mb-1">Email Status</label>
                  {selectedApp.email_status === 'Sent' && selectedApp.gmail_message_id ? (
                    <div className="px-3 py-2 text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg">
                      Confirmed sent via Gmail (locked to prevent duplicates)
                    </div>
                  ) : (
                    <select
                      value={selectedApp.email_status === 'Draft' ? 'Draft' : 'Pending'}
                      onChange={(e) => handleEmailStatusChange(selectedApp, e.target.value as 'Draft' | 'Pending')}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="Draft">Draft (Saved on website)</option>
                      <option value="Pending">Pending (Ready to send)</option>
                    </select>
                  )}
                </div>
              </div>

              {selectedApp.email_status !== 'Sent' && (
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setRetryTarget(selectedApp)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-indigo-900 rounded-lg hover:bg-indigo-800"
                  >
                    <RefreshCw className="w-4 h-4" />
                    {selectedApp.email_status === 'Failed' ? 'Retry Sending via Gmail' : 'Send via Gmail'}
                  </button>
                </div>
              )}

              <div className="space-y-2 border-t border-slate-100 pt-4">
                <label className="text-xs font-medium text-slate-700 block">Schedule Follow-up</label>
                <div className="flex items-center gap-2">
                  <input
                    type="date"
                    value={followUpInput}
                    onChange={(e) => setFollowUpInput(e.target.value)}
                    className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                  <button
                    type="button"
                    disabled={busy || !followUpInput}
                    onClick={handleScheduleFollowUp}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50"
                  >
                    <CalendarPlus className="w-3.5 h-3.5" />
                    Save Reminder
                  </button>
                </div>
              </div>

              <div className="space-y-2 border-t border-slate-100 pt-4">
                <label className="text-xs font-medium text-slate-700 block">Application Notes</label>
                <textarea
                  rows={3}
                  value={editingNotes}
                  onChange={(e) => setEditingNotes(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleSaveNotes}
                  className="px-3.5 py-1.5 text-xs font-medium text-white bg-slate-800 rounded-lg hover:bg-slate-700 disabled:opacity-50"
                >
                  Save Notes
                </button>
              </div>

              <div className="space-y-2 border-t border-slate-100 pt-4">
                <p className="text-xs font-medium text-slate-700">Email Preview</p>
                <p className="text-xs text-slate-500">Subject: {getPreviewSubject(selectedApp)}</p>
                <HtmlPreviewFrame html={getPreviewHtml(selectedApp)} mode="desktop" />
              </div>
            </div>
          </div>
        </div>
      )}

      <ConfirmActionModal
        open={Boolean(deleteTarget)}
        title="Delete application record?"
        description={`This permanently removes ${deleteTarget?.company_name ?? ''} (${deleteTarget?.job_role ?? ''}) and its associated follow-up reminders.`}
        confirmLabel="Delete Application"
        destructive
        busy={busy}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleDeleteConfirm}
      />

      {retryTarget && (
        <ConfirmSendModal
          open={Boolean(retryTarget)}
          recipientEmail={retryTarget.recruiter_email}
          recruiterName={`${retryTarget.salutation ? retryTarget.salutation + ' ' : ''}${retryTarget.recruiter_name}`}
          companyName={retryTarget.company_name}
          jobRole={retryTarget.job_role}
          subject={getPreviewSubject(retryTarget)}
          htmlBody={getPreviewHtml(retryTarget)}
          resumeFileName={resumes.find((r) => r.id === retryTarget.resume_id)?.file_name ?? null}
          sending={busy}
          isRetry={retryTarget.email_status === 'Failed'}
          onCancel={() => setRetryTarget(null)}
          onConfirm={handleConfirmRetry}
        />
      )}
    </div>
  );
}
