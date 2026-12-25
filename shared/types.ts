export type Salutation = 'Mr' | 'Ms' | '';

export type ApplicationStage =
  | 'Draft'
  | 'Pending'
  | 'Ready to Send'
  | 'Sent'
  | 'Follow-up Due'
  | 'Response Received'
  | 'Interview Scheduled'
  | 'Interview Completed'
  | 'Selected'
  | 'Rejected'
  | 'Withdrawn';

export const APPLICATION_STAGES: ApplicationStage[] = [
  'Draft',
  'Pending',
  'Ready to Send',
  'Sent',
  'Follow-up Due',
  'Response Received',
  'Interview Scheduled',
  'Interview Completed',
  'Selected',
  'Rejected',
  'Withdrawn',
];

export type EmailStatus = 'Draft' | 'Pending' | 'Processing' | 'Sent' | 'Failed';

export type NavSection =
  | 'dashboard'
  | 'new-application'
  | 'tracker'
  | 'bulk-outreach'
  | 'automation'
  | 'templates'
  | 'resumes'
  | 'jd-extractor'
  | 'ocr-reader'
  | 'follow-ups'
  | 'reports'
  | 'integrations'
  | 'settings';

export interface CandidateProfile {
  id: string;
  user_id: string;
  candidate_name: string;
  preferred_salutation: Salutation;
  phone: string;
  email: string;
  portfolio_url: string;
  linkedin_url: string;
  professional_summary: string;
  email_signature: string;
  default_template_id: string | null;
  default_resume_id: string | null;
  time_zone: string;
  default_follow_up_days: number;
  notify_overdue_follow_ups: boolean;
  notify_failed_emails: boolean;
  notify_sent_confirmations: boolean;
  auto_create_follow_up: boolean;
  updated_at: string;
  created_at: string;
}

