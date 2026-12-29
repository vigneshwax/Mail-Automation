import type {
  AppNotification,
  BulkBootstrap,
  BulkEmailCampaign,
  BulkEmailContact,
  BulkEmailLog,
  CandidateProfile,
  EmailLog,
  EmailTemplate,
  FollowUpReminder,
  IntegrationStatus,
  JobApplication,
  ResumeFile,
  WorkflowExecutionLog,
  WorkflowSetting,
  WorkspaceBootstrap,
} from '../../shared/types.ts';
import {
  createSystemTemplates,
  renderEmailHtml,
  renderSubject,
  sanitizeEmailHtml,
} from '../../shared/templateEngine.ts';
import { BULK_EMAIL_RE } from '../../shared/bulkParser.ts';
import {
  DEFAULT_DRIVE_FOLDER_ID,
  DEFAULT_SPREADSHEET_ID,
  notifySiteAccessRevoked,
  setServerWorkspaceConfig,
  siteAuthHeaders,
} from './siteAccessClient.ts';

const STORAGE_KEY = 'hrpilot_local_workspace_v1';

interface LocalResumeEntry extends ResumeFile {
  content_base64: string;
}

interface LocalStoreState {
  profile: CandidateProfile;
  applications: JobApplication[];
  templates: EmailTemplate[];
  emailLogs: EmailLog[];
  followUps: FollowUpReminder[];
  resumes: LocalResumeEntry[];
  workflowSettings: WorkflowSetting[];
  workflowLogs: WorkflowExecutionLog[];
  notifications: AppNotification[];
  bulk: BulkBootstrap;
}

interface PublicSmtpConfigResponse {
  directSendConfigured: boolean;
  senderEmail: string;
  fromName: string;
  candidateName: string;
  candidatePhone: string;
  queuedCount: number;
  persistentSheetsConfigured?: boolean;
  serviceAccountEmail?: string;
  defaultSpreadsheetId?: string;
  defaultDriveFolderId?: string;
}

function nowIso(): string {
  return new Date().toISOString();
}

function makeId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function defaultWorkflowSettings(): WorkflowSetting[] {
  const ts = nowIso();
  return [
    {
      id: 'wf_send_pipeline',
      user_id: 'local',
      workflow_key: 'application_send_pipeline',
      name: 'Application Send Pipeline',
      description: 'Validates form inputs, queues email via Gmail SMTP, logs status, and creates a follow-up reminder.',
      is_enabled: true,
      require_confirmation: true,
      auto_follow_up_days: 5,
      max_retry_attempts: 2,
      step_order: ['Validate Fields', 'Save Record', 'Confirm Send', 'Send via Gmail SMTP', 'Log Message ID', 'Create Follow-up'],
      updated_at: ts,
    },
    {
      id: 'wf_failed_safeguard',
      user_id: 'local',
      workflow_key: 'failed_email_safeguard',
      name: 'Failed Email Safeguard',
      description: 'Preserves application records on SMTP failures and enables safe retries without duplicating accepted sends.',
      is_enabled: true,
      require_confirmation: true,
      auto_follow_up_days: 5,
      max_retry_attempts: 2,
      step_order: ['Catch Error', 'Preserve Record', 'Record Error Log', 'Notify User'],
      updated_at: ts,
    },
  ];
}

function createInitialState(): LocalStoreState {
  const ts = nowIso();
  const templates: EmailTemplate[] = createSystemTemplates('local').map((t, idx) => ({
    ...t,
    id: `tpl_local_${idx + 1}`,
    created_at: ts,
    updated_at: ts,
  }));
  const defaultTemplate = templates.find((t) => t.is_default) ?? templates[0];

  return {
    profile: {
      id: 'profile_local',
      user_id: 'local',
      candidate_name: 'Vigneshwaran',
      preferred_salutation: '',
      phone: '',
      email: '',
      portfolio_url: 'https://www.vigneshhr.online',
      linkedin_url: '',
      professional_summary: '',
      email_signature: '',
      default_template_id: defaultTemplate?.id ?? null,
      default_resume_id: null,
      time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata',
      default_follow_up_days: 5,
      notify_overdue_follow_ups: true,
      notify_failed_emails: true,
      notify_sent_confirmations: true,
      auto_create_follow_up: true,
      created_at: ts,
      updated_at: ts,
    },
    applications: [],
    templates,
    emailLogs: [],
    followUps: [],
    resumes: [],
    workflowSettings: defaultWorkflowSettings(),
    workflowLogs: [],
    notifications: [],
    bulk: {
      contacts: [],
      campaigns: [],
      logs: [],
    },
  };
}

function loadState(): LocalStoreState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return createInitialState();
    const parsed = JSON.parse(raw) as Partial<LocalStoreState>;
    const base = createInitialState();
    return {
      profile: { ...base.profile, ...(parsed.profile ?? {}) },
      applications: Array.isArray(parsed.applications) ? parsed.applications : [],
      templates: Array.isArray(parsed.templates) && parsed.templates.length > 0 ? parsed.templates : base.templates,
      emailLogs: Array.isArray(parsed.emailLogs) ? parsed.emailLogs : [],
      followUps: Array.isArray(parsed.followUps) ? parsed.followUps : [],
      resumes: Array.isArray(parsed.resumes) ? parsed.resumes : [],
      workflowSettings:
        Array.isArray(parsed.workflowSettings) && parsed.workflowSettings.length > 0
          ? parsed.workflowSettings
          : base.workflowSettings,
      workflowLogs: Array.isArray(parsed.workflowLogs) ? parsed.workflowLogs : [],
      notifications: Array.isArray(parsed.notifications) ? parsed.notifications : [],
      bulk: {
        contacts: Array.isArray(parsed.bulk?.contacts) ? parsed.bulk.contacts : [],
        campaigns: Array.isArray(parsed.bulk?.campaigns) ? parsed.bulk.campaigns : [],
        logs: Array.isArray(parsed.bulk?.logs) ? parsed.bulk.logs : [],
      },
    };
  } catch {
    return createInitialState();
  }
}

