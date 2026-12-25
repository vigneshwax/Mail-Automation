import { useMemo, useState } from 'react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from 'recharts';
import { Download } from 'lucide-react';
import type { EmailLog, FollowUpReminder, JobApplication } from '../../../shared/types.ts';
import {
  exportApplicationsCsv,
  exportApplicationsExcelXml,
  exportApplicationsPdf,
} from '../../lib/exports.ts';

interface ReportsViewProps {
  applications: JobApplication[];
  emailLogs?: EmailLog[];
  followUps: FollowUpReminder[];
  onToast: (type: 'success' | 'error', text: string) => void;
}

type RangeKey = '7d' | '30d' | '90d' | 'year' | 'custom';

export function ReportsView({ applications, emailLogs = [], followUps, onToast }: ReportsViewProps) {
  const [range, setRange] = useState<RangeKey>('30d');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');

  const filtered = useMemo(() => {
    const now = Date.now();
    return applications.filter((a) => {
      const ts = new Date(a.created_at).getTime();
      if (range === '7d') return now - ts <= 7 * 86400_000;
      if (range === '30d') return now - ts <= 30 * 86400_000;
      if (range === '90d') return now - ts <= 90 * 86400_000;
      if (range === 'year') return a.created_at.slice(0, 4) === String(new Date().getFullYear());
      if (range === 'custom') {
        const day = a.created_at.slice(0, 10);
        if (customFrom && day < customFrom) return false;
        if (customTo && day > customTo) return false;
        return true;
      }
      return true;
    });
  }, [applications, range, customFrom, customTo]);

  const metrics = useMemo(() => {
    const total = filtered.length;
    const sent = filtered.filter((a) => a.email_status === 'Sent').length;
    const interviews = filtered.filter((a) =>
      ['Interview Scheduled', 'Interview Completed', 'Selected'].includes(a.application_stage)
    ).length;
    const selected = filtered.filter((a) => a.application_stage === 'Selected').length;
    const rejected = filtered.filter((a) => a.application_stage === 'Rejected').length;
    const completedFollowUps = followUps.filter((f) => f.status === 'Completed').length;

    const pct = (num: number, den: number) => (den > 0 ? `${((num / den) * 100).toFixed(1)}%` : '0%');
    return {
      total,
      sent,
      emailRate: pct(sent, total),
      interviewRate: pct(interviews, sent || total),
      selectionRate: pct(selected, interviews || sent || total),
      rejected,
      followUpCompletion: pct(completedFollowUps, followUps.length),
    };
  }, [filtered, followUps]);

  const byCompany = useMemo(() => {
    const map = new Map<string, number>();
    for (const a of filtered) map.set(a.company_name, (map.get(a.company_name) ?? 0) + 1);
    return Array.from(map.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([name, count]) => ({ name: name.length > 20 ? `${name.slice(0, 18)}…` : name, count }));
  }, [filtered]);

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
    const monthsBack = range === 'year' ? 11 : 5;
    const map = new Map<string, number>();
    for (let i = monthsBack; i >= 0; i--) {
      const d = new Date();
      d.setDate(1);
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
  }, [applications, range]);

  const byRole = useMemo(() => {
    const map = new Map<string, number>();
    for (const a of filtered) map.set(a.job_role, (map.get(a.job_role) ?? 0) + 1);
    return Array.from(map.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([name, count]) => ({ name: name.length > 20 ? `${name.slice(0, 18)}…` : name, count }));
  }, [filtered]);

  const handleExport = (type: 'csv' | 'excel' | 'pdf') => {
    if (filtered.length === 0) {
      onToast('error', 'No application records in the selected date range to export.');
      return;
    }
    if (type === 'csv') exportApplicationsCsv(filtered);
    else if (type === 'excel') exportApplicationsExcelXml(filtered);
    else exportApplicationsPdf(filtered);
    onToast('success', `Exported ${filtered.length} records as ${type.toUpperCase()}.`);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Reports &amp; Analytics</h1>
          <p className="text-xs text-slate-500 mt-1">
            Generated strictly from live saved records with downloadable CSV, Excel, and PDF reports.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => handleExport('csv')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => handleExport('excel')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
          >
            <Download className="w-3.5 h-3.5" />
            Export Excel
          </button>
          <button
            type="button"
            onClick={() => handleExport('pdf')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-indigo-900 rounded-lg hover:bg-indigo-800"
          >
            <Download className="w-3.5 h-3.5" />
            Export PDF Report
          </button>
        </div>
      </div>

      {/* Date Filters */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
          {(
            [
              { id: '7d', label: 'Last 7 days' },
              { id: '30d', label: 'Last 30 days' },
              { id: '90d', label: 'Last 90 days' },
              { id: 'year', label: 'This year' },
              { id: 'custom', label: 'Custom range' },
            ] as const
          ).map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => setRange(r.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                range === r.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {r.label}
            </button>
          ))}
        </div>
        {range === 'custom' && (
          <div className="flex items-center gap-2 text-xs">
            <input
              type="date"
              value={customFrom}
              onChange={(e) => setCustomFrom(e.target.value)}
              className="px-2.5 py-1.5 border border-slate-300 rounded-md"
            />
            <span className="text-slate-400">to</span>
            <input
              type="date"
              value={customTo}
              onChange={(e) => setCustomTo(e.target.value)}
              className="px-2.5 py-1.5 border border-slate-300 rounded-md"
            />
          </div>
        )}
      </div>

      {/* Summary Metrics */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-4">
        {[
          { label: 'Total Applications', value: metrics.total },
          { label: 'Emails Submitted', value: metrics.emailRate },
          { label: 'Interview Conversion', value: metrics.interviewRate },
          { label: 'Selection Conversion', value: metrics.selectionRate },
          { label: 'Rejections', value: metrics.rejected },
          { label: 'Follow-ups Completed', value: metrics.followUpCompletion },
        ].map((m) => (
          <div key={m.label} className="bg-white border border-slate-200 rounded-xl px-4 py-4">
            <p className="text-xs text-slate-500">{m.label}</p>
            <p className="text-xl font-bold text-slate-900 tabular-nums mt-1">{m.value}</p>
          </div>
        ))}
      </div>

      {/* Trend Charts */}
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
            <p className="text-xs text-slate-500">
              Volume recorded over the last {range === 'year' ? '12' : '6'} months
            </p>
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

      {/* Distribution Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <h2 className="text-sm font-semibold text-slate-900 mb-3">Applications by Company</h2>
          {byCompany.length === 0 ? (
            <p className="py-12 text-center text-xs text-slate-500">No data in selected range.</p>
          ) : (
            <div className="h-60">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={byCompany} layout="vertical">
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} />
                  <YAxis type="category" dataKey="name" width={130} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Bar dataKey="count" name="Applications" fill="#1e293b" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <h2 className="text-sm font-semibold text-slate-900 mb-3">Applications by Job Role</h2>
          {byRole.length === 0 ? (
            <p className="py-12 text-center text-xs text-slate-500">No data in selected range.</p>
          ) : (
            <div className="h-60">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={byRole} layout="vertical">
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} />
                  <YAxis type="category" dataKey="name" width={130} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Bar dataKey="count" name="Applications" fill="#3730a3" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
