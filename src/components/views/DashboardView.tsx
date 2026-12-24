import { useMemo } from 'react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from 'recharts';
import { Plus, AlertCircle, CalendarClock, ArrowRight, RefreshCw } from 'lucide-react';
import type {
  EmailLog,
  FollowUpReminder,
  IntegrationStatus,
  JobApplication,
  NavSection,
} from '../../../shared/types.ts';
import { EmailStatusBadge } from '../EmailStatusBadge.tsx';

interface DashboardViewProps {
  applications: JobApplication[];
  emailLogs: EmailLog[];
  followUps: FollowUpReminder[];
  resumesCount: number;
  integrations: IntegrationStatus;
  gmailConnectedEmail: string | null;
  gmailTokenReady: boolean;
  onNavigate: (section: NavSection) => void;
  onReconnectGmail: () => void;
  onInspectApplication: (app: JobApplication) => void;
}

const CHART_COLORS = ['#1e293b', '#3730a3', '#4f46e5', '#6366f1', '#64748b', '#94a3b8'];

function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function DashboardView({
  applications,
  emailLogs,
  followUps,
  resumesCount,
  integrations,
  gmailConnectedEmail,
  gmailTokenReady,
  onNavigate,
  onReconnectGmail,
  onInspectApplication,
}: DashboardViewProps) {
  const todayStr = new Date().toISOString().slice(0, 10);
  const currentMonth = todayStr.slice(0, 7);

  const stats = useMemo(() => {
    const total = applications.length;
    const sent = applications.filter((a) => a.email_status === 'Sent').length;
    const pending = applications.filter((a) => ['Pending', 'Draft'].includes(a.email_status)).length;
    const failed = applications.filter((a) => a.email_status === 'Failed').length;
    const interviews = applications.filter((a) =>
      ['Interview Scheduled', 'Interview Completed'].includes(a.application_stage)
    ).length;
    const selected = applications.filter((a) => a.application_stage === 'Selected').length;
    const followUpsDue = followUps.filter(
      (f) => f.status !== 'Completed' && f.due_date <= todayStr
    ).length;
    const thisMonth = applications.filter((a) => a.created_at.slice(0, 7) === currentMonth).length;
    return { total, sent, pending, failed, interviews, selected, followUpsDue, thisMonth };
  }, [applications, followUps, todayStr, currentMonth]);

  const weeklyActivity = useMemo(() => {
    const days: { label: string; iso: string; applications: number; sent: number }[] = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const iso = d.toISOString().slice(0, 10);
      days.push({
        label: d.toLocaleDateString(undefined, { weekday: 'short' }),
        iso,
        applications: applications.filter((a) => a.created_at.slice(0, 10) === iso).length,
        sent: emailLogs.filter(
          (l) => l.email_status === 'Sent' && (l.sent_at || l.created_at).slice(0, 10) === iso
        ).length,
      });
    }
    return days;
  }, [applications, emailLogs]);

  const monthlyTrends = useMemo(() => {
    const map = new Map<string, number>();
    for (let i = 5; i >= 0; i--) {
      const d = new Date();
      d.setMonth(d.getMonth() - i);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      map.set(key, 0);
    }
    for (const a of applications) {
      const key = a.created_at.slice(0, 7);
      if (map.has(key)) map.set(key, (map.get(key) ?? 0) + 1);
    }
    return Array.from(map.entries()).map(([month, count]) => ({
      month: new Date(`${month}-01T00:00:00`).toLocaleDateString(undefined, {
        month: 'short',
        year: '2-digit',
      }),
      count,
    }));
  }, [applications]);

  const companyDistribution = useMemo(() => {
    const map = new Map<string, number>();
    for (const a of applications) {
      map.set(a.company_name, (map.get(a.company_name) ?? 0) + 1);
    }
    return Array.from(map.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([name, count]) => ({ name: name.length > 18 ? `${name.slice(0, 16)}…` : name, count }));
  }, [applications]);

  const roleDistribution = useMemo(() => {
    const map = new Map<string, number>();
    for (const a of applications) {
      map.set(a.job_role, (map.get(a.job_role) ?? 0) + 1);
    }
    return Array.from(map.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([name, count]) => ({ name: name.length > 18 ? `${name.slice(0, 16)}…` : name, count }));
  }, [applications]);

  const stageDistribution = useMemo(() => {
    const map = new Map<string, number>();
    for (const a of applications) {
      map.set(a.application_stage, (map.get(a.application_stage) ?? 0) + 1);
    }
    return Array.from(map.entries()).map(([name, value]) => ({ name, value }));
  }, [applications]);

  const emailStats = useMemo(
    () => [
      { status: 'Sent', count: emailLogs.filter((l) => l.email_status === 'Sent').length },
      { status: 'Pending', count: applications.filter((a) => a.email_status === 'Pending').length },
      { status: 'Failed', count: emailLogs.filter((l) => l.email_status === 'Failed').length },
      { status: 'Draft', count: applications.filter((a) => a.email_status === 'Draft').length },
    ],
    [applications, emailLogs]
  );

  const progressFunnel = useMemo(() => {
    const sent = applications.filter((a) => a.email_status === 'Sent').length;
    const responded = applications.filter((a) =>
      ['Response Received', 'Interview Scheduled', 'Interview Completed', 'Selected'].includes(
        a.application_stage
      )
    ).length;
    const interviewed = applications.filter((a) =>
      ['Interview Scheduled', 'Interview Completed', 'Selected'].includes(a.application_stage)
    ).length;
    const selected = applications.filter((a) => a.application_stage === 'Selected').length;
    return [
      { stage: 'Applied', count: applications.length },
      { stage: 'Submitted', count: sent },
      { stage: 'Responded', count: responded },
      { stage: 'Interview', count: interviewed },
      { stage: 'Selected', count: selected },
    ];
  }, [applications]);

  const failedApps = applications.filter((a) => a.email_status === 'Failed').slice(0, 4);
  const upcomingFollowUps = followUps
    .filter((f) => f.status !== 'Completed')
    .sort((a, b) => a.due_date.localeCompare(b.due_date))
    .slice(0, 5);
  const recentApps = applications.slice(0, 6);
  const recentLogs = emailLogs.slice(0, 5);

  const kpis = [
    { label: 'Total Applications', value: stats.total },
    { label: 'Emails Sent', value: stats.sent },
    { label: 'Pending Applications', value: stats.pending },
    { label: 'Failed Emails', value: stats.failed, danger: stats.failed > 0 },
    { label: 'Interviews Scheduled', value: stats.interviews },
    { label: 'Selected Applications', value: stats.selected },
    { label: 'Follow-ups Due', value: stats.followUpsDue, warn: stats.followUpsDue > 0 },
    { label: 'Saved Resumes', value: resumesCount },
  ];

  return (
    <div className="space-y-6">
      {/* Header & Connection Summary */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Dashboard</h1>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 mt-1">
            <span>
              Gmail:{' '}
              <strong className={gmailTokenReady ? 'text-emerald-700 font-medium' : 'text-amber-700 font-medium'}>
                {gmailTokenReady && gmailConnectedEmail
                  ? `Connected (${gmailConnectedEmail})`
                  : 'Reconnect required'}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Sheets:{' '}
              <strong
                className={
                  integrations.sheetsConnected ? 'text-emerald-700 font-medium' : 'text-amber-700 font-medium'
                }
              >
                {integrations.sheetsConnected ? integrations.spreadsheetTitle : 'Disconnected'}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Drive:{' '}
              <strong
                className={
                  integrations.driveConnected ? 'text-emerald-700 font-medium' : 'text-amber-700 font-medium'
                }
              >
                {integrations.driveConnected ? 'Private Folder Ready' : 'Disconnected'}
              </strong>
            </span>
            {(!integrations.sheetsConnected || !integrations.driveConnected) && (
              <>
                <span aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={() => onNavigate('integrations')}
                  className="text-indigo-700 hover:underline font-medium"
                >
                  Open Integration Centre
                </button>
              </>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          {!gmailTokenReady && (
            <button
              type="button"
              onClick={onReconnectGmail}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-lg hover:bg-amber-100 whitespace-nowrap"
            >
              <RefreshCw className="w-4 h-4" />
              Reconnect Google
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigate('new-application')}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-indigo-900 rounded-lg hover:bg-indigo-800 transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Quick Application
          </button>
        </div>
      </div>

      {/* Failed Email Alert */}
      {failedApps.length > 0 && (
        <div className="bg-red-50 border border-red-200 rounded-xl px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-semibold text-red-900">
                {failedApps.length} application email{failedApps.length > 1 ? 's' : ''} failed to submit
              </p>
              <p className="text-xs text-red-700 mt-0.5">
                Records are preserved safely. Review and retry without creating duplicates.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('tracker')}
            className="text-sm font-medium text-red-800 hover:underline whitespace-nowrap shrink-0"
          >
            Review Failed Emails
          </button>
        </div>
      )}

      {/* 8 KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {kpis.map((kpi) => (
          <div
            key={kpi.label}
            className="bg-white border border-slate-200 rounded-xl px-5 py-4"
          >
            <p className="text-xs font-medium text-slate-500">{kpi.label}</p>
            <p
              className={`text-2xl font-bold tabular-nums mt-1.5 ${
                kpi.danger
                  ? 'text-red-700'
                  : kpi.warn
                  ? 'text-amber-700'
                  : 'text-slate-900'
              }`}
            >
              {kpi.value}
            </p>
          </div>
        ))}
      </div>

      {/* Empty Onboarding Callout when 0 records */}
      {applications.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-4">
          <h2 className="text-lg font-semibold text-slate-900">No job applications recorded yet</h2>
          <p className="text-sm text-slate-600 max-w-lg mx-auto leading-relaxed">
            Every statistic, chart, and report in HRVerse is computed strictly from your real saved
            records. Start by submitting an application or extracting details from a job description
            or recruitment poster.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => onNavigate('new-application')}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-indigo-900 rounded-lg hover:bg-indigo-800"
            >
              <Plus className="w-4 h-4" />
              Create First Application
            </button>
            <button
              type="button"
              onClick={() => onNavigate('jd-extractor')}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
            >
              Open JD Extractor
            </button>
            <button
              type="button"
              onClick={() => onNavigate('ocr-reader')}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
            >
              Open OCR Poster Reader
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* Charts Row 1 */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="mb-4">
                <h2 className="text-sm font-semibold text-slate-900">Weekly Application Activity</h2>
                <p className="text-xs text-slate-500">Applications created vs. emails submitted (last 7 days)</p>
              </div>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={weeklyActivity}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="label" tick={{ fontSize: 12, fill: '#64748b' }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#64748b' }} />
                    <Tooltip />
                    <Area
                      type="monotone"
                      dataKey="applications"
                      name="Applications"
                      stroke="#1e293b"
                      fill="#e2e8f0"
                      strokeWidth={2}
                    />
                    <Area
                      type="monotone"
                      dataKey="sent"
                      name="Emails Sent"
                      stroke="#3730a3"
                      fill="#c7d2fe"
                      strokeWidth={2}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="mb-4">
                <h2 className="text-sm font-semibold text-slate-900">Monthly Application Trends</h2>
                <p className="text-xs text-slate-500">Volume recorded over the last 6 months</p>
              </div>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={monthlyTrends}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="month" tick={{ fontSize: 12, fill: '#64748b' }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#64748b' }} />
                    <Tooltip />
                    <Bar dataKey="count" name="Applications" fill="#3730a3" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* Charts Row 2 */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <h2 className="text-sm font-semibold text-slate-900">Email Sending Statistics</h2>
              <p className="text-xs text-slate-500 mb-4">Submission statuses across records</p>
              <div className="h-48">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={emailStats}>
                    <XAxis dataKey="status" tick={{ fontSize: 12, fill: '#64748b' }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#64748b' }} />
                    <Tooltip />
                    <Bar dataKey="count" name="Count" fill="#1e293b" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <h2 className="text-sm font-semibold text-slate-900">Application Stage Distribution</h2>
              <p className="text-xs text-slate-500 mb-4">Breakdown of active and closed stages</p>
              <div className="h-48">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={stageDistribution}
                      dataKey="value"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      innerRadius={38}
                      outerRadius={68}
                    >
                      {stageDistribution.map((entry, idx) => (
                        <Cell key={entry.name} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <h2 className="text-sm font-semibold text-slate-900">Interview &amp; Selection Progress</h2>
              <p className="text-xs text-slate-500 mb-4">Conversion across key milestones</p>
              <div className="h-48">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={progressFunnel} layout="vertical">
                    <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} />
                    <YAxis type="category" dataKey="stage" width={72} tick={{ fontSize: 11, fill: '#334155' }} />
                    <Tooltip />
                    <Bar dataKey="count" name="Applications" fill="#4f46e5" radius={[0, 4, 4, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* Charts Row 3 */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <h2 className="text-sm font-semibold text-slate-900">Company-wise Applications</h2>
              <p className="text-xs text-slate-500 mb-4">Top organizations targeted</p>
              <div className="h-48">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={companyDistribution} layout="vertical">
                    <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} />
                    <YAxis type="category" dataKey="name" width={120} tick={{ fontSize: 11, fill: '#334155' }} />
                    <Tooltip />
                    <Bar dataKey="count" name="Applications" fill="#1e293b" radius={[0, 4, 4, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <h2 className="text-sm font-semibold text-slate-900">Job-role Distribution</h2>
              <p className="text-xs text-slate-500 mb-4">Most applied positions</p>
              <div className="h-48">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={roleDistribution} layout="vertical">
                    <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} />
                    <YAxis type="category" dataKey="name" width={120} tick={{ fontSize: 11, fill: '#334155' }} />
                    <Tooltip />
                    <Bar dataKey="count" name="Applications" fill="#3730a3" radius={[0, 4, 4, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        </>
      )}

      {/* Lower Lists */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
            <h2 className="text-sm font-semibold text-slate-900">Recent Applications</h2>
            <button
              type="button"
              onClick={() => onNavigate('tracker')}
              className="inline-flex items-center gap-1 text-xs font-medium text-indigo-700 hover:underline whitespace-nowrap"
            >
              View All
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
          {recentApps.length === 0 ? (
            <p className="px-5 py-8 text-sm text-slate-500 text-center">No recent applications.</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {recentApps.map((app) => (
                <button
                  key={app.id}
                  type="button"
                  onClick={() => onInspectApplication(app)}
                  className="w-full px-5 py-3 flex items-center justify-between gap-4 hover:bg-slate-50 text-left transition-colors"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-900 truncate">
                      {app.company_name} · {app.job_role}
                    </p>
                    <p className="text-xs text-slate-500 truncate mt-0.5">
                      {app.recruiter_name} · {app.recruiter_email} · {formatShortDate(app.created_at)}
                    </p>
                  </div>
                  <div className="text-right shrink-0 space-y-1">
                    <p className="text-xs font-medium text-slate-700">{app.application_stage}</p>
                    <EmailStatusBadge
                      status={app.email_status}
                      errorMessage={app.last_error}
                      gmailMessageId={app.gmail_message_id}
                    />
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
              <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <CalendarClock className="w-4 h-4 text-slate-500" />
                Upcoming Follow-ups
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('follow-ups')}
                className="text-xs font-medium text-indigo-700 hover:underline whitespace-nowrap"
              >
                Manage
              </button>
            </div>
            {upcomingFollowUps.length === 0 ? (
              <p className="px-5 py-6 text-xs text-slate-500 text-center">No follow-ups scheduled.</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {upcomingFollowUps.map((f) => (
                  <div key={f.id} className="px-5 py-3">
                    <p className="text-sm font-medium text-slate-900 truncate">{f.company_name}</p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {f.job_role} ·{' '}
                      <span className={f.due_date < todayStr ? 'text-red-700 font-medium' : 'text-slate-700'}>
                        Due {formatShortDate(f.due_date)}
                      </span>
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
              <h2 className="text-sm font-semibold text-slate-900">Recent Email Activity</h2>
              <button
                type="button"
                onClick={() => onNavigate('automation')}
                className="text-xs font-medium text-indigo-700 hover:underline whitespace-nowrap"
              >
                Logs
              </button>
            </div>
            {recentLogs.length === 0 ? (
              <p className="px-5 py-6 text-xs text-slate-500 text-center">No email logs yet.</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {recentLogs.map((l) => (
                  <div key={l.id} className="px-5 py-3 space-y-1">
                    <p className="text-xs font-medium text-slate-900 truncate">{l.recipient_email}</p>
                    <div className="flex items-center justify-between gap-2">
                      <EmailStatusBadge
                        status={l.email_status}
                        errorMessage={l.error_message}
                        gmailMessageId={l.gmail_message_id}
                      />
                      <span className="text-[11px] text-slate-400 tabular-nums">
                        {formatShortDate(l.sent_at || l.created_at)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
