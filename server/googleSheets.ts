import {
  clearDriveFolderCacheForUser,
  findSpreadsheetByName,
  ensureHrverseDriveFolders,
  moveFileToFolder,
} from './googleDrive.ts';

const SHEETS_API = 'https://sheets.googleapis.com/v4/spreadsheets';

export const SPREADSHEET_TITLE = 'HRVerse Database';

export const SHEET_SCHEMAS: Record<string, string[]> = {
  Users: [
    'user_id',
    'email',
    'candidate_name',
    'preferred_salutation',
    'phone',
    'portfolio_url',
    'linkedin_url',
    'professional_summary',
    'email_signature',
    'default_template_id',
    'default_resume_id',
    'time_zone',
    'created_at',
    'updated_at',
  ],
  Job_Applications: [
    'application_id',
    'user_id',
    'recruiter_name',
    'company_name',
    'job_role',
    'recruiter_email',
    'salutation',
    'recruiter_phone',
    'job_source_url',
    'job_description',
    'company_website',
    'company_location',
    'additional_notes',
    'template_id',
    'resume_id',
    'email_subject',
    'email_html_override',
    'application_status',
    'email_status',
    'gmail_message_id',
    'gmail_thread_id',
    'idempotency_key',
    'sent_at',
    'follow_up_date',
    'last_error',
    'created_at',
    'updated_at',
  ],
  Email_Tracking: [
    'email_id',
    'application_id',
    'user_id',
    'recipient_email',
    'company_name',
    'job_role',
    'subject',
    'message_status',
    'gmail_message_id',
    'gmail_thread_id',
    'idempotency_key',
    'resume_filename',
    'sent_at',
    'error_message',
    'created_at',
  ],
  Resume_Records: [
    'resume_id',
    'user_id',
    'display_label',
    'original_filename',
    'google_drive_file_id',
    'mime_type',
    'file_size',
    'is_default',
    'uploaded_at',
    'updated_at',
  ],
  Follow_Up_Reminders: [
    'reminder_id',
    'user_id',
    'application_id',
    'company_name',
    'job_role',
    'recruiter_email',
    'due_date',
    'notes',
    'status',
    'completed_at',
    'created_at',
    'updated_at',
  ],
  Email_Templates: [
    'template_id',
    'user_id',
    'name',
    'category',
    'subject_template',
    'html_body',
    'is_default',
    'is_system_preset',
    'created_at',
    'updated_at',
  ],
  Workflow_Logs: [
    'log_id',
    'user_id',
    'workflow_key',
    'application_id',
    'step_name',
    'status',
    'message',
    'created_at',
  ],
  Notifications: [
    'notification_id',
    'user_id',
    'title',
    'message',
    'category',
    'is_read',
    'related_application_id',
    'created_at',
  ],
  Settings: [
    'setting_id',
    'user_id',
    'setting_type',
    'setting_key',
    'name',
    'description',
    'is_enabled',
    'require_confirmation',
    'auto_follow_up_days',
    'max_retry_attempts',
    'step_order_json',
    'notify_overdue_follow_ups',
    'notify_failed_emails',
    'notify_sent_confirmations',
    'auto_create_follow_up',
    'updated_at',
  ],
  Bulk_Email_Contacts: [
    'contact_id',
    'user_id',
    'company_name',
    'company_sector',
    'email_address',
    'validation_status',
    'campaign_id',
    'contact_status',
    'last_contacted',
    'created_at',
    'updated_at',
  ],
  Bulk_Email_Campaigns: [
    'campaign_id',
    'user_id',
    'campaign_name',
    'email_subject',
    'email_body',
    'total_contacts',
    'selected_contacts',
    'draft_count',
    'sent_count',
    'failed_count',
    'campaign_status',
    'created_at',
    'updated_at',
  ],
  Bulk_Email_Logs: [
    'log_id',
    'campaign_id',
    'contact_id',
    'user_id',
    'company_name',
    'recipient_email',
    'email_subject',
    'gmail_message_id',
    'gmail_draft_id',
    'action_type',
    'send_status',
    'error_message',
    'created_at',
    'sent_at',
  ],
};

export type SheetName = keyof typeof SHEET_SCHEMAS;