function saveState(state: LocalStoreState): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    throw new Error(
      'Browser storage is full. Delete old resumes or connect Google Sheets & Drive for cloud storage.'
    );
  }
}

function stripResumeContent(resumes: LocalResumeEntry[]): ResumeFile[] {
  return resumes.map(({ content_base64: _omit, ...meta }) => meta);
}

async function fetchPublicSmtpConfig(): Promise<PublicSmtpConfigResponse> {
  try {
    const res = await fetch('/api/public/config', {
      headers: siteAuthHeaders(),
    });
    if (res.status === 401) {
      const payload = (await res.json().catch(() => ({}))) as { code?: string };
      if (payload.code === 'SITE_ACCESS_REQUIRED') {
        notifySiteAccessRevoked();
      }
      throw new Error('Site access required');
    }
    if (!res.ok) throw new Error('config fetch failed');
    const data = (await res.json()) as PublicSmtpConfigResponse;
    setServerWorkspaceConfig(data);
    return data;
  } catch {
    return {
      directSendConfigured: false,
      senderEmail: '',
      fromName: 'HRPilot',
      candidateName: 'Vigneshwaran',
      candidatePhone: '',
      queuedCount: 0,
      defaultSpreadsheetId: DEFAULT_SPREADSHEET_ID,
      defaultDriveFolderId: DEFAULT_DRIVE_FOLDER_ID,
    };
  }
}

function buildIntegrationStatus(smtp: PublicSmtpConfigResponse): IntegrationStatus {
  const missing: string[] = [];
  if (!smtp.directSendConfigured) {
    missing.push('SMTP_USER', 'SMTP_PASS');
  }
  if (!smtp.persistentSheetsConfigured) {
    missing.push('GOOGLE_SERVICE_ACCOUNT_JSON');
  }
  return {
    databaseProvider: 'google_sheets',
    sheetsConnected: false,
    spreadsheetId: smtp.defaultSpreadsheetId || DEFAULT_SPREADSHEET_ID,
    spreadsheetTitle: 'HRVerse Database',
    sheetsError: null,
    storageProvider: 'google_drive',
    driveConnected: false,
    driveFolderId: smtp.defaultDriveFolderId || DEFAULT_DRIVE_FOLDER_ID,
    driveError: null,
    gmailConnected: smtp.directSendConfigured,
    gmailEmail: smtp.senderEmail || '',
    lastCheckedAt: nowIso(),
    missingVariables: missing,
  };
}

function parseBody(body: BodyInit | null | undefined): Record<string, any> {
  if (!body || typeof body !== 'string') return {};
  try {
    return JSON.parse(body) as Record<string, any>;
  } catch {
    return {};
  }
}

