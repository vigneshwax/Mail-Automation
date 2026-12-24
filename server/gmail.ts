import { sanitizeEmailHtml } from '../shared/templateEngine.ts';

export interface MimeAttachment {
  filename: string;
  mimeType: string;
  content: Buffer;
}

export interface SendGmailParams {
  accessToken: string;
  fromEmail: string;
  toEmail: string;
  subject: string;
  htmlBody: string;
  attachment?: MimeAttachment | null;
}

export interface SendGmailResult {
  messageId: string;
  threadId: string | null;
}

function stripHeaderControls(value: string): string {
  return String(value ?? '').replace(/[\r\n]+/g, ' ').trim();
}

function encodeHeaderUtf8(value: string): string {
  const clean = stripHeaderControls(value);
  if (/^[\x20-\x7E]*$/.test(clean)) return clean;
  return `=?UTF-8?B?${Buffer.from(clean, 'utf8').toString('base64')}?=`;
}

function sanitizeAttachmentFilename(name: string, mimeType: string): string {
  const base = String(name ?? 'resume').replace(/[^a-zA-Z0-9._\- ]/g, '_').trim() || 'resume';
  if (mimeType.includes('wordprocessingml')) {
    return base.toLowerCase().endsWith('.docx') ? base : `${base}.docx`;
  }
  return base.toLowerCase().endsWith('.pdf') ? base : `${base}.pdf`;
}

function wrapBase64(b64: string, lineLen = 76): string {
  const chunks: string[] = [];
  for (let i = 0; i < b64.length; i += lineLen) {
    chunks.push(b64.slice(i, i + lineLen));
  }
  return chunks.join('\r\n');
}

function toBase64Url(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export interface GmailDraftResult {
  draftId: string;
  messageId: string | null;
  threadId: string | null;
}

function buildRawMimeMessage(params: Omit<SendGmailParams, 'accessToken'>): string {
  const to = stripHeaderControls(params.toEmail);
  const from = stripHeaderControls(params.fromEmail);
  const subject = encodeHeaderUtf8(params.subject);
  const safeHtml = sanitizeEmailHtml(params.htmlBody);

  const boundary = `hrverse_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  const lines: string[] = [];

  lines.push(`From: ${from}`);
  lines.push(`To: ${to}`);
  lines.push(`Subject: ${subject}`);
  lines.push('MIME-Version: 1.0');

  if (params.attachment && params.attachment.content.length > 0) {
    const safeMime =
      params.attachment.mimeType ===
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        : 'application/pdf';
    const safeFilename = sanitizeAttachmentFilename(params.attachment.filename, safeMime);
    lines.push(`Content-Type: multipart/mixed; boundary="${boundary}"`);
    lines.push('');
    lines.push(`--${boundary}`);
    lines.push('Content-Type: text/html; charset="UTF-8"');
    lines.push('Content-Transfer-Encoding: base64');
    lines.push('');
    lines.push(wrapBase64(Buffer.from(safeHtml, 'utf8').toString('base64')));
    lines.push('');
    lines.push(`--${boundary}`);
    lines.push(`Content-Type: ${safeMime}; name="${safeFilename}"`);
    lines.push('Content-Transfer-Encoding: base64');
    lines.push(`Content-Disposition: attachment; filename="${safeFilename}"`);
    lines.push('');
    lines.push(wrapBase64(params.attachment.content.toString('base64')));
    lines.push('');
    lines.push(`--${boundary}--`);
  } else {
    lines.push('Content-Type: text/html; charset="UTF-8"');
    lines.push('Content-Transfer-Encoding: base64');
    lines.push('');
    lines.push(wrapBase64(Buffer.from(safeHtml, 'utf8').toString('base64')));
  }

  return toBase64Url(lines.join('\r\n'));
}

async function gmailFetchJson<T>(url: string, accessToken: string, init: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  });

  if (!response.ok) {
    let errDetail = `Gmail API responded with status ${response.status}`;
    let reason = '';
    try {
      const errBody = (await response.json()) as {
        error?: { message?: string; status?: string; errors?: Array<{ reason?: string }> };
      };
      if (errBody?.error?.message) errDetail = errBody.error.message;
      reason = errBody?.error?.errors?.[0]?.reason || errBody?.error?.status || '';
    } catch {
      // keep default error detail
    }
    const err = new Error(errDetail) as Error & { statusCode?: number; googleReason?: string };
    err.statusCode = response.status;
    err.googleReason = reason;
    throw err;
  }

  return (await response.json()) as T;
}

export async function sendViaGmailApi(params: SendGmailParams): Promise<SendGmailResult> {
  const raw = buildRawMimeMessage(params);
  const result = await gmailFetchJson<{ id?: string; threadId?: string }>(
    'https://gmail.googleapis.com/gmail/v1/users/me/messages/send',
    params.accessToken,
    {
      method: 'POST',
      body: JSON.stringify({ raw }),
    }
  );
  if (!result.id) {
    throw new Error('Gmail API did not return a message ID.');
  }
  return {
    messageId: result.id,
    threadId: result.threadId ?? null,
  };
}

export async function createGmailDraft(params: SendGmailParams): Promise<GmailDraftResult> {
  const raw = buildRawMimeMessage(params);
  const result = await gmailFetchJson<{
    id?: string;
    message?: { id?: string; threadId?: string };
  }>('https://gmail.googleapis.com/gmail/v1/users/me/drafts', params.accessToken, {
    method: 'POST',
    body: JSON.stringify({ message: { raw } }),
  });
  if (!result.id) {
    throw new Error('Gmail API did not return a draft ID.');
  }
  return {
    draftId: result.id,
    messageId: result.message?.id ?? null,
    threadId: result.message?.threadId ?? null,
  };
}

export async function updateGmailDraft(
  draftId: string,
  params: SendGmailParams
): Promise<GmailDraftResult> {
  const raw = buildRawMimeMessage(params);
  const result = await gmailFetchJson<{
    id?: string;
    message?: { id?: string; threadId?: string };
  }>(
    `https://gmail.googleapis.com/gmail/v1/users/me/drafts/${encodeURIComponent(draftId)}`,
    params.accessToken,
    {
      method: 'PUT',
      body: JSON.stringify({ message: { raw } }),
    }
  );
  if (!result.id) {
    throw new Error('Gmail API did not return an updated draft ID.');
  }
  return {
    draftId: result.id,
    messageId: result.message?.id ?? null,
    threadId: result.message?.threadId ?? null,
  };
}

export async function sendGmailDraft(
  accessToken: string,
  draftId: string
): Promise<SendGmailResult> {
  const result = await gmailFetchJson<{ id?: string; threadId?: string }>(
    'https://gmail.googleapis.com/gmail/v1/users/me/drafts/send',
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({ id: draftId }),
    }
  );
  if (!result.id) {
    throw new Error('Gmail API did not return a message ID when sending the draft.');
  }
  return {
    messageId: result.id,
    threadId: result.threadId ?? null,
  };
}
