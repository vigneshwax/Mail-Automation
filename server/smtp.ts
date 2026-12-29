import nodemailer from 'nodemailer';
import { sanitizeEmailHtml } from '../shared/templateEngine.ts';

export interface SmtpAttachment {
  filename: string;
  mimeType: string;
  content: Buffer;
}

export interface SmtpSendParams {
  toEmail: string;
  subject: string;
  htmlBody: string;
  replyTo?: string;
  attachment?: SmtpAttachment | null;
}

export interface SmtpSendResult {
  messageId: string;
  accepted: string[];
  rejected: string[];
  senderEmail: string;
  sentAt: string;
  attempts: number;
  queuedAhead: number;
}

export interface PublicSmtpConfig {
  directSendConfigured: boolean;
  senderEmail: string;
  fromName: string;
  candidateName: string;
  candidatePhone: string;
  queuedCount: number;
}

interface SmtpTypedError extends Error {
  code?: string;
  statusCode?: number;
  responseCode?: number;
  command?: string;
}

interface QueuedJob {
  params: SmtpSendParams;
  idempotencyKey?: string;
  queuedAhead: number;
  resolve: (result: SmtpSendResult) => void;
  reject: (err: unknown) => void;
}

const MAX_IDEMPOTENCY_KEYS = 1000;
const MAX_QUEUE_SIZE = 50;
const INTER_SEND_DELAY_MS = 1200;
const MAX_RETRIES = 2;
const BASE_RETRY_DELAY_MS = 1500;

const sentIdempotency = new Map<string, SmtpSendResult>();
const inFlightIdempotency = new Map<string, Promise<SmtpSendResult>>();
const sendQueue: QueuedJob[] = [];
let workerRunning = false;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function stripHeaderControls(value: string): string {
  return String(value ?? '').replace(/[\r\n]+/g, ' ').trim();
}

function sanitizeAttachmentFilename(name: string, mimeType: string): string {
  const base = String(name ?? 'resume').replace(/[^a-zA-Z0-9._\- ]/g, '_').trim() || 'resume';
  if (mimeType.includes('wordprocessingml')) {
    return base.toLowerCase().endsWith('.docx') ? base : `${base}.docx`;
  }
  return base.toLowerCase().endsWith('.pdf') ? base : `${base}.pdf`;
}

function getSmtpCredentials() {
  const host = (process.env.SMTP_HOST || 'smtp.gmail.com').trim();
  const portRaw = Number(process.env.SMTP_PORT || 465);
  const port = Number.isFinite(portRaw) && portRaw > 0 && portRaw <= 65535 ? portRaw : 465;
  const user = (process.env.SMTP_USER || '').trim();
  // Strip spaces that Gmail displays inside 16-character App Passwords
  const pass = (process.env.SMTP_PASS || '').replace(/\s+/g, '');
  const fromName = stripHeaderControls(
    process.env.SMTP_FROM_NAME || process.env.PUBLIC_CANDIDATE_NAME || 'HRPilot'
  );
  const replyTo = stripHeaderControls(process.env.SMTP_REPLY_TO || user);
  const candidateName = stripHeaderControls(
    process.env.PUBLIC_CANDIDATE_NAME || process.env.SMTP_FROM_NAME || 'Vigneshwaran'
  );
  const candidatePhone = stripHeaderControls(process.env.PUBLIC_CANDIDATE_PHONE || '');

  return { host, port, user, pass, fromName, replyTo, candidateName, candidatePhone };
}

export function isSmtpConfigured(): boolean {
  const { host, user, pass } = getSmtpCredentials();
  return Boolean(host && user && pass);
}

export function getPublicSmtpConfig(): PublicSmtpConfig {
  const creds = getSmtpCredentials();
  const configured = Boolean(creds.host && creds.user && creds.pass);

  return {
    directSendConfigured: configured,
    senderEmail: configured ? creds.user : '',
    fromName: creds.fromName,
    candidateName: creds.candidateName,
    candidatePhone: creds.candidatePhone,
    queuedCount: sendQueue.length + (workerRunning ? 1 : 0),
  };
}

export function getCachedIdempotentSend(key: string): SmtpSendResult | null {
  return sentIdempotency.get(key) ?? null;
}

export function getInFlightIdempotentSend(key: string): Promise<SmtpSendResult> | null {
  return inFlightIdempotency.get(key) ?? null;
}

function makeTypedError(message: string, code: string, statusCode: number): SmtpTypedError {
  const err = new Error(message) as SmtpTypedError;
  err.code = code;
  err.statusCode = statusCode;
  return err;
}

