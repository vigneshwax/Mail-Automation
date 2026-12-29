import {
  clearDriveFolderCacheForUser,
  findSpreadsheetByName,
  ensureHrverseDriveFolders,
  moveFileToFolder,
} from './googleDrive.ts';
import type { SchemaSyncReport, SchemaSyncWorksheetReport } from '../shared/types.ts';

const SHEETS_API = 'https://sheets.googleapis.com/v4/spreadsheets';

export const SPREADSHEET_TITLE = 'HRVerse Database';

export const DEFAULT_SPREADSHEET_ID = '1m30kb36m43ZxoBLp28kGOVPC0Cipk4ehySria6EYdS0';

export function getConfiguredSpreadsheetId(): string {
  return (process.env.GOOGLE_SHEETS_SPREADSHEET_ID || '').trim() || DEFAULT_SPREADSHEET_ID;
}

export async function checkSpreadsheetAccess(
  accessToken: string,
  spreadsheetId: string
): Promise<{ spreadsheetId: string; title: string; sheetTitles: string[] }> {
  const meta = await sheetsJson<{
    spreadsheetId?: string;
    properties?: { title?: string };
    sheets?: Array<{ properties?: { title?: string } }>;
  }>(
    `${SHEETS_API}/${encodeURIComponent(spreadsheetId)}?fields=spreadsheetId,properties.title,sheets.properties.title`,
    accessToken
  );
  return {
    spreadsheetId: meta.spreadsheetId || spreadsheetId,
    title: meta.properties?.title || SPREADSHEET_TITLE,
    sheetTitles: (meta.sheets ?? [])
      .map((s) => s.properties?.title || '')
      .filter(Boolean),
  };
}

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
  Monthly_Reports: [
    'report_id',
    'user_id',
    'report_month',
    'total_applications',
    'emails_sent',
    'emails_failed',
    'pending_applications',
    'successful_applications',
    'generated_at',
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
    getConfiguredSpreadsheetId() ||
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

function colIndexToLetter(index: number): string {
  let n = index + 1;
  let result = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result;
}

const DROPDOWN_VALIDATIONS: Record<string, Record<string, string[]>> = {
  Job_Applications: {
    application_status: [
      'Draft',
      'Applied',
      'Under Review',
      'Interview Scheduled',
      'Shortlisted',
      'Rejected',
      'Offer',
      'On Hold',
      'Withdrawn',
    ],
    email_status: ['Draft', 'Pending', 'Sending', 'Sent', 'Failed'],
  },
  Email_Tracking: {
    message_status: ['Pending', 'Sending', 'Sent', 'Failed'],
  },
  Follow_Up_Reminders: {
    status: ['Pending', 'Completed', 'Rescheduled'],
  },
  Bulk_Email_Contacts: {
    validation_status: ['Valid', 'Duplicate', 'Incomplete', 'Invalid'],
    contact_status: ['Pending', 'Drafted', 'Sent', 'Failed', 'Unsubscribed', 'Do Not Contact'],
  },
  Bulk_Email_Campaigns: {
    campaign_status: ['Draft', 'Drafted', 'Sending', 'Completed', 'Partial', 'Failed'],
  },
  Bulk_Email_Logs: {
    action_type: ['Import', 'Draft', 'Send', 'Update', 'Unsubscribe'],
    send_status: ['Success', 'Failed', 'Skipped', 'Drafted', 'Pending'],
  },
};

const DATE_ONLY_COLUMNS = new Set(['due_date', 'follow_up_date', 'reminder_date']);
const DATETIME_COLUMNS = new Set([
  'created_at',
  'updated_at',
  'sent_at',
  'uploaded_at',
  'completed_at',
  'last_contacted',
  'generated_at',
]);

const COLUMN_ALIAS_NOTES: Array<{ sheet: string; appCol: string; aliasCol: string; note: string }> = [
  {
    sheet: 'Follow_Up_Reminders',
    appCol: 'due_date',
    aliasCol: 'reminder_date',
    note: 'Kept existing "due_date" column (used by the HRVerse app) instead of renaming to "reminder_date".',
  },
  {
    sheet: 'Follow_Up_Reminders',
    appCol: 'status',
    aliasCol: 'reminder_status',
    note: 'Kept existing "status" column (used by the HRVerse app) instead of renaming to "reminder_status".',
  },
  {
    sheet: 'Workflow_Logs',
    appCol: 'workflow_key',
    aliasCol: 'workflow_name',
    note: 'Kept existing "workflow_key" and "step_name" columns (used by the HRVerse app) instead of renaming.',
  },
];

interface ConditionalRuleMeta {
  booleanRule?: {
    condition?: {
      type?: string;
      values?: Array<{ userEnteredValue?: string }>;
    };
  };
}

/**
 * Safely updates and verifies an EXISTING "HRVerse Database" spreadsheet without
 * ever creating a new spreadsheet, deleting worksheets, renaming columns, or overwriting data.
 */
export async function syncAndVerifyHrverseSchema(
  accessToken: string,
  userId: string
): Promise<SchemaSyncReport> {
  const folders = await ensureHrverseDriveFolders(accessToken, userId);

  const spreadsheetId =
    getConfiguredSpreadsheetId() ||
    (await findSpreadsheetByName(accessToken, SPREADSHEET_TITLE, folders.rootFolderId)) ||
    (await findSpreadsheetByName(accessToken, SPREADSHEET_TITLE));

  if (!spreadsheetId) {
    const err = new Error(
      'No existing "HRVerse Database" spreadsheet was found in your Google Drive. No new spreadsheet was created. Verify GOOGLE_SHEETS_SPREADSHEET_ID or check Drive permissions.'
    ) as Error & { statusCode?: number };
    err.statusCode = 404;
    throw err;
  }

  const meta = await sheetsJson<{
    properties?: { title?: string };
    sheets?: Array<{
      properties: {
        sheetId: number;
        title: string;
        gridProperties?: { rowCount?: number; columnCount?: number; frozenRowCount?: number };
      };
      conditionalFormats?: ConditionalRuleMeta[];
    }>;
  }>(
    `${SHEETS_API}/${encodeURIComponent(spreadsheetId)}?fields=properties.title,sheets(properties(sheetId,title,gridProperties),conditionalFormats.booleanRule.condition)`,
    accessToken
  );

  const spreadsheetTitle = meta.properties?.title || SPREADSHEET_TITLE;
  const sheetMetaMap = new Map<
    string,
    {
      sheetId: number;
      rowCount: number;
      columnCount: number;
      frozenRowCount: number;
      formulas: Set<string>;
    }
  >();

  for (const s of meta.sheets ?? []) {
    const formulas = new Set<string>();
    for (const rule of s.conditionalFormats ?? []) {
      const f = rule.booleanRule?.condition?.values?.[0]?.userEnteredValue;
      if (f) formulas.add(f);
    }
    sheetMetaMap.set(s.properties.title, {
      sheetId: s.properties.sheetId,
      rowCount: s.properties.gridProperties?.rowCount ?? 1000,
      columnCount: s.properties.gridProperties?.columnCount ?? 26,
      frozenRowCount: s.properties.gridProperties?.frozenRowCount ?? 0,
      formulas,
    });
  }

  const preservedWorksheets = Array.from(sheetMetaMap.keys());
  const expectedTabs = Object.keys(SHEET_SCHEMAS);
  const createdWorksheets = expectedTabs.filter((t) => !sheetMetaMap.has(t));
  const warnings: string[] = [];
  const formattingApplied: string[] = [];

  // 1. Create ONLY missing worksheets with frozen header row
  if (createdWorksheets.length > 0) {
    const addRes = await sheetsJson<{
      replies?: Array<{ addSheet?: { properties: { sheetId: number; title: string; gridProperties?: { rowCount?: number; columnCount?: number } } } }>;
    }>(`${SHEETS_API}/${encodeURIComponent(spreadsheetId)}:batchUpdate`, accessToken, {
      method: 'POST',
      body: JSON.stringify({
        requests: createdWorksheets.map((title) => ({
          addSheet: {
            properties: {
              title,
              gridProperties: {
                frozenRowCount: 1,
                rowCount: 1000,
                columnCount: Math.max(26, SHEET_SCHEMAS[title].length + 4),
              },
            },
          },
        })),
      }),
    });
    for (const reply of addRes.replies ?? []) {
      if (reply.addSheet) {
        const p = reply.addSheet.properties;
        sheetMetaMap.set(p.title, {
          sheetId: p.sheetId,
          rowCount: p.gridProperties?.rowCount ?? 1000,
          columnCount: p.gridProperties?.columnCount ?? 26,
          frozenRowCount: 1,
          formulas: new Set(),
        });
      }
    }
  }

  // 2. Read existing headers and data row counts for all expected worksheets
  const rangesQuery = expectedTabs.map((n) => `ranges=${encodeURIComponent(`${n}!A:ZZ`)}`).join('&');
  const readRes = await sheetsJson<{ valueRanges?: Array<{ values?: string[][] }> }>(
    `${SHEETS_API}/${encodeURIComponent(spreadsheetId)}/values:batchGet?${rangesQuery}`,
    accessToken
  );

  const headerUpdates: Array<{ range: string; values: string[][] }> = [];
  const worksheetsReport: SchemaSyncWorksheetReport[] = [];
  const finalHeadersBySheet = new Map<string, string[]>();

  expectedTabs.forEach((tab, idx) => {
    const rows = readRes.valueRanges?.[idx]?.values ?? [];
    const existingHeaders = (rows[0] ?? []).map((h) => String(h ?? '').trim()).filter((h, i, arr) => h !== '' || i < arr.length - 1);
    const nonEmptyDataRows = rows
      .slice(1)
      .filter((r) => (r ?? []).some((cell) => String(cell ?? '').trim() !== '')).length;

    const expectedCols = SHEET_SCHEMAS[tab];
    const isNewlyCreated = createdWorksheets.includes(tab);

    if (existingHeaders.length === 0) {
      headerUpdates.push({ range: `${tab}!A1`, values: [expectedCols] });
      finalHeadersBySheet.set(tab, [...expectedCols]);
      worksheetsReport.push({
        title: tab,
        status: isNewlyCreated ? 'Created' : 'Updated',
        dataRows: nonEmptyDataRows,
        columns: [...expectedCols],
        addedColumns: [...expectedCols],
        extraColumns: [],
      });
      return;
    }

    const existingLower = new Set(existingHeaders.map((h) => h.toLowerCase()));
    const expectedLower = new Set(expectedCols.map((h) => h.toLowerCase()));
    const missingCols = expectedCols.filter((c) => !existingLower.has(c.toLowerCase()));
    const extraCols = existingHeaders.filter((h) => h && !expectedLower.has(h.toLowerCase()));

    if (missingCols.length > 0) {
      const startColLetter = colIndexToLetter(existingHeaders.length);
      headerUpdates.push({
        range: `${tab}!${startColLetter}1`,
        values: [missingCols],
      });
    }

    const mergedHeaders = [...existingHeaders, ...missingCols];
    finalHeadersBySheet.set(tab, mergedHeaders);
    worksheetsReport.push({
      title: tab,
      status: isNewlyCreated ? 'Created' : missingCols.length > 0 ? 'Updated' : 'Ready',
      dataRows: nonEmptyDataRows,
      columns: mergedHeaders,
      addedColumns: missingCols,
      extraColumns: extraCols,
    });
  });

  // Expand sheet column count if any header update would exceed grid columnCount
  const expandRequests: Array<Record<string, unknown>> = [];
  for (const [tab, headers] of finalHeadersBySheet.entries()) {
    const info = sheetMetaMap.get(tab);
    if (info && headers.length > info.columnCount) {
      expandRequests.push({
        updateSheetProperties: {
          properties: {
            sheetId: info.sheetId,
            gridProperties: { columnCount: headers.length + 2 },
          },
          fields: 'gridProperties.columnCount',
        },
      });
      info.columnCount = headers.length + 2;
    }
  }
  if (expandRequests.length > 0) {
    await sheetsJson(`${SHEETS_API}/${encodeURIComponent(spreadsheetId)}:batchUpdate`, accessToken, {
      method: 'POST',
      body: JSON.stringify({ requests: expandRequests }),
    });
  }

  // Write missing headers safely (never touching existing header cells or data rows)
  if (headerUpdates.length > 0) {
    await sheetsJson(`${SHEETS_API}/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`, accessToken, {
      method: 'POST',
      body: JSON.stringify({
        valueInputOption: 'RAW',
        data: headerUpdates,
      }),
    });
  }

  // 3. Apply non-destructive formatting, filters, dropdown validations, and conditional rules
  const formatRequests: Array<Record<string, unknown>> = [];
  let appliedFrozen = 0;
  let appliedFilters = 0;
  let appliedDropdowns = 0;
  let appliedDates = 0;
  let appliedCondRules = 0;

  for (const tab of expectedTabs) {
    const info = sheetMetaMap.get(tab);
    const headers = finalHeadersBySheet.get(tab) ?? [];
    if (!info || headers.length === 0) continue;

    // Freeze row 1
    formatRequests.push({
      updateSheetProperties: {
        properties: {
          sheetId: info.sheetId,
          gridProperties: { frozenRowCount: 1 },
        },
        fields: 'gridProperties.frozenRowCount',
      },
    });
    appliedFrozen += 1;

    // Style header row cleanly (non-destructive to values)
    formatRequests.push({
      repeatCell: {
        range: {
          sheetId: info.sheetId,
          startRowIndex: 0,
          endRowIndex: 1,
          startColumnIndex: 0,
          endColumnIndex: headers.length,
        },
        cell: {
          userEnteredFormat: {
            backgroundColor: { red: 0.933, green: 0.949, blue: 1 },
            textFormat: {
              bold: true,
              foregroundColor: { red: 0.118, green: 0.106, blue: 0.294 },
            },
            verticalAlignment: 'MIDDLE',
          },
        },
        fields: 'userEnteredFormat(backgroundColor,textFormat(bold,foregroundColor),verticalAlignment)',
      },
    });

    // Enable basic filter across header columns and all rows
    formatRequests.push({
      setBasicFilter: {
        filter: {
          range: {
            sheetId: info.sheetId,
            startRowIndex: 0,
            endRowIndex: info.rowCount,
            startColumnIndex: 0,
            endColumnIndex: headers.length,
          },
        },
      },
    });
    appliedFilters += 1;

    // Dropdown validations (strict: false so existing legacy values remain intact)
    const tabDropdowns = DROPDOWN_VALIDATIONS[tab];
    if (tabDropdowns) {
      for (const [colName, values] of Object.entries(tabDropdowns)) {
        const colIdx = headers.findIndex((h) => h.toLowerCase() === colName.toLowerCase());
        if (colIdx === -1) continue;
        formatRequests.push({
          setDataValidation: {
            range: {
              sheetId: info.sheetId,
              startRowIndex: 1,
              endRowIndex: info.rowCount,
              startColumnIndex: colIdx,
              endColumnIndex: colIdx + 1,
            },
            rule: {
              condition: {
                type: 'ONE_OF_LIST',
                values: values.map((v) => ({ userEnteredValue: v })),
              },
              showCustomUi: true,
              strict: false,
            },
          },
        });
        appliedDropdowns += 1;
      }
    }

    // Consistent date / timestamp number formatting
    headers.forEach((h, colIdx) => {
      const lower = h.toLowerCase();
      if (DATE_ONLY_COLUMNS.has(lower)) {
        formatRequests.push({
          repeatCell: {
            range: {
              sheetId: info.sheetId,
              startRowIndex: 1,
              endRowIndex: info.rowCount,
              startColumnIndex: colIdx,
              endColumnIndex: colIdx + 1,
            },
            cell: {
              userEnteredFormat: {
                numberFormat: { type: 'DATE', pattern: 'yyyy-mm-dd' },
              },
            },
            fields: 'userEnteredFormat.numberFormat',
          },
        });
        appliedDates += 1;
      } else if (DATETIME_COLUMNS.has(lower)) {
        formatRequests.push({
          repeatCell: {
            range: {
              sheetId: info.sheetId,
              startRowIndex: 1,
              endRowIndex: info.rowCount,
              startColumnIndex: colIdx,
              endColumnIndex: colIdx + 1,
            },
            cell: {
              userEnteredFormat: {
                numberFormat: { type: 'DATE_TIME', pattern: 'yyyy-mm-dd hh:mm:ss' },
              },
            },
            fields: 'userEnteredFormat.numberFormat',
          },
        });
        appliedDates += 1;
      }
    });

    // Conditional formatting for invalid & duplicate email addresses (idempotent)
    const emailColName =
      tab === 'Bulk_Email_Contacts'
        ? 'email_address'
        : tab === 'Job_Applications'
          ? 'recruiter_email'
          : null;
    if (emailColName) {
      const colIdx = headers.findIndex((h) => h.toLowerCase() === emailColName);
      if (colIdx !== -1) {
        const colLetter = colIndexToLetter(colIdx);
        const invalidFormula = `=AND(LEN(TRIM(${colLetter}2))>0,NOT(REGEXMATCH(TRIM(${colLetter}2),"^[^\\s@,;<>]+@[^\\s@,;<>]+\\.[A-Za-z]{2,}$")))`;
        const dupFormula = `=AND(LEN(TRIM(${colLetter}2))>0,COUNTIF($${colLetter}$2:$${colLetter},TRIM(${colLetter}2))>1)`;

        if (!info.formulas.has(invalidFormula)) {
          formatRequests.push({
            addConditionalFormatRule: {
              rule: {
                ranges: [
                  {
                    sheetId: info.sheetId,
                    startRowIndex: 1,
                    endRowIndex: info.rowCount,
                    startColumnIndex: colIdx,
                    endColumnIndex: colIdx + 1,
                  },
                ],
                booleanRule: {
                  condition: {
                    type: 'CUSTOM_FORMULA',
                    values: [{ userEnteredValue: invalidFormula }],
                  },
                  format: {
                    backgroundColor: { red: 0.996, green: 0.886, blue: 0.886 },
                    textFormat: { foregroundColor: { red: 0.6, green: 0.106, blue: 0.106 } },
                  },
                },
              },
              index: 0,
            },
          });
          appliedCondRules += 1;
        }

        if (!info.formulas.has(dupFormula)) {
          formatRequests.push({
            addConditionalFormatRule: {
              rule: {
                ranges: [
                  {
                    sheetId: info.sheetId,
                    startRowIndex: 1,
                    endRowIndex: info.rowCount,
                    startColumnIndex: colIdx,
                    endColumnIndex: colIdx + 1,
                  },
                ],
                booleanRule: {
                  condition: {
                    type: 'CUSTOM_FORMULA',
                    values: [{ userEnteredValue: dupFormula }],
                  },
                  format: {
                    backgroundColor: { red: 0.996, green: 0.953, blue: 0.78 },
                    textFormat: { foregroundColor: { red: 0.573, green: 0.251, blue: 0.055 } },
                  },
                },
              },
              index: 1,
            },
          });
          appliedCondRules += 1;
        }
      }
    }
  }

  if (formatRequests.length > 0) {
    try {
      await sheetsJson(`${SHEETS_API}/${encodeURIComponent(spreadsheetId)}:batchUpdate`, accessToken, {
        method: 'POST',
        body: JSON.stringify({ requests: formatRequests }),
      });
      formattingApplied.push(`Frozen first row & styled header on ${appliedFrozen} worksheets.`);
      formattingApplied.push(`Enabled filters across ${appliedFilters} worksheets.`);
      if (appliedDropdowns > 0) {
        formattingApplied.push(`Applied dropdown validation to ${appliedDropdowns} status/action columns (non-strict to protect existing values).`);
      }
      if (appliedDates > 0) {
        formattingApplied.push(`Applied consistent yyyy-mm-dd / yyyy-mm-dd hh:mm:ss formatting to ${appliedDates} date columns.`);
      }
      if (appliedCondRules > 0) {
        formattingApplied.push(`Added ${appliedCondRules} conditional formatting rules to highlight invalid and duplicate emails.`);
      } else {
        formattingApplied.push('Invalid & duplicate email highlight rules were already configured.');
      }
    } catch (fmtErr) {
      warnings.push(
        `Formatting step reported a partial error: ${fmtErr instanceof Error ? fmtErr.message : 'Unable to apply formatting.'}`
      );
    }
  }

  const conflictsAndNotes: string[] = [];
  for (const item of COLUMN_ALIAS_NOTES) {
    const ws = worksheetsReport.find((w) => w.title === item.sheet);
    if (ws && ws.columns.some((c) => c.toLowerCase() === item.appCol.toLowerCase())) {
      conflictsAndNotes.push(`${item.sheet}: ${item.note}`);
    }
  }

  const bulkReady = ['Bulk_Email_Contacts', 'Bulk_Email_Campaigns', 'Bulk_Email_Logs'].every((name) =>
    worksheetsReport.some((w) => w.title === name)
  );

  // Refresh cache so subsequent reads use the updated sheetIds
  spreadsheetCache.delete(userId);

  return {
    spreadsheetId,
    spreadsheetTitle,
    checkedAt: new Date().toISOString(),
    createdWorksheets,
    preservedWorksheets,
    formattingApplied,
    conflictsAndNotes,
    warnings,
    bulkReady,
    worksheets: worksheetsReport,
  };
}
