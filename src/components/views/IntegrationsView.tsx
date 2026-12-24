import { useState } from 'react';
import { RefreshCw, Mail, Database, HardDrive, LogOut, ExternalLink } from 'lucide-react';
import type { IntegrationStatus } from '../../../shared/types.ts';
import { apiRequest } from '../../lib/api.ts';
import { ConfirmActionModal } from '../ConfirmActionModal.tsx';

interface IntegrationsViewProps {
  integrations: IntegrationStatus;
  gmailConnectedEmail: string | null;
  gmailTokenReady: boolean;
  onRefreshStatus: () => Promise<void>;
  onReconnectGmail: () => void;
  onDisconnectGmail: () => void;
  onToast: (type: 'success' | 'error', text: string) => void;
  embedded?: boolean;
}

export function IntegrationsView({
  integrations,
  gmailConnectedEmail,
  gmailTokenReady,
  onRefreshStatus,
  onReconnectGmail,
  onDisconnectGmail,
  onToast,
  embedded = false,
}: IntegrationsViewProps) {
  const [testing, setTesting] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);

  const handleTestGoogle = async () => {
    setTesting(true);
    try {
      await apiRequest<IntegrationStatus>('/api/integrations/status');
      await onRefreshStatus();
      onToast('success', 'Google Sheets, Drive, and Gmail statuses refreshed.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Status check failed.');
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        {embedded ? (
          <h2 className="text-base font-semibold text-slate-900">Integration Centre</h2>
        ) : (
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Integration Centre</h1>
        )}
        <p className="text-xs text-slate-500 mt-1">
          Live connection status for Gmail API, Google Sheets database, and private Google Drive resume storage. OAuth tokens remain strictly in browser memory.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Gmail */}
        <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between space-y-5">
          <div className="space-y-3">
            <div className="flex items-center gap-2.5">
              <Mail className="w-5 h-5 text-indigo-800" />
              <h2 className="text-base font-semibold text-slate-900">Gmail API</h2>
            </div>
            <div className="text-xs space-y-1.5 text-slate-600">
              <p>
                Status:{' '}
                <strong className={gmailTokenReady ? 'text-emerald-700' : 'text-amber-700'}>
                  {gmailTokenReady ? 'Connected (Drafts & Send)' : 'Reconnect Needed'}
                </strong>
              </p>
              <p>Account: {gmailConnectedEmail || 'Not connected'}</p>
              <p>Scope: gmail.compose (drafts &amp; sending, least privilege)</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={onReconnectGmail}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-indigo-900 rounded-lg hover:bg-indigo-800"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              {gmailTokenReady ? 'Reconnect Google' : 'Connect Google'}
            </button>
            <button
              type="button"
              onClick={() => setConfirmDisconnect(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
            >
              <LogOut className="w-3.5 h-3.5" />
              Disconnect
            </button>
          </div>
        </div>

        {/* Google Sheets Database */}
        <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between space-y-5">
          <div className="space-y-3">
            <div className="flex items-center gap-2.5">
              <Database className="w-5 h-5 text-indigo-800" />
              <h2 className="text-base font-semibold text-slate-900">Google Sheets Database</h2>
            </div>
            <div className="text-xs space-y-1.5 text-slate-600">
              <p>
                Status:{' '}
                <strong className={integrations.sheetsConnected ? 'text-emerald-700' : 'text-amber-700'}>
                  {integrations.sheetsConnected ? 'Connected' : 'Disconnected'}
                </strong>
              </p>
              <p>Spreadsheet: {integrations.spreadsheetTitle}</p>
              <p>Worksheets: 9 structured tabs (Users, Applications, Tracking, Resumes, Follow-ups, Templates, Logs, Notifications, Settings)</p>
              {integrations.spreadsheetId && (
                <p className="font-mono text-[11px] text-slate-500 break-all">
                  ID: {integrations.spreadsheetId}
                </p>
              )}
              <p>Last Checked: {integrations.lastCheckedAt.slice(0, 19).replace('T', ' ')}</p>
              {integrations.sheetsError && (
                <p className="text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2.5 mt-2 leading-relaxed">
                  {integrations.sheetsError}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              disabled={testing}
              onClick={handleTestGoogle}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${testing ? 'animate-spin' : ''}`} />
              {testing ? 'Checking...' : 'Test Connection'}
            </button>
            {integrations.spreadsheetId && (
              <a
                href={`https://docs.google.com/spreadsheets/d/${encodeURIComponent(integrations.spreadsheetId)}/edit`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium text-indigo-800 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100"
              >
                Open Sheet
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
          </div>
        </div>

        {/* Google Drive Storage */}
        <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between space-y-5">
          <div className="space-y-3">
            <div className="flex items-center gap-2.5">
              <HardDrive className="w-5 h-5 text-indigo-800" />
              <h2 className="text-base font-semibold text-slate-900">Google Drive Storage</h2>
            </div>
            <div className="text-xs space-y-1.5 text-slate-600">
              <p>
                Status:{' '}
                <strong className={integrations.driveConnected ? 'text-emerald-700' : 'text-amber-700'}>
                  {integrations.driveConnected ? 'Connected (Private)' : 'Disconnected'}
                </strong>
              </p>
              <p>Folder Path: HRVerse / Resumes / &lt;user_id&gt;</p>
              <p>Accepted Files: PDF &amp; DOCX (max 10 MB, signature verified)</p>
              {integrations.driveFolderId && (
                <p className="font-mono text-[11px] text-slate-500 break-all">
                  Folder ID: {integrations.driveFolderId}
                </p>
              )}
              {integrations.driveError && (
                <p className="text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2.5 mt-2 leading-relaxed">
                  {integrations.driveError}
                </p>
              )}
            </div>
          </div>
          <div className="pt-3 border-t border-slate-100">
            <span className="text-xs text-slate-500">
              No public sharing links are ever created.
            </span>
          </div>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
        <h2 className="text-sm font-semibold text-slate-900">Self-Hosted &amp; Scheduled Follow-Up Setup</h2>
        <p className="text-xs text-slate-600 leading-relaxed">
          HRVerse runs directly on Google Sheets, Google Drive, and Gmail APIs with zero Supabase or AI API dependencies.
          If you want automated daily overdue follow-up notifications when the app is closed, install the Apps Script time-driven
          trigger in <code className="font-mono bg-slate-100 px-1.5 py-0.5 rounded">/apps-script/followUpTrigger.gs</code> inside your
          HRVerse Database spreadsheet. Full setup instructions are available in{' '}
          <code className="font-mono bg-slate-100 px-1.5 py-0.5 rounded">/docs/GOOGLE_SETUP_GUIDE.md</code>.
        </p>
      </div>

      <ConfirmActionModal
        open={confirmDisconnect}
        title="Disconnect Google & sign out?"
        description="This clears your in-memory Google access token (Sheets, Drive, and Gmail) and signs you out of HRVerse."
        confirmLabel="Disconnect"
        destructive
        onCancel={() => setConfirmDisconnect(false)}
        onConfirm={() => {
          setConfirmDisconnect(false);
          onDisconnectGmail();
        }}
      />
    </div>
  );
}