function isGmailQuotaError(rawMessage: string): boolean {
  const lower = rawMessage.toLowerCase();
  return (
    lower.includes('5.4.5') ||
    lower.includes('daily user sending limit') ||
    lower.includes('daily sending quota') ||
    lower.includes('sending limit exceeded') ||
    lower.includes('exceeded your messaging limit')
  );
}

function isTransientSmtpError(err: unknown): boolean {
  const e = err as { code?: string; responseCode?: number; message?: string };
  const msg = String(e?.message ?? '');
  const lower = msg.toLowerCase();

  // Never retry auth failures or Gmail quota exhaustion
  if (e?.code === 'EAUTH' || e?.responseCode === 535 || isGmailQuotaError(msg)) {
    return false;
  }

  // Transient network / socket errors
  if (
    e?.code &&
    ['ECONNECTION', 'ETIMEDOUT', 'ESOCKET', 'ECONNRESET', 'EPIPE', 'EAI_AGAIN', 'ENOTFOUND'].includes(
      e.code
    )
  ) {
    return true;
  }

  // Standard SMTP temporary 4xx errors (excluding explicit quota lockout)
  if (typeof e?.responseCode === 'number' && [421, 450, 451, 452].includes(e.responseCode)) {
    return true;
  }

  return (
    lower.includes('temporarily unavailable') ||
    lower.includes('try again later') ||
    lower.includes('connection closed unexpectedly') ||
    lower.includes('socket hang up')
  );
}

function classifySmtpError(err: unknown, attempts: number): SmtpTypedError {
  const e = err as { code?: string; responseCode?: number; message?: string };
  const rawMessage = String(e?.message ?? 'SMTP delivery request failed.');
  const lower = rawMessage.toLowerCase();

  if (e?.code === 'SMTP_NOT_CONFIGURED' || e?.code === 'SMTP_REJECTED') {
    return err as SmtpTypedError;
  }

  if (isGmailQuotaError(rawMessage)) {
    return makeTypedError(
      'Gmail rejected this message because the sender account has reached its provider sending limit. Please wait until Gmail resets the quota and try again.',
      'GMAIL_QUOTA_EXCEEDED',
      429
    );
  }

  if (
    e?.code === 'EAUTH' ||
    e?.responseCode === 535 ||
    e?.responseCode === 534 ||
    lower.includes('invalid login') ||
    lower.includes('username and password not accepted')
  ) {
    return makeTypedError(
      'Gmail SMTP authentication failed. Verify SMTP_USER and ensure SMTP_PASS is a valid 16-character Gmail App Password in Settings → Secrets.',
      'SMTP_AUTH_FAILED',
      502
    );
  }

  if (
    typeof e?.responseCode === 'number' &&
    [550, 551, 552, 553, 554].includes(e.responseCode) &&
    !isGmailQuotaError(rawMessage)
  ) {
    return makeTypedError(
      'The recipient email address or message was rejected by the mail server. Please double-check the recipient address.',
      'SMTP_RECIPIENT_REJECTED',
      400
    );
  }

  if (isTransientSmtpError(err)) {
    return makeTypedError(
      `Temporary mail server error persisted after ${attempts} attempt(s). No confirmation of delivery was received; please try again shortly.`,
      'SMTP_TEMP_FAILED',
      503
    );
  }

  return makeTypedError(
    `Failed to submit email through SMTP: ${rawMessage}`,
    e?.code || 'SMTP_SEND_FAILED',
    500
  );
}

