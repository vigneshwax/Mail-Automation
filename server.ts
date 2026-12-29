import 'dotenv/config';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import express, { type Response } from 'express';
import { z } from 'zod';
import { requireAuth as requireFirebaseAuth, rateLimit, type AuthedRequest } from './server/auth.ts';
import { sendViaGmailApi, createGmailDraft, updateGmailDraft, sendGmailDraft } from './server/gmail.ts';
import {
  enqueueSmtpSend,
  getCachedIdempotentSend,
  getInFlightIdempotentSend,
  getPublicSmtpConfig,
  isSmtpConfigured,
} from './server/smtp.ts';
import {
  getServiceAccountAccessToken,
  getServiceAccountEmail,
  getServiceAccountUser,
  isServiceAccountConfigured,
} from './server/googleServiceAccount.ts';
import {
  attemptSiteUnlock,
  getLockStatus,
  isValidSiteSession,
  needsFirstRunSetup,
  requireSiteAccess,
  revokeSiteSession,
  setupFirstRunPassword,
} from './server/siteAccess.ts';
import {
  addNotification,
  addWorkflowLog,
  checkGoogleIntegrationStatus,
  createFollowUp,
  createTemplate,
  deleteApplication,
  deleteFollowUp,
  deleteResume,
  deleteTemplate,
  ensureUserWorkspace,
  findApplicationByIdempotency,
  getApplicationById,
  getResumeMetaAndContent,
  markNotificationsRead,
  renameResume,
  saveApplication,
  saveEmailLog,
  saveResumeFile,
  setDefaultResume,
  updateApplication,
  updateFollowUp,
  updateTemplate,
  updateWorkflowSetting,
  upsertProfile,
} from './server/googleStore.ts';
import {
  appendBulkLogs,
  deleteBulkContact,
  getBulkBootstrap,
  importBulkContacts,
  saveBulkCampaign,
  updateBulkCampaign,
  updateBulkContact,
} from './server/bulkStore.ts';
import {
  checkSpreadsheetAccess,
  getConfiguredSpreadsheetId,
  SPREADSHEET_TITLE,
  syncAndVerifyHrverseSchema,
} from './server/googleSheets.ts';
import {
  checkDriveFolderAccess,
  getConfiguredDriveRootFolderId,
} from './server/googleDrive.ts';
import {
  createSystemTemplates,
  escapeHtml,
  renderEmailHtml,
  renderSubject,
  sanitizeEmailHtml,
} from './shared/templateEngine.ts';
import {
  appendHtmlBeforeBodyClose,
  BULK_EMAIL_RE,
  renderBulkHtml,
  renderBulkSubject,
} from './shared/bulkParser.ts';
import { APPLICATION_STAGES, TEMPLATE_CATEGORIES } from './shared/types.ts';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '16mb' }));

// Security headers (never set X-Frame-Options because AI Studio renders in an iframe)
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const PDF_MIME = 'application/pdf';

interface WorkspaceRequest extends AuthedRequest {
  serviceAccountToken?: string;
}

function extractClientGoogleToken(req: AuthedRequest): string {
  return String(
    req.headers['x-hrverse-workspace-token'] ??
      req.headers['x-workspace-access-token'] ??
      req.headers['x-gmail-access-token'] ??
      ''
  ).trim();
}

function extractGoogleToken(req: AuthedRequest): string {
  const clientToken = extractClientGoogleToken(req);
  if (clientToken) return clientToken;
  return String((req as WorkspaceRequest).serviceAccountToken ?? '').trim();
}

function isUsingServiceAccount(req: AuthedRequest): boolean {
  return !extractClientGoogleToken(req) && Boolean((req as WorkspaceRequest).serviceAccountToken);
}

async function requireAuth(req: AuthedRequest, res: Response, next: express.NextFunction) {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    requireFirebaseAuth(req, res, next);
    return;
  }

  if (isServiceAccountConfigured()) {
    try {
      const token = await getServiceAccountAccessToken();
      req.user = getServiceAccountUser();
      (req as WorkspaceRequest).serviceAccountToken = token;
      next();
      return;
    } catch (err) {
      handleGoogleError(res, err, 'Failed to authenticate persistent Google Sheets/Drive connection.');
      return;
    }
  }

  requireFirebaseAuth(req, res, next);
}

function requireGoogleToken(req: AuthedRequest, res: Response): string | null {
  const token = extractGoogleToken(req);
  if (!token) {
    res.status(401).json({
      error: 'Google Workspace authorization is missing or expired. Please reconnect your Google account.',
      code: 'GOOGLE_AUTH_REQUIRED',
    });
    return null;
  }
  return token;
}

function handleGoogleError(res: Response, err: unknown, fallback: string) {
  const message = err instanceof Error ? err.message : fallback;
  const statusCode = (err as { statusCode?: number })?.statusCode;
  const googleReason = (err as { googleReason?: string })?.googleReason || '';
  const lower = message.toLowerCase();

  console.error('[HRPilot Google API Error]', { statusCode, googleReason, message });

  if (
    lower.includes('has not been used in project') ||
    lower.includes('is disabled') ||
    googleReason === 'accessNotConfigured'
  ) {
    res.status(403).json({
      error: `${message} Enable the required Google Cloud API (Google Sheets API, Google Drive API, and Gmail API) and try again.`,
      code: 'GOOGLE_API_DISABLED',
    });
    return;
  }

  if (
    statusCode === 403 ||
    lower.includes('insufficient authentication scopes') ||
    lower.includes('insufficient permission') ||
    googleReason === 'insufficientPermissions'
  ) {
    res.status(403).json({
      error: `${message} Please click Reconnect Google and make sure all permission checkboxes (Google Sheets, Google Drive, and Gmail) are checked.`,
      code: 'GOOGLE_PERMISSION_REQUIRED',
    });
    return;
  }

  if (statusCode === 401 || lower.includes('invalid credentials')) {
    res.status(401).json({
      error: 'Your Google sign-in token expired. Please sign in with Google again.',
      code: 'GOOGLE_AUTH_REQUIRED',
    });
    return;
  }

  res.status(statusCode === 404 || lower.includes('not found') ? 404 : 500).json({ error: message });
}

const safeUrlSchema = z
  .string()
  .max(500)
  .refine((val) => {
    if (!val.trim()) return true;
    try {
      const parsed = new URL(val.trim());
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
      return false;
    }
  }, 'URL must start with http:// or https://');

const profileSchema = z.object({
  candidate_name: z.string().max(120).optional(),
  preferred_salutation: z.enum(['', 'Mr', 'Ms']).optional(),
  phone: z.string().max(40).optional(),
  email: z.string().email().max(180).optional(),
  portfolio_url: safeUrlSchema.optional(),
  linkedin_url: safeUrlSchema.optional(),
  professional_summary: z.string().max(2000).optional(),
  email_signature: z.string().max(1000).optional(),
  default_template_id: z.string().nullable().optional(),
  default_resume_id: z.string().nullable().optional(),
  time_zone: z.string().max(80).optional(),
  default_follow_up_days: z.number().int().min(1).max(90).optional(),
  notify_overdue_follow_ups: z.boolean().optional(),
  notify_failed_emails: z.boolean().optional(),
  notify_sent_confirmations: z.boolean().optional(),
  auto_create_follow_up: z.boolean().optional(),
});

const applicationSchema = z.object({
  salutation: z.enum(['', 'Mr', 'Ms']).default(''),
  recruiter_name: z.string().trim().min(1, 'Recruiter name is required').max(120),
  company_name: z.string().trim().min(1, 'Company name is required').max(140),
  job_role: z.string().trim().min(1, 'Job role is required').max(140),
  recruiter_email: z.string().trim().email('Enter a valid recruiter email address').max(180),
  recruiter_phone: z.string().max(40).default(''),
  job_source: safeUrlSchema.default(''),
  job_description: z.string().max(12000).default(''),
  company_website: safeUrlSchema.default(''),
  company_location: z.string().max(140).default(''),
  additional_notes: z.string().max(4000).default(''),
  template_id: z.string().nullable().default(null),
  resume_id: z.string().nullable().default(null),
  email_subject: z.string().max(240).default(''),
  email_html_override: z.string().max(49000, 'Rendered HTML exceeds Google Sheets cell limit (49,000 chars)').nullable().default(null),
  follow_up_date: z.string().nullable().default(null),
  is_draft: z.boolean().default(false),
  idempotency_key: z.string().min(6).max(120).optional(),
});

const templateSchema = z.object({
  name: z.string().trim().min(1, 'Template name is required').max(120, 'Template name must be 120 characters or fewer'),
  category: z.enum(TEMPLATE_CATEGORIES as [string, ...string[]]),
  subject_template: z.string().trim().min(1, 'Subject template is required').max(240, 'Subject template must be 240 characters or fewer'),
  html_body: z
    .string()
    .trim()
    .min(1, 'HTML body cannot be empty')
    .max(49000, 'HTML body exceeds the 49,000-character Google Sheets cell limit. Please shorten inline markup.'),
  is_default: z.boolean().optional(),
});

const followUpSchema = z.object({
  application_id: z.string().min(1),
  due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD date format'),
  notes: z.string().max(2000).default(''),
});

// Public health endpoint (does not expose secrets)
app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'HRPilot',
    databaseProvider: 'google_sheets',
    spreadsheetTitle: SPREADSHEET_TITLE,
    storageProvider: 'google_drive',
    directSendConfigured: isSmtpConfigured(),
  });
});

// Site-wide password gate endpoints (open)
app.get('/api/site-auth/status', (req, res) => {
  res.json({
    unlocked: isValidSiteSession(req),
    needsSetup: needsFirstRunSetup(),
    ...getLockStatus(req),
  });
});

app.post('/api/site-auth/setup', rateLimit(10, 15 * 60_000), (req, res) => {
  try {
    const parsed = z
      .object({
        password: z.string().min(4, 'Password must be at least 4 characters.').max(128),
      })
      .parse(req.body);
    const setupRes = setupFirstRunPassword(parsed.password);
    if (!setupRes.ok) {
      res.status(409).json({ error: setupRes.error });
      return;
    }
    const unlockRes = attemptSiteUnlock(req, parsed.password);
    if (!unlockRes.ok) {
      res.status(unlockRes.status).json(unlockRes);
      return;
    }
    res.json({
      ok: true,
      token: unlockRes.token,
      expiresInSeconds: unlockRes.expiresInSeconds,
    });
  } catch (err) {
    if (err instanceof z.ZodError) {
      res.status(400).json({ error: err.issues[0]?.message ?? 'Invalid password.' });
      return;
    }
    res.status(500).json({ error: 'Unable to configure password.' });
  }
});

app.post('/api/site-auth/unlock', rateLimit(30, 15 * 60_000), (req, res) => {
  if (needsFirstRunSetup()) {
    res.status(409).json({
      error: 'No site password is set yet. Please complete first-run password setup.',
      code: 'SETUP_REQUIRED',
    });
    return;
  }
  const password = String(req.body?.password ?? '');
  const result = attemptSiteUnlock(req, password);
  if (!result.ok) {
    if (result.retryAfterSeconds > 0) {
      res.setHeader('Retry-After', String(result.retryAfterSeconds));
    }
    res.status(result.status).json(result);
    return;
  }
  res.json({
    ok: true,
    token: result.token,
    expiresInSeconds: result.expiresInSeconds,
  });
});