async function sheetsJson<T>(
  url: string,
  accessToken: string,
  init: RequestInit = {}
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${accessToken}`);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(url, { ...init, headers });
  if (!res.ok) {
    let detail = `Google Sheets API error (${res.status})`;
    let reason = '';
    try {
      const body = (await res.json()) as {
        error?: { message?: string; status?: string; errors?: Array<{ reason?: string }> };
      };
      if (body?.error?.message) detail = body.error.message;
      reason = body?.error?.errors?.[0]?.reason || body?.error?.status || '';
    } catch {
      // keep default
    }
    const err = new Error(`Google Sheets: ${detail}`) as Error & {
      statusCode?: number;
      googleReason?: string;
    };
    err.statusCode = res.status;
    err.googleReason = reason;
    throw err;
  }
  return (await res.json()) as T;
}

const spreadsheetCache = new Map<
  string,
  { spreadsheetId: string; sheetIds: Record<string, number>; rootFolderId: string; userFolderId: string }
>();
const inFlightEnsure = new Map<
  string,
  Promise<{ spreadsheetId: string; sheetIds: Record<string, number>; rootFolderId: string; userFolderId: string }>
>();

export function clearSpreadsheetCacheForUser(userId: string) {
  spreadsheetCache.delete(userId);
  clearDriveFolderCacheForUser(userId);
}

/**
 * Ensures the user's private "HRVerse Database" spreadsheet and all 9 worksheets exist
 * with frozen header rows. Never publishes the spreadsheet publicly.
 */
export async function ensureHrverseSpreadsheet(
  accessToken: string,
  userId: string
): Promise<{ spreadsheetId: string; sheetIds: Record<string, number>; rootFolderId: string; userFolderId: string }> {
  const existingPromise = inFlightEnsure.get(userId);
  if (existingPromise) {
    return existingPromise;
  }

  const run = ensureHrverseSpreadsheetInternal(accessToken, userId).finally(() => {
    inFlightEnsure.delete(userId);
  });
  inFlightEnsure.set(userId, run);
  return run;
}

async function ensureHrverseSpreadsheetInternal(
  accessToken: string,
  userId: string
): Promise<{ spreadsheetId: string; sheetIds: Record<string, number>; rootFolderId: string; userFolderId: string }> {
  const cached = spreadsheetCache.get(userId);
  if (cached) {
    return cached;
  }

  const folders = await ensureHrverseDriveFolders(accessToken, userId);

  let spreadsheetId =
    (process.env.GOOGLE_SHEETS_SPREADSHEET_ID || '').trim() ||
    (await findSpreadsheetByName(accessToken, SPREADSHEET_TITLE, folders.rootFolderId)) ||
    (await findSpreadsheetByName(accessToken, SPREADSHEET_TITLE));

  let sheetIds: Record<string, number> = {};

  if (!spreadsheetId) {
    const sheetsPayload = Object.keys(SHEET_SCHEMAS).map((title) => ({
      properties: {
        title,
        gridProperties: { frozenRowCount: 1 },
      },
    }));

    const created = await sheetsJson<{
      spreadsheetId: string;
      sheets: Array<{ properties: { sheetId: number; title: string } }>;
    }>(SHEETS_API, accessToken, {
      method: 'POST',
      body: JSON.stringify({
        properties: { title: SPREADSHEET_TITLE },
        sheets: sheetsPayload,
      }),
    });

    spreadsheetId = created.spreadsheetId;
    for (const s of created.sheets ?? []) {
      sheetIds[s.properties.title] = s.properties.sheetId;
    }

    // Move spreadsheet neatly inside the private HRVerse root folder
    try {
      await moveFileToFolder(accessToken, spreadsheetId, folders.rootFolderId);
    } catch {
      // keep created spreadsheet even if move fails
    }

    // Write all 9 header rows in a single batchUpdate
    await sheetsJson(`${SHEETS_API}/${spreadsheetId}/values:batchUpdate`, accessToken, {
      method: 'POST',
      body: JSON.stringify({
        valueInputOption: 'RAW',
        data: Object.entries(SHEET_SCHEMAS).map(([sheetName, cols]) => ({
          range: `${sheetName}!A1`,
          values: [cols],
        })),
      }),
    });
  } else {
    // Verify all 9 tabs exist and fetch their sheetIds
    const meta = await sheetsJson<{
      sheets: Array<{ properties: { sheetId: number; title: string } }>;
    }>(`${SHEETS_API}/${spreadsheetId}?fields=sheets.properties(sheetId,title)`, accessToken);

    const existingTitles = new Set<string>();
    for (const s of meta.sheets ?? []) {
      existingTitles.add(s.properties.title);
      sheetIds[s.properties.title] = s.properties.sheetId;
    }

    const missingTabs = Object.keys(SHEET_SCHEMAS).filter((t) => !existingTitles.has(t));
    if (missingTabs.length > 0) {
      const addRes = await sheetsJson<{
        replies: Array<{ addSheet?: { properties: { sheetId: number; title: string } } }>;
      }>(`${SHEETS_API}/${spreadsheetId}:batchUpdate`, accessToken, {
        method: 'POST',
        body: JSON.stringify({
          requests: missingTabs.map((title) => ({
            addSheet: { properties: { title, gridProperties: { frozenRowCount: 1 } } },
          })),
        }),
      });
      for (const reply of addRes.replies ?? []) {
        if (reply.addSheet) {
          sheetIds[reply.addSheet.properties.title] = reply.addSheet.properties.sheetId;
        }
      }
      await sheetsJson(`${SHEETS_API}/${spreadsheetId}/values:batchUpdate`, accessToken, {
        method: 'POST',
        body: JSON.stringify({
          valueInputOption: 'RAW',
          data: missingTabs.map((sheetName) => ({
            range: `${sheetName}!A1`,
            values: [SHEET_SCHEMAS[sheetName]],
          })),
        }),
      });
    }
  }

  const cachedEntry = {
    spreadsheetId,
    sheetIds,
    rootFolderId: folders.rootFolderId,
    userFolderId: folders.userFolderId,
  };
  spreadsheetCache.set(userId, cachedEntry);
  return cachedEntry;
}

export interface SheetRowObject {
  rowIndex: number; // 1-based sheet row index (row 2+)
  data: Record<string, string>;
}

export async function readSheetRows(
  accessToken: string,
  spreadsheetId: string,
  sheetName: string
): Promise<SheetRowObject[]> {
  const res = await sheetsJson<{ values?: string[][] }>(
    `${SHEETS_API}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(sheetName)}!A:ZZ`,
    accessToken
  );
  const rows = res.values ?? [];
  if (rows.length <= 1) return [];
  const headers = rows[0].map((h) => String(h ?? '').trim());
  const out: SheetRowObject[] = [];
  for (let i = 1; i < rows.length; i++) {
    const vals = rows[i] ?? [];
    if (vals.every((v) => !String(v ?? '').trim())) continue;
    const obj: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      obj[headers[c]] = vals[c] !== undefined ? String(vals[c]) : '';
    }
    out.push({ rowIndex: i + 1, data: obj });
  }
  return out;
}

export async function batchReadAllSheets(
  accessToken: string,
  spreadsheetId: string,
  sheetNames: string[]
): Promise<Record<string, SheetRowObject[]>> {
  const rangesQuery = sheetNames.map((n) => `ranges=${encodeURIComponent(`${n}!A:ZZ`)}`).join('&');
  const res = await sheetsJson<{ valueRanges?: Array<{ range?: string; values?: string[][] }> }>(
    `${SHEETS_API}/${encodeURIComponent(spreadsheetId)}/values:batchGet?${rangesQuery}`,
    accessToken
  );
  const result: Record<string, SheetRowObject[]> = {};
  (res.valueRanges ?? []).forEach((vr, idx) => {
    const sheetName = sheetNames[idx];
    const rows = vr.values ?? [];
    if (rows.length <= 1) {
      result[sheetName] = [];
      return;
    }
    const headers = rows[0].map((h) => String(h ?? '').trim());
    const out: SheetRowObject[] = [];
    for (let i = 1; i < rows.length; i++) {
      const vals = rows[i] ?? [];
      if (vals.every((v) => !String(v ?? '').trim())) continue;
      const obj: Record<string, string> = {};
      for (let c = 0; c < headers.length; c++) {
        obj[headers[c]] = vals[c] !== undefined ? String(vals[c]) : '';
      }
      out.push({ rowIndex: i + 1, data: obj });
    }
    result[sheetName] = out;
  });
  return result;
}

function toRowValues(sheetName: string, record: Record<string, unknown>): string[] {
  const headers = SHEET_SCHEMAS[sheetName] ?? [];
  return headers.map((h) => {
    const v = record[h];
    if (v === undefined || v === null) return '';
    if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
    return String(v);
  });
}

export async function appendSheetRows(
  accessToken: string,
  spreadsheetId: string,
  sheetName: string,
  records: Record<string, unknown>[]
): Promise<void> {
  if (records.length === 0) return;
  const values = records.map((r) => toRowValues(sheetName, r));
  await sheetsJson(
    `${SHEETS_API}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(sheetName)}!A1:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({ values }),
    }
  );
}

export async function updateSheetRow(
  accessToken: string,
  spreadsheetId: string,
  sheetName: string,
  rowIndex: number,
  record: Record<string, unknown>
): Promise<void> {
  const values = [toRowValues(sheetName, record)];
  await sheetsJson(
    `${SHEETS_API}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(sheetName)}!A${rowIndex}?valueInputOption=RAW`,
    accessToken,
    {
      method: 'PUT',
      body: JSON.stringify({ values }),
    }
  );
}

export async function deleteSheetRows(
  accessToken: string,
  spreadsheetId: string,
  sheetId: number,
  rowIndices: number[] // 1-based row numbers
): Promise<void> {
  if (rowIndices.length === 0) return;
  // Delete in descending order so earlier row deletions don't shift indices
  const sorted = [...rowIndices].sort((a, b) => b - a);
  await sheetsJson(`${SHEETS_API}/${encodeURIComponent(spreadsheetId)}:batchUpdate`, accessToken, {
    method: 'POST',
    body: JSON.stringify({
      requests: sorted.map((rowIndex) => ({
        deleteDimension: {
          range: {
            sheetId,
            dimension: 'ROWS',
            startIndex: rowIndex - 1,
            endIndex: rowIndex,
          },
        },
      })),
    }),
  });
}