async function deliverSingleEmailWithRetry(
  params: SmtpSendParams,
  queuedAhead: number
): Promise<SmtpSendResult> {
  const creds = getSmtpCredentials();
  if (!creds.host || !creds.user || !creds.pass) {
    throw makeTypedError(
      'Direct email sending is not configured yet. Please add SMTP_USER and SMTP_PASS (Gmail App Password) in Settings → Secrets.',
      'SMTP_NOT_CONFIGURED',
      503
    );
  }

  const safeHtml = sanitizeEmailHtml(params.htmlBody);
  const safeTo = stripHeaderControls(params.toEmail);
  const safeSubject = stripHeaderControls(params.subject);
  const safeReplyTo = stripHeaderControls(params.replyTo || creds.replyTo || creds.user);
  const fromHeader = creds.fromName
    ? `"${creds.fromName.replace(/"/g, '')}" <${creds.user}>`
    : creds.user;

  const attachments =
    params.attachment && params.attachment.content.length > 0
      ? [
          {
            filename: sanitizeAttachmentFilename(
              params.attachment.filename,
              params.attachment.mimeType
            ),
            content: params.attachment.content,
            contentType:
              params.attachment.mimeType ===
              'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
                ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
                : 'application/pdf',
          },
        ]
      : undefined;

  let lastErr: unknown = null;

  for (let attempt = 1; attempt <= MAX_RETRIES + 1; attempt++) {
    const transporter = nodemailer.createTransport({
      host: creds.host,
      port: creds.port,
      secure: creds.port === 465,
      auth: {
        user: creds.user,
        pass: creds.pass,
      },
      connectionTimeout: 15_000,
      greetingTimeout: 15_000,
      socketTimeout: 20_000,
    });

    try {
      const info = await transporter.sendMail({
        from: fromHeader,
        to: safeTo,
        replyTo: safeReplyTo,
        subject: safeSubject,
        html: safeHtml,
        attachments,
      });

      const accepted = Array.isArray(info.accepted) ? info.accepted.map(String) : [];
      const rejected = Array.isArray(info.rejected) ? info.rejected.map(String) : [];

      if (accepted.length === 0 || rejected.some((r) => r.toLowerCase() === safeTo.toLowerCase())) {
        throw makeTypedError(
          `The mail server did not accept the recipient address (${safeTo}).`,
          'SMTP_REJECTED',
          400
        );
      }

      return {
        messageId: info.messageId || `smtp_${Date.now()}`,
        accepted,
        rejected,
        senderEmail: creds.user,
        sentAt: new Date().toISOString(),
        attempts: attempt,
        queuedAhead,
      };
    } catch (err) {
      lastErr = err;
      const shouldRetry = attempt <= MAX_RETRIES && isTransientSmtpError(err);
      if (!shouldRetry) {
        throw classifySmtpError(err, attempt);
      }
      const backoffMs = BASE_RETRY_DELAY_MS * Math.pow(2, attempt - 1);
      await sleep(backoffMs);
    } finally {
      try {
        transporter.close();
      } catch {
        // ignore close cleanup errors
      }
    }
  }

  throw classifySmtpError(lastErr, MAX_RETRIES + 1);
}

function recordCompletedIdempotency(key: string, result: SmtpSendResult) {
  if (sentIdempotency.size >= MAX_IDEMPOTENCY_KEYS) {
    const oldestKey = sentIdempotency.keys().next().value;
    if (oldestKey) sentIdempotency.delete(oldestKey);
  }
  sentIdempotency.set(key, result);
}

async function processQueueWorker() {
  if (workerRunning) return;
  workerRunning = true;

  try {
    while (sendQueue.length > 0) {
      const job = sendQueue.shift()!;
      try {
        const result = await deliverSingleEmailWithRetry(job.params, job.queuedAhead);
        if (job.idempotencyKey) {
          recordCompletedIdempotency(job.idempotencyKey, result);
        }
        job.resolve(result);
      } catch (err) {
        job.reject(err);
      }

      // Pacing pause between consecutive SMTP submissions to respect Gmail rate behavior
      if (sendQueue.length > 0) {
        await sleep(INTER_SEND_DELAY_MS);
      }
    }
  } finally {
    workerRunning = false;
  }
}

/**
 * Queues an email for sequential SMTP delivery with duplicate-submission protection,
 * safe retries on temporary errors, and pacing between consecutive sends.
 * Does not enforce an arbitrary application-level daily cap; Gmail's own provider
 * quotas and restrictions are respected and reported honestly.
 */
export function enqueueSmtpSend(
  params: SmtpSendParams,
  idempotencyKey?: string
): Promise<SmtpSendResult> {
  if (idempotencyKey) {
    const cached = sentIdempotency.get(idempotencyKey);
    if (cached) return Promise.resolve(cached);

    const existingInFlight = inFlightIdempotency.get(idempotencyKey);
    if (existingInFlight) return existingInFlight;
  }

  if (!isSmtpConfigured()) {
    return Promise.reject(
      makeTypedError(
        'Direct email sending is not configured yet. Please add SMTP_USER and SMTP_PASS (Gmail App Password) in Settings → Secrets.',
        'SMTP_NOT_CONFIGURED',
        503
      )
    );
  }

  if (sendQueue.length >= MAX_QUEUE_SIZE) {
    return Promise.reject(
      makeTypedError(
        'The email queue is temporarily full while processing previous submissions. Please wait a moment and try again.',
        'QUEUE_FULL',
        503
      )
    );
  }

  const queuedAhead = sendQueue.length + (workerRunning ? 1 : 0);

  const promise = new Promise<SmtpSendResult>((resolve, reject) => {
    sendQueue.push({
      params,
      idempotencyKey,
      queuedAhead,
      resolve,
      reject,
    });
  });

  if (idempotencyKey) {
    inFlightIdempotency.set(idempotencyKey, promise);
    promise.finally(() => {
      inFlightIdempotency.delete(idempotencyKey);
    });
  }

  void processQueueWorker();
  return promise;
}
