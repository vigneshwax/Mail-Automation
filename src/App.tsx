import { useCallback, useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  LayoutDashboard,
  PlusCircle,
  Table2,
  CalendarClock,
  BarChart3,
  Settings,
  PanelLeftClose,
  PanelLeftOpen,
  Menu,
  X,
  Bell,
  Search,
  Plus,
  Mails,
  LogIn,
  Lock,
} from 'lucide-react';
import type {
  ExtractedJobDetails,
  NavSection,
  WorkspaceBootstrap,
} from '../shared/types.ts';
import {
  clearCachedAccessToken,
  getAccessToken,
  googleSignIn,
  initAuth,
  logout,
} from './lib/auth.ts';
import { apiRequest, ApiError } from './lib/api.ts';
import { ToastBar, type ToastMessage } from './components/ToastBar.tsx';
import { SitePasswordGate } from './components/SitePasswordGate.tsx';
import {
  clearSiteAccessToken,
  getSiteAccessToken,
  onSiteAccessRevoked,
  setServerWorkspaceConfig,
  siteAuthHeaders,
} from './lib/siteAccessClient.ts';
import { DashboardView } from './components/views/DashboardView.tsx';
import { NewApplicationView } from './components/views/NewApplicationView.tsx';
import { ApplicationTrackerView } from './components/views/ApplicationTrackerView.tsx';
import { JdExtractorView } from './components/views/JdExtractorView.tsx';
import { OcrPosterReaderView } from './components/views/OcrPosterReaderView.tsx';
import { FollowUpsView } from './components/views/FollowUpsView.tsx';
import { ReportsView } from './components/views/ReportsView.tsx';
import { SettingsView, type SettingsTab } from './components/views/SettingsView.tsx';
import { BulkOutreachView } from './components/views/BulkOutreachView.tsx';

