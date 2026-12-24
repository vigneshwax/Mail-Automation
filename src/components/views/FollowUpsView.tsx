import { useMemo, useState } from 'react';
import { CalendarPlus, CheckCircle2, Trash2, Copy } from 'lucide-react';
import type { CandidateProfile, FollowUpReminder, JobApplication } from '../../../shared/types.ts';
import { apiRequest } from '../../lib/api.ts';
import { ConfirmActionModal } from '../ConfirmActionModal.tsx';

interface FollowUpsViewProps {
  followUps: FollowUpReminder[];
  applications: JobApplication[];
  profile: CandidateProfile;
  onRefresh: () => Promise<void>;
  onToast: (type: 'success' | 'error', text: string) => void;
}

export function FollowUpsView({
  followUps,
  applications,
  profile,
  onRefresh,
  onToast,
}: FollowUpsViewProps) {
  const todayStr = new Date().toISOString().slice(0, 10);
  const [filter, setFilter] = useState<'all' | 'overdue' | 'upcoming' | 'completed'>('all');
  const [appId, setAppId] = useState(applications[0]?.id ?? '');
  const [dueDate, setDueDate] = useState(() =>
    new Date(Date.now() + (profile.default_follow_up_days || 5) * 86400_000).toISOString().slice(0, 10)
  );
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<FollowUpReminder | null>(null);
  const [draftTarget, setDraftTarget] = useState<FollowUpReminder | null>(null);

  const filtered = useMemo(() => {
    return followUps.filter((f) => {
      if (filter === 'completed') return f.status === 'Completed';
      if (filter === 'overdue') return f.status !== 'Completed' && f.due_date < todayStr;
      if (filter === 'upcoming') return f.status !== 'Completed' && f.due_date >= todayStr;
      return true;
    });
  }, [followUps, filter, todayStr]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!appId || !dueDate) {
      onToast('error', 'Select an application and a follow-up date.');
      return;
    }
    setBusy(true);
    try {
      await apiRequest('/api/follow-ups', {
        method: 'POST',
        body: JSON.stringify({ application_id: appId, due_date: dueDate, notes }),
      });
      setNotes('');
      await onRefresh();
      onToast('success', `Follow-up reminder scheduled for ${dueDate}.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to create reminder.');
    } finally {
      setBusy(false);
    }
  };

  const handleComplete = async (item: FollowUpReminder) => {
    setBusy(true);
    try {
      await apiRequest(`/api/follow-ups/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'Completed' }),
      });
      await onRefresh();
      onToast('success', 'Reminder marked as completed.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to update reminder.');
    } finally {
      setBusy(false);
    }
  };

  const handleReschedule = async (item: FollowUpReminder, newDate: string) => {
    if (!newDate) return;
    try {
      await apiRequest(`/api/follow-ups/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ due_date: newDate, status: 'Rescheduled' }),
      });
      await onRefresh();
      onToast('success', `Rescheduled to ${newDate}.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to reschedule.');
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      await apiRequest(`/api/follow-ups/${deleteTarget.id}`, { method: 'DELETE' });
      setDeleteTarget(null);
      await onRefresh();
      onToast('success', 'Follow-up reminder deleted.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to delete reminder.');
    } finally {
      setBusy(false);
    }
  };

  const followUpDraftText = draftTarget
    ? `Subject: Following up — ${draftTarget.job_role} Application at ${draftTarget.company_name}\n\nDear Hiring Team,\n\nI hope you are doing well. I wanted to follow up briefly on my application for the ${draftTarget.job_role} position at ${draftTarget.company_name}. I remain very interested in the opportunity and would be glad to share any additional details or schedule a conversation.\n\nWarm regards,\n${profile.candidate_name || ''}\n${profile.phone || ''}\n${profile.email || ''}`
    : '';

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Follow-up Reminders</h1>
        <p className="text-xs text-slate-500 mt-1">
          Follow-up emails are never sent automatically — review drafts and send only when you choose.
        </p>
      </div>

      {/* Add Reminder Form */}
      <form
        onSubmit={handleCreate}
        className="bg-white border border-slate-200 rounded-xl p-5 grid grid-cols-1 md:grid-cols-12 gap-3 items-end"
      >
        <div className="md:col-span-4">
          <label className="block text-xs font-medium text-slate-700 mb-1">Associated Application</label>
          <select
            value={appId}
            onChange={(e) => setAppId(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            {applications.length === 0 && <option value="">No applications available</option>}
            {applications.map((a) => (
              <option key={a.id} value={a.id}>
                {a.company_name} — {a.job_role}
              </option>
            ))}
          </select>
        </div>
        <div className="md:col-span-3">
          <label className="block text-xs font-medium text-slate-700 mb-1">Follow-up Date</label>
          <input
            type="date"
            value={dueDate}
            onChange={(e) => setDueDate(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
          />
        </div>
        <div className="md:col-span-3">
          <label className="block text-xs font-medium text-slate-700 mb-1">Reminder Notes</label>
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Check interview shortlist..."
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
          />
        </div>
        <div className="md:col-span-2">
          <button
            type="submit"
            disabled={busy || applications.length === 0}
            className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-indigo-900 rounded-lg hover:bg-indigo-800 disabled:opacity-50"
          >
            <CalendarPlus className="w-4 h-4" />
            Add
          </button>
        </div>
      </form>

      {/* Filter Tabs */}
      <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
        {(
          [
            { id: 'all', label: 'All' },
            { id: 'overdue', label: 'Overdue' },
            { id: 'upcoming', label: 'Upcoming' },
            { id: 'completed', label: 'Completed' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setFilter(tab.id)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
              filter === tab.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Reminders List */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {filtered.length === 0 ? (
          <p className="p-10 text-center text-sm text-slate-500">No reminders in this view.</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {filtered.map((item) => {
              const isOverdue = item.status !== 'Completed' && item.due_date < todayStr;
              return (
                <div
                  key={item.id}
                  className="px-5 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900">
                      {item.company_name} · {item.job_role}
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                      {item.recruiter_email} ·{' '}
                      <span className={isOverdue ? 'text-red-700 font-medium' : 'text-slate-700'}>
                        {isOverdue ? 'Overdue: ' : 'Due: '}
                        {item.due_date}
                      </span>{' '}
                      · {item.status}
                    </p>
                    {item.notes && <p className="text-xs text-slate-600 mt-1">{item.notes}</p>}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {item.status !== 'Completed' && (
                      <>
                        <input
                          type="date"
                          value={item.due_date}
                          onChange={(e) => handleReschedule(item, e.target.value)}
                          className="text-xs px-2 py-1.5 border border-slate-300 rounded-md"
                          aria-label="Reschedule date"
                        />
                        <button
                          type="button"
                          onClick={() => setDraftTarget(item)}
                          className="px-3 py-1.5 text-xs font-medium text-indigo-800 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100"
                        >
                          Prepare Draft
                        </button>
                        <button
                          type="button"
                          onClick={() => handleComplete(item)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Complete
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(item)}
                      className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-lg"
                      title="Delete reminder"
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

      {/* Follow-up Draft Preview Modal */}
      {draftTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="dialog">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg p-6 space-y-4 shadow-xl">
            <h2 className="text-base font-semibold text-slate-900">
              Follow-up Email Draft — {draftTarget.company_name}
            </h2>
            <textarea
              readOnly
              rows={9}
              value={followUpDraftText}
              className="w-full p-3 text-xs font-mono border border-slate-300 rounded-lg bg-slate-50"
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(followUpDraftText);
                  onToast('success', 'Follow-up draft copied to clipboard.');
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                <Copy className="w-3.5 h-3.5" />
                Copy Text
              </button>
              <button
                type="button"
                onClick={() => setDraftTarget(null)}
                className="px-4 py-2 text-xs font-medium text-white bg-indigo-900 rounded-lg hover:bg-indigo-800"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmActionModal
        open={Boolean(deleteTarget)}
        title="Delete follow-up reminder?"
        description={`Remove the follow-up reminder for ${deleteTarget?.company_name ?? ''}?`}
        confirmLabel="Delete Reminder"
        destructive
        busy={busy}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
      />
    </div>
  );
}