app.post('/api/site-auth/logout', (req, res) => {
  revokeSiteSession(req);
  res.json({ ok: true });
});

// Require verified site password token for ALL remaining /api/* routes
app.use('/api', (req, res, next) => {
  if (req.path === '/health' || req.path.startsWith('/site-auth/')) {
    next();
    return;
  }
  requireSiteAccess(req, res, next);
});

// Public direct-send configuration (strictly non-secret display metadata)
app.get('/api/public/config', (_req, res) => {
  res.json({
    ...getPublicSmtpConfig(),
    persistentSheetsConfigured: isServiceAccountConfigured(),
    serviceAccountEmail: getServiceAccountEmail(),
    defaultSpreadsheetId: getConfiguredSpreadsheetId(),
    defaultDriveFolderId: getConfiguredDriveRootFolderId(),
  });
});

// Public no-login direct application email send (server-side Gmail SMTP)
const publicSendSchema = z.object({
  salutation: z.enum(['', 'Mr', 'Ms']).default(''),
  recruiter_name: z.string().trim().min(1, 'Recruiter name is required.').max(120),
  company_name: z.string().trim().min(1, 'Company name is required.').max(140),
  job_role: z.string().trim().min(1, 'Job role is required.').max(140),
  recruiter_email: z.string().trim().email('Enter a valid recruiter email address.').max(180),
  recruiter_phone: z.string().max(40).default(''),
  company_location: z.string().max(140).default(''),
  job_source: safeUrlSchema.default(''),
  company_website: safeUrlSchema.default(''),
  template_category: z.enum(TEMPLATE_CATEGORIES as [string, ...string[]]).default('HR Executive'),
  subject_override: z.string().max(240).optional(),
  idempotency_key: z.string().min(6).max(120),
  confirmed: z.literal(true, {
    message: 'Please confirm before sending the email.',
  }),
  website_confirm: z.string().max(200).optional(), // honeypot anti-bot field
  attachment: z
    .object({
      file_name: z.string().min(1).max(160),
      content_base64: z.string().min(10).max(8 * 1024 * 1024),
    })
    .nullable()
    .optional(),
});

app.post('/api/public/send-application', rateLimit(5, 15 * 60_000), async (req, res) => {
  try {
    const parsed = publicSendSchema.parse(req.body);

    // Silent honeypot drop for automated bots
    if (parsed.website_confirm && parsed.website_confirm.trim() !== '') {
      res.status(200).json({ ok: true, skipped: true, messageId: null });
      return;
    }

    if (!isSmtpConfigured()) {
      res.status(503).json({
        error:
          'Direct email sending is not configured yet. Please add SMTP_USER and SMTP_PASS (Gmail App Password) in Settings → Secrets.',
        code: 'SMTP_NOT_CONFIGURED',
      });
      return;
    }

    const cached = getCachedIdempotentSend(parsed.idempotency_key);
    if (cached) {
      res.status(200).json({
        ok: true,
        duplicatePrevented: true,
        ...cached,
        queuedCount: getPublicSmtpConfig().queuedCount,
      });
      return;
    }

    const inFlight = getInFlightIdempotentSend(parsed.idempotency_key);
    if (inFlight) {
      const result = await inFlight;
      res.status(200).json({
        ok: true,
        duplicatePrevented: true,
        ...result,
        queuedCount: getPublicSmtpConfig().queuedCount,
      });
      return;
    }

    let attachment: { filename: string; mimeType: string; content: Buffer } | null = null;
    if (parsed.attachment) {
      const lowerName = parsed.attachment.file_name.toLowerCase();
      const isPdf = lowerName.endsWith('.pdf');
      const isDocx = lowerName.endsWith('.docx');
      if (!isPdf && !isDocx) {
        res.status(400).json({ error: 'Only PDF and DOCX resume attachments are accepted.' });
        return;
      }

      const base64Clean = parsed.attachment.content_base64.includes(',')
        ? parsed.attachment.content_base64.split(',')[1]
        : parsed.attachment.content_base64;
      const buffer = Buffer.from(base64Clean, 'base64');

      if (buffer.length === 0 || buffer.length > 5 * 1024 * 1024) {
        res.status(400).json({ error: 'Attachment must be between 1 byte and 5 MB.' });
        return;
      }
      if (isPdf && buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
        res.status(400).json({ error: 'Uploaded PDF file signature is invalid.' });
        return;
      }
      if (
        isDocx &&
        !(buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04)
      ) {
        res.status(400).json({ error: 'Uploaded DOCX file signature is invalid.' });
        return;
      }

      attachment = {
        filename: parsed.attachment.file_name,
        mimeType: isDocx ? DOCX_MIME : PDF_MIME,
        content: buffer,
      };
    }

    // Always render from trusted server-side system templates so public callers cannot inject raw HTML
    const smtpConfig = getPublicSmtpConfig();
    const systemTemplates = createSystemTemplates('public');
    const selectedTemplate =
      systemTemplates.find((t) => t.category === parsed.template_category) ?? systemTemplates[0];

    const context = {
      SALUTATION: parsed.salutation,
      RECRUITER_NAME: parsed.recruiter_name,
      COMPANY_NAME: parsed.company_name,
      JOB_ROLE: parsed.job_role,
      CANDIDATE_NAME: smtpConfig.candidateName || smtpConfig.fromName || 'Candidate',
      PHONE: smtpConfig.candidatePhone || '',
      EMAIL: smtpConfig.senderEmail,
      COMPANY_LOCATION: parsed.company_location,
      JOB_SOURCE: parsed.job_source || parsed.company_website,
    };

    const subject = renderSubject(
      parsed.subject_override?.trim() || selectedTemplate.subject_template,
      context
    );
    const htmlBody = renderEmailHtml(selectedTemplate.html_body, context);

    const result = await enqueueSmtpSend(
      {
        toEmail: parsed.recruiter_email.toLowerCase(),
        subject,
        htmlBody,
        attachment,
      },
      parsed.idempotency_key
    );

    res.json({
      ok: true,
      duplicatePrevented: false,
      ...result,
      queuedCount: getPublicSmtpConfig().queuedCount,
    });
  } catch (err) {
    if (err instanceof z.ZodError) {
      res.status(400).json({ error: err.issues[0]?.message ?? 'Invalid form submission.' });
      return;
    }
    const statusCode = (err as { statusCode?: number })?.statusCode;
    const code = (err as { code?: string })?.code;
    const message = err instanceof Error ? err.message : 'Failed to send email.';
    console.error('[HRPilot SMTP Error]', { statusCode, code, message });
    res.status(statusCode && statusCode >= 400 && statusCode < 600 ? statusCode : 500).json({
      error: message,
      code: code || 'SMTP_SEND_FAILED',
    });
  }
});

// Public no-login test email preview via queued SMTP
app.post('/api/public/send-test', rateLimit(5, 15 * 60_000), async (req, res) => {
  try {
    const parsed = z
      .object({
        to_email: z.string().trim().email('Enter a valid recipient email address.').max(180),
        subject: z.string().trim().min(1, 'Subject is required.').max(240),
        html_body: z.string().min(1, 'Email body is required.').max(49000),
        confirmed: z.literal(true, {
          message: 'Explicit confirmation is required before sending a test email.',
        }),
      })
      .parse(req.body);

    const result = await enqueueSmtpSend(
      {
        toEmail: parsed.to_email.toLowerCase(),
        subject: `[Test] ${parsed.subject.replace(/[\r\n]+/g, ' ').trim()}`,
        htmlBody: sanitizeEmailHtml(parsed.html_body),
      },
      `pub_test_${Date.now()}_${parsed.to_email.toLowerCase()}`
    );

    res.json({
      ok: true,
      gmailMessageId: result.messageId,
      senderEmail: result.senderEmail,
      sentAt: result.sentAt,
      attempts: result.attempts,
    });
  } catch (err) {
    if (err instanceof z.ZodError) {
      res.status(400).json({ error: err.issues[0]?.message ?? 'Invalid test email payload.' });
      return;
    }
    const statusCode = (err as { statusCode?: number })?.statusCode;
    const code = (err as { code?: string })?.code;
    const message = err instanceof Error ? err.message : 'Test email failed.';
    res.status(statusCode && statusCode >= 400 && statusCode < 600 ? statusCode : 500).json({
      error: message,
      code: code || 'SMTP_SEND_FAILED',
    });
  }
});

// Public no-login queued bulk outreach send (individual SMTP messages, never exposing recipient list)
const publicBulkSendSchema = z.object({
  campaign_id: z.string().min(1).max(120),
  subject: z.string().trim().min(1, 'Email subject is required.').max(300),
  html_body: z.string().min(1, 'Email body is required.').max(100_000),
  sender_name: z.string().max(140).optional(),
  sender_phone: z.string().max(40).optional(),
  job_role: z.string().max(140).optional(),
  include_signature: z.boolean().optional(),
  signature: z.string().max(2000).optional(),
  include_opt_out: z.boolean().optional(),
  confirmed: z.literal(true, {
    message: 'Explicit confirmation is required before sending bulk emails.',
  }),
  attachment: z
    .object({
      file_name: z.string().min(1).max(160),
      content_base64: z.string().min(10).max(8 * 1024 * 1024),
    })
    .nullable()
    .optional(),
  recipients: z
    .array(
      z.object({
        contact_id: z.string().min(1).max(120),
        company_name: z.string().max(180).default(''),
        company_sector: z.string().max(140).default(''),
        email_address: z.string().max(200).default(''),
      })
    )
    .min(1, 'Select at least one recipient.')
    .max(25, 'Send up to 25 recipients per batch in no-login mode.'),
});