export interface JobApplication {
  id: string;
  user_id: string;
  salutation: Salutation;
  recruiter_name: string;
  company_name: string;
  job_role: string;
  recruiter_email: string;
  recruiter_phone: string;
  job_source: string;
  job_description: string;
  company_website: string;
  company_location: string;
  additional_notes: string;
  template_id: string | null;
  resume_id: string | null;
  email_subject: string;
  email_html_override: string | null;
  email_status: EmailStatus;
  application_stage: ApplicationStage;
  gmail_message_id: string | null;
  gmail_thread_id: string | null;
  idempotency_key: string;
  sent_at: string | null;
  follow_up_date: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

export interface EmailTemplate {
  id: string;
  user_id: string;
  name: string;
  category:
    | 'HR Executive'
    | 'Senior HR Executive'
    | 'HR Generalist'
    | 'HR Recruiter'
    | 'Talent Acquisition'
    | 'HR Operations'
    | 'General Job Application';
  subject_template: string;
  html_body: string;
  is_default: boolean;
  is_system_preset: boolean;
  created_at: string;
  updated_at: string;
}

export interface EmailLog {
  id: string;
  user_id: string;
  application_id: string | null;
  recipient_email: string;
  company_name: string;
  job_role: string;
  subject: string;
  gmail_message_id: string | null;
  gmail_thread_id: string | null;
  idempotency_key: string;
  email_status: EmailStatus;
  error_message: string | null;
  resume_filename: string | null;
  sent_at: string | null;
  created_at: string;
}

export interface GmailConnection {
  id: string;
  user_id: string;
  connected_email: string;
  scope: string;
  status: 'Connected' | 'Disconnected' | 'Token Expired';
  last_checked_at: string;
  updated_at: string;
}

export interface FollowUpReminder {
  id: string;
  user_id: string;
  application_id: string;
  company_name: string;
  job_role: string;
  recruiter_email: string;
  due_date: string;
  notes: string;
  status: 'Pending' | 'Completed' | 'Rescheduled';
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ResumeFile {
  id: string;
  user_id: string;
  file_name: string;
  display_label: string;
  mime_type: string;
  size_bytes: number;
  storage_path: string;
  google_drive_file_id: string;
  storage_provider: 'google_drive';
  is_default: boolean;
  created_at: string;
  updated_at: string;
}

export interface WorkflowSetting {
  id: string;
  user_id: string;
  workflow_key: string;
  name: string;
  description: string;
  is_enabled: boolean;
  require_confirmation: boolean;
  auto_follow_up_days: number;
  max_retry_attempts: number;
  step_order: string[];
  updated_at: string;
}

export interface WorkflowExecutionLog {
  id: string;
  user_id: string;
  workflow_key: string;
  application_id: string | null;
  step_name: string;
  status: 'Success' | 'Failed' | 'Skipped' | 'Pending';
  message: string;
  created_at: string;
}

export interface AppNotification {
  id: string;
  user_id: string;
  title: string;
  message: string;
  category: 'email' | 'follow-up' | 'workflow' | 'system';
  is_read: boolean;
  related_application_id: string | null;
  created_at: string;
}

export interface IntegrationStatus {
  databaseProvider: 'google_sheets';
  sheetsConnected: boolean;
  spreadsheetId: string | null;
  spreadsheetTitle: string;
  sheetsError: string | null;
  storageProvider: 'google_drive';
  driveConnected: boolean;
  driveFolderId: string | null;
  driveError: string | null;
  gmailConnected: boolean;
  gmailEmail: string;
  lastCheckedAt: string;
  missingVariables: string[];
}

export interface SchemaSyncWorksheetReport {
  title: string;
  status: 'Created' | 'Updated' | 'Ready';
  dataRows: number;
  columns: string[];
  addedColumns: string[];
  extraColumns: string[];
}

export interface SchemaSyncReport {
  spreadsheetId: string;
  spreadsheetTitle: string;
  checkedAt: string;
  createdWorksheets: string[];
  preservedWorksheets: string[];
  formattingApplied: string[];
  conflictsAndNotes: string[];
  warnings: string[];
  bulkReady: boolean;
  worksheets: SchemaSyncWorksheetReport[];
}

export interface WorkspaceBootstrap {
  profile: CandidateProfile;
  applications: JobApplication[];
  templates: EmailTemplate[];
  emailLogs: EmailLog[];
  followUps: FollowUpReminder[];
  resumes: ResumeFile[];
  workflowSettings: WorkflowSetting[];
  workflowLogs: WorkflowExecutionLog[];
  notifications: AppNotification[];
  integrations: IntegrationStatus;
}

export interface ExtractedJobDetails {
  salutation: Salutation;
  recruiter_name: string;
  company_name: string;
  job_role: string;
  recruiter_email: string;
  recruiter_phone: string;
  company_location: string;
  job_source: string;
  company_website: string;
  required_skills: string[];
  application_instructions: string;
}

export const PLACEHOLDER_TOKENS = [
  '{{SALUTATION}}',
  '{{RECRUITER_NAME}}',
  '{{COMPANY_NAME}}',
  '{{JOB_ROLE}}',
  '{{CANDIDATE_NAME}}',
  '{{PHONE}}',
  '{{EMAIL}}',
  '{{COMPANY_LOCATION}}',
  '{{JOB_SOURCE}}',
] as const;

export const TEMPLATE_CATEGORIES: EmailTemplate['category'][] = [
  'HR Executive',
  'Senior HR Executive',
  'HR Generalist',
  'HR Recruiter',
  'Talent Acquisition',
  'HR Operations',
  'General Job Application',
];

// ---------- Bulk Email Outreach Types ----------

export type BulkValidationStatus = 'Valid' | 'Duplicate' | 'Incomplete' | 'Invalid';

export type BulkContactStatus =
  | 'Pending'
  | 'Drafted'
  | 'Sent'
  | 'Failed'
  | 'Unsubscribed'
  | 'Do Not Contact';

export type BulkCampaignStatus =
  | 'Draft'
  | 'Drafted'
  | 'Sending'
  | 'Completed'
  | 'Partial'
  | 'Failed';

export interface BulkEmailContact {
  contact_id: string;
  user_id: string;
  company_name: string;
  company_sector: string;
  email_address: string;
  validation_status: BulkValidationStatus;
  campaign_id: string | null;
  contact_status: BulkContactStatus;
  last_contacted: string | null;
  created_at: string;
  updated_at: string;
}

export interface BulkEmailCampaign {
  campaign_id: string;
  user_id: string;
  campaign_name: string;
  email_subject: string;
  email_body: string;
  total_contacts: number;
  selected_contacts: number;
  draft_count: number;
  sent_count: number;
  failed_count: number;
  campaign_status: BulkCampaignStatus;
  created_at: string;
  updated_at: string;
}

export interface BulkEmailLog {
  log_id: string;
  campaign_id: string | null;
  contact_id: string | null;
  user_id: string;
  company_name: string;
  recipient_email: string;
  email_subject: string;
  gmail_message_id: string | null;
  gmail_draft_id: string | null;
  action_type: 'Import' | 'Draft' | 'Send' | 'Update' | 'Unsubscribe';
  send_status: 'Success' | 'Failed' | 'Skipped' | 'Drafted' | 'Pending';
  error_message: string | null;
  created_at: string;
  sent_at: string | null;
}

export interface BulkBootstrap {
  contacts: BulkEmailContact[];
  campaigns: BulkEmailCampaign[];
  logs: BulkEmailLog[];
}

export const BULK_PLACEHOLDER_TOKENS = [
  '{{company_name}}',
  '{{company_sector}}',
  '{{contact_email}}',
  '{{sender_name}}',
  '{{sender_email}}',
] as const;

