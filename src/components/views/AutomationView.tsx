import { useMemo, useState } from 'react';
import { ArrowRight, CheckCircle2, XCircle, Search, RefreshCw } from 'lucide-react';
import type {
  EmailLog,
  JobApplication,
  WorkflowExecutionLog,
  WorkflowSetting,
} from '../../../shared/types.ts';
import { apiRequest } from '../../lib/api.ts';
import { EmailStatusBadge } from '../EmailStatusBadge.tsx';

interface AutomationViewProps {
  workflowSettings: WorkflowSetting[];
  workflowLogs: WorkflowExecutionLog[];
  emailLogs: EmailLog[];
  applications: JobApplication[];
  onRefresh: () => Promise<void>;
  onToast: (type: 'success' | 'error', text: string) => void;
  onOpenTracker: () => void;
  embedded?: boolean;
}

export function AutomationView({
  workflowSettings,
  workflowLogs,
  emailLogs,
  applications,
  onRefresh,
  onToast,
  onOpenTracker,
  embedded = false,
}: AutomationViewProps) {
  const [tab, setTab] = useState<'workflow' | 'email-logs' | 'history'>('workflow');
  const [logSearch, setLogSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'Sent' | 'Failed' | 'Pending'>('ALL');
  const [savingId, setSavingId] = useState<string | null>(null);

  const filteredEmailLogs = useMemo(() => {
    const q = logSearch.trim().toLowerCase();
    return emailLogs.filter((l) => {
      if (statusFilter !== 'ALL' && l.email_status !== statusFilter) return false;
      if (!q) return true;
      return `${l.recipient_email} ${l.company_name} ${l.job_role} ${l.subject} ${l.gmail_message_id ?? ''}`
        .toLowerCase()
        .includes(q);
    });
  }, [emailLogs, logSearch, statusFilter]);

  const handleToggleSetting = async (
    wf: WorkflowSetting,
    patch: Partial<Pick<WorkflowSetting, 'is_enabled' | 'require_confirmation' | 'auto_follow_up_days' | 'max_retry_attempts'>>
  ) => {
    setSavingId(wf.id);
    try {
      await apiRequest(`/api/workflows/${wf.id}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      await onRefresh();
      onToast('success', `Updated "${wf.name}".`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to update workflow.');
    } finally {
      setSavingId(null);
    }
  };

  const failedCount = applications.filter((a) => a.email_status === 'Failed').length;

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          {embedded ? (
            <h2 className="text-base font-semibold text-slate-900">
              Email Automation &amp; Logs
            </h2>
          ) : (
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              Email Automation &amp; Logs
            </h1>
          )}
          <p className="text-xs text-slate-500 mt-1">
            Built-in deterministic application pipeline — no Zapier or Make.com required.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start sm:self-auto">
          {(
            [
              { id: 'workflow', label: 'Workflow Builder' },
              { id: 'email-logs', label: 'Email Logs' },
              { id: 'history', label: 'Execution History' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                tab === item.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {tab === 'workflow' && (
        <div className="space-y-5">
          {workflowSettings.map((wf) => (
            <div key={wf.id} className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
              <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
                <div className="max-w-2xl">
                  <h2 className="text-base font-semibold text-slate-900">{wf.name}</h2>
                  <p className="text-xs text-slate-600 mt-1 leading-relaxed">{wf.description}</p>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={wf.is_enabled}
                      disabled={savingId === wf.id}
                      onChange={(e) => handleToggleSetting(wf, { is_enabled: e.target.checked })}
                      className="rounded border-slate-300 text-indigo-800 focus:ring-indigo-700"
                    />
                    {wf.is_enabled ? 'Enabled' : 'Disabled'}
                  </label>
                </div>
              </div>

              {/* Connected Visual Steps */}
              <div className="flex flex-wrap items-center gap-2 bg-slate-50 border border-slate-200 rounded-lg p-4">
                {wf.step_order.map((step, idx) => (
                  <div key={step} className="flex items-center gap-2">
                    <div
                      className={`px-3 py-2 rounded-lg border text-xs font-medium ${
                        wf.is_enabled
                          ? 'bg-white border-slate-300 text-slate-900'
                          : 'bg-slate-100 border-slate-200 text-slate-400'
                      }`}
                    >
                      <span className="text-slate-400 tabular-nums mr-1.5">{idx + 1}.</span>
                      {step}
                    </div>
                    {idx < wf.step_order.length - 1 && (
                      <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    )}
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-slate-100 text-xs">
                <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={wf.require_confirmation}
                    disabled={savingId === wf.id}
                    onChange={(e) =>
                      handleToggleSetting(wf, { require_confirmation: e.target.checked })
                    }
                    className="rounded border-slate-300 text-indigo-800"
                  />
                  Always require confirmation modal
                </label>

                <div className="flex items-center gap-2">
                  <span className="text-slate-600">Follow-up after (days):</span>
                  <input
                    type="number"
                    min={1}
                    max={90}
                    value={wf.auto_follow_up_days}
                    onChange={(e) =>
                      handleToggleSetting(wf, {
                        auto_follow_up_days: Math.max(1, Math.min(90, Number(e.target.value) || 5)),
                      })
                    }
                    className="w-16 px-2 py-1 border border-slate-300 rounded-md tabular-nums"
                  />
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-slate-600">Max retry attempts:</span>
                  <input
                    type="number"
                    min={1}
                    max={10}
                    value={wf.max_retry_attempts}
                    onChange={(e) =>
                      handleToggleSetting(wf, {
                        max_retry_attempts: Math.max(1, Math.min(10, Number(e.target.value) || 3)),
                      })
                    }
                    className="w-16 px-2 py-1 border border-slate-300 rounded-md tabular-nums"
                  />
                </div>
              </div>
            </div>
          ))}

          {failedCount > 0 && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl px-5 py-4 flex items-center justify-between gap-4">
              <p className="text-xs text-amber-900">
                There are <strong>{failedCount}</strong> failed application emails waiting for safe retry.
              </p>
              <button
                type="button"
                onClick={onOpenTracker}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-900 underline whitespace-nowrap"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Open Application Tracker
              </button>
            </div>
          )}
        </div>
      )}

      {tab === 'email-logs' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={logSearch}
                onChange={(e) => setLogSearch(e.target.value)}
                placeholder="Search recipient, company, role, subject, or Gmail Message ID..."
                className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="ALL">All Statuses</option>
              <option value="Sent">Submitted to Gmail</option>
              <option value="Failed">Failed</option>
              <option value="Pending">Pending</option>
            </select>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <tr>
                    <th className="px-4 py-3">Recipient</th>
                    <th className="px-4 py-3">Company / Role</th>
                    <th className="px-4 py-3">Subject</th>
                    <th className="px-4 py-3">Gmail Message ID</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredEmailLogs.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-10 text-center text-sm text-slate-500">
                        No email logs recorded yet.
                      </td>
                    </tr>
                  ) : (
                    filteredEmailLogs.map((log) => (
                      <tr key={log.id} className="hover:bg-slate-50">
                        <td className="px-4 py-3 text-slate-900 whitespace-nowrap">{log.recipient_email}</td>
                        <td className="px-4 py-3 text-slate-700 whitespace-nowrap">
                          {log.company_name} · {log.job_role}
                        </td>
                        <td className="px-4 py-3 text-slate-600 max-w-[260px] truncate">{log.subject}</td>
                        <td className="px-4 py-3 font-mono text-xs text-slate-600 whitespace-nowrap">
                          {log.gmail_message_id || '—'}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <EmailStatusBadge
                            status={log.email_status}
                            errorMessage={log.error_message}
                            gmailMessageId={log.gmail_message_id}
                            verbose
                          />
                          {log.error_message && (
                            <p className="text-[11px] text-red-600 max-w-[220px] truncate mt-1" title={log.error_message}>
                              {log.error_message}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-500 tabular-nums whitespace-nowrap">
                          {(log.sent_at || log.created_at).slice(0, 16).replace('T', ' ')}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
          <p className="text-xs text-slate-500">
            Note: &ldquo;Submitted to Gmail&rdquo; confirms the Gmail API accepted the message and returned a message ID. It does not guarantee inbox placement or open tracking.
          </p>
        </div>
      )}

      {tab === 'history' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {workflowLogs.length === 0 ? (
            <p className="p-10 text-center text-sm text-slate-500">No workflow executions recorded yet.</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {workflowLogs.map((entry) => (
                <div key={entry.id} className="px-5 py-3.5 flex items-start justify-between gap-4">
                  <div className="flex items-start gap-2.5 min-w-0">
                    {entry.status === 'Success' ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    ) : (
                      <XCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                    )}
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900">{entry.step_name}</p>
                      <p className="text-xs text-slate-600 mt-0.5 break-words">{entry.message}</p>
                    </div>
                  </div>
                  <span className="text-xs text-slate-500 tabular-nums whitespace-nowrap shrink-0">
                    {entry.created_at.slice(0, 16).replace('T', ' ')}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
