import crypto from 'crypto';
import { createSystemTemplates } from '../shared/templateEngine.ts';
import type {
  AppNotification,
  ApplicationStage,
  CandidateProfile,
  EmailLog,
  EmailStatus,
  EmailTemplate,
  FollowUpReminder,
  IntegrationStatus,
  JobApplication,
  ResumeFile,
  Salutation,
  WorkflowExecutionLog,
  WorkflowSetting,
  WorkspaceBootstrap,
} from '../shared/types.ts';
import type { VerifiedUser } from './auth.ts';
import {
  deletePrivateDriveFile,
  downloadPrivateDriveFile,
  ensureHrverseDriveFolders,
  getConfiguredDriveRootFolderId,
  renamePrivateDriveFile,
  uploadPrivateDriveFile,
} from './googleDrive.ts';
import {
  appendSheetRows,
  batchReadAllSheets,
  clearSpreadsheetCacheForUser,
  deleteSheetRows,
  ensureHrverseSpreadsheet,
  readSheetRows,
  SHEET_SCHEMAS,
  SPREADSHEET_TITLE,
  getConfiguredSpreadsheetId,
  updateSheetRow,
  type SheetName,
} from './googleSheets.ts';

function nowIso(): string {
  return new Date().toISOString();
}

function asBool(val: string | undefined, fallback = false): boolean {
  if (val === undefined || val === '') return fallback;
  return val.toUpperCase() === 'TRUE' || val === '1' || val.toLowerCase() === 'yes';
}