app.post('/api/public/send-bulk', rateLimit(5, 15 * 60_000), async (req, res) => {
  try {
    const parsed = publicBulkSendSchema.parse(req.body);
    if (!isSmtpConfigured()) {
      res.status(503).json({
        error:
          'Direct email sending is not configured yet. Please add SMTP_USER and SMTP_PASS (Gmail App Password) in Settings → Secrets.',
        code: 'SMTP_NOT_CONFIGURED',
      });
      return;
    }

    let attachment: { filename: string; mimeType: string; content: Buffer } | null = null;
    if (parsed.attachment) {
      const lowerName = parsed.attachment.file_name.toLowerCase();
      const isPdf = lowerName.endsWith('.pdf');
      const isDocx = lowerName.endsWith('.docx');
      if (!isPdf && !isDocx) {
        res.status(400).json({ error: 'Only PDF and DOCX resume attachments are accepted.' });
        return;
      }
      const base64Clean = parsed.attachment.content_base64.includes(',')
        ? parsed.attachment.content_base64.split(',')[1]
        : parsed.attachment.content_base64;
      const buffer = Buffer.from(base64Clean, 'base64');
      if (buffer.length === 0 || buffer.length > 5 * 1024 * 1024) {
        res.status(400).json({ error: 'Attachment must be between 1 byte and 5 MB.' });
        return;
      }
      if (isPdf && buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
        res.status(400).json({ error: 'Uploaded PDF file signature is invalid.' });
        return;
      }
      if (
        isDocx &&
        !(buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04)
      ) {
        res.status(400).json({ error: 'Uploaded DOCX file signature is invalid.' });
        return;
      }
      attachment = {
        filename: parsed.attachment.file_name,
        mimeType: isDocx ? DOCX_MIME : PDF_MIME,
        content: buffer,
      };
    }

    const smtpConfig = getPublicSmtpConfig();
    const senderEmail = smtpConfig.senderEmail;
    const senderName = parsed.sender_name?.trim() || smtpConfig.candidateName || smtpConfig.fromName;

    const results: Array<{
      contact_id: string;
      company_name: string;
      email_address: string;
      status: 'Sent' | 'Skipped' | 'Failed';
      gmail_message_id: string | null;
      message: string;
    }> = [];

    for (const contact of parsed.recipients) {
      const cleanEmail = contact.email_address.trim().toLowerCase();
      if (!BULK_EMAIL_RE.test(cleanEmail)) {
        results.push({
          contact_id: contact.contact_id,
          company_name: contact.company_name,
          email_address: cleanEmail,
          status: 'Failed',
          gmail_message_id: null,
          message: `Invalid email address: ${cleanEmail || '(empty)'}`,
        });
        continue;
      }

      const subject = renderBulkSubject(parsed.subject, {
        company_name: contact.company_name,
        company_sector: contact.company_sector,
        contact_email: cleanEmail,
        sender_name: senderName,
        sender_email: senderEmail,
        sender_phone: parsed.sender_phone || smtpConfig.candidatePhone || '',
        job_role: parsed.job_role || '',
      });
      const htmlBody = buildBulkEmailHtml({
        rawHtml: parsed.html_body,
        companyName: contact.company_name,
        companySector: contact.company_sector,
        contactEmail: cleanEmail,
        senderName,
        senderEmail,
        senderPhone: parsed.sender_phone || smtpConfig.candidatePhone || '',
        jobRole: parsed.job_role || '',
        includeSignature: parsed.include_signature,
        signature: parsed.signature,
        includeOptOut: parsed.include_opt_out,
      });

      try {
        const sendResult = await enqueueSmtpSend(
          {
            toEmail: cleanEmail,
            subject,
            htmlBody,
            attachment,
          },
          `bulk_${parsed.campaign_id}_${contact.contact_id}`
        );
        results.push({
          contact_id: contact.contact_id,
          company_name: contact.company_name,
          email_address: cleanEmail,
          status: 'Sent',
          gmail_message_id: sendResult.messageId,
          message:
            sendResult.attempts > 1
              ? `Accepted by Gmail SMTP on attempt ${sendResult.attempts}.`
              : 'Accepted by Gmail SMTP.',
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'SMTP send failed.';
        results.push({
          contact_id: contact.contact_id,
          company_name: contact.company_name,
          email_address: cleanEmail,
          status: 'Failed',
          gmail_message_id: null,
          message: msg,
        });
      }
    }

    res.json({ ok: true, senderEmail, results });
  } catch (err) {
    if (err instanceof z.ZodError) {
      res.status(400).json({ error: err.issues[0]?.message ?? 'Invalid bulk send payload.' });
      return;
    }
    const statusCode = (err as { statusCode?: number })?.statusCode;
    const code = (err as { code?: string })?.code;
    const message = err instanceof Error ? err.message : 'Bulk email send failed.';
    res.status(statusCode && statusCode >= 400 && statusCode < 600 ? statusCode : 500).json({
      error: message,
      code: code || 'SMTP_SEND_FAILED',
    });
  }
});

// Bootstrap entire authenticated user workspace from Google Sheets
app.get('/api/bootstrap', requireAuth, async (req: AuthedRequest, res) => {
  const token = requireGoogleToken(req, res);
  if (!token) return;
  try {
    const data = await ensureUserWorkspace(req.user!, token);
    if (isUsingServiceAccount(req)) {
      const smtp = getPublicSmtpConfig();
      data.integrations.gmailConnected = smtp.directSendConfigured;
      data.integrations.gmailEmail = smtp.senderEmail;
    }
    res.json(data);
  } catch (err) {
    handleGoogleError(res, err, 'Failed to load workspace from Google Sheets.');
  }
});

// Integrations status check (real API probe against Google Sheets & Google Drive)
app.get('/api/integrations/status', requireAuth, async (req: AuthedRequest, res) => {
  const token = requireGoogleToken(req, res);
  if (!token) return;
  try {
    const status = await checkGoogleIntegrationStatus(req.user!.uid, token, req.user!.email);
    if (isUsingServiceAccount(req)) {
      const smtp = getPublicSmtpConfig();
      status.gmailConnected = smtp.directSendConfigured;
      status.gmailEmail = smtp.senderEmail;
    }
    res.json(status);
  } catch (err) {
    handleGoogleError(res, err, 'Integration check failed.');
  }
});

// Non-destructive live connection test against the bound Google Sheet & Drive folder
app.post('/api/integrations/test-connection', requireAuth, async (req: AuthedRequest, res) => {
  const token = requireGoogleToken(req, res);
  if (!token) return;

  const spreadsheetId = getConfiguredSpreadsheetId();
  const driveFolderId = getConfiguredDriveRootFolderId();

  let sheetsOk = false;
  let sheetsTitle = SPREADSHEET_TITLE;
  let sheetTabs: string[] = [];
  let sheetsError: string | null = null;

  let driveOk = false;
  let driveName = '';
  let driveCanAddChildren: boolean | null = null;
  let driveCanEdit: boolean | null = null;
  let driveError: string | null = null;

  try {
    const sheetMeta = await checkSpreadsheetAccess(token, spreadsheetId);
    sheetsOk = true;
    sheetsTitle = sheetMeta.title;
    sheetTabs = sheetMeta.sheetTitles;
  } catch (err) {
    sheetsError = err instanceof Error ? err.message : 'Unable to read the bound Google Sheet.';
  }

  try {
    const folderMeta = await checkDriveFolderAccess(token, driveFolderId);
    if (folderMeta.trashed) {
      driveError = 'The bound Google Drive folder is currently in Trash.';
    } else {
      driveOk = true;
      driveName = folderMeta.name;
      driveCanAddChildren =
        typeof folderMeta.capabilities?.canAddChildren === 'boolean'
          ? folderMeta.capabilities.canAddChildren
          : null;
      driveCanEdit =
        typeof folderMeta.capabilities?.canEdit === 'boolean'
          ? folderMeta.capabilities.canEdit
          : null;
    }
  } catch (err) {
    driveError = err instanceof Error ? err.message : 'Unable to read the bound Google Drive folder.';
  }

  res.json({
    ok: sheetsOk && driveOk,
    checkedAt: new Date().toISOString(),
    sheets: {
      ok: sheetsOk,
      spreadsheetId,
      title: sheetsTitle,
      tabCount: sheetTabs.length,
      error: sheetsError,
    },
    drive: {
      ok: driveOk,
      folderId: driveFolderId,
      name: driveName,
      canAddChildren: driveCanAddChildren,
      canEdit: driveCanEdit,
      error: driveError,
    },
  });
});

// Safe Google Sheets schema update, formatting, data validation & verification report
app.post(
  '/api/integrations/sheets/sync-schema',
  requireAuth,
  rateLimit(6, 60_000),
  async (req: AuthedRequest, res) => {
    const token = requireGoogleToken(req, res);
    if (!token) return;
    try {
      const report = await syncAndVerifyHrverseSchema(token, req.user!.uid);
      res.json(report);
    } catch (err) {
      handleGoogleError(res, err, 'Failed to update and verify the Google Sheets database.');
    }
  }
);

// Profile (Users + Settings tabs)
app.put('/api/profile', requireAuth, async (req: AuthedRequest, res) => {
  const token = requireGoogleToken(req, res);
  if (!token) return;
  try {
    const parsed = profileSchema.parse(req.body);
    const updated = await upsertProfile(req.user!, token, parsed);
    res.json(updated);
  } catch (err) {
    if (err instanceof z.ZodError) {
      res.status(400).json({ error: err.issues[0]?.message ?? 'Invalid profile data.' });
      return;
    }
    handleGoogleError(res, err, 'Failed to update profile.');
  }
});

// Applications CRUD (Job_Applications tab)
app.post('/api/applications', requireAuth, rateLimit(30, 60_000), async (req: AuthedRequest, res) => {
  const token = requireGoogleToken(req, res);
  if (!token) return;
  try {
    const parsed = applicationSchema.parse(req.body);
    const idempotencyKey =
      parsed.idempotency_key || `app_${req.user!.uid.slice(0, 8)}_${crypto.randomUUID()}`;

    const existing = await findApplicationByIdempotency(req.user!.uid, token, idempotencyKey);
    if (existing) {
      res.status(200).json({ application: existing, duplicatePrevented: true });
      return;
    }

    const sanitizedOverride = parsed.email_html_override
      ? sanitizeEmailHtml(parsed.email_html_override)
      : null;

    const appRecord = await saveApplication(req.user!.uid, token, {
      salutation: parsed.salutation,
      recruiter_name: parsed.recruiter_name,
      company_name: parsed.company_name,
      job_role: parsed.job_role,
      recruiter_email: parsed.recruiter_email.toLowerCase(),
      recruiter_phone: parsed.recruiter_phone,
      job_source: parsed.job_source,
      job_description: parsed.job_description,
      company_website: parsed.company_website,
      company_location: parsed.company_location,
      additional_notes: parsed.additional_notes,
      template_id: parsed.template_id,
      resume_id: parsed.resume_id,
      email_subject: parsed.email_subject.replace(/[\r\n]+/g, ' ').trim(),
      email_html_override: sanitizedOverride,
      email_status: parsed.is_draft ? 'Draft' : 'Pending',
      application_stage: parsed.is_draft ? 'Draft' : 'Pending',
      gmail_message_id: null,
      gmail_thread_id: null,
      idempotency_key: idempotencyKey,
      sent_at: null,
      follow_up_date: parsed.follow_up_date,
      last_error: null,
    });

    await addWorkflowLog(
      req.user!.uid,
      token,
      'application_send_pipeline',
      appRecord.id,
      parsed.is_draft ? 'Save Draft' : 'Save to Google Sheets',
      'Success',
      `${parsed.is_draft ? 'Saved draft' : 'Created Pending application'} for ${appRecord.job_role} at ${appRecord.company_name}.`
    );

    res.status(201).json({ application: appRecord, duplicatePrevented: false });
  } catch (err) {
    if (err instanceof z.ZodError) {
      res.status(400).json({ error: err.issues[0]?.message ?? 'Invalid application fields.' });
      return;
    }
    handleGoogleError(res, err, 'Failed to create application.');
  }
});

app.patch('/api/applications/:id', requireAuth, async (req: AuthedRequest, res) => {
  const token = requireGoogleToken(req, res);
  if (!token) return;
  try {
    const existing = await getApplicationById(req.user!.uid, token, req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Application not found.' });
      return;
    }
    const patchSchema = z.object({
      salutation: z.enum(['', 'Mr', 'Ms']).optional(),
      recruiter_name: z.string().trim().min(1).max(120).optional(),
      company_name: z.string().trim().min(1).max(140).optional(),
      job_role: z.string().trim().min(1).max(140).optional(),
      recruiter_email: z.string().trim().email().max(180).optional(),
      recruiter_phone: z.string().max(40).optional(),
      job_source: safeUrlSchema.optional(),
      company_website: safeUrlSchema.optional(),
      company_location: z.string().max(140).optional(),
      job_description: z.string().max(12000).optional(),
      additional_notes: z.string().max(4000).optional(),
      application_stage: z.enum(APPLICATION_STAGES as [string, ...string[]]).optional(),
      email_status: z.enum(['Draft', 'Pending']).optional(),
      follow_up_date: z.string().nullable().optional(),
      email_subject: z.string().max(240).optional(),
      email_html_override: z.string().max(49000).nullable().optional(),
      resume_id: z.string().nullable().optional(),
      template_id: z.string().nullable().optional(),
    });
    const parsed = patchSchema.parse(req.body);
    if (parsed.email_status && existing.email_status === 'Sent' && existing.gmail_message_id) {
      res.status(409).json({
        error: 'Cannot revert an email status after Gmail has confirmed submission.',
      });
      return;
    }
    const updates: Record<string, unknown> = { ...parsed };
    if (parsed.email_status && (existing.email_status === 'Failed' || existing.email_status === 'Processing')) {
      updates.last_error = null;
    }
    if (typeof updates.email_html_override === 'string') {
      updates.email_html_override = sanitizeEmailHtml(updates.email_html_override);
    }
    if (typeof updates.recruiter_email === 'string') {
      updates.recruiter_email = updates.recruiter_email.toLowerCase();
    }
    const updated = await updateApplication(req.user!.uid, token, existing.id, updates as never);
    res.json(updated);
  } catch (err) {
    if (err instanceof z.ZodError) {
      res.status(400).json({ error: err.issues[0]?.message ?? 'Invalid update payload.' });
      return;
    }
    handleGoogleError(res, err, 'Failed to update application.');
  }
});

app.delete('/api/applications/:id', requireAuth, async (req: AuthedRequest, res) => {
  const token = requireGoogleToken(req, res);
  if (!token) return;
  try {
    await deleteApplication(req.user!.uid, token, req.params.id);
    res.json({ ok: true });
  } catch (err) {
    handleGoogleError(res, err, 'Failed to delete application.');
  }
});

// Send application email via Gmail API (strict explicit confirmation & idempotency guard)
app.post('/api/gmail/send', requireAuth, rateLimit(15, 60_000), async (req: AuthedRequest, res) => {
  const googleToken = requireGoogleToken(req, res);
  if (!googleToken) return;

  let applicationId = '';
  try {
    const bodySchema = z.object({
      application_id: z.string().min(1),
      confirmed: z.literal(true, {
        message: 'Explicit user confirmation is required before sending.',
      }),
      subject_override: z.string().max(240).optional(),
      html_override: z.string().max(49000).optional(),
      resume_id: z.string().nullable().optional(),
      allow_retry: z.boolean().optional(),
    });
    const parsed = bodySchema.parse(req.body);
    applicationId = parsed.application_id;

    const appRecord = await getApplicationById(req.user!.uid, googleToken, applicationId);
    if (!appRecord) {
      res.status(404).json({ error: 'Application record not found.' });
      return;
    }

    if (appRecord.email_status === 'Sent' && appRecord.gmail_message_id) {
      res.status(409).json({
        error: `This application email was already submitted to Gmail (ID: ${appRecord.gmail_message_id}). Duplicate sending is blocked.`,
        gmail_message_id: appRecord.gmail_message_id,
      });
      return;
    }

    if (appRecord.email_status === 'Processing') {
      res.status(409).json({
        error: 'This email is currently being processed. Please wait a moment.',
      });
      return;
    }

    await updateApplication(req.user!.uid, googleToken, appRecord.id, {
      email_status: 'Processing',
      last_error: null,
    });

    const workspace = await ensureUserWorkspace(req.user!, googleToken);
    const template =
      workspace.templates.find((t) => t.id === appRecord.template_id) ??
      workspace.templates.find((t) => t.is_default) ??
      workspace.templates[0];

    const context = {
      SALUTATION: appRecord.salutation,
      RECRUITER_NAME: appRecord.recruiter_name,
      COMPANY_NAME: appRecord.company_name,
      JOB_ROLE: appRecord.job_role,
      CANDIDATE_NAME: workspace.profile.candidate_name || req.user!.displayName,
      PHONE: workspace.profile.phone,
      EMAIL: workspace.profile.email || req.user!.email,
      COMPANY_LOCATION: appRecord.company_location,
      JOB_SOURCE: appRecord.job_source,
    };

    const finalSubject = renderSubject(
      parsed.subject_override ||
        appRecord.email_subject ||
        template?.subject_template ||
        `Application for ${appRecord.job_role}`,
      context
    );
    const finalHtml = parsed.html_override
      ? sanitizeEmailHtml(parsed.html_override)
      : appRecord.email_html_override
      ? sanitizeEmailHtml(appRecord.email_html_override)
      : renderEmailHtml(template?.html_body ?? '', context);

    const targetResumeId = parsed.resume_id !== undefined ? parsed.resume_id : appRecord.resume_id;
    let attachment: { filename: string; mimeType: string; content: Buffer } | null = null;
    if (targetResumeId) {
      const resumeData = await getResumeMetaAndContent(req.user!.uid, googleToken, targetResumeId);
      if (resumeData) {
        attachment = {
          filename: resumeData.meta.file_name,
          mimeType: resumeData.meta.mime_type || PDF_MIME,
          content: resumeData.content,
        };
      }
    }

    const result = isUsingServiceAccount(req)
      ? await enqueueSmtpSend(
          {
            toEmail: appRecord.recruiter_email,
            subject: finalSubject,
            htmlBody: finalHtml,
            attachment,
          },
          appRecord.idempotency_key
        ).then((r) => ({ messageId: r.messageId, threadId: null as string | null }))
      : await sendViaGmailApi({
          accessToken: googleToken,
          fromEmail: req.user!.email,
          toEmail: appRecord.recruiter_email,
          subject: finalSubject,
          htmlBody: finalHtml,
          attachment,
        });

    const sentAt = new Date().toISOString();
    const followUpDays = workspace.profile.default_follow_up_days || 5;
    const defaultFollowUpDate =
      appRecord.follow_up_date ||
      new Date(Date.now() + followUpDays * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

    const nextStage =
      appRecord.application_stage === 'Draft' ||
      appRecord.application_stage === 'Pending' ||
      appRecord.application_stage === 'Ready to Send'
        ? 'Sent'
        : appRecord.application_stage;

    const updatedApp = await updateApplication(req.user!.uid, googleToken, appRecord.id, {
      email_subject: finalSubject,
      email_html_override: finalHtml,
      resume_id: targetResumeId,
      email_status: 'Sent',
      application_stage: nextStage,
      gmail_message_id: result.messageId,
      gmail_thread_id: result.threadId,
      sent_at: sentAt,
      follow_up_date: workspace.profile.auto_create_follow_up
        ? defaultFollowUpDate
        : appRecord.follow_up_date,
      last_error: null,
    });

    const logEntry = await saveEmailLog(req.user!.uid, googleToken, {
      application_id: appRecord.id,
      recipient_email: appRecord.recruiter_email,
      company_name: appRecord.company_name,
      job_role: appRecord.job_role,
      subject: finalSubject,
      gmail_message_id: result.messageId,
      gmail_thread_id: result.threadId,
      idempotency_key: appRecord.idempotency_key,
      email_status: 'Sent',
      error_message: null,
      resume_filename: attachment?.filename ?? null,
      sent_at: sentAt,
    });

    await addWorkflowLog(
      req.user!.uid,
      googleToken,
      'application_send_pipeline',
      appRecord.id,
      'Send Using Gmail',
      'Success',
      `Submitted to Gmail API for ${appRecord.recruiter_email} (Message ID: ${result.messageId}).`
    );

    if (workspace.profile.auto_create_follow_up) {
      await createFollowUp(req.user!.uid, googleToken, {
        application_id: appRecord.id,
        company_name: appRecord.company_name,
        job_role: appRecord.job_role,
        recruiter_email: appRecord.recruiter_email,
        due_date: defaultFollowUpDate,
        notes: `Follow up on ${appRecord.job_role} application submitted via Gmail.`,
        status: 'Pending',
      });
      await addWorkflowLog(
        req.user!.uid,
        googleToken,
        'application_send_pipeline',
        appRecord.id,
        'Create Follow-up Reminder',
        'Success',
        `Scheduled follow-up reminder for ${defaultFollowUpDate}.`
      );
    }

    if (workspace.profile.notify_sent_confirmations) {
      await addNotification(
        req.user!.uid,
        googleToken,
        'Application submitted to Gmail',
        `${appRecord.job_role} at ${appRecord.company_name} was submitted to Gmail (${result.messageId}).`,
        'email',
        appRecord.id
      );
    }

    res.json({
      ok: true,
      application: updatedApp,
      emailLog: logEntry,
      gmailMessageId: result.messageId,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to send email via Gmail.';
    const statusCode = (err as { statusCode?: number }).statusCode;

    if (applicationId) {
      try {
        const failedApp = await updateApplication(req.user!.uid, googleToken, applicationId, {
          email_status: 'Failed',
          last_error: message,
        });
        await saveEmailLog(req.user!.uid, googleToken, {
          application_id: applicationId,
          recipient_email: failedApp.recruiter_email,
          company_name: failedApp.company_name,
          job_role: failedApp.job_role,
          subject: failedApp.email_subject,
          gmail_message_id: null,
          gmail_thread_id: null,
          idempotency_key: failedApp.idempotency_key,
          email_status: 'Failed',
          error_message: message,
          resume_filename: null,
          sent_at: null,
        });
        await addWorkflowLog(
          req.user!.uid,
          googleToken,
          'failed_email_safeguard',
          applicationId,
          'Preserve Record in Sheets',
          'Failed',
          message
        );
        await addNotification(
          req.user!.uid,
          googleToken,
          'Email submission failed',
          `${failedApp.company_name} (${failedApp.job_role}): ${message}`,
          'email',
          applicationId
        );
      } catch {
        // preserve original error response
      }
    }

    res.status(statusCode === 401 ? 401 : 500).json({
      error: message,
      code: statusCode === 401 ? 'GOOGLE_AUTH_REQUIRED' : 'GMAIL_SEND_FAILED',
    });
  }
});

// Send test email preview (requires explicit confirmation)
app.post('/api/gmail/test', requireAuth, rateLimit(5, 60_000), async (req: AuthedRequest, res) => {
  const googleToken = requireGoogleToken(req, res);
  if (!googleToken) return;
  try {
    const parsed = z
      .object({
        to_email: z.string().email(),
        subject: z.string().min(1).max(240),
        html_body: z.string().min(1).max(49000),
        confirmed: z.literal(true),
      })
      .parse(req.body);

    const result = isUsingServiceAccount(req)
      ? await enqueueSmtpSend({
          toEmail: parsed.to_email,
          subject: `[Test] ${parsed.subject}`,
          htmlBody: sanitizeEmailHtml(parsed.html_body),
        }).then((r) => ({ messageId: r.messageId, threadId: null as string | null }))
      : await sendViaGmailApi({
          accessToken: googleToken,
          fromEmail: req.user!.email,
          toEmail: parsed.to_email,
          subject: `[Test] ${parsed.subject}`,
          htmlBody: sanitizeEmailHtml(parsed.html_body),
        });

    await saveEmailLog(req.user!.uid, googleToken, {
      application_id: null,
      recipient_email: parsed.to_email,
      company_name: 'Template Test',
      job_role: 'Preview',
      subject: `[Test] ${parsed.subject}`,
      gmail_message_id: result.messageId,
      gmail_thread_id: result.threadId,
      idempotency_key: `test_${Date.now()}`,
      email_status: 'Sent',
      error_message: null,
      resume_filename: null,
      sent_at: new Date().toISOString(),
    });

    res.json({ ok: true, gmailMessageId: result.messageId });
  } catch (err) {
    handleGoogleError(res, err, 'Test email failed.');
  }
});

// Templates CRUD (Email_Templates tab)
app.post('/api/templates', requireAuth, async (req: AuthedRequest, res) => {
  const token = requireGoogleToken(req, res);
  if (!token) return;
  try {
    const parsed = templateSchema.parse(req.body);
    const created = await createTemplate(req.user!.uid, token, {
      name: parsed.name,
      category: parsed.category as never,
      subject_template: parsed.subject_template.replace(/[\r\n]+/g, ' ').trim(),
      html_body: sanitizeEmailHtml(parsed.html_body),
      is_default: Boolean(parsed.is_default),
      is_system_preset: false,
    });
    res.status(201).json(created);
  } catch (err) {
    if (err instanceof z.ZodError) {
      res.status(400).json({ error: err.issues[0]?.message ?? 'Invalid template payload.' });
      return;
    }
    handleGoogleError(res, err, 'Failed to create template.');
  }
});

app.put('/api/templates/:id', requireAuth, async (req: AuthedRequest, res) => {
  const token = requireGoogleToken(req, res);
  if (!token) return;
  try {
    const id = String(req.params.id ?? '').trim();
    if (!id) {
      res.status(400).json({ error: 'Template ID is required.' });
      return;
    }
    const parsed = templateSchema.partial().parse(req.body);
    const updates = { ...parsed };
    if (updates.html_body) updates.html_body = sanitizeEmailHtml(updates.html_body);
    if (updates.subject_template) {
      updates.subject_template = updates.subject_template.replace(/[\r\n]+/g, ' ').trim();
    }
    const updated = await updateTemplate(req.user!.uid, token, id, updates as never);
    res.json(updated);
  } catch (err) {
    if (err instanceof z.ZodError) {
      res.status(400).json({ error: err.issues[0]?.message ?? 'Invalid template data.' });
      return;
    }
    handleGoogleError(res, err, 'Failed to update template.');
  }
});

app.post('/api/templates/:id/restore', requireAuth, async (req: AuthedRequest, res) => {
  const token = requireGoogleToken(req, res);
  if (!token) return;
  try {
    const id = String(req.params.id ?? '').trim();
    const presets = createSystemTemplates(req.user!.uid);
    const category = String(req.body?.category ?? 'HR Executive');
    const match = presets.find((p) => p.category === category) ?? presets[0];
    const updated = await updateTemplate(req.user!.uid, token, id, {
      subject_template: match.subject_template,
      html_body: match.html_body,
    });
    res.json(updated);
  } catch (err) {
    handleGoogleError(res, err, 'Failed to restore template.');
  }
});

app.delete('/api/templates/:id', requireAuth, async (req: AuthedRequest, res) => {
  const token = requireGoogleToken(req, res);
  if (!token) return;
  try {
    await deleteTemplate(req.user!.uid, token, req.params.id);
    res.json({ ok: true });
  } catch (err) {
    handleGoogleError(res, err, 'Failed to delete template.');
  }
});

// Resume Manager — Google Drive private storage (PDF & DOCX, max 10 MB)
app.post('/api/resumes', requireAuth, rateLimit(15, 60_000), async (req: AuthedRequest, res) => {
  const token = requireGoogleToken(req, res);
  if (!token) return;
  try {
    const parsed = z
      .object({
        file_name: z.string().min(1).max(160),
        display_label: z.string().max(120).optional(),
        content_base64: z.string().min(10),
        is_default: z.boolean().optional(),
      })
      .parse(req.body);

    const lowerName = parsed.file_name.toLowerCase();
    const isPdf = lowerName.endsWith('.pdf');
    const isDocx = lowerName.endsWith('.docx');
    if (!isPdf && !isDocx) {
      res.status(400).json({ error: 'Only PDF and DOCX resume files are accepted.' });
      return;
    }

    const base64Clean = parsed.content_base64.includes(',')
      ? parsed.content_base64.split(',')[1]
      : parsed.content_base64;
    const buffer = Buffer.from(base64Clean, 'base64');

    if (buffer.length === 0 || buffer.length > 10 * 1024 * 1024) {
      res.status(400).json({ error: 'Resume file must be between 1 byte and 10 MB.' });
      return;
    }

    // Verify file magic signature
    if (isPdf && buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
      res.status(400).json({ error: 'Uploaded PDF file signature is invalid.' });
      return;
    }
    if (isDocx && !(buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04)) {
      res.status(400).json({ error: 'Uploaded DOCX file signature is invalid.' });
      return;
    }

    const mimeType = isDocx ? DOCX_MIME : PDF_MIME;
    const saved = await saveResumeFile(
      req.user!.uid,
      token,
      parsed.file_name,
      parsed.display_label?.trim() || parsed.file_name.replace(/\.(pdf|docx)$/i, ''),
      mimeType,
      buffer,
      Boolean(parsed.is_default)
    );
    res.status(201).json(saved);
  } catch (err) {
    if (err instanceof z.ZodError) {
      res.status(400).json({ error: err.issues[0]?.message ?? 'Invalid resume upload payload.' });
      return;
    }
    handleGoogleError(res, err, 'Resume upload to Google Drive failed.');
  }
});

app.get('/api/resumes/:id/download', requireAuth, async (req: AuthedRequest, res) => {
  const token = requireGoogleToken(req, res);
  if (!token) return;
  try {
    const result = await getResumeMetaAndContent(req.user!.uid, token, req.params.id);
    if (!result) {
      res.status(404).json({ error: 'Resume not found.' });
      return;
    }
    const safeName = result.meta.file_name.replace(/[^a-zA-Z0-9._\- ]/g, '_');
    res.setHeader('Content-Type', result.meta.mime_type || PDF_MIME);
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    res.send(result.content);
  } catch (err) {
    handleGoogleError(res, err, 'Failed to download resume from Google Drive.');
  }
});

app.get('/api/resumes/:id/preview', requireAuth, async (req: AuthedRequest, res) => {
  const token = requireGoogleToken(req, res);
  if (!token) return;
  try {
    const result = await getResumeMetaAndContent(req.user!.uid, token, req.params.id);
    if (!result) {
      res.status(404).json({ error: 'Resume not found.' });
      return;
    }
    const safeName = result.meta.file_name.replace(/[^a-zA-Z0-9._\- ]/g, '_');
    res.setHeader('Content-Type', result.meta.mime_type || PDF_MIME);
    res.setHeader('Content-Disposition', `inline; filename="${safeName}"`);
    res.send(result.content);
  } catch (err) {
    handleGoogleError(res, err, 'Failed to preview resume.');
  }
});

app.patch('/api/resumes/:id', requireAuth, async (req: AuthedRequest, res) => {
  const token = requireGoogleToken(req, res);
  if (!token) return;
  try {
    const parsed = z
      .object({
        display_label: z.string().trim().min(1).max(120).optional(),
        file_name: z.string().trim().min(1).max(140).optional(),
      })
      .parse(req.body);
    const updated = await renameResume(req.user!.uid, token, req.params.id, parsed);
    res.json(updated);
  } catch (err) {
    if (err instanceof z.ZodError) {
      res.status(400).json({ error: err.issues[0]?.message ?? 'Invalid rename fields.' });
      return;
    }
    handleGoogleError(res, err, 'Failed to rename resume.');
  }
});

app.patch('/api/resumes/:id/default', requireAuth, async (req: AuthedRequest, res) => {
  const token = requireGoogleToken(req, res);
  if (!token) return;
  try {
    await setDefaultResume(req.user!.uid, token, req.params.id);
    res.json({ ok: true });
  } catch (err) {
    handleGoogleError(res, err, 'Failed to set default resume.');
  }
});

app.delete('/api/resumes/:id', requireAuth, async (req: AuthedRequest, res) => {
  const token = requireGoogleToken(req, res);
  if (!token) return;
  try {
    await deleteResume(req.user!.uid, token, req.params.id);
    res.json({ ok: true });
  } catch (err) {
    handleGoogleError(res, err, 'Failed to delete resume.');
  }
});

// Follow-up Reminders CRUD (Follow_Up_Reminders tab)
app.post('/api/follow-ups', requireAuth, async (req: AuthedRequest, res) => {
  const token = requireGoogleToken(req, res);
  if (!token) return;
  try {
    const parsed = followUpSchema.parse(req.body);
    const appRecord = await getApplicationById(req.user!.uid, token, parsed.application_id);
    if (!appRecord) {
      res.status(404).json({ error: 'Associated application not found.' });
      return;
    }
    const created = await createFollowUp(req.user!.uid, token, {
      application_id: appRecord.id,
      company_name: appRecord.company_name,
      job_role: appRecord.job_role,
      recruiter_email: appRecord.recruiter_email,
      due_date: parsed.due_date,
      notes: parsed.notes,
      status: 'Pending',
    });
    await updateApplication(req.user!.uid, token, appRecord.id, { follow_up_date: parsed.due_date });
    res.status(201).json(created);
  } catch (err) {
    if (err instanceof z.ZodError) {
      res.status(400).json({ error: err.issues[0]?.message ?? 'Invalid follow-up payload.' });
      return;
    }
    handleGoogleError(res, err, 'Failed to create follow-up.');
  }
});

app.patch('/api/follow-ups/:id', requireAuth, async (req: AuthedRequest, res) => {
  const token = requireGoogleToken(req, res);
  if (!token) return;
  try {
    const parsed = z
      .object({
        due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        notes: z.string().max(2000).optional(),
        status: z.enum(['Pending', 'Completed', 'Rescheduled']).optional(),
      })
      .parse(req.body);
    const updated = await updateFollowUp(req.user!.uid, token, req.params.id, {
      ...parsed,
      completed_at: parsed.status === 'Completed' ? new Date().toISOString() : undefined,
    });
    res.json(updated);
  } catch (err) {
    handleGoogleError(res, err, 'Failed to update follow-up.');
  }
});

app.delete('/api/follow-ups/:id', requireAuth, async (req: AuthedRequest, res) => {
  const token = requireGoogleToken(req, res);
  if (!token) return;
  try {
    await deleteFollowUp(req.user!.uid, token, req.params.id);
    res.json({ ok: true });
  } catch (err) {
    handleGoogleError(res, err, 'Failed to delete follow-up.');
  }
});

// Workflow Settings (Settings tab)
app.patch('/api/workflows/:id', requireAuth, async (req: AuthedRequest, res) => {
  const token = requireGoogleToken(req, res);
  if (!token) return;
  try {
    const parsed = z
      .object({
        is_enabled: z.boolean().optional(),
        require_confirmation: z.boolean().optional(),
        auto_follow_up_days: z.number().int().min(1).max(90).optional(),
        max_retry_attempts: z.number().int().min(1).max(10).optional(),
      })
      .parse(req.body);
    const updated = await updateWorkflowSetting(req.user!.uid, token, req.params.id, parsed);
    res.json(updated);
  } catch (err) {
    handleGoogleError(res, err, 'Failed to update workflow setting.');
  }
});

// Notifications (Notifications tab)
app.post('/api/notifications/read', requireAuth, async (req: AuthedRequest, res) => {
  const token = requireGoogleToken(req, res);
  if (!token) return;
  try {
    const id = typeof req.body?.id === 'string' ? req.body.id : undefined;
    await markNotificationsRead(req.user!.uid, token, id);
    res.json({ ok: true });
  } catch (err) {
    handleGoogleError(res, err, 'Failed to update notifications.');
  }
});

// ---------- Bulk Email Outreach API (Google Sheets + Gmail API) ----------

const sleepMs = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const bulkImportSchema = z.object({
  records: z
    .array(
      z.object({
        company_name: z.string().max(180).default(''),
        company_sector: z.string().max(140).default(''),
        email_address: z.string().max(200).default(''),
        validation_status: z.enum(['Valid', 'Duplicate', 'Incomplete', 'Invalid']).default('Valid'),
      })
    )
    .min(1, 'At least one company record is required.')
    .max(500, 'Please import up to 500 records per batch.'),
});

const bulkContactUpdateSchema = z.object({
  company_name: z.string().trim().max(180).optional(),
  company_sector: z.string().trim().max(140).optional(),
  email_address: z.string().trim().max(200).optional(),
  validation_status: z.enum(['Valid', 'Duplicate', 'Incomplete', 'Invalid']).optional(),
  contact_status: z
    .enum(['Pending', 'Drafted', 'Sent', 'Failed', 'Unsubscribed', 'Do Not Contact'])
    .optional(),
});

const bulkComposeSchema = z.object({
  campaign_id: z.string().max(120).nullable().optional(),
  campaign_name: z.string().trim().min(1, 'Campaign name is required.').max(160),
  subject: z.string().trim().min(1, 'Email subject is required.').max(300),
  html_body: z.string().min(1, 'Email body is required.').max(100_000),
  include_signature: z.boolean().optional(),
  signature: z.string().max(2000).optional(),
  include_opt_out: z.boolean().optional(),
  resume_id: z.string().max(140).nullable().optional(),
  job_role: z.string().max(140).optional(),
  contact_ids: z
    .array(z.string().min(1).max(120))
    .min(1, 'Select at least one company contact.')
    .max(100, 'Process up to 100 contacts per batch to respect Gmail sending limits.'),
});

function buildBulkEmailHtml(params: {
  rawHtml: string;
  companyName: string;
  companySector: string;
  contactEmail: string;
  senderName: string;
  senderEmail: string;
  senderPhone?: string;
  jobRole?: string;
  includeSignature?: boolean;
  signature?: string;
  includeOptOut?: boolean;
}): string {
  let rendered = renderBulkHtml(sanitizeEmailHtml(params.rawHtml), {
    company_name: params.companyName,
    company_sector: params.companySector,
    contact_email: params.contactEmail,
    sender_name: params.senderName,
    sender_email: params.senderEmail,
    sender_phone: params.senderPhone,
    job_role: params.jobRole,
  });

  const footerParts: string[] = [];

  if (params.includeSignature && params.signature?.trim()) {
    const sigHtml = escapeHtml(params.signature.trim()).replace(/\r?\n/g, '<br />');
    footerParts.push(
      `<div style="max-width:620px;margin:20px auto 0;padding:12px 16px 0;border-top:1px solid #e2e8f0;font-family:Arial,sans-serif;font-size:13px;line-height:1.5;color:#334155;">${sigHtml}</div>`
    );
  }

  if (params.includeOptOut) {
    const safeSenderEmail = escapeHtml(params.senderEmail);
    footerParts.push(
      `<div style="max-width:620px;margin:16px auto 16px;padding:12px 16px 0;border-top:1px solid #e2e8f0;font-family:Arial,sans-serif;font-size:11px;line-height:1.5;color:#64748b;">If you prefer not to receive future outreach from ${escapeHtml(params.senderName)}, simply reply to <a href="mailto:${safeSenderEmail}?subject=Unsubscribe" style="color:#475569;text-decoration:underline;">${safeSenderEmail}</a> with "Unsubscribe" and we will update our records immediately.</div>`
    );
  }

  if (footerParts.length > 0) {
    rendered = appendHtmlBeforeBodyClose(rendered, footerParts.join('\n'));
  }

  return sanitizeEmailHtml(rendered);
}

function summarizeCampaignLogs(
  campaignId: string,
  logs: Awaited<ReturnType<typeof getBulkBootstrap>>['logs']
) {
  const perContact = new Map<string, { sent: boolean; drafted: boolean; failed: boolean }>();
  for (const log of logs) {
    if (log.campaign_id !== campaignId || !log.contact_id) continue;
    const state = perContact.get(log.contact_id) ?? { sent: false, drafted: false, failed: false };
    if (log.action_type === 'Send' && log.send_status === 'Success') {
      state.sent = true;
      state.failed = false;
    } else if (log.action_type === 'Draft' && log.send_status === 'Drafted') {
      state.drafted = true;
      if (!state.sent) state.failed = false;
    } else if (log.send_status === 'Failed' && !state.sent) {
      state.failed = true;
    }
    perContact.set(log.contact_id, state);
  }
  let draftCount = 0;
  let sentCount = 0;
  let failedCount = 0;
  for (const s of perContact.values()) {
    if (s.sent) sentCount += 1;
    if (s.drafted) draftCount += 1;
    if (s.failed && !s.sent) failedCount += 1;
  }
  return { draftCount, sentCount, failedCount, touched: perContact.size };
}

app.get('/api/bulk/bootstrap', requireAuth, async (req: AuthedRequest, res) => {
  const token = requireGoogleToken(req, res);
  if (!token) return;
  try {
    const data = await getBulkBootstrap(req.user!.uid, token);
    res.json(data);
  } catch (err) {
    handleGoogleError(res, err, 'Failed to load Bulk Email Outreach data from Google Sheets.');
  }
});

app.post('/api/bulk/contacts/import', requireAuth, rateLimit(20, 60_000), async (req: AuthedRequest, res) => {
  const token = requireGoogleToken(req, res);
  if (!token) return;
  try {
    const parsed = bulkImportSchema.parse(req.body);
    const existing = await getBulkBootstrap(req.user!.uid, token);
    const existingEmails = new Set(
      existing.contacts.map((c) => c.email_address.trim().toLowerCase()).filter(Boolean)
    );
    const seenBatch = new Set<string>();

    // Never silently drop invalid/incomplete/duplicate records — re-verify status server-side
    const normalized = parsed.records.map((rec) => {
      const company_name = rec.company_name.trim();
      const company_sector = rec.company_sector.trim();
      const email_address = rec.email_address.trim().toLowerCase();

      let validation_status: 'Valid' | 'Duplicate' | 'Incomplete' | 'Invalid' = 'Valid';
      if (!company_name || !email_address) {
        validation_status = 'Incomplete';
      } else if (!BULK_EMAIL_RE.test(email_address)) {
        validation_status = 'Invalid';
      } else if (existingEmails.has(email_address) || seenBatch.has(email_address)) {
        validation_status = 'Duplicate';
      } else if (!company_sector) {
        validation_status = 'Incomplete';
      }

      if (email_address && BULK_EMAIL_RE.test(email_address)) {
        seenBatch.add(email_address);
      }

      return { company_name, company_sector, email_address, validation_status };
    });

    const created = await importBulkContacts(req.user!.uid, token, normalized);
    res.status(201).json({ contacts: created });
  } catch (err) {
    if (err instanceof z.ZodError) {
      res.status(400).json({ error: err.issues[0]?.message ?? 'Invalid import payload.' });
      return;
    }
    handleGoogleError(res, err, 'Failed to save imported contacts to Google Sheets.');
  }
});

app.patch('/api/bulk/contacts/:id', requireAuth, async (req: AuthedRequest, res) => {
  const token = requireGoogleToken(req, res);
  if (!token) return;
  try {
    const contactId = String(req.params.id ?? '').trim();
    if (!contactId) {
      res.status(400).json({ error: 'Contact ID is required.' });
      return;
    }
    const parsed = bulkContactUpdateSchema.parse(req.body);
    const bootstrap = await getBulkBootstrap(req.user!.uid, token);
    const existing = bootstrap.contacts.find((c) => c.contact_id === contactId);
    if (!existing) {
      res.status(404).json({ error: 'Contact not found.' });
      return;
    }

    const nextCompany = parsed.company_name ?? existing.company_name;
    const nextSector = parsed.company_sector ?? existing.company_sector;
    const nextEmail = (parsed.email_address ?? existing.email_address).toLowerCase();

    let validation_status = parsed.validation_status;
    if (
      parsed.company_name !== undefined ||
      parsed.company_sector !== undefined ||
      parsed.email_address !== undefined
    ) {
      const otherEmails = new Set(
        bootstrap.contacts
          .filter((c) => c.contact_id !== contactId)
          .map((c) => c.email_address.trim().toLowerCase())
          .filter(Boolean)
      );
      if (!nextCompany || !nextEmail) {
        validation_status = 'Incomplete';
      } else if (!BULK_EMAIL_RE.test(nextEmail)) {
        validation_status = 'Invalid';
      } else if (otherEmails.has(nextEmail)) {
        validation_status = 'Duplicate';
      } else if (!nextSector) {
        validation_status = 'Incomplete';
      } else {
        validation_status = 'Valid';
      }
    }

    const updated = await updateBulkContact(req.user!.uid, token, contactId, {
      ...parsed,
      company_name: nextCompany,
      company_sector: nextSector,
      email_address: nextEmail,
      validation_status,
    });

    if (
      parsed.contact_status &&
      (parsed.contact_status === 'Unsubscribed' || parsed.contact_status === 'Do Not Contact') &&
      existing.contact_status !== parsed.contact_status
    ) {
      await appendBulkLogs(req.user!.uid, token, [
        {
          campaign_id: existing.campaign_id,
          contact_id: contactId,
          company_name: updated.company_name,
          recipient_email: updated.email_address,
          email_subject: '',
          gmail_message_id: null,
          gmail_draft_id: null,
          action_type: 'Unsubscribe',
          send_status: 'Skipped',
          error_message: `Marked as ${parsed.contact_status}`,
          sent_at: null,
        },
      ]);
    }

    res.json(updated);
  } catch (err) {
    if (err instanceof z.ZodError) {
      res.status(400).json({ error: err.issues[0]?.message ?? 'Invalid contact update.' });
      return;
    }
    handleGoogleError(res, err, 'Failed to update contact.');
  }
});

app.delete('/api/bulk/contacts/:id', requireAuth, async (req: AuthedRequest, res) => {
  const token = requireGoogleToken(req, res);
  if (!token) return;
  try {
    await deleteBulkContact(req.user!.uid, token, String(req.params.id ?? '').trim());
    res.json({ ok: true });
  } catch (err) {
    handleGoogleError(res, err, 'Failed to delete contact.');
  }
});

app.post('/api/bulk/drafts', requireAuth, rateLimit(10, 60_000), async (req: AuthedRequest, res) => {
  const token = requireGoogleToken(req, res);
  if (!token) return;
  try {
    const parsed = bulkComposeSchema.parse(req.body);
    const [workspace, bulk] = await Promise.all([
      ensureUserWorkspace(req.user!, token),
      getBulkBootstrap(req.user!.uid, token),
    ]);

    const senderEmail = (req.user!.email || workspace.profile.email || '').trim();
    if (!senderEmail) {
      res.status(400).json({ error: 'Connected Google sender email is unavailable.' });
      return;
    }
    const senderName = (workspace.profile.candidate_name || senderEmail.split('@')[0] || 'Sender').trim();

    let attachment: { filename: string; mimeType: string; content: Buffer } | null = null;
    if (parsed.resume_id) {
      const found = await getResumeMetaAndContent(req.user!.uid, token, parsed.resume_id);
      if (found) {
        attachment = {
          filename: found.meta.file_name,
          mimeType: found.meta.mime_type || PDF_MIME,
          content: found.content,
        };
      }
    }

    const uniqueIds = Array.from(new Set(parsed.contact_ids));
    const contactMap = new Map(bulk.contacts.map((c) => [c.contact_id, c]));
    const selectedContacts = uniqueIds.map((id) => contactMap.get(id)).filter((c): c is NonNullable<typeof c> => Boolean(c));

    if (selectedContacts.length === 0) {
      res.status(400).json({ error: 'None of the selected contacts exist in your database.' });
      return;
    }

    const campaign = await saveBulkCampaign(
      req.user!.uid,
      token,
      {
        campaign_name: parsed.campaign_name,
        email_subject: parsed.subject.replace(/[\r\n]+/g, ' ').trim(),
        email_body: sanitizeEmailHtml(parsed.html_body),
        total_contacts: bulk.contacts.length,
        selected_contacts: selectedContacts.length,
        draft_count: 0,
        sent_count: 0,
        failed_count: 0,
        campaign_status: 'Draft',
      },
      parsed.campaign_id
    );

    const priorDraftByContact = new Map<string, string>();
    const sentInCampaign = new Set<string>();
    for (const log of bulk.logs) {
      if (log.campaign_id !== campaign.campaign_id || !log.contact_id) continue;
      if (log.action_type === 'Draft' && log.gmail_draft_id && !priorDraftByContact.has(log.contact_id)) {
        priorDraftByContact.set(log.contact_id, log.gmail_draft_id);
      }
      if (log.action_type === 'Send' && log.send_status === 'Success') {
        sentInCampaign.add(log.contact_id);
      }
    }

    const newLogEntries: Parameters<typeof appendBulkLogs>[2] = [];
    const results: Array<{
      contact_id: string;
      company_name: string;
      email_address: string;
      status: 'Drafted' | 'Skipped' | 'Failed';
      gmail_draft_id: string | null;
      message: string;
    }> = [];

    for (let i = 0; i < selectedContacts.length; i++) {
      const contact = selectedContacts[i];
      if (contact.contact_status === 'Unsubscribed' || contact.contact_status === 'Do Not Contact') {
        const msg = `Skipped (${contact.contact_status}).`;
        results.push({ contact_id: contact.contact_id, company_name: contact.company_name, email_address: contact.email_address, status: 'Skipped', gmail_draft_id: null, message: msg });
        newLogEntries.push({
          campaign_id: campaign.campaign_id,
          contact_id: contact.contact_id,
          company_name: contact.company_name,
          recipient_email: contact.email_address,
          email_subject: parsed.subject,
          gmail_message_id: null,
          gmail_draft_id: null,
          action_type: 'Draft',
          send_status: 'Skipped',
          error_message: msg,
          sent_at: null,
        });
        continue;
      }

      if (sentInCampaign.has(contact.contact_id)) {
        const msg = 'Skipped (already submitted in this campaign).';
        results.push({ contact_id: contact.contact_id, company_name: contact.company_name, email_address: contact.email_address, status: 'Skipped', gmail_draft_id: null, message: msg });
        continue;
      }

      if (!BULK_EMAIL_RE.test(contact.email_address)) {
        const msg = `Invalid email address: ${contact.email_address || '(empty)'}`;
        results.push({ contact_id: contact.contact_id, company_name: contact.company_name, email_address: contact.email_address, status: 'Failed', gmail_draft_id: null, message: msg });
        newLogEntries.push({
          campaign_id: campaign.campaign_id,
          contact_id: contact.contact_id,
          company_name: contact.company_name,
          recipient_email: contact.email_address,
          email_subject: parsed.subject,
          gmail_message_id: null,
          gmail_draft_id: null,
          action_type: 'Draft',
          send_status: 'Failed',
          error_message: msg,
          sent_at: null,
        });
        continue;
      }

      const subject = renderBulkSubject(parsed.subject, {
        company_name: contact.company_name,
        company_sector: contact.company_sector,
        contact_email: contact.email_address,
        sender_name: senderName,
        sender_email: senderEmail,
        sender_phone: workspace.profile.phone || '',
        job_role: parsed.job_role || '',
      });
      const htmlBody = buildBulkEmailHtml({
        rawHtml: parsed.html_body,
        companyName: contact.company_name,
        companySector: contact.company_sector,
        contactEmail: contact.email_address,
        senderName,
        senderEmail,
        senderPhone: workspace.profile.phone || '',
        jobRole: parsed.job_role || '',
        includeSignature: parsed.include_signature,
        signature: parsed.signature ?? workspace.profile.email_signature,
        includeOptOut: parsed.include_opt_out,
      });

      try {
        const existingDraftId = priorDraftByContact.get(contact.contact_id);
        let draftResult;
        if (isUsingServiceAccount(req)) {
          draftResult = { draftId: `sheet_draft_${contact.contact_id}`, messageId: null };
        } else if (existingDraftId) {
          try {
            draftResult = await updateGmailDraft(existingDraftId, {
              accessToken: token,
              fromEmail: senderEmail,
              toEmail: contact.email_address,
              subject,
              htmlBody,
              attachment,
            });
          } catch (updateErr) {
            const code = (updateErr as { statusCode?: number })?.statusCode;
            if (code === 404) {
              draftResult = await createGmailDraft({
                accessToken: token,
                fromEmail: senderEmail,
                toEmail: contact.email_address,
                subject,
                htmlBody,
                attachment,
              });
            } else {
              throw updateErr;
            }
          }
        } else {
          draftResult = await createGmailDraft({
            accessToken: token,
            fromEmail: senderEmail,
            toEmail: contact.email_address,
            subject,
            htmlBody,
            attachment,
          });
        }

        if (contact.contact_status !== 'Sent') {
          await updateBulkContact(req.user!.uid, token, contact.contact_id, {
            campaign_id: campaign.campaign_id,
            contact_status: 'Drafted',
          });
        }

        results.push({
          contact_id: contact.contact_id,
          company_name: contact.company_name,
          email_address: contact.email_address,
          status: 'Drafted',
          gmail_draft_id: draftResult.draftId,
          message: isUsingServiceAccount(req)
            ? 'Saved in Google Sheets.'
            : existingDraftId
              ? 'Gmail draft updated.'
              : 'Gmail draft created.',
        });

        newLogEntries.push({
          campaign_id: campaign.campaign_id,
          contact_id: contact.contact_id,
          company_name: contact.company_name,
          recipient_email: contact.email_address,
          email_subject: subject,
          gmail_message_id: draftResult.messageId,
          gmail_draft_id: draftResult.draftId,
          action_type: 'Draft',
          send_status: 'Drafted',
          error_message: null,
          sent_at: null,
        });
      } catch (err) {
        const statusCode = (err as { statusCode?: number })?.statusCode;
        const googleReason = (err as { googleReason?: string })?.googleReason;
        const message = err instanceof Error ? err.message : 'Failed to create Gmail draft.';
        // Abort early if the token lacks gmail.compose permission so the user can reconnect once
        if (statusCode === 403 && googleReason === 'insufficientPermissions') {
          res.status(403).json({
            error: 'Gmail draft permission is required. Click Reconnect Google and allow Gmail access.',
            code: 'GOOGLE_PERMISSION_REQUIRED',
          });
          return;
        }
        results.push({
          contact_id: contact.contact_id,
          company_name: contact.company_name,
          email_address: contact.email_address,
          status: 'Failed',
          gmail_draft_id: null,
          message,
        });
        newLogEntries.push({
          campaign_id: campaign.campaign_id,
          contact_id: contact.contact_id,
          company_name: contact.company_name,
          recipient_email: contact.email_address,
          email_subject: subject,
          gmail_message_id: null,
          gmail_draft_id: null,
          action_type: 'Draft',
          send_status: 'Failed',
          error_message: message,
          sent_at: null,
        });
      }

      if (i < selectedContacts.length - 1) await sleepMs(150);
    }

    const appendedLogs = await appendBulkLogs(req.user!.uid, token, newLogEntries);
    const stats = summarizeCampaignLogs(campaign.campaign_id, [...appendedLogs, ...bulk.logs]);
    const finalStatus =
      stats.failedCount > 0 && stats.draftCount === 0
        ? 'Failed'
        : stats.failedCount > 0
          ? 'Partial'
          : 'Drafted';

    const updatedCampaign = await updateBulkCampaign(req.user!.uid, token, campaign.campaign_id, {
      draft_count: stats.draftCount,
      sent_count: stats.sentCount,
      failed_count: stats.failedCount,
      campaign_status: stats.sentCount > 0 && stats.failedCount === 0 ? 'Completed' : finalStatus,
    });

    res.json({ campaign: updatedCampaign, results, logs: appendedLogs });
  } catch (err) {
    if (err instanceof z.ZodError) {
      res.status(400).json({ error: err.issues[0]?.message ?? 'Invalid draft request.' });
      return;
    }
    handleGoogleError(res, err, 'Failed to create bulk Gmail drafts.');
  }
});

app.post('/api/bulk/send', requireAuth, rateLimit(6, 60_000), async (req: AuthedRequest, res) => {
  const token = requireGoogleToken(req, res);
  if (!token) return;
  try {
    const parsed = bulkComposeSchema
      .extend({
        confirmed: z.literal(true, {
          message: 'Please confirm recipient details before sending emails.',
        }),
      })
      .parse(req.body);

    const [workspace, bulk] = await Promise.all([
      ensureUserWorkspace(req.user!, token),
      getBulkBootstrap(req.user!.uid, token),
    ]);

    const senderEmail = (req.user!.email || workspace.profile.email || '').trim();
    if (!senderEmail) {
      res.status(400).json({ error: 'Connected Google sender email is unavailable.' });
      return;
    }
    const senderName = (workspace.profile.candidate_name || senderEmail.split('@')[0] || 'Sender').trim();

    let attachment: { filename: string; mimeType: string; content: Buffer } | null = null;
    if (parsed.resume_id) {
      const found = await getResumeMetaAndContent(req.user!.uid, token, parsed.resume_id);
      if (found) {
        attachment = {
          filename: found.meta.file_name,
          mimeType: found.meta.mime_type || PDF_MIME,
          content: found.content,
        };
      }
    }

    const uniqueIds = Array.from(new Set(parsed.contact_ids));
    const contactMap = new Map(bulk.contacts.map((c) => [c.contact_id, c]));
    const selectedContacts = uniqueIds.map((id) => contactMap.get(id)).filter((c): c is NonNullable<typeof c> => Boolean(c));

    if (selectedContacts.length === 0) {
      res.status(400).json({ error: 'None of the selected contacts exist in your database.' });
      return;
    }

    const campaign = await saveBulkCampaign(
      req.user!.uid,
      token,
      {
        campaign_name: parsed.campaign_name,
        email_subject: parsed.subject.replace(/[\r\n]+/g, ' ').trim(),
        email_body: sanitizeEmailHtml(parsed.html_body),
        total_contacts: bulk.contacts.length,
        selected_contacts: selectedContacts.length,
        draft_count: 0,
        sent_count: 0,
        failed_count: 0,
        campaign_status: 'Sending',
      },
      parsed.campaign_id
    );

    const priorDraftByContact = new Map<string, string>();
    const alreadySentIds = new Set<string>();
    for (const log of bulk.logs) {
      if (log.campaign_id !== campaign.campaign_id || !log.contact_id) continue;
      if (log.action_type === 'Draft' && log.gmail_draft_id && !priorDraftByContact.has(log.contact_id)) {
        priorDraftByContact.set(log.contact_id, log.gmail_draft_id);
      }
      if (log.action_type === 'Send' && log.send_status === 'Success') {
        alreadySentIds.add(log.contact_id);
      }
    }

    const newLogEntries: Parameters<typeof appendBulkLogs>[2] = [];
    const results: Array<{
      contact_id: string;
      company_name: string;
      email_address: string;
      status: 'Sent' | 'Skipped' | 'Failed';
      gmail_message_id: string | null;
      message: string;
    }> = [];

    for (let i = 0; i < selectedContacts.length; i++) {
      const contact = selectedContacts[i];

      if (contact.contact_status === 'Unsubscribed' || contact.contact_status === 'Do Not Contact') {
        const msg = `Skipped (${contact.contact_status}).`;
        results.push({ contact_id: contact.contact_id, company_name: contact.company_name, email_address: contact.email_address, status: 'Skipped', gmail_message_id: null, message: msg });
        newLogEntries.push({
          campaign_id: campaign.campaign_id,
          contact_id: contact.contact_id,
          company_name: contact.company_name,
          recipient_email: contact.email_address,
          email_subject: parsed.subject,
          gmail_message_id: null,
          gmail_draft_id: null,
          action_type: 'Send',
          send_status: 'Skipped',
          error_message: msg,
          sent_at: null,
        });
        continue;
      }

      if (alreadySentIds.has(contact.contact_id)) {
        const msg = 'Skipped duplicate send (already submitted to Gmail in this campaign).';
        results.push({ contact_id: contact.contact_id, company_name: contact.company_name, email_address: contact.email_address, status: 'Skipped', gmail_message_id: null, message: msg });
        continue;
      }

      if (!BULK_EMAIL_RE.test(contact.email_address)) {
        const msg = `Invalid email address: ${contact.email_address || '(empty)'}`;
        results.push({ contact_id: contact.contact_id, company_name: contact.company_name, email_address: contact.email_address, status: 'Failed', gmail_message_id: null, message: msg });
        newLogEntries.push({
          campaign_id: campaign.campaign_id,
          contact_id: contact.contact_id,
          company_name: contact.company_name,
          recipient_email: contact.email_address,
          email_subject: parsed.subject,
          gmail_message_id: null,
          gmail_draft_id: null,
          action_type: 'Send',
          send_status: 'Failed',
          error_message: msg,
          sent_at: null,
        });
        continue;
      }

      const subject = renderBulkSubject(parsed.subject, {
        company_name: contact.company_name,
        company_sector: contact.company_sector,
        contact_email: contact.email_address,
        sender_name: senderName,
        sender_email: senderEmail,
        sender_phone: workspace.profile.phone || '',
        job_role: parsed.job_role || '',
      });
      const htmlBody = buildBulkEmailHtml({
        rawHtml: parsed.html_body,
        companyName: contact.company_name,
        companySector: contact.company_sector,
        contactEmail: contact.email_address,
        senderName,
        senderEmail,
        senderPhone: workspace.profile.phone || '',
        jobRole: parsed.job_role || '',
        includeSignature: parsed.include_signature,
        signature: parsed.signature ?? workspace.profile.email_signature,
        includeOptOut: parsed.include_opt_out,
      });

      try {
        const existingDraftId = priorDraftByContact.get(contact.contact_id);
        let sendResult;
        if (isUsingServiceAccount(req)) {
          const smtpResult = await enqueueSmtpSend(
            {
              toEmail: contact.email_address,
              subject,
              htmlBody,
              attachment,
            },
            `bulk_${campaign.campaign_id}_${contact.contact_id}`
          );
          sendResult = { messageId: smtpResult.messageId, threadId: null };
        } else if (existingDraftId) {
          try {
            await updateGmailDraft(existingDraftId, {
              accessToken: token,
              fromEmail: senderEmail,
              toEmail: contact.email_address,
              subject,
              htmlBody,
              attachment,
            });
            sendResult = await sendGmailDraft(token, existingDraftId);
          } catch (draftErr) {
            const code = (draftErr as { statusCode?: number })?.statusCode;
            if (code === 404) {
              sendResult = await sendViaGmailApi({
                accessToken: token,
                fromEmail: senderEmail,
                toEmail: contact.email_address,
                subject,
                htmlBody,
                attachment,
              });
            } else {
              throw draftErr;
            }
          }
        } else {
          sendResult = await sendViaGmailApi({
            accessToken: token,
            fromEmail: senderEmail,
            toEmail: contact.email_address,
            subject,
            htmlBody,
            attachment,
          });
        }

        const sentAt = new Date().toISOString();
        await updateBulkContact(req.user!.uid, token, contact.contact_id, {
          campaign_id: campaign.campaign_id,
          contact_status: 'Sent',
          last_contacted: sentAt,
        });

        results.push({
          contact_id: contact.contact_id,
          company_name: contact.company_name,
          email_address: contact.email_address,
          status: 'Sent',
          gmail_message_id: sendResult.messageId,
          message: 'Submitted to Gmail API.',
        });

        newLogEntries.push({
          campaign_id: campaign.campaign_id,
          contact_id: contact.contact_id,
          company_name: contact.company_name,
          recipient_email: contact.email_address,
          email_subject: subject,
          gmail_message_id: sendResult.messageId,
          gmail_draft_id: existingDraftId ?? null,
          action_type: 'Send',
          send_status: 'Success',
          error_message: null,
          sent_at: sentAt,
        });
      } catch (err) {
        const statusCode = (err as { statusCode?: number })?.statusCode;
        const googleReason = (err as { googleReason?: string })?.googleReason;
        const message = err instanceof Error ? err.message : 'Gmail send request failed.';
        if (statusCode === 403 && googleReason === 'insufficientPermissions') {
          res.status(403).json({
            error: 'Gmail send permission is required. Click Reconnect Google and allow Gmail access.',
            code: 'GOOGLE_PERMISSION_REQUIRED',
          });
          return;
        }
        if (contact.contact_status !== 'Sent') {
          await updateBulkContact(req.user!.uid, token, contact.contact_id, {
            campaign_id: campaign.campaign_id,
            contact_status: 'Failed',
          });
        }
        results.push({
          contact_id: contact.contact_id,
          company_name: contact.company_name,
          email_address: contact.email_address,
          status: 'Failed',
          gmail_message_id: null,
          message,
        });
        newLogEntries.push({
          campaign_id: campaign.campaign_id,
          contact_id: contact.contact_id,
          company_name: contact.company_name,
          recipient_email: contact.email_address,
          email_subject: subject,
          gmail_message_id: null,
          gmail_draft_id: priorDraftByContact.get(contact.contact_id) ?? null,
          action_type: 'Send',
          send_status: 'Failed',
          error_message: message,
          sent_at: null,
        });
      }

      if (i < selectedContacts.length - 1) await sleepMs(350);
    }

    const appendedLogs = await appendBulkLogs(req.user!.uid, token, newLogEntries);
    const stats = summarizeCampaignLogs(campaign.campaign_id, [...appendedLogs, ...bulk.logs]);
    const finalStatus =
      stats.failedCount > 0 && stats.sentCount === 0
        ? 'Failed'
        : stats.failedCount > 0
          ? 'Partial'
          : 'Completed';

    const updatedCampaign = await updateBulkCampaign(req.user!.uid, token, campaign.campaign_id, {
      draft_count: stats.draftCount,
      sent_count: stats.sentCount,
      failed_count: stats.failedCount,
      campaign_status: finalStatus,
    });

    res.json({ campaign: updatedCampaign, results, logs: appendedLogs });
  } catch (err) {
    if (err instanceof z.ZodError) {
      res.status(400).json({ error: err.issues[0]?.message ?? 'Invalid send request.' });
      return;
    }
    handleGoogleError(res, err, 'Bulk email send failed.');
  }
});

async function start() {
  const port = Number(process.env.PORT || 3000);
  const isProd =
    process.env.NODE_ENV === 'production' &&
    fs.existsSync(path.resolve(process.cwd(), 'dist/index.html'));

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`HRPilot server running on http://0.0.0.0:${port}`);
  });
}

start().catch((err) => {
  console.error('Failed to start HRPilot server:', err);
  process.exit(1);
});