function base64ToBlob(base64: string, mimeType: string): Blob {
  const clean = base64.includes(',') ? base64.split(',')[1] : base64;
  const binary = window.atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

function summarizeBulkCampaign(campaignId: string, logs: BulkEmailLog[]) {
  const perContact = new Map<string, { sent: boolean; drafted: boolean; failed: boolean }>();
  for (const log of logs) {
    if (log.campaign_id !== campaignId || !log.contact_id) continue;
    const st = perContact.get(log.contact_id) ?? { sent: false, drafted: false, failed: false };
    if (log.action_type === 'Send' && log.send_status === 'Success') {
      st.sent = true;
      st.failed = false;
    } else if (log.action_type === 'Draft' && log.send_status === 'Drafted') {
      st.drafted = true;
      if (!st.sent) st.failed = false;
    } else if (log.send_status === 'Failed' && !st.sent) {
      st.failed = true;
    }
    perContact.set(log.contact_id, st);
  }
  let draftCount = 0;
  let sentCount = 0;
  let failedCount = 0;
  for (const st of perContact.values()) {
    if (st.sent) sentCount += 1;
    if (st.drafted) draftCount += 1;
    if (st.failed && !st.sent) failedCount += 1;
  }
  return { draftCount, sentCount, failedCount };
}

export async function handleLocalApiRequest<T = unknown>(
  url: string,
  options: RequestInit = {}
): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const path = url.split('?')[0];
  const body = parseBody(options.body);
  const state = loadState();

  // ---------- Bootstrap & Integrations ----------
  if (method === 'GET' && path === '/api/bootstrap') {
    const smtp = await fetchPublicSmtpConfig();
    if (!state.profile.email && smtp.senderEmail) {
      state.profile.email = smtp.senderEmail;
    }
    if ((!state.profile.candidate_name || state.profile.candidate_name === 'Vigneshwaran') && smtp.candidateName) {
      state.profile.candidate_name = smtp.candidateName;
    }
    if (!state.profile.phone && smtp.candidatePhone) {
      state.profile.phone = smtp.candidatePhone;
    }
    const payload: WorkspaceBootstrap = {
      profile: state.profile,
      applications: state.applications,
      templates: state.templates,
      emailLogs: state.emailLogs,
      followUps: state.followUps,
      resumes: stripResumeContent(state.resumes),
      workflowSettings: state.workflowSettings,
      workflowLogs: state.workflowLogs,
      notifications: state.notifications,
      integrations: buildIntegrationStatus(smtp),
    };
    return payload as T;
  }

  if (method === 'GET' && path === '/api/integrations/status') {
    const smtp = await fetchPublicSmtpConfig();
    return buildIntegrationStatus(smtp) as T;
  }

  if (method === 'POST' && path === '/api/integrations/test-connection') {
    const smtp = await fetchPublicSmtpConfig();
    const spreadsheetId = smtp.defaultSpreadsheetId || DEFAULT_SPREADSHEET_ID;
    const driveFolderId = smtp.defaultDriveFolderId || DEFAULT_DRIVE_FOLDER_ID;
    return {
      ok: false,
      checkedAt: nowIso(),
      sheets: {
        ok: false,
        spreadsheetId,
        title: 'HRVerse Database',
        tabCount: 0,
        error: 'Not authenticated yet. Click Connect Google or add GOOGLE_SERVICE_ACCOUNT_JSON in Settings → Secrets to run a live read test.',
      },
      drive: {
        ok: false,
        folderId: driveFolderId,
        name: '',
        error: 'Not authenticated yet. Click Connect Google or add GOOGLE_SERVICE_ACCOUNT_JSON in Settings → Secrets to run a live read test.',
      },
    } as T;
  }

  if (method === 'POST' && path === '/api/integrations/sheets/sync-schema') {
    throw new Error(
      'Connect Google or add GOOGLE_SERVICE_ACCOUNT_JSON in Settings → Secrets to sync your bound Google Sheets database.'
    );
  }

  // ---------- Profile ----------
  if (method === 'PUT' && path === '/api/profile') {
    state.profile = { ...state.profile, ...body, updated_at: nowIso() };
    saveState(state);
    return state.profile as T;
  }

  // ---------- Applications CRUD ----------
  if (method === 'POST' && path === '/api/applications') {
    const key = String(body.idempotency_key || makeId('idem'));
    const existing = state.applications.find((a) => a.idempotency_key === key);
    if (existing) {
      return { application: existing, duplicatePrevented: true } as T;
    }
    const ts = nowIso();
    const isDraft = Boolean(body.is_draft);
    const created: JobApplication = {
      id: makeId('app'),
      user_id: 'local',
      salutation: body.salutation || '',
      recruiter_name: String(body.recruiter_name || '').trim(),
      company_name: String(body.company_name || '').trim(),
      job_role: String(body.job_role || '').trim(),
      recruiter_email: String(body.recruiter_email || '').trim().toLowerCase(),
      recruiter_phone: String(body.recruiter_phone || '').trim(),
      job_source: String(body.job_source || '').trim(),
      job_description: String(body.job_description || ''),
      company_website: String(body.company_website || '').trim(),
      company_location: String(body.company_location || '').trim(),
      additional_notes: String(body.additional_notes || ''),
      template_id: body.template_id ?? null,
      resume_id: body.resume_id ?? null,
      email_subject: String(body.email_subject || '').replace(/[\r\n]+/g, ' ').trim(),
      email_html_override: body.email_html_override ? sanitizeEmailHtml(String(body.email_html_override)) : null,
      email_status: isDraft ? 'Draft' : 'Pending',
      application_stage: isDraft ? 'Draft' : 'Pending',
      gmail_message_id: null,
      gmail_thread_id: null,
      idempotency_key: key,
      sent_at: null,
      follow_up_date: body.follow_up_date ?? null,
      last_error: null,
      created_at: ts,
      updated_at: ts,
    };
    state.applications.unshift(created);
    state.workflowLogs.unshift({
      id: makeId('wlog'),
      user_id: 'local',
      workflow_key: 'application_send_pipeline',
      application_id: created.id,
      step_name: isDraft ? 'Save Draft' : 'Save Locally',
      status: 'Success',
      message: `${isDraft ? 'Saved draft' : 'Created Pending application'} for ${created.job_role} at ${created.company_name}.`,
      created_at: ts,
    });
    saveState(state);
    return { application: created, duplicatePrevented: false } as T;
  }

  const appMatch = path.match(/^\/api\/applications\/([^/]+)$/);
  if (appMatch) {
    const id = decodeURIComponent(appMatch[1]);
    const idx = state.applications.findIndex((a) => a.id === id);
    if (method === 'PATCH') {
      if (idx === -1) throw new Error('Application not found.');
      const existing = state.applications[idx];
      if (body.email_status && existing.email_status === 'Sent' && existing.gmail_message_id) {
        throw new Error('Cannot revert an email status after it has been submitted.');
      }
      const next: JobApplication = {
        ...existing,
        ...body,
        recruiter_email:
          typeof body.recruiter_email === 'string'
            ? body.recruiter_email.toLowerCase()
            : existing.recruiter_email,
        email_html_override:
          typeof body.email_html_override === 'string'
            ? sanitizeEmailHtml(body.email_html_override)
            : body.email_html_override === null
              ? null
              : existing.email_html_override,
        updated_at: nowIso(),
      };
      state.applications[idx] = next;
      saveState(state);
      return next as T;
    }
    if (method === 'DELETE') {
      state.applications = state.applications.filter((a) => a.id !== id);
      state.followUps = state.followUps.filter((f) => f.application_id !== id);
      saveState(state);
      return { ok: true } as T;
    }
  }

  // ---------- Send Application via Server-Side Queued SMTP ----------
  if (method === 'POST' && path === '/api/gmail/send') {
    const applicationId = String(body.application_id || '');
    const idx = state.applications.findIndex((a) => a.id === applicationId);
    if (idx === -1) throw new Error('Application record not found.');
    const appRecord = state.applications[idx];

    if (appRecord.email_status === 'Sent' && appRecord.gmail_message_id) {
      throw new Error(`This email was already submitted (ID: ${appRecord.gmail_message_id}). Duplicate sending is blocked.`);
    }

    const template =
      state.templates.find((t) => t.id === appRecord.template_id) ??
      state.templates.find((t) => t.is_default) ??
      state.templates[0];

    const targetResumeId = body.resume_id !== undefined ? body.resume_id : appRecord.resume_id;
    const resumeEntry = targetResumeId
      ? state.resumes.find((r) => r.id === targetResumeId) ?? null
      : null;

    const smtpResp = await fetch('/api/public/send-application', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...siteAuthHeaders() },
      body: JSON.stringify({
        salutation: appRecord.salutation,
        recruiter_name: appRecord.recruiter_name,
        company_name: appRecord.company_name,
        job_role: appRecord.job_role,
        recruiter_email: appRecord.recruiter_email,
        recruiter_phone: appRecord.recruiter_phone,
        company_location: appRecord.company_location,
        job_source: appRecord.job_source,
        company_website: appRecord.company_website,
        template_category: template?.category ?? 'HR Executive',
        subject_override: body.subject_override || appRecord.email_subject || undefined,
        idempotency_key: appRecord.idempotency_key,
        confirmed: true,
        attachment: resumeEntry
          ? {
              file_name: resumeEntry.file_name,
              content_base64: resumeEntry.content_base64,
            }
          : null,
      }),
    });

    const data = (await smtpResp.json().catch(() => ({}))) as {
      ok?: boolean;
      error?: string;
      messageId?: string;
      sentAt?: string;
      attempts?: number;
    };

    const ts = nowIso();
    const subject =
      body.subject_override ||
      appRecord.email_subject ||
      renderSubject(template?.subject_template ?? `Application for ${appRecord.job_role}`, {
        SALUTATION: appRecord.salutation,
        RECRUITER_NAME: appRecord.recruiter_name,
        COMPANY_NAME: appRecord.company_name,
        JOB_ROLE: appRecord.job_role,
        CANDIDATE_NAME: state.profile.candidate_name,
        PHONE: state.profile.phone,
        EMAIL: state.profile.email,
        COMPANY_LOCATION: appRecord.company_location,
        JOB_SOURCE: appRecord.job_source,
      });

    if (!smtpResp.ok || !data.ok) {
      const errMsg = data.error || `Email send failed (HTTP ${smtpResp.status}).`;
      state.applications[idx] = {
        ...appRecord,
        email_status: 'Failed',
        last_error: errMsg,
        updated_at: ts,
      };
      state.emailLogs.unshift({
        id: makeId('elog'),
        user_id: 'local',
        application_id: appRecord.id,
        recipient_email: appRecord.recruiter_email,
        company_name: appRecord.company_name,
        job_role: appRecord.job_role,
        subject,
        gmail_message_id: null,
        gmail_thread_id: null,
        idempotency_key: appRecord.idempotency_key,
        email_status: 'Failed',
        error_message: errMsg,
        resume_filename: resumeEntry?.file_name ?? null,
        sent_at: null,
        created_at: ts,
      });
      state.workflowLogs.unshift({
        id: makeId('wlog'),
        user_id: 'local',
        workflow_key: 'failed_email_safeguard',
        application_id: appRecord.id,
        step_name: 'Preserve Record',
        status: 'Failed',
        message: errMsg,
        created_at: ts,
      });
      state.notifications.unshift({
        id: makeId('notif'),
        user_id: 'local',
        title: 'Email submission failed',
        message: `${appRecord.company_name} (${appRecord.job_role}): ${errMsg}`,
        category: 'email',
        is_read: false,
        related_application_id: appRecord.id,
        created_at: ts,
      });
      saveState(state);
      throw new Error(errMsg);
    }

    const messageId = data.messageId || `smtp_${Date.now()}`;
    const sentAt = data.sentAt || ts;
    const followUpDays = state.profile.default_follow_up_days || 5;
    const defaultFollowUpDate =
      appRecord.follow_up_date ||
      new Date(Date.now() + followUpDays * 86400_000).toISOString().slice(0, 10);

    const nextStage =
      appRecord.application_stage === 'Draft' ||
      appRecord.application_stage === 'Pending' ||
      appRecord.application_stage === 'Ready to Send'
        ? 'Sent'
        : appRecord.application_stage;

    const updatedApp: JobApplication = {
      ...appRecord,
      email_subject: subject,
      email_html_override:
        body.html_override !== undefined
          ? sanitizeEmailHtml(String(body.html_override))
          : appRecord.email_html_override ||
            renderEmailHtml(template?.html_body ?? '', {
              SALUTATION: appRecord.salutation,
              RECRUITER_NAME: appRecord.recruiter_name,
              COMPANY_NAME: appRecord.company_name,
              JOB_ROLE: appRecord.job_role,
              CANDIDATE_NAME: state.profile.candidate_name,
              PHONE: state.profile.phone,
              EMAIL: state.profile.email,
              COMPANY_LOCATION: appRecord.company_location,
              JOB_SOURCE: appRecord.job_source,
            }),
      resume_id: targetResumeId,
      email_status: 'Sent',
      application_stage: nextStage,
      gmail_message_id: messageId,
      gmail_thread_id: null,
      sent_at: sentAt,
      follow_up_date: state.profile.auto_create_follow_up
        ? defaultFollowUpDate
        : appRecord.follow_up_date,
      last_error: null,
      updated_at: ts,
    };
    state.applications[idx] = updatedApp;

    const logEntry: EmailLog = {
      id: makeId('elog'),
      user_id: 'local',
      application_id: appRecord.id,
      recipient_email: appRecord.recruiter_email,
      company_name: appRecord.company_name,
      job_role: appRecord.job_role,
      subject,
      gmail_message_id: messageId,
      gmail_thread_id: null,
      idempotency_key: appRecord.idempotency_key,
      email_status: 'Sent',
      error_message: null,
      resume_filename: resumeEntry?.file_name ?? null,
      sent_at: sentAt,
      created_at: ts,
    };
    state.emailLogs.unshift(logEntry);

    state.workflowLogs.unshift({
      id: makeId('wlog'),
      user_id: 'local',
      workflow_key: 'application_send_pipeline',
      application_id: appRecord.id,
      step_name: 'Send via Gmail SMTP',
      status: 'Success',
      message: `Accepted by Gmail SMTP for ${appRecord.recruiter_email} (ID: ${messageId}).`,
      created_at: ts,
    });

    if (state.profile.auto_create_follow_up) {
      state.followUps.unshift({
        id: makeId('fu'),
        user_id: 'local',
        application_id: appRecord.id,
        company_name: appRecord.company_name,
        job_role: appRecord.job_role,
        recruiter_email: appRecord.recruiter_email,
        due_date: defaultFollowUpDate,
        notes: `Follow up on ${appRecord.job_role} application.`,
        status: 'Pending',
        completed_at: null,
        created_at: ts,
        updated_at: ts,
      });
    }

    if (state.profile.notify_sent_confirmations) {
      state.notifications.unshift({
        id: makeId('notif'),
        user_id: 'local',
        title: 'Application submitted via SMTP',
        message: `${appRecord.job_role} at ${appRecord.company_name} accepted by Gmail SMTP (${messageId}).`,
        category: 'email',
        is_read: false,
        related_application_id: appRecord.id,
        created_at: ts,
      });
    }

    saveState(state);
    return {
      ok: true,
      application: updatedApp,
      emailLog: logEntry,
      gmailMessageId: messageId,
    } as T;
  }

  // ---------- Test Email ----------
  if (method === 'POST' && path === '/api/gmail/test') {
    const resp = await fetch('/api/public/send-test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...siteAuthHeaders() },
      body: JSON.stringify(body),
    });
    const data = (await resp.json().catch(() => ({}))) as {
      ok?: boolean;
      error?: string;
      gmailMessageId?: string;
    };
    if (!resp.ok || !data.ok) {
      throw new Error(data.error || 'Test email failed.');
    }
    const ts = nowIso();
    state.emailLogs.unshift({
      id: makeId('elog'),
      user_id: 'local',
      application_id: null,
      recipient_email: String(body.to_email || ''),
      company_name: 'Template Test',
      job_role: 'Preview',
      subject: `[Test] ${String(body.subject || '')}`,
      gmail_message_id: data.gmailMessageId || null,
      gmail_thread_id: null,
      idempotency_key: `test_${Date.now()}`,
      email_status: 'Sent',
      error_message: null,
      resume_filename: null,
      sent_at: ts,
      created_at: ts,
    });
    saveState(state);
    return { ok: true, gmailMessageId: data.gmailMessageId || 'submitted' } as T;
  }

  // ---------- Templates ----------
  if (method === 'POST' && path === '/api/templates') {
    const ts = nowIso();
    if (body.is_default) {
      state.templates = state.templates.map((t) => ({ ...t, is_default: false }));
    }
    const created: EmailTemplate = {
      id: makeId('tpl'),
      user_id: 'local',
      name: String(body.name || 'Untitled Template').trim(),
      category: body.category || 'HR Executive',
      subject_template: String(body.subject_template || '').replace(/[\r\n]+/g, ' ').trim(),
      html_body: sanitizeEmailHtml(String(body.html_body || '')),
      is_default: Boolean(body.is_default),
      is_system_preset: false,
      created_at: ts,
      updated_at: ts,
    };
    state.templates.unshift(created);
    saveState(state);
    return created as T;
  }

  const tplRestoreMatch = path.match(/^\/api\/templates\/([^/]+)\/restore$/);
  if (tplRestoreMatch && method === 'POST') {
    const id = decodeURIComponent(tplRestoreMatch[1]);
    const idx = state.templates.findIndex((t) => t.id === id);
    if (idx === -1) throw new Error('Template not found.');
    const presets = createSystemTemplates('local');
    const match = presets.find((p) => p.category === body.category) ?? presets[0];
    state.templates[idx] = {
      ...state.templates[idx],
      subject_template: match.subject_template,
      html_body: match.html_body,
      updated_at: nowIso(),
    };
    saveState(state);
    return state.templates[idx] as T;
  }

  const tplMatch = path.match(/^\/api\/templates\/([^/]+)$/);
  if (tplMatch) {
    const id = decodeURIComponent(tplMatch[1]);
    const idx = state.templates.findIndex((t) => t.id === id);
    if (method === 'PUT') {
      if (idx === -1) throw new Error('Template not found.');
      if (body.is_default) {
        state.templates = state.templates.map((t) => ({ ...t, is_default: false }));
      }
      state.templates[idx] = {
        ...state.templates[idx],
        ...body,
        html_body: body.html_body ? sanitizeEmailHtml(String(body.html_body)) : state.templates[idx].html_body,
        updated_at: nowIso(),
      };
      saveState(state);
      return state.templates[idx] as T;
    }
    if (method === 'DELETE') {
      state.templates = state.templates.filter((t) => t.id !== id);
      saveState(state);
      return { ok: true } as T;
    }
  }

  // ---------- Resumes (local browser storage, max 3 MB per file) ----------
  if (method === 'POST' && path === '/api/resumes') {
    const fileName = String(body.file_name || 'resume.pdf');
    const lower = fileName.toLowerCase();
    if (!lower.endsWith('.pdf') && !lower.endsWith('.docx')) {
      throw new Error('Only PDF and DOCX resume files are accepted.');
    }
    const base64Raw = String(body.content_base64 || '');
    const cleanB64 = base64Raw.includes(',') ? base64Raw.split(',')[1] : base64Raw;
    const approxBytes = Math.floor((cleanB64.length * 3) / 4);
    if (approxBytes > 3 * 1024 * 1024) {
      throw new Error('Local browser resume limit is 3 MB. Sign in with Google for up to 10 MB on Drive.');
    }
    const isDocx = lower.endsWith('.docx');
    const ts = nowIso();
    if (body.is_default || state.resumes.length === 0) {
      state.resumes = state.resumes.map((r) => ({ ...r, is_default: false }));
    }
    const entry: LocalResumeEntry = {
      id: makeId('res'),
      user_id: 'local',
      file_name: fileName,
      display_label: String(body.display_label || fileName.replace(/\.(pdf|docx)$/i, '')).trim(),
      mime_type: isDocx
        ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        : 'application/pdf',
      size_bytes: approxBytes,
      storage_path: 'local_browser',
      google_drive_file_id: '',
      storage_provider: 'google_drive',
      is_default: Boolean(body.is_default || state.resumes.length === 0),
      created_at: ts,
      updated_at: ts,
      content_base64: cleanB64,
    };
    state.resumes.unshift(entry);
    saveState(state);
    const { content_base64: _omit, ...meta } = entry;
    return meta as T;
  }

  const resDefaultMatch = path.match(/^\/api\/resumes\/([^/]+)\/default$/);
  if (resDefaultMatch && method === 'PATCH') {
    const id = decodeURIComponent(resDefaultMatch[1]);
    state.resumes = state.resumes.map((r) => ({ ...r, is_default: r.id === id }));
    state.profile.default_resume_id = id;
    saveState(state);
    return { ok: true } as T;
  }

  const resMatch = path.match(/^\/api\/resumes\/([^/]+)$/);
  if (resMatch) {
    const id = decodeURIComponent(resMatch[1]);
    const idx = state.resumes.findIndex((r) => r.id === id);
    if (method === 'PATCH') {
      if (idx === -1) throw new Error('Resume not found.');
      state.resumes[idx] = { ...state.resumes[idx], ...body, updated_at: nowIso() };
      saveState(state);
      const { content_base64: _omit, ...meta } = state.resumes[idx];
      return meta as T;
    }
    if (method === 'DELETE') {
      state.resumes = state.resumes.filter((r) => r.id !== id);
      if (state.profile.default_resume_id === id) state.profile.default_resume_id = null;
      saveState(state);
      return { ok: true } as T;
    }
  }

  // ---------- Follow-ups ----------
  if (method === 'POST' && path === '/api/follow-ups') {
    const appRecord = state.applications.find((a) => a.id === body.application_id);
    if (!appRecord) throw new Error('Associated application not found.');
    const ts = nowIso();
    const created: FollowUpReminder = {
      id: makeId('fu'),
      user_id: 'local',
      application_id: appRecord.id,
      company_name: appRecord.company_name,
      job_role: appRecord.job_role,
      recruiter_email: appRecord.recruiter_email,
      due_date: String(body.due_date || ts.slice(0, 10)),
      notes: String(body.notes || ''),
      status: 'Pending',
      completed_at: null,
      created_at: ts,
      updated_at: ts,
    };
    state.followUps.unshift(created);
    const appIdx = state.applications.findIndex((a) => a.id === appRecord.id);
    if (appIdx !== -1) state.applications[appIdx].follow_up_date = created.due_date;
    saveState(state);
    return created as T;
  }

  const fuMatch = path.match(/^\/api\/follow-ups\/([^/]+)$/);
  if (fuMatch) {
    const id = decodeURIComponent(fuMatch[1]);
    const idx = state.followUps.findIndex((f) => f.id === id);
    if (method === 'PATCH') {
      if (idx === -1) throw new Error('Follow-up not found.');
      state.followUps[idx] = {
        ...state.followUps[idx],
        ...body,
        completed_at: body.status === 'Completed' ? nowIso() : state.followUps[idx].completed_at,
        updated_at: nowIso(),
      };
      saveState(state);
      return state.followUps[idx] as T;
    }
    if (method === 'DELETE') {
      state.followUps = state.followUps.filter((f) => f.id !== id);
      saveState(state);
      return { ok: true } as T;
    }
  }

  // ---------- Workflows & Notifications ----------
  const wfMatch = path.match(/^\/api\/workflows\/([^/]+)$/);
  if (wfMatch && method === 'PATCH') {
    const id = decodeURIComponent(wfMatch[1]);
    const idx = state.workflowSettings.findIndex((w) => w.id === id);
    if (idx === -1) throw new Error('Workflow setting not found.');
    state.workflowSettings[idx] = { ...state.workflowSettings[idx], ...body, updated_at: nowIso() };
    saveState(state);
    return state.workflowSettings[idx] as T;
  }

  if (method === 'POST' && path === '/api/notifications/read') {
    const targetId = typeof body.id === 'string' ? body.id : undefined;
    state.notifications = state.notifications.map((n) =>
      !targetId || n.id === targetId ? { ...n, is_read: true } : n
    );
    saveState(state);
    return { ok: true } as T;
  }

  // ---------- Bulk Email Outreach ----------
  if (method === 'GET' && path === '/api/bulk/bootstrap') {
    return state.bulk as T;
  }

  if (method === 'POST' && path === '/api/bulk/contacts/import') {
    const records = Array.isArray(body.records) ? body.records : [];
    const existingEmails = new Set(
      state.bulk.contacts.map((c) => c.email_address.trim().toLowerCase()).filter(Boolean)
    );
    const seenBatch = new Set<string>();
    const ts = nowIso();
    const created: BulkEmailContact[] = records.map((rec: Record<string, any>) => {
      const company_name = String(rec.company_name || '').trim();
      const company_sector = String(rec.company_sector || '').trim();
      const email_address = String(rec.email_address || '').trim().toLowerCase();
      let validation_status: BulkEmailContact['validation_status'] = 'Valid';
      if (!company_name || !email_address) validation_status = 'Incomplete';
      else if (!BULK_EMAIL_RE.test(email_address)) validation_status = 'Invalid';
      else if (existingEmails.has(email_address) || seenBatch.has(email_address))
        validation_status = 'Duplicate';
      else if (!company_sector) validation_status = 'Incomplete';

      if (email_address && BULK_EMAIL_RE.test(email_address)) seenBatch.add(email_address);
      return {
        contact_id: makeId('cnt'),
        user_id: 'local',
        company_name,
        company_sector,
        email_address,
        validation_status,
        campaign_id: null,
        contact_status: 'Pending',
        last_contacted: null,
        created_at: ts,
        updated_at: ts,
      };
    });
    state.bulk.contacts.unshift(...created);
    saveState(state);
    return { contacts: created } as T;
  }

  const bulkContactMatch = path.match(/^\/api\/bulk\/contacts\/([^/]+)$/);
  if (bulkContactMatch) {
    const id = decodeURIComponent(bulkContactMatch[1]);
    const idx = state.bulk.contacts.findIndex((c) => c.contact_id === id);
    if (method === 'PATCH') {
      if (idx === -1) throw new Error('Contact not found.');
      const existing = state.bulk.contacts[idx];
      const nextCompany = String(body.company_name ?? existing.company_name).trim();
      const nextSector = String(body.company_sector ?? existing.company_sector).trim();
      const nextEmail = String(body.email_address ?? existing.email_address).trim().toLowerCase();
      const otherEmails = new Set(
        state.bulk.contacts
          .filter((c) => c.contact_id !== id)
          .map((c) => c.email_address.trim().toLowerCase())
          .filter(Boolean)
      );
      let validation_status = body.validation_status ?? existing.validation_status;
      if (body.company_name !== undefined || body.company_sector !== undefined || body.email_address !== undefined) {
        if (!nextCompany || !nextEmail) validation_status = 'Incomplete';
        else if (!BULK_EMAIL_RE.test(nextEmail)) validation_status = 'Invalid';
        else if (otherEmails.has(nextEmail)) validation_status = 'Duplicate';
        else if (!nextSector) validation_status = 'Incomplete';
        else validation_status = 'Valid';
      }
      const updated: BulkEmailContact = {
        ...existing,
        ...body,
        company_name: nextCompany,
        company_sector: nextSector,
        email_address: nextEmail,
        validation_status,
        updated_at: nowIso(),
      };
      state.bulk.contacts[idx] = updated;
      saveState(state);
      return updated as T;
    }
    if (method === 'DELETE') {
      state.bulk.contacts = state.bulk.contacts.filter((c) => c.contact_id !== id);
      saveState(state);
      return { ok: true } as T;
    }
  }

  if (method === 'POST' && path === '/api/bulk/drafts') {
    const contactIds: string[] = Array.isArray(body.contact_ids) ? body.contact_ids : [];
    const selected = state.bulk.contacts.filter((c) => contactIds.includes(c.contact_id));
    const ts = nowIso();
    const campaignId = body.campaign_id || makeId('cmp');
    const existingIdx = state.bulk.campaigns.findIndex((c) => c.campaign_id === campaignId);
    const campaign: BulkEmailCampaign = {
      campaign_id: campaignId,
      user_id: 'local',
      campaign_name: String(body.campaign_name || 'Untitled Campaign'),
      email_subject: String(body.subject || ''),
      email_body: sanitizeEmailHtml(String(body.html_body || '')),
      total_contacts: state.bulk.contacts.length,
      selected_contacts: selected.length,
      draft_count: selected.length,
      sent_count: 0,
      failed_count: 0,
      campaign_status: 'Drafted',
      created_at: existingIdx >= 0 ? state.bulk.campaigns[existingIdx].created_at : ts,
      updated_at: ts,
    };
    const logs: BulkEmailLog[] = [];
    const results = selected.map((c) => {
      const cIdx = state.bulk.contacts.findIndex((item) => item.contact_id === c.contact_id);
      if (cIdx !== -1 && c.contact_status !== 'Sent') {
        state.bulk.contacts[cIdx].contact_status = 'Drafted';
        state.bulk.contacts[cIdx].campaign_id = campaignId;
        state.bulk.contacts[cIdx].updated_at = ts;
      }
      const log: BulkEmailLog = {
        log_id: makeId('blog'),
        campaign_id: campaignId,
        contact_id: c.contact_id,
        user_id: 'local',
        company_name: c.company_name,
        recipient_email: c.email_address,
        email_subject: campaign.email_subject,
        gmail_message_id: null,
        gmail_draft_id: `local_draft_${c.contact_id}`,
        action_type: 'Draft',
        send_status: 'Drafted',
        error_message: null,
        created_at: ts,
        sent_at: null,
      };
      logs.push(log);
      return {
        contact_id: c.contact_id,
        company_name: c.company_name,
        email_address: c.email_address,
        status: 'Drafted' as const,
        gmail_draft_id: log.gmail_draft_id,
        message: 'Saved locally (sign in with Google to save inside Gmail Drafts).',
      };
    });
    state.bulk.logs.unshift(...logs);
    const stats = summarizeBulkCampaign(campaignId, state.bulk.logs);
    campaign.draft_count = stats.draftCount;
    campaign.sent_count = stats.sentCount;
    campaign.failed_count = stats.failedCount;
    if (existingIdx >= 0) state.bulk.campaigns[existingIdx] = campaign;
    else state.bulk.campaigns.unshift(campaign);
    saveState(state);
    return { campaign, results, logs } as T;
  }

  if (method === 'POST' && path === '/api/bulk/send') {
    const contactIds: string[] = Array.isArray(body.contact_ids) ? body.contact_ids : [];
    const selected = state.bulk.contacts.filter((c) => contactIds.includes(c.contact_id));
    if (selected.length === 0) throw new Error('Select at least one company contact.');
    if (selected.length > 25) {
      throw new Error('Send up to 25 contacts per batch in no-login mode.');
    }

    const ts = nowIso();
    const campaignId = body.campaign_id || makeId('cmp');
    const existingIdx = state.bulk.campaigns.findIndex((c) => c.campaign_id === campaignId);
    const resumeEntry = body.resume_id
      ? state.resumes.find((r) => r.id === body.resume_id) ?? null
      : null;

    const alreadySent = new Set(
      state.bulk.logs
        .filter((l) => l.campaign_id === campaignId && l.action_type === 'Send' && l.send_status === 'Success' && l.contact_id)
        .map((l) => l.contact_id!)
    );

    const eligible = selected.filter(
      (c) =>
        c.contact_status !== 'Unsubscribed' &&
        c.contact_status !== 'Do Not Contact' &&
        !alreadySent.has(c.contact_id)
    );

    const resp = await fetch('/api/public/send-bulk', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...siteAuthHeaders() },
      body: JSON.stringify({
        campaign_id: campaignId,
        subject: body.subject,
        html_body: body.html_body,
        sender_name: state.profile.candidate_name,
        sender_phone: state.profile.phone,
        job_role: body.job_role || '',
        include_signature: body.include_signature,
        signature: body.signature ?? state.profile.email_signature,
        include_opt_out: body.include_opt_out,
        confirmed: true,
        attachment: resumeEntry
          ? { file_name: resumeEntry.file_name, content_base64: resumeEntry.content_base64 }
          : null,
        recipients: eligible.map((c) => ({
          contact_id: c.contact_id,
          company_name: c.company_name,
          company_sector: c.company_sector,
          email_address: c.email_address,
        })),
      }),
    });

    const data = (await resp.json().catch(() => ({}))) as {
      ok?: boolean;
      error?: string;
      results?: Array<{
        contact_id: string;
        company_name: string;
        email_address: string;
        status: 'Sent' | 'Skipped' | 'Failed';
        gmail_message_id: string | null;
        message: string;
      }>;
    };

    if (!resp.ok || !data.ok) {
      throw new Error(data.error || 'Bulk email send failed.');
    }

    const serverResults = data.results ?? [];
    const logs: BulkEmailLog[] = [];
    for (const r of serverResults) {
      const cIdx = state.bulk.contacts.findIndex((c) => c.contact_id === r.contact_id);
      if (cIdx !== -1) {
        state.bulk.contacts[cIdx].campaign_id = campaignId;
        state.bulk.contacts[cIdx].contact_status =
          r.status === 'Sent' ? 'Sent' : r.status === 'Failed' ? 'Failed' : state.bulk.contacts[cIdx].contact_status;
        if (r.status === 'Sent') state.bulk.contacts[cIdx].last_contacted = nowIso();
        state.bulk.contacts[cIdx].updated_at = nowIso();
      }
      logs.push({
        log_id: makeId('blog'),
        campaign_id: campaignId,
        contact_id: r.contact_id,
        user_id: 'local',
        company_name: r.company_name,
        recipient_email: r.email_address,
        email_subject: String(body.subject || ''),
        gmail_message_id: r.gmail_message_id,
        gmail_draft_id: null,
        action_type: 'Send',
        send_status: r.status === 'Sent' ? 'Success' : r.status === 'Failed' ? 'Failed' : 'Skipped',
        error_message: r.status === 'Failed' ? r.message : null,
        created_at: ts,
        sent_at: r.status === 'Sent' ? nowIso() : null,
      });
    }

    state.bulk.logs.unshift(...logs);
    const stats = summarizeBulkCampaign(campaignId, state.bulk.logs);
    const campaign: BulkEmailCampaign = {
      campaign_id: campaignId,
      user_id: 'local',
      campaign_name: String(body.campaign_name || 'Untitled Campaign'),
      email_subject: String(body.subject || ''),
      email_body: sanitizeEmailHtml(String(body.html_body || '')),
      total_contacts: state.bulk.contacts.length,
      selected_contacts: selected.length,
      draft_count: stats.draftCount,
      sent_count: stats.sentCount,
      failed_count: stats.failedCount,
      campaign_status:
        stats.failedCount > 0 && stats.sentCount === 0
          ? 'Failed'
          : stats.failedCount > 0
            ? 'Partial'
            : 'Completed',
      created_at: existingIdx >= 0 ? state.bulk.campaigns[existingIdx].created_at : ts,
      updated_at: ts,
    };
    if (existingIdx >= 0) state.bulk.campaigns[existingIdx] = campaign;
    else state.bulk.campaigns.unshift(campaign);
    saveState(state);

    return { campaign, results: serverResults, logs } as T;
  }

  throw new Error(`Unsupported local action: ${method} ${path}`);
}

export function downloadLocalResumeBlob(resumeId: string, filename: string): void {
  const state = loadState();
  const entry = state.resumes.find((r) => r.id === resumeId);
  if (!entry) throw new Error('Resume not found.');
  const blob = base64ToBlob(entry.content_base64, entry.mime_type);
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename || entry.file_name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export function previewLocalResumeObjectUrl(resumeId: string): string {
  const state = loadState();
  const entry = state.resumes.find((r) => r.id === resumeId);
  if (!entry) throw new Error('Resume not found.');
  const blob = base64ToBlob(entry.content_base64, entry.mime_type);
  return URL.createObjectURL(blob);
}