function asNum(val: string | undefined, fallback: number): number {
  const n = Number(val);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function parseStepOrder(raw: string | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function defaultWorkflowSettings(userId: string): Omit<WorkflowSetting, 'id' | 'updated_at'>[] {
  return [
    {
      user_id: userId,
      workflow_key: 'application_send_pipeline',
      name: 'Application Submission Pipeline',
      description:
        'Validates recruiter fields, renders the selected HTML email template, requests explicit user confirmation, sends through Gmail API, logs tracking details in Google Sheets, and schedules a follow-up reminder.',
      is_enabled: true,
      require_confirmation: true,
      auto_follow_up_days: 5,
      max_retry_attempts: 3,
      step_order: [
        'Validate Fields',
        'Render HTML Template',
        'Save to Google Sheets',
        'Confirm Email Details',
        'Send Using Gmail',
        'Log Delivery Status',
        'Create Follow-up Reminder',
      ],
    },
    {
      user_id: userId,
      workflow_key: 'failed_email_safeguard',
      name: 'Failed Email Safeguard',
      description:
        'Preserves the application record and failure reason in Google Sheets whenever Gmail sending fails, allowing manual retry without losing data.',
      is_enabled: true,
      require_confirmation: true,
      auto_follow_up_days: 2,
      max_retry_attempts: 3,
      step_order: [
        'Capture API Error',
        'Preserve Record in Sheets',
        'Log Failure Reason',
        'Create Notification',
        'Await Manual Retry',
      ],
    },
  ];
}

// ---------- Row Mappers ----------

function rowToProfile(
  userRow: Record<string, string> | undefined,
  prefRow: Record<string, string> | undefined,
  user: VerifiedUser
): CandidateProfile {
  const createdAt = userRow?.created_at || nowIso();
  return {
    id: user.uid,
    user_id: user.uid,
    candidate_name: userRow?.candidate_name || user.displayName || user.email.split('@')[0],
    preferred_salutation: (userRow?.preferred_salutation as Salutation) || '',
    phone: userRow?.phone || '',
    email: userRow?.email || user.email,
    portfolio_url: userRow?.portfolio_url || '',
    linkedin_url: userRow?.linkedin_url || '',
    professional_summary: userRow?.professional_summary || '',
    email_signature: userRow?.email_signature || '',
    default_template_id: userRow?.default_template_id || null,
    default_resume_id: userRow?.default_resume_id || null,
    time_zone: userRow?.time_zone || 'Asia/Kolkata',
    default_follow_up_days: asNum(prefRow?.auto_follow_up_days, 5),
    notify_overdue_follow_ups: asBool(prefRow?.notify_overdue_follow_ups, true),
    notify_failed_emails: asBool(prefRow?.notify_failed_emails, true),
    notify_sent_confirmations: asBool(prefRow?.notify_sent_confirmations, true),
    auto_create_follow_up: asBool(prefRow?.auto_create_follow_up, true),
    updated_at: userRow?.updated_at || createdAt,
    created_at: createdAt,
  };
}

function rowToApplication(d: Record<string, string>): JobApplication {
  return {
    id: d.application_id,
    user_id: d.user_id,
    salutation: (d.salutation as Salutation) || '',
    recruiter_name: d.recruiter_name || '',
    company_name: d.company_name || '',
    job_role: d.job_role || '',
    recruiter_email: d.recruiter_email || '',
    recruiter_phone: d.recruiter_phone || '',
    job_source: d.job_source_url || '',
    job_description: d.job_description || '',
    company_website: d.company_website || '',
    company_location: d.company_location || '',
    additional_notes: d.additional_notes || '',
    template_id: d.template_id || null,
    resume_id: d.resume_id || null,
    email_subject: d.email_subject || '',
    email_html_override: d.email_html_override || null,
    email_status: (d.email_status as EmailStatus) || 'Pending',
    application_stage: (d.application_status as ApplicationStage) || 'Pending',
    gmail_message_id: d.gmail_message_id || null,
    gmail_thread_id: d.gmail_thread_id || null,
    idempotency_key: d.idempotency_key || d.application_id,
    sent_at: d.sent_at || null,
    follow_up_date: d.follow_up_date || null,
    last_error: d.last_error || null,
    created_at: d.created_at || nowIso(),
    updated_at: d.updated_at || nowIso(),
  };
}

function applicationToRow(a: JobApplication): Record<string, unknown> {
  return {
    application_id: a.id,
    user_id: a.user_id,
    recruiter_name: a.recruiter_name,
    company_name: a.company_name,
    job_role: a.job_role,
    recruiter_email: a.recruiter_email,
    salutation: a.salutation,
    recruiter_phone: a.recruiter_phone,
    job_source_url: a.job_source,
    job_description: a.job_description,
    company_website: a.company_website,
    company_location: a.company_location,
    additional_notes: a.additional_notes,
    template_id: a.template_id ?? '',
    resume_id: a.resume_id ?? '',
    email_subject: a.email_subject,
    email_html_override: a.email_html_override ?? '',
    application_status: a.application_stage,
    email_status: a.email_status,
    gmail_message_id: a.gmail_message_id ?? '',
    gmail_thread_id: a.gmail_thread_id ?? '',
    idempotency_key: a.idempotency_key,
    sent_at: a.sent_at ?? '',
    follow_up_date: a.follow_up_date ?? '',
    last_error: a.last_error ?? '',
    created_at: a.created_at,
    updated_at: a.updated_at,
  };
}

function rowToTemplate(d: Record<string, string>): EmailTemplate {
  return {
    id: d.template_id,
    user_id: d.user_id,
    name: d.name || '',
    category: (d.category as EmailTemplate['category']) || 'HR Executive',
    subject_template: d.subject_template || '',
    html_body: d.html_body || '',
    is_default: asBool(d.is_default, false),
    is_system_preset: asBool(d.is_system_preset, false),
    created_at: d.created_at || nowIso(),
    updated_at: d.updated_at || nowIso(),
  };
}

function templateToRow(t: EmailTemplate): Record<string, unknown> {
  return {
    template_id: t.id,
    user_id: t.user_id,
    name: t.name,
    category: t.category,
    subject_template: t.subject_template,
    html_body: t.html_body,
    is_default: t.is_default,
    is_system_preset: t.is_system_preset,
    created_at: t.created_at,
    updated_at: t.updated_at,
  };
}

function rowToEmailLog(d: Record<string, string>): EmailLog {
  return {
    id: d.email_id,
    user_id: d.user_id,
    application_id: d.application_id || null,
    recipient_email: d.recipient_email || '',
    company_name: d.company_name || '',
    job_role: d.job_role || '',
    subject: d.subject || '',
    gmail_message_id: d.gmail_message_id || null,
    gmail_thread_id: d.gmail_thread_id || null,
    idempotency_key: d.idempotency_key || d.email_id,
    email_status: (d.message_status as EmailStatus) || 'Pending',
    error_message: d.error_message || null,
    resume_filename: d.resume_filename || null,
    sent_at: d.sent_at || null,
    created_at: d.created_at || nowIso(),
  };
}

function rowToResume(d: Record<string, string>): ResumeFile {
  return {
    id: d.resume_id,
    user_id: d.user_id,
    file_name: d.original_filename || 'resume.pdf',
    display_label: d.display_label || d.original_filename || 'Resume',
    mime_type: d.mime_type || 'application/pdf',
    size_bytes: Number(d.file_size || 0),
    storage_path: d.google_drive_file_id || '',
    google_drive_file_id: d.google_drive_file_id || '',
    storage_provider: 'google_drive',
    is_default: asBool(d.is_default, false),
    created_at: d.uploaded_at || nowIso(),
    updated_at: d.updated_at || d.uploaded_at || nowIso(),
  };
}

function resumeToRow(r: ResumeFile): Record<string, unknown> {
  return {
    resume_id: r.id,
    user_id: r.user_id,
    display_label: r.display_label,
    original_filename: r.file_name,
    google_drive_file_id: r.google_drive_file_id,
    mime_type: r.mime_type,
    file_size: r.size_bytes,
    is_default: r.is_default,
    uploaded_at: r.created_at,
    updated_at: r.updated_at,
  };
}

function rowToFollowUp(d: Record<string, string>): FollowUpReminder {
  return {
    id: d.reminder_id,
    user_id: d.user_id,
    application_id: d.application_id || '',
    company_name: d.company_name || '',
    job_role: d.job_role || '',
    recruiter_email: d.recruiter_email || '',
    due_date: d.due_date || '',
    notes: d.notes || '',
    status: (d.status as FollowUpReminder['status']) || 'Pending',
    completed_at: d.completed_at || null,
    created_at: d.created_at || nowIso(),
    updated_at: d.updated_at || nowIso(),
  };
}

function followUpToRow(f: FollowUpReminder): Record<string, unknown> {
  return {
    reminder_id: f.id,
    user_id: f.user_id,
    application_id: f.application_id,
    company_name: f.company_name,
    job_role: f.job_role,
    recruiter_email: f.recruiter_email,
    due_date: f.due_date,
    notes: f.notes,
    status: f.status,
    completed_at: f.completed_at ?? '',
    created_at: f.created_at,
    updated_at: f.updated_at,
  };
}

function rowToWorkflowSetting(d: Record<string, string>): WorkflowSetting {
  return {
    id: d.setting_id,
    user_id: d.user_id,
    workflow_key: d.setting_key || '',
    name: d.name || '',
    description: d.description || '',
    is_enabled: asBool(d.is_enabled, true),
    require_confirmation: asBool(d.require_confirmation, true),
    auto_follow_up_days: asNum(d.auto_follow_up_days, 5),
    max_retry_attempts: asNum(d.max_retry_attempts, 3),
    step_order: parseStepOrder(d.step_order_json),
    updated_at: d.updated_at || nowIso(),
  };
}

function workflowSettingToRow(w: WorkflowSetting): Record<string, unknown> {
  return {
    setting_id: w.id,
    user_id: w.user_id,
    setting_type: 'workflow',
    setting_key: w.workflow_key,
    name: w.name,
    description: w.description,
    is_enabled: w.is_enabled,
    require_confirmation: w.require_confirmation,
    auto_follow_up_days: w.auto_follow_up_days,
    max_retry_attempts: w.max_retry_attempts,
    step_order_json: JSON.stringify(w.step_order),
    notify_overdue_follow_ups: '',
    notify_failed_emails: '',
    notify_sent_confirmations: '',
    auto_create_follow_up: '',
    updated_at: w.updated_at,
  };
}

function rowToWorkflowLog(d: Record<string, string>): WorkflowExecutionLog {
  return {
    id: d.log_id,
    user_id: d.user_id,
    workflow_key: d.workflow_key || '',
    application_id: d.application_id || null,
    step_name: d.step_name || '',
    status: (d.status as WorkflowExecutionLog['status']) || 'Pending',
    message: d.message || '',
    created_at: d.created_at || nowIso(),
  };
}

function rowToNotification(d: Record<string, string>): AppNotification {
  return {
    id: d.notification_id,
    user_id: d.user_id,
    title: d.title || '',
    message: d.message || '',
    category: (d.category as AppNotification['category']) || 'system',
    is_read: asBool(d.is_read, false),
    related_application_id: d.related_application_id || null,
    created_at: d.created_at || nowIso(),
  };
}

function sortDesc<T extends { created_at: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => b.created_at.localeCompare(a.created_at));
}

// ---------- Integration Check ----------

export async function checkGoogleIntegrationStatus(
  userId?: string,
  accessToken?: string,
  gmailEmail?: string
): Promise<IntegrationStatus> {
  const checkedAt = nowIso();
  if (!userId || !accessToken) {
    return {
      databaseProvider: 'google_sheets',
      sheetsConnected: false,
      spreadsheetId: getConfiguredSpreadsheetId() || null,
      spreadsheetTitle: SPREADSHEET_TITLE,
      sheetsError: 'Sign in with Google to connect HRVerse Database in Google Sheets.',
      storageProvider: 'google_drive',
      driveConnected: false,
      driveFolderId: getConfiguredDriveRootFolderId() || null,
      driveError: 'Google authorization is required to access your bound Drive folder.',
      gmailConnected: false,
      gmailEmail: gmailEmail || '',
      lastCheckedAt: checkedAt,
      missingVariables: [],
    };
  }

  let sheetsConnected = false;
  let spreadsheetId: string | null = null;
  let sheetsError: string | null = null;
  let driveConnected = false;
  let driveFolderId: string | null = null;
  let driveError: string | null = null;

  try {
    const folders = await ensureHrverseDriveFolders(accessToken, userId);
    driveConnected = true;
    driveFolderId = folders.userFolderId;
  } catch (err) {
    driveError = err instanceof Error ? err.message : 'Unable to reach Google Drive API.';
  }

  try {
    const sheetInfo = await ensureHrverseSpreadsheet(accessToken, userId);
    sheetsConnected = true;
    spreadsheetId = sheetInfo.spreadsheetId;
    if (!driveFolderId) driveFolderId = sheetInfo.userFolderId;
  } catch (err) {
    sheetsError = err instanceof Error ? err.message : 'Unable to reach Google Sheets API.';
  }

  return {
    databaseProvider: 'google_sheets',
    sheetsConnected,
    spreadsheetId,
    spreadsheetTitle: SPREADSHEET_TITLE,
    sheetsError,
    storageProvider: 'google_drive',
    driveConnected,
    driveFolderId,
    driveError,
    gmailConnected: Boolean(accessToken),
    gmailEmail: gmailEmail || '',
    lastCheckedAt: checkedAt,
    missingVariables: [],
  };
}

export function resetUserSheetCache(userId: string) {
  clearSpreadsheetCacheForUser(userId);
}

// ---------- Workspace Bootstrap ----------

export async function ensureUserWorkspace(
  user: VerifiedUser,
  accessToken: string
): Promise<WorkspaceBootstrap> {
  const { spreadsheetId, userFolderId } = await ensureHrverseSpreadsheet(accessToken, user.uid);
  const allNames = Object.keys(SHEET_SCHEMAS) as SheetName[];
  const sheetsData = await batchReadAllSheets(accessToken, spreadsheetId, allNames);

  const userRows = (sheetsData.Users ?? []).filter((r) => r.data.user_id === user.uid);
  const userSettingsRows = (sheetsData.Settings ?? []).filter((r) => r.data.user_id === user.uid);
  const userTemplatesRows = (sheetsData.Email_Templates ?? []).filter((r) => r.data.user_id === user.uid);

  const timestamp = nowIso();

  const seedWrites: Promise<void>[] = [];

  // Seed default HR templates if none exist yet for this user
  let templates: EmailTemplate[] = userTemplatesRows.map((r) => rowToTemplate(r.data));
  if (templates.length === 0) {
    const seeded = createSystemTemplates(user.uid).map((tpl) => ({
      ...tpl,
      id: crypto.randomUUID(),
      created_at: timestamp,
      updated_at: timestamp,
    }));
    seedWrites.push(
      appendSheetRows(
        accessToken,
        spreadsheetId,
        'Email_Templates',
        seeded.map((t) => templateToRow(t))
      )
    );
    templates = seeded;
  }

  // Seed workflow settings and user preferences row if missing
  let workflowSettings: WorkflowSetting[] = userSettingsRows
    .filter((r) => r.data.setting_type === 'workflow')
    .map((r) => rowToWorkflowSetting(r.data));

  let prefRow = userSettingsRows.find((r) => r.data.setting_type === 'preferences')?.data;

  const settingsToAppend: Record<string, unknown>[] = [];
  if (workflowSettings.length === 0) {
    const defaults = defaultWorkflowSettings(user.uid).map((wf) => ({
      ...wf,
      id: crypto.randomUUID(),
      updated_at: timestamp,
    }));
    settingsToAppend.push(...defaults.map((w) => workflowSettingToRow(w)));
    workflowSettings = defaults;
  }

  if (!prefRow) {
    const defaultPref: Record<string, unknown> = {
      setting_id: crypto.randomUUID(),
      user_id: user.uid,
      setting_type: 'preferences',
      setting_key: 'user_preferences',
      name: 'Workspace Preferences',
      description: 'Default follow-up interval and notification preferences.',
      is_enabled: true,
      require_confirmation: true,
      auto_follow_up_days: 5,
      max_retry_attempts: 3,
      step_order_json: '[]',
      notify_overdue_follow_ups: true,
      notify_failed_emails: true,
      notify_sent_confirmations: true,
      auto_create_follow_up: true,
      updated_at: timestamp,
    };
    settingsToAppend.push(defaultPref);
    prefRow = Object.fromEntries(Object.entries(defaultPref).map(([k, v]) => [k, String(v)]));
  }

  if (settingsToAppend.length > 0) {
    seedWrites.push(appendSheetRows(accessToken, spreadsheetId, 'Settings', settingsToAppend));
  }

  // Seed user row in Users tab if missing
  let userRowData = userRows[0]?.data;
  if (!userRowData) {
    const defaultTemplate = templates.find((t) => t.is_default) ?? templates[0];
    const newUserRow: Record<string, unknown> = {
      user_id: user.uid,
      email: user.email,
      candidate_name: user.displayName || user.email.split('@')[0],
      preferred_salutation: '',
      phone: '',
      portfolio_url: '',
      linkedin_url: '',
      professional_summary: '',
      email_signature: '',
      default_template_id: defaultTemplate?.id ?? '',
      default_resume_id: '',
      time_zone: 'Asia/Kolkata',
      created_at: timestamp,
      updated_at: timestamp,
    };
    seedWrites.push(appendSheetRows(accessToken, spreadsheetId, 'Users', [newUserRow]));
    userRowData = Object.fromEntries(Object.entries(newUserRow).map(([k, v]) => [k, String(v)]));
  }

  if (seedWrites.length > 0) {
    await Promise.all(seedWrites);
  }

  const profile = rowToProfile(userRowData, prefRow, user);

  const applications = sortDesc(
    (sheetsData.Job_Applications ?? [])
      .filter((r) => r.data.user_id === user.uid)
      .map((r) => rowToApplication(r.data))
  );

  const emailLogs = sortDesc(
    (sheetsData.Email_Tracking ?? [])
      .filter((r) => r.data.user_id === user.uid)
      .map((r) => rowToEmailLog(r.data))
  );

  const resumes = sortDesc(
    (sheetsData.Resume_Records ?? [])
      .filter((r) => r.data.user_id === user.uid)
      .map((r) => rowToResume(r.data))
  );

  const followUps = [...(sheetsData.Follow_Up_Reminders ?? [])]
    .filter((r) => r.data.user_id === user.uid)
    .map((r) => rowToFollowUp(r.data))
    .sort((a, b) => a.due_date.localeCompare(b.due_date));

  const workflowLogs = sortDesc(
    (sheetsData.Workflow_Logs ?? [])
      .filter((r) => r.data.user_id === user.uid)
      .map((r) => rowToWorkflowLog(r.data))
  ).slice(0, 100);

  const notifications = sortDesc(
    (sheetsData.Notifications ?? [])
      .filter((r) => r.data.user_id === user.uid)
      .map((r) => rowToNotification(r.data))
  ).slice(0, 60);

  const integrations: IntegrationStatus = {
    databaseProvider: 'google_sheets',
    sheetsConnected: true,
    spreadsheetId,
    spreadsheetTitle: SPREADSHEET_TITLE,
    sheetsError: null,
    storageProvider: 'google_drive',
    driveConnected: true,
    driveFolderId: userFolderId,
    driveError: null,
    gmailConnected: true,
    gmailEmail: user.email,
    lastCheckedAt: nowIso(),
    missingVariables: [],
  };

  return {
    profile,
    applications,
    templates,
    emailLogs,
    followUps,
    resumes,
    workflowSettings,
    workflowLogs,
    notifications,
    integrations,
  };
}

// ---------- Profile ----------

export async function upsertProfile(
  user: VerifiedUser,
  accessToken: string,
  updates: Partial<CandidateProfile>
): Promise<CandidateProfile> {
  const { spreadsheetId } = await ensureHrverseSpreadsheet(accessToken, user.uid);
  const [userRows, settingsRows] = await Promise.all([
    readSheetRows(accessToken, spreadsheetId, 'Users'),
    readSheetRows(accessToken, spreadsheetId, 'Settings'),
  ]);

  const existingUserRow = userRows.find((r) => r.data.user_id === user.uid);
  const existingPrefRow = settingsRows.find(
    (r) => r.data.user_id === user.uid && r.data.setting_type === 'preferences'
  );

  const timestamp = nowIso();
  const mergedUser: Record<string, unknown> = {
    user_id: user.uid,
    email: updates.email ?? existingUserRow?.data.email ?? user.email,
    candidate_name: updates.candidate_name ?? existingUserRow?.data.candidate_name ?? user.displayName,
    preferred_salutation: updates.preferred_salutation ?? existingUserRow?.data.preferred_salutation ?? '',
    phone: updates.phone ?? existingUserRow?.data.phone ?? '',
    portfolio_url: updates.portfolio_url ?? existingUserRow?.data.portfolio_url ?? '',
    linkedin_url: updates.linkedin_url ?? existingUserRow?.data.linkedin_url ?? '',
    professional_summary: updates.professional_summary ?? existingUserRow?.data.professional_summary ?? '',
    email_signature: updates.email_signature ?? existingUserRow?.data.email_signature ?? '',
    default_template_id:
      updates.default_template_id !== undefined
        ? updates.default_template_id ?? ''
        : existingUserRow?.data.default_template_id ?? '',
    default_resume_id:
      updates.default_resume_id !== undefined
        ? updates.default_resume_id ?? ''
        : existingUserRow?.data.default_resume_id ?? '',
    time_zone: updates.time_zone ?? existingUserRow?.data.time_zone ?? 'Asia/Kolkata',
    created_at: existingUserRow?.data.created_at ?? timestamp,
    updated_at: timestamp,
  };

  if (existingUserRow) {
    await updateSheetRow(accessToken, spreadsheetId, 'Users', existingUserRow.rowIndex, mergedUser);
  } else {
    await appendSheetRows(accessToken, spreadsheetId, 'Users', [mergedUser]);
  }

  const mergedPref: Record<string, unknown> = {
    setting_id: existingPrefRow?.data.setting_id ?? crypto.randomUUID(),
    user_id: user.uid,
    setting_type: 'preferences',
    setting_key: 'user_preferences',
    name: 'Workspace Preferences',
    description: 'Default follow-up interval and notification preferences.',
    is_enabled: true,
    require_confirmation: true,
    auto_follow_up_days:
      updates.default_follow_up_days ?? asNum(existingPrefRow?.data.auto_follow_up_days, 5),
    max_retry_attempts: asNum(existingPrefRow?.data.max_retry_attempts, 3),
    step_order_json: '[]',
    notify_overdue_follow_ups:
      updates.notify_overdue_follow_ups ?? asBool(existingPrefRow?.data.notify_overdue_follow_ups, true),
    notify_failed_emails:
      updates.notify_failed_emails ?? asBool(existingPrefRow?.data.notify_failed_emails, true),
    notify_sent_confirmations:
      updates.notify_sent_confirmations ?? asBool(existingPrefRow?.data.notify_sent_confirmations, true),
    auto_create_follow_up:
      updates.auto_create_follow_up ?? asBool(existingPrefRow?.data.auto_create_follow_up, true),
    updated_at: timestamp,
  };

  if (existingPrefRow) {
    await updateSheetRow(accessToken, spreadsheetId, 'Settings', existingPrefRow.rowIndex, mergedPref);
  } else {
    await appendSheetRows(accessToken, spreadsheetId, 'Settings', [mergedPref]);
  }

  return rowToProfile(
    Object.fromEntries(Object.entries(mergedUser).map(([k, v]) => [k, String(v)])),
    Object.fromEntries(Object.entries(mergedPref).map(([k, v]) => [k, String(v)])),
    user
  );
}

// ---------- Applications ----------

export async function findApplicationByIdempotency(
  userId: string,
  accessToken: string,
  key: string
): Promise<JobApplication | null> {
  const { spreadsheetId } = await ensureHrverseSpreadsheet(accessToken, userId);
  const rows = await readSheetRows(accessToken, spreadsheetId, 'Job_Applications');
  const found = rows.find((r) => r.data.user_id === userId && r.data.idempotency_key === key);
  return found ? rowToApplication(found.data) : null;
}

export async function getApplicationById(
  userId: string,
  accessToken: string,
  applicationId: string
): Promise<JobApplication | null> {
  const { spreadsheetId } = await ensureHrverseSpreadsheet(accessToken, userId);
  const rows = await readSheetRows(accessToken, spreadsheetId, 'Job_Applications');
  const found = rows.find((r) => r.data.user_id === userId && r.data.application_id === applicationId);
  return found ? rowToApplication(found.data) : null;
}

export async function saveApplication(
  userId: string,
  accessToken: string,
  input: Omit<JobApplication, 'id' | 'user_id' | 'created_at' | 'updated_at'>
): Promise<JobApplication> {
  const { spreadsheetId } = await ensureHrverseSpreadsheet(accessToken, userId);
  const timestamp = nowIso();
  const record: JobApplication = {
    ...input,
    id: crypto.randomUUID(),
    user_id: userId,
    created_at: timestamp,
    updated_at: timestamp,
  };
  await appendSheetRows(accessToken, spreadsheetId, 'Job_Applications', [applicationToRow(record)]);
  return record;
}

export async function updateApplication(
  userId: string,
  accessToken: string,
  applicationId: string,
  updates: Partial<JobApplication>
): Promise<JobApplication> {
  const { spreadsheetId } = await ensureHrverseSpreadsheet(accessToken, userId);
  const rows = await readSheetRows(accessToken, spreadsheetId, 'Job_Applications');
  const target = rows.find((r) => r.data.user_id === userId && r.data.application_id === applicationId);
  if (!target) throw new Error('Application not found.');
  const merged: JobApplication = {
    ...rowToApplication(target.data),
    ...updates,
    id: applicationId,
    user_id: userId,
    updated_at: nowIso(),
  };
  await updateSheetRow(accessToken, spreadsheetId, 'Job_Applications', target.rowIndex, applicationToRow(merged));
  return merged;
}

export async function deleteApplication(
  userId: string,
  accessToken: string,
  applicationId: string
): Promise<void> {
  const { spreadsheetId, sheetIds } = await ensureHrverseSpreadsheet(accessToken, userId);
  const [appRows, fuRows] = await Promise.all([
    readSheetRows(accessToken, spreadsheetId, 'Job_Applications'),
    readSheetRows(accessToken, spreadsheetId, 'Follow_Up_Reminders'),
  ]);

  const toDeleteApp = appRows
    .filter((r) => r.data.user_id === userId && r.data.application_id === applicationId)
    .map((r) => r.rowIndex);
  if (toDeleteApp.length > 0 && sheetIds.Job_Applications !== undefined) {
    await deleteSheetRows(accessToken, spreadsheetId, sheetIds.Job_Applications, toDeleteApp);
  }

  const toDeleteFu = fuRows
    .filter((r) => r.data.user_id === userId && r.data.application_id === applicationId)
    .map((r) => r.rowIndex);
  if (toDeleteFu.length > 0 && sheetIds.Follow_Up_Reminders !== undefined) {
    await deleteSheetRows(accessToken, spreadsheetId, sheetIds.Follow_Up_Reminders, toDeleteFu);
  }
}

// ---------- Email Tracking ----------

export async function saveEmailLog(
  userId: string,
  accessToken: string,
  input: Omit<EmailLog, 'id' | 'user_id' | 'created_at'>
): Promise<EmailLog> {
  const { spreadsheetId } = await ensureHrverseSpreadsheet(accessToken, userId);
  const entry: EmailLog = {
    ...input,
    id: crypto.randomUUID(),
    user_id: userId,
    created_at: nowIso(),
  };
  await appendSheetRows(accessToken, spreadsheetId, 'Email_Tracking', [
    {
      email_id: entry.id,
      application_id: entry.application_id ?? '',
      user_id: entry.user_id,
      recipient_email: entry.recipient_email,
      company_name: entry.company_name,
      job_role: entry.job_role,
      subject: entry.subject,
      message_status: entry.email_status,
      gmail_message_id: entry.gmail_message_id ?? '',
      gmail_thread_id: entry.gmail_thread_id ?? '',
      idempotency_key: entry.idempotency_key,
      resume_filename: entry.resume_filename ?? '',
      sent_at: entry.sent_at ?? '',
      error_message: entry.error_message ?? '',
      created_at: entry.created_at,
    },
  ]);
  return entry;
}

// ---------- Templates ----------

export async function createTemplate(
  userId: string,
  accessToken: string,
  input: Omit<EmailTemplate, 'id' | 'user_id' | 'created_at' | 'updated_at'>
): Promise<EmailTemplate> {
  const { spreadsheetId } = await ensureHrverseSpreadsheet(accessToken, userId);
  const timestamp = nowIso();
  const created: EmailTemplate = {
    ...input,
    id: crypto.randomUUID(),
    user_id: userId,
    created_at: timestamp,
    updated_at: timestamp,
  };

  if (created.is_default) {
    const existingRows = await readSheetRows(accessToken, spreadsheetId, 'Email_Templates');
    for (const r of existingRows) {
      if (r.data.user_id === userId && asBool(r.data.is_default)) {
        const tpl = rowToTemplate(r.data);
        tpl.is_default = false;
        tpl.updated_at = timestamp;
        await updateSheetRow(accessToken, spreadsheetId, 'Email_Templates', r.rowIndex, templateToRow(tpl));
      }
    }
    const userRows = await readSheetRows(accessToken, spreadsheetId, 'Users');
    const userRow = userRows.find((r) => r.data.user_id === userId);
    if (userRow) {
      await updateSheetRow(accessToken, spreadsheetId, 'Users', userRow.rowIndex, {
        ...userRow.data,
        default_template_id: created.id,
        updated_at: timestamp,
      });
    }
  }

  await appendSheetRows(accessToken, spreadsheetId, 'Email_Templates', [templateToRow(created)]);
  return created;
}

export async function updateTemplate(
  userId: string,
  accessToken: string,
  templateId: string,
  updates: Partial<EmailTemplate>
): Promise<EmailTemplate> {
  const { spreadsheetId } = await ensureHrverseSpreadsheet(accessToken, userId);
  const rows = await readSheetRows(accessToken, spreadsheetId, 'Email_Templates');
  const target = rows.find((r) => r.data.user_id === userId && r.data.template_id === templateId);
  if (!target) throw new Error('Template not found.');

  const timestamp = nowIso();
  if (updates.is_default) {
    for (const r of rows) {
      if (r.data.user_id === userId && r.data.template_id !== templateId && asBool(r.data.is_default)) {
        const other = rowToTemplate(r.data);
        other.is_default = false;
        other.updated_at = timestamp;
        await updateSheetRow(accessToken, spreadsheetId, 'Email_Templates', r.rowIndex, templateToRow(other));
      }
    }
    const userRows = await readSheetRows(accessToken, spreadsheetId, 'Users');
    const userRow = userRows.find((r) => r.data.user_id === userId);
    if (userRow) {
      await updateSheetRow(accessToken, spreadsheetId, 'Users', userRow.rowIndex, {
        ...userRow.data,
        default_template_id: templateId,
        updated_at: timestamp,
      });
    }
  }

  const merged: EmailTemplate = {
    ...rowToTemplate(target.data),
    ...updates,
    id: templateId,
    user_id: userId,
    updated_at: timestamp,
  };
  await updateSheetRow(accessToken, spreadsheetId, 'Email_Templates', target.rowIndex, templateToRow(merged));
  return merged;
}

export async function deleteTemplate(
  userId: string,
  accessToken: string,
  templateId: string
): Promise<void> {
  const { spreadsheetId, sheetIds } = await ensureHrverseSpreadsheet(accessToken, userId);
  const rows = await readSheetRows(accessToken, spreadsheetId, 'Email_Templates');
  const toDelete = rows
    .filter((r) => r.data.user_id === userId && r.data.template_id === templateId)
    .map((r) => r.rowIndex);
  if (toDelete.length > 0 && sheetIds.Email_Templates !== undefined) {
    await deleteSheetRows(accessToken, spreadsheetId, sheetIds.Email_Templates, toDelete);
  }
}

// ---------- Resumes (Google Drive private storage + Google Sheets metadata) ----------

export async function saveResumeFile(
  userId: string,
  accessToken: string,
  fileName: string,
  displayLabel: string,
  mimeType: string,
  content: Buffer,
  isDefault: boolean
): Promise<ResumeFile> {
  const { spreadsheetId, userFolderId } = await ensureHrverseSpreadsheet(accessToken, userId);
  const safeName = fileName.replace(/[^a-zA-Z0-9._\- ]/g, '_').trim() || 'resume.pdf';

  // Upload strictly to the user's private Google Drive folder (never public)
  const driveFile = await uploadPrivateDriveFile(
    accessToken,
    userFolderId,
    safeName,
    mimeType,
    content
  );

  const timestamp = nowIso();
  const existingRows = await readSheetRows(accessToken, spreadsheetId, 'Resume_Records');
  const userResumes = existingRows.filter((r) => r.data.user_id === userId);
  const shouldBeDefault = isDefault || userResumes.length === 0;

  if (shouldBeDefault) {
    for (const r of userResumes) {
      if (asBool(r.data.is_default)) {
        const prev = rowToResume(r.data);
        prev.is_default = false;
        prev.updated_at = timestamp;
        await updateSheetRow(accessToken, spreadsheetId, 'Resume_Records', r.rowIndex, resumeToRow(prev));
      }
    }
  }

  const record: ResumeFile = {
    id: crypto.randomUUID(),
    user_id: userId,
    file_name: driveFile.name || safeName,
    display_label: displayLabel || safeName.replace(/\.(pdf|docx)$/i, ''),
    mime_type: mimeType,
    size_bytes: content.length,
    storage_path: driveFile.id,
    google_drive_file_id: driveFile.id,
    storage_provider: 'google_drive',
    is_default: shouldBeDefault,
    created_at: timestamp,
    updated_at: timestamp,
  };

  await appendSheetRows(accessToken, spreadsheetId, 'Resume_Records', [resumeToRow(record)]);

  if (shouldBeDefault) {
    const userRows = await readSheetRows(accessToken, spreadsheetId, 'Users');
    const userRow = userRows.find((r) => r.data.user_id === userId);
    if (userRow) {
      await updateSheetRow(accessToken, spreadsheetId, 'Users', userRow.rowIndex, {
        ...userRow.data,
        default_resume_id: record.id,
        updated_at: timestamp,
      });
    }
  }

  return record;
}

export async function getResumeMetaAndContent(
  userId: string,
  accessToken: string,
  resumeId: string
): Promise<{ meta: ResumeFile; content: Buffer } | null> {
  const { spreadsheetId } = await ensureHrverseSpreadsheet(accessToken, userId);
  const rows = await readSheetRows(accessToken, spreadsheetId, 'Resume_Records');
  const found = rows.find((r) => r.data.user_id === userId && r.data.resume_id === resumeId);
  if (!found) return null;
  const meta = rowToResume(found.data);
  const content = await downloadPrivateDriveFile(accessToken, meta.google_drive_file_id);
  return { meta, content };
}

export async function renameResume(
  userId: string,
  accessToken: string,
  resumeId: string,
  updates: { display_label?: string; file_name?: string }
): Promise<ResumeFile> {
  const { spreadsheetId } = await ensureHrverseSpreadsheet(accessToken, userId);
  const rows = await readSheetRows(accessToken, spreadsheetId, 'Resume_Records');
  const target = rows.find((r) => r.data.user_id === userId && r.data.resume_id === resumeId);
  if (!target) throw new Error('Resume record not found.');

  const current = rowToResume(target.data);
  let updatedFileName = current.file_name;

  if (updates.file_name && updates.file_name.trim() && updates.file_name.trim() !== current.file_name) {
    const isDocx = current.mime_type.includes('wordprocessingml');
    const ext = isDocx ? '.docx' : '.pdf';
    const rawName = updates.file_name.trim();
    const withExt = rawName.toLowerCase().endsWith(ext) ? rawName : `${rawName}${ext}`;
    const renamed = await renamePrivateDriveFile(accessToken, current.google_drive_file_id, withExt);
    updatedFileName = renamed.name || withExt;
  }

  const merged: ResumeFile = {
    ...current,
    display_label: updates.display_label?.trim() || current.display_label,
    file_name: updatedFileName,
    updated_at: nowIso(),
  };

  await updateSheetRow(accessToken, spreadsheetId, 'Resume_Records', target.rowIndex, resumeToRow(merged));
  return merged;
}

export async function setDefaultResume(
  userId: string,
  accessToken: string,
  resumeId: string
): Promise<void> {
  const { spreadsheetId } = await ensureHrverseSpreadsheet(accessToken, userId);
  const rows = await readSheetRows(accessToken, spreadsheetId, 'Resume_Records');
  const userRows = rows.filter((r) => r.data.user_id === userId);
  const exists = userRows.some((r) => r.data.resume_id === resumeId);
  if (!exists) throw new Error('Resume record not found.');

  const timestamp = nowIso();
  for (const r of userRows) {
    const rec = rowToResume(r.data);
    const shouldDefault = rec.id === resumeId;
    if (rec.is_default !== shouldDefault) {
      rec.is_default = shouldDefault;
      rec.updated_at = timestamp;
      await updateSheetRow(accessToken, spreadsheetId, 'Resume_Records', r.rowIndex, resumeToRow(rec));
    }
  }

  const profileRows = await readSheetRows(accessToken, spreadsheetId, 'Users');
  const profileRow = profileRows.find((r) => r.data.user_id === userId);
  if (profileRow) {
    await updateSheetRow(accessToken, spreadsheetId, 'Users', profileRow.rowIndex, {
      ...profileRow.data,
      default_resume_id: resumeId,
      updated_at: timestamp,
    });
  }
}

export async function deleteResume(
  userId: string,
  accessToken: string,
  resumeId: string
): Promise<void> {
  const { spreadsheetId, sheetIds } = await ensureHrverseSpreadsheet(accessToken, userId);
  const rows = await readSheetRows(accessToken, spreadsheetId, 'Resume_Records');
  const target = rows.find((r) => r.data.user_id === userId && r.data.resume_id === resumeId);
  if (!target) return;

  const meta = rowToResume(target.data);
  if (meta.google_drive_file_id) {
    try {
      await deletePrivateDriveFile(accessToken, meta.google_drive_file_id);
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode;
      if (status !== 404) throw err;
    }
  }

  if (sheetIds.Resume_Records !== undefined) {
    await deleteSheetRows(accessToken, spreadsheetId, sheetIds.Resume_Records, [target.rowIndex]);
  }
}

// ---------- Follow-ups ----------

export async function createFollowUp(
  userId: string,
  accessToken: string,
  input: Omit<FollowUpReminder, 'id' | 'user_id' | 'completed_at' | 'created_at' | 'updated_at'>
): Promise<FollowUpReminder> {
  const { spreadsheetId } = await ensureHrverseSpreadsheet(accessToken, userId);
  const timestamp = nowIso();
  const created: FollowUpReminder = {
    ...input,
    id: crypto.randomUUID(),
    user_id: userId,
    completed_at: null,
    created_at: timestamp,
    updated_at: timestamp,
  };
  await appendSheetRows(accessToken, spreadsheetId, 'Follow_Up_Reminders', [followUpToRow(created)]);
  return created;
}

export async function updateFollowUp(
  userId: string,
  accessToken: string,
  reminderId: string,
  updates: Partial<FollowUpReminder>
): Promise<FollowUpReminder> {
  const { spreadsheetId } = await ensureHrverseSpreadsheet(accessToken, userId);
  const rows = await readSheetRows(accessToken, spreadsheetId, 'Follow_Up_Reminders');
  const target = rows.find((r) => r.data.user_id === userId && r.data.reminder_id === reminderId);
  if (!target) throw new Error('Follow-up reminder not found.');
  const merged: FollowUpReminder = {
    ...rowToFollowUp(target.data),
    ...updates,
    id: reminderId,
    user_id: userId,
    updated_at: nowIso(),
  };
  await updateSheetRow(
    accessToken,
    spreadsheetId,
    'Follow_Up_Reminders',
    target.rowIndex,
    followUpToRow(merged)
  );
  return merged;
}

export async function deleteFollowUp(
  userId: string,
  accessToken: string,
  reminderId: string
): Promise<void> {
  const { spreadsheetId, sheetIds } = await ensureHrverseSpreadsheet(accessToken, userId);
  const rows = await readSheetRows(accessToken, spreadsheetId, 'Follow_Up_Reminders');
  const toDelete = rows
    .filter((r) => r.data.user_id === userId && r.data.reminder_id === reminderId)
    .map((r) => r.rowIndex);
  if (toDelete.length > 0 && sheetIds.Follow_Up_Reminders !== undefined) {
    await deleteSheetRows(accessToken, spreadsheetId, sheetIds.Follow_Up_Reminders, toDelete);
  }
}

// ---------- Workflow Settings ----------

export async function updateWorkflowSetting(
  userId: string,
  accessToken: string,
  settingId: string,
  updates: Partial<WorkflowSetting>
): Promise<WorkflowSetting> {
  const { spreadsheetId } = await ensureHrverseSpreadsheet(accessToken, userId);
  const rows = await readSheetRows(accessToken, spreadsheetId, 'Settings');
  const target = rows.find(
    (r) =>
      r.data.user_id === userId &&
      r.data.setting_type === 'workflow' &&
      r.data.setting_id === settingId
  );
  if (!target) throw new Error('Workflow setting not found.');
  const merged: WorkflowSetting = {
    ...rowToWorkflowSetting(target.data),
    ...updates,
    id: settingId,
    user_id: userId,
    updated_at: nowIso(),
  };
  await updateSheetRow(accessToken, spreadsheetId, 'Settings', target.rowIndex, workflowSettingToRow(merged));
  return merged;
}

// ---------- Workflow Logs & Notifications ----------

export async function addWorkflowLog(
  userId: string,
  accessToken: string,
  workflowKey: string,
  applicationId: string | null,
  stepName: string,
  status: WorkflowExecutionLog['status'],
  message: string
): Promise<void> {
  const { spreadsheetId } = await ensureHrverseSpreadsheet(accessToken, userId);
  await appendSheetRows(accessToken, spreadsheetId, 'Workflow_Logs', [
    {
      log_id: crypto.randomUUID(),
      user_id: userId,
      workflow_key: workflowKey,
      application_id: applicationId ?? '',
      step_name: stepName,
      status,
      message,
      created_at: nowIso(),
    },
  ]);
}

export async function addNotification(
  userId: string,
  accessToken: string,
  title: string,
  message: string,
  category: AppNotification['category'],
  relatedApplicationId: string | null
): Promise<void> {
  const { spreadsheetId } = await ensureHrverseSpreadsheet(accessToken, userId);
  await appendSheetRows(accessToken, spreadsheetId, 'Notifications', [
    {
      notification_id: crypto.randomUUID(),
      user_id: userId,
      title,
      message,
      category,
      is_read: false,
      related_application_id: relatedApplicationId ?? '',
      created_at: nowIso(),
    },
  ]);
}

export async function markNotificationsRead(
  userId: string,
  accessToken: string,
  notificationId?: string
): Promise<void> {
  const { spreadsheetId } = await ensureHrverseSpreadsheet(accessToken, userId);
  const rows = await readSheetRows(accessToken, spreadsheetId, 'Notifications');
  for (const r of rows) {
    if (r.data.user_id !== userId) continue;
    if (notificationId && r.data.notification_id !== notificationId) continue;
    if (!asBool(r.data.is_read)) {
      await updateSheetRow(accessToken, spreadsheetId, 'Notifications', r.rowIndex, {
        ...r.data,
        is_read: 'TRUE',
      });
    }
  }
}