const NAV_ITEMS: Array<{ id: NavSection; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'new-application', label: 'New Application', icon: PlusCircle },
  { id: 'tracker', label: 'Application Tracker', icon: Table2 },
  { id: 'bulk-outreach', label: 'Bulk Email Outreach', icon: Mails },
  { id: 'follow-ups', label: 'Follow-up Reminders', icon: CalendarClock },
  { id: 'reports', label: 'Reports & Analytics', icon: BarChart3 },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export default function App() {
  const [siteUnlocked, setSiteUnlocked] = useState<boolean>(() => Boolean(getSiteAccessToken()));
  const [user, setUser] = useState<User | null>(null);
  const [gmailTokenReady, setGmailTokenReady] = useState(false);
  const [isLoggingIn, setIsLoggingIn] = useState(false);

  const [workspace, setWorkspace] = useState<WorkspaceBootstrap | null>(null);
  const [loadingWorkspace, setLoadingWorkspace] = useState(false);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);

  const [activeSection, setActiveSection] = useState<NavSection>('dashboard');
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('profile');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [globalSearch, setGlobalSearch] = useState('');
  const [notifOpen, setNotifOpen] = useState(false);
  const [extractedPrefill, setExtractedPrefill] = useState<Partial<ExtractedJobDetails> | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const pushToast = useCallback((type: 'success' | 'error', text: string) => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev, { id, type, text }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 5000);
  }, []);

  const loadWorkspace = useCallback(async () => {
    setLoadingWorkspace(true);
    setWorkspaceError(null);
    try {
      try {
        const cfgRes = await fetch('/api/public/config', { headers: siteAuthHeaders() });
        if (cfgRes.ok) {
          const cfg = (await cfgRes.json()) as {
            persistentSheetsConfigured?: boolean;
            serviceAccountEmail?: string;
            defaultSpreadsheetId?: string;
            defaultDriveFolderId?: string;
          };
          setServerWorkspaceConfig(cfg);
        }
      } catch {
        // continue with existing in-memory config
      }
      const data = await apiRequest<WorkspaceBootstrap>('/api/bootstrap');
      setWorkspace(data);
      const token = await getAccessToken();
      setGmailTokenReady(Boolean(token) || Boolean(data.integrations.gmailConnected));
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        clearCachedAccessToken();
        setUser(null);
        setGmailTokenReady(false);
        // Fall back smoothly to Direct Mode instead of locking the user out
        try {
          const localData = await apiRequest<WorkspaceBootstrap>('/api/bootstrap');
          setWorkspace(localData);
          setGmailTokenReady(Boolean(localData.integrations.gmailConnected));
        } catch {
          setWorkspaceError(err.message || 'Unable to load HRPilot workspace.');
        }
        return;
      }
      setWorkspaceError(err instanceof Error ? err.message : 'Unable to load HRPilot workspace.');
    } finally {
      setLoadingWorkspace(false);
    }
  }, []);

  useEffect(() => {
    const unsubscribe = initAuth(
      (signedInUser) => {
        setUser(signedInUser);
        setGmailTokenReady(true);
      },
      () => {
        setUser(null);
      }
    );
    return unsubscribe;
  }, []);

  useEffect(() => {
    return onSiteAccessRevoked(() => {
      setSiteUnlocked(false);
    });
  }, []);

  useEffect(() => {
    if (!siteUnlocked) return;
    loadWorkspace();
  }, [siteUnlocked, user, loadWorkspace]);

  const handleLockSite = async () => {
    try {
      await fetch('/api/site-auth/logout', {
        method: 'POST',
        headers: siteAuthHeaders(),
      });
    } catch {
      // ignore network error on lock
    }
    clearSiteAccessToken();
    setSiteUnlocked(false);
  };

  const handleLogin = async () => {
    setIsLoggingIn(true);
    try {
      const result = await googleSignIn();
      setUser(result.user);
      setGmailTokenReady(true);
      setWorkspaceError(null);
      pushToast('success', `Connected Google Workspace for ${result.user.email}.`);
    } catch (err) {
      pushToast(
        'error',
        err instanceof Error
          ? err.message
          : 'Sign-in was cancelled or blocked. Please allow pop-ups and try again.'
      );
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleReconnectGmail = async () => {
    try {
      const prevUid = user?.uid ?? null;
      const result = await googleSignIn({ forceConsent: true });
      setUser(result.user);
      setGmailTokenReady(true);
      setWorkspaceError(null);
      if (prevUid === result.user.uid) {
        await loadWorkspace();
      }
      pushToast('success', `Google Sheets, Drive, and Gmail connected for ${result.user.email}.`);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Unable to reconnect Google account.');
    }
  };

  const handleSignOut = async () => {
    await logout();
    setUser(null);
    setGmailTokenReady(false);
    setActiveSection('dashboard');
    pushToast('success', 'Switched back to Direct Mode (No Login).');
  };

  const handleMarkAllNotificationsRead = async () => {
    try {
      await apiRequest('/api/notifications/read', { method: 'POST', body: JSON.stringify({}) });
      await loadWorkspace();
    } catch {
      // ignore
    }
  };

  const unreadCount = useMemo(() => {
    if (!workspace) return 0;
    return workspace.notifications.filter((n) => !n.is_read).length;
  }, [workspace]);

  const HIDDEN_SECTION_LABELS: Partial<Record<NavSection, string>> = {
    'jd-extractor': 'JD Extractor',
    'ocr-reader': 'OCR Poster Reader',
    templates: 'Settings',
    resumes: 'Settings',
    automation: 'Settings',
    integrations: 'Settings',
  };
  const activeNavLabel =
    NAV_ITEMS.find((i) => i.id === activeSection)?.label ??
    HIDDEN_SECTION_LABELS[activeSection] ??
    NAV_ITEMS[0].label;

  const handleNavigate = (section: NavSection) => {
    if (section === 'templates') {
      setSettingsTab('templates');
      setActiveSection('settings');
    } else if (section === 'resumes') {
      setSettingsTab('resumes');
      setActiveSection('settings');
    } else if (section === 'automation') {
      setSettingsTab('automation');
      setActiveSection('settings');
    } else if (section === 'integrations') {
      setSettingsTab('integrations');
      setActiveSection('settings');
    } else {
      setActiveSection(section);
    }
    setMobileMenuOpen(false);
    setNotifOpen(false);
  };

  const handleUseExtractedDetails = (details: ExtractedJobDetails) => {
    setExtractedPrefill(details);
    setActiveSection('new-application');
  };

  if (!siteUnlocked) {
    return (
      <>
        <SitePasswordGate
          onUnlocked={() => {
            setSiteUnlocked(true);
          }}
        />
        <ToastBar
          toasts={toasts}
          onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
        />
      </>
    );
  }

  const activeEmail =
    user?.email || workspace?.integrations.gmailEmail || workspace?.profile.email || '';
  const activeDisplayName =
    workspace?.profile.candidate_name || user?.displayName || (user ? 'HRPilot User' : 'Direct Mode');

  const sidebarContent = (
    <div className="flex flex-col h-full bg-white border-r border-slate-200">
      <div
        className={`flex items-center h-16 border-b border-slate-200 px-4 ${
          sidebarCollapsed ? 'justify-center' : 'justify-between'
        }`}
      >
        {!sidebarCollapsed && (
          <span className="text-lg font-bold tracking-tight text-slate-900 font-display">
            HRPilot
          </span>
        )}
        <button
          type="button"
          onClick={() => setSidebarCollapsed((c) => !c)}
          className="hidden lg:inline-flex p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100"
          aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          {sidebarCollapsed ? (
            <PanelLeftOpen className="w-4 h-4" />
          ) : (
            <PanelLeftClose className="w-4 h-4" />
          )}
        </button>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          className="lg:hidden p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
          aria-label="Close navigation menu"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto p-3 space-y-1">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleNavigate(item.id)}
              title={sidebarCollapsed ? item.label : undefined}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                active
                  ? 'bg-indigo-50 text-indigo-900'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              } ${sidebarCollapsed ? 'justify-center' : ''}`}
            >
              <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-indigo-800' : 'text-slate-400'}`} />
              {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
            </button>
          );
        })}
      </nav>

      {!sidebarCollapsed && (
        <div className="border-t border-slate-200 p-3">
          <button
            type="button"
            onClick={() => handleNavigate('settings')}
            className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-slate-100 transition-colors"
          >
            <p className="text-xs font-semibold text-slate-900 truncate">
              {activeDisplayName}
            </p>
            <p className="text-[11px] text-slate-500 truncate">
              {activeEmail || 'No login required'}
            </p>
          </button>
        </div>
      )}
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Desktop Sidebar */}
      <aside
        className={`hidden lg:block shrink-0 sticky top-0 h-screen transition-[width] duration-200 no-print ${
          sidebarCollapsed ? 'w-[72px]' : 'w-[252px]'
        }`}
      >
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-[272px] max-w-[85vw] h-full shadow-2xl">{sidebarContent}</div>
          <div
            className="flex-1 bg-slate-900/40"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="sticky top-0 z-30 h-16 bg-white border-b border-slate-200 px-4 lg:px-6 flex items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 rounded-lg text-slate-600 hover:bg-slate-100"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-400 hidden sm:inline">HRPilot</span>
              <span className="text-slate-300 hidden sm:inline">/</span>
              <span className="font-semibold text-slate-900 truncate">{activeNavLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <div className="relative hidden md:block w-56 lg:w-64">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={globalSearch}
                onChange={(e) => setGlobalSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && globalSearch.trim()) {
                    setActiveSection('tracker');
                  }
                }}
                placeholder="Search applications..."
                aria-label="Global search applications"
                className="w-full pl-9 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-700/20 focus:border-indigo-700"
              />
            </div>

            <div className="relative">
              <button
                type="button"
                onClick={() => setNotifOpen((v) => !v)}
                className="relative p-2 rounded-lg text-slate-600 hover:bg-slate-100"
                aria-label="Open notifications"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute top-1 right-1 min-w-[16px] h-4 px-1 text-[10px] font-bold text-white bg-indigo-800 rounded-full flex items-center justify-center tabular-nums">
                    {unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden z-40">
                  <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200">
                    <span className="text-xs font-semibold text-slate-900">Notifications</span>
                    {unreadCount > 0 && (
                      <button
                        type="button"
                        onClick={handleMarkAllNotificationsRead}
                        className="text-xs text-indigo-700 hover:underline"
                      >
                        Mark all read
                      </button>
                    )}
                  </div>
                  <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
                    {!workspace || workspace.notifications.length === 0 ? (
                      <p className="px-4 py-6 text-xs text-slate-500 text-center">No notifications yet.</p>
                    ) : (
                      workspace.notifications.slice(0, 12).map((n) => (
                        <div
                          key={n.id}
                          className={`px-4 py-3 text-xs ${n.is_read ? 'bg-white' : 'bg-indigo-50/40'}`}
                        >
                          <p className="font-semibold text-slate-900">{n.title}</p>
                          <p className="text-slate-600 mt-0.5 leading-snug">{n.message}</p>
                          <p className="text-[11px] text-slate-400 mt-1 tabular-nums">
                            {n.created_at.slice(0, 16).replace('T', ' ')}
                          </p>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {!user && (
              <button
                type="button"
                onClick={handleLogin}
                disabled={isLoggingIn}
                className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap"
              >
                <LogIn className="w-3.5 h-3.5 text-slate-500" />
                {isLoggingIn ? 'Connecting...' : 'Connect Google'}
              </button>
            )}

            <button
              type="button"
              onClick={handleLockSite}
              className="p-2 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100"
              title="Lock website"
              aria-label="Lock website"
            >
              <Lock className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => handleNavigate('new-application')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-indigo-900 rounded-lg hover:bg-indigo-800 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">New Application</span>
            </button>
          </div>
        </header>

        {/* Main Workspace Canvas */}
        <main className="flex-1 min-w-0 p-5 sm:p-6 lg:p-8 max-w-[1480px] w-full mx-auto">
          {loadingWorkspace && !workspace ? (
            <div className="space-y-4">
              <div className="flex items-center gap-2.5 text-sm text-slate-600">
                <div className="w-4 h-4 border-2 border-slate-300 border-t-indigo-900 rounded-full animate-spin" />
                <span>Connecting to Google Sheets &amp; Google Drive...</span>
              </div>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                {Array.from({ length: 8 }).map((_, i) => (
                  <div key={i} className="h-24 bg-white border border-slate-200 rounded-xl animate-pulse" />
                ))}
              </div>
              <div className="h-64 bg-white border border-slate-200 rounded-xl animate-pulse" />
            </div>
          ) : workspaceError ? (
            <div className="bg-white border border-red-200 rounded-xl p-8 text-center space-y-4 max-w-2xl mx-auto">
              <p className="text-sm font-semibold text-red-900">Unable to connect to your Google workspace</p>
              <p className="text-xs text-red-700 leading-relaxed break-words">{workspaceError}</p>
              <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={handleReconnectGmail}
                  className="px-4 py-2 text-xs font-medium text-white bg-indigo-900 rounded-lg hover:bg-indigo-800"
                >
                  Reconnect &amp; Grant Permissions
                </button>
                <button
                  type="button"
                  onClick={loadWorkspace}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
                >
                  Retry
                </button>
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="px-4 py-2 text-xs font-medium text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
                >
                  Sign out
                </button>
              </div>
            </div>
          ) : workspace ? (
            <>
              {activeSection === 'dashboard' && (
                <DashboardView
                  applications={workspace.applications}
                  emailLogs={workspace.emailLogs}
                  followUps={workspace.followUps}
                  resumesCount={workspace.resumes.length}
                  integrations={workspace.integrations}
                  gmailConnectedEmail={activeEmail}
                  gmailTokenReady={gmailTokenReady}
                  onNavigate={handleNavigate}
                  onReconnectGmail={handleReconnectGmail}
                  onInspectApplication={() => handleNavigate('tracker')}
                />
              )}

              {activeSection === 'new-application' && (
                <NewApplicationView
                  profile={workspace.profile}
                  templates={workspace.templates}
                  resumes={workspace.resumes}
                  drafts={workspace.applications.filter((a) => a.email_status === 'Draft')}
                  prefill={extractedPrefill}
                  onClearPrefill={() => setExtractedPrefill(null)}
                  onCreatedOrSent={async () => {
                    await loadWorkspace();
                  }}
                  onRefresh={loadWorkspace}
                  onToast={pushToast}
                  onRequireGmailReconnect={handleReconnectGmail}
                  onNavigate={handleNavigate}
                  gmailTokenReady={gmailTokenReady}
                />
              )}

              {activeSection === 'tracker' && (
                <ApplicationTrackerView
                  applications={workspace.applications}
                  templates={workspace.templates}
                  resumes={workspace.resumes}
                  profile={workspace.profile}
                  globalSearch={globalSearch}
                  onRefresh={loadWorkspace}
                  onToast={pushToast}
                  onRequireGmailReconnect={handleReconnectGmail}
                />
              )}

              {activeSection === 'bulk-outreach' && (
                <BulkOutreachView
                  profile={workspace.profile}
                  templates={workspace.templates}
                  resumes={workspace.resumes}
                  senderEmail={activeEmail}
                  gmailTokenReady={gmailTokenReady}
                  onRequireGmailReconnect={handleReconnectGmail}
                  onToast={pushToast}
                />
              )}

              {activeSection === 'jd-extractor' && (
                <JdExtractorView
                  onSendToApplication={handleUseExtractedDetails}
                  onToast={pushToast}
                />
              )}

              {activeSection === 'ocr-reader' && (
                <OcrPosterReaderView
                  onSendToApplication={handleUseExtractedDetails}
                  onToast={pushToast}
                />
              )}

              {activeSection === 'follow-ups' && (
                <FollowUpsView
                  followUps={workspace.followUps}
                  applications={workspace.applications}
                  profile={workspace.profile}
                  onRefresh={loadWorkspace}
                  onToast={pushToast}
                />
              )}

              {activeSection === 'reports' && (
                <ReportsView
                  applications={workspace.applications}
                  emailLogs={workspace.emailLogs}
                  followUps={workspace.followUps}
                  onToast={pushToast}
                />
              )}

              {activeSection === 'settings' && (
                <SettingsView
                  profile={workspace.profile}
                  templates={workspace.templates}
                  resumes={workspace.resumes}
                  workflowSettings={workspace.workflowSettings}
                  workflowLogs={workspace.workflowLogs}
                  emailLogs={workspace.emailLogs}
                  applications={workspace.applications}
                  integrations={workspace.integrations}
                  gmailConnectedEmail={activeEmail}
                  gmailTokenReady={gmailTokenReady}
                  activeTab={settingsTab}
                  onTabChange={setSettingsTab}
                  onRefresh={loadWorkspace}
                  onOpenTracker={() => handleNavigate('tracker')}
                  onReconnectGmail={handleReconnectGmail}
                  onDisconnectGmail={handleSignOut}
                  onToast={pushToast}
                />
              )}
            </>
          ) : null}
        </main>
      </div>

      <ToastBar
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />
    </div>
  );
}
