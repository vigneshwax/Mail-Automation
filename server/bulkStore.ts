import crypto from 'node:crypto';
import type {
  BulkBootstrap,
  BulkCampaignStatus,
  BulkContactStatus,
  BulkEmailCampaign,
  BulkEmailContact,
  BulkEmailLog,
  BulkValidationStatus,
} from '../shared/types.ts';
import {
  appendSheetRows,
  batchReadAllSheets,
  deleteSheetRows,
  ensureHrverseSpreadsheet,
  readSheetRows,
  updateSheetRow,
} from './googleSheets.ts';

function nowIso(): string {
  return new Date().toISOString();
}

function rowToContact(d: Record<string, string>): BulkEmailContact {
  return {
    contact_id: d.contact_id,
    user_id: d.user_id,
    company_name: d.company_name || '',
    company_sector: d.company_sector || '',
    email_address: d.email_address || '',
    validation_status: (d.validation_status as BulkValidationStatus) || 'Valid',
    campaign_id: d.campaign_id || null,
    contact_status: (d.contact_status as BulkContactStatus) || 'Pending',
    last_contacted: d.last_contacted || null,
    created_at: d.created_at || nowIso(),
    updated_at: d.updated_at || nowIso(),
  };
}

function contactToRow(c: BulkEmailContact): Record<string, unknown> {
  return {
    contact_id: c.contact_id,
    user_id: c.user_id,
    company_name: c.company_name,
    company_sector: c.company_sector,
    email_address: c.email_address,
    validation_status: c.validation_status,
    campaign_id: c.campaign_id ?? '',
    contact_status: c.contact_status,
    last_contacted: c.last_contacted ?? '',
    created_at: c.created_at,
    updated_at: c.updated_at,
  };
}

function rowToCampaign(d: Record<string, string>): BulkEmailCampaign {
  return {
    campaign_id: d.campaign_id,
    user_id: d.user_id,
    campaign_name: d.campaign_name || 'Untitled Campaign',
    email_subject: d.email_subject || '',
    email_body: d.email_body || '',
    total_contacts: Number(d.total_contacts || 0),
    selected_contacts: Number(d.selected_contacts || 0),
    draft_count: Number(d.draft_count || 0),
    sent_count: Number(d.sent_count || 0),
    failed_count: Number(d.failed_count || 0),
    campaign_status: (d.campaign_status as BulkCampaignStatus) || 'Draft',
    created_at: d.created_at || nowIso(),
    updated_at: d.updated_at || nowIso(),
  };
}

function campaignToRow(c: BulkEmailCampaign): Record<string, unknown> {
  return {
    campaign_id: c.campaign_id,
    user_id: c.user_id,
    campaign_name: c.campaign_name,
    email_subject: c.email_subject,
    email_body: c.email_body,
    total_contacts: c.total_contacts,
    selected_contacts: c.selected_contacts,
    draft_count: c.draft_count,
    sent_count: c.sent_count,
    failed_count: c.failed_count,
    campaign_status: c.campaign_status,
    created_at: c.created_at,
    updated_at: c.updated_at,
  };
}

function rowToLog(d: Record<string, string>): BulkEmailLog {
  return {
    log_id: d.log_id,
    campaign_id: d.campaign_id || null,
    contact_id: d.contact_id || null,
    user_id: d.user_id,
    company_name: d.company_name || '',
    recipient_email: d.recipient_email || '',
    email_subject: d.email_subject || '',
    gmail_message_id: d.gmail_message_id || null,
    gmail_draft_id: d.gmail_draft_id || null,
    action_type: (d.action_type as BulkEmailLog['action_type']) || 'Import',
    send_status: (d.send_status as BulkEmailLog['send_status']) || 'Pending',
    error_message: d.error_message || null,
    created_at: d.created_at || nowIso(),
    sent_at: d.sent_at || null,
  };
}

function logToRow(l: BulkEmailLog): Record<string, unknown> {
  return {
    log_id: l.log_id,
    campaign_id: l.campaign_id ?? '',
    contact_id: l.contact_id ?? '',
    user_id: l.user_id,
    company_name: l.company_name,
    recipient_email: l.recipient_email,
    email_subject: l.email_subject,
    gmail_message_id: l.gmail_message_id ?? '',
    gmail_draft_id: l.gmail_draft_id ?? '',
    action_type: l.action_type,
    send_status: l.send_status,
    error_message: l.error_message ?? '',
    created_at: l.created_at,
    sent_at: l.sent_at ?? '',
  };
}

export async function getBulkBootstrap(
  userId: string,
  accessToken: string
): Promise<BulkBootstrap> {
  const { spreadsheetId } = await ensureHrverseSpreadsheet(accessToken, userId);
  const all = await batchReadAllSheets(accessToken, spreadsheetId, [
    'Bulk_Email_Contacts',
    'Bulk_Email_Campaigns',
    'Bulk_Email_Logs',
  ]);

  const contacts = (all.Bulk_Email_Contacts ?? [])
    .filter((r) => r.data.user_id === userId)
    .map((r) => rowToContact(r.data))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));

  const campaigns = (all.Bulk_Email_Campaigns ?? [])
    .filter((r) => r.data.user_id === userId)
    .map((r) => rowToCampaign(r.data))
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at));

  const logs = (all.Bulk_Email_Logs ?? [])
    .filter((r) => r.data.user_id === userId)
    .map((r) => rowToLog(r.data))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));

  return { contacts, campaigns, logs };
}

export async function importBulkContacts(
  userId: string,
  accessToken: string,
  records: Array<{
    company_name: string;
    company_sector: string;
    email_address: string;
    validation_status: BulkValidationStatus;
  }>
): Promise<BulkEmailContact[]> {
  const { spreadsheetId } = await ensureHrverseSpreadsheet(accessToken, userId);
  const ts = nowIso();

  const created: BulkEmailContact[] = records.map((rec) => ({
    contact_id: `bct_${crypto.randomUUID()}`,
    user_id: userId,
    company_name: rec.company_name.trim(),
    company_sector: rec.company_sector.trim(),
    email_address: rec.email_address.trim().toLowerCase(),
    validation_status: rec.validation_status,
    campaign_id: null,
    contact_status: 'Pending',
    last_contacted: null,
    created_at: ts,
    updated_at: ts,
  }));

  await appendSheetRows(
    accessToken,
    spreadsheetId,
    'Bulk_Email_Contacts',
    created.map(contactToRow)
  );

  const importLogs: BulkEmailLog[] = created.map((c) => ({
    log_id: `blog_${crypto.randomUUID()}`,
    campaign_id: null,
    contact_id: c.contact_id,
    user_id: userId,
    company_name: c.company_name,
    recipient_email: c.email_address,
    email_subject: '',
    gmail_message_id: null,
    gmail_draft_id: null,
    action_type: 'Import',
    send_status: c.validation_status === 'Valid' ? 'Success' : 'Skipped',
    error_message: c.validation_status === 'Valid' ? null : `Validation: ${c.validation_status}`,
    created_at: ts,
    sent_at: null,
  }));

  await appendSheetRows(
    accessToken,
    spreadsheetId,
    'Bulk_Email_Logs',
    importLogs.map(logToRow)
  );

  return created;
}

export async function updateBulkContact(
  userId: string,
  accessToken: string,
  contactId: string,
  updates: Partial<
    Pick<
      BulkEmailContact,
      | 'company_name'
      | 'company_sector'
      | 'email_address'
      | 'validation_status'
      | 'campaign_id'
      | 'contact_status'
      | 'last_contacted'
    >
  >
): Promise<BulkEmailContact> {
  const { spreadsheetId } = await ensureHrverseSpreadsheet(accessToken, userId);
  const rows = await readSheetRows(accessToken, spreadsheetId, 'Bulk_Email_Contacts');
  const target = rows.find((r) => r.data.user_id === userId && r.data.contact_id === contactId);
  if (!target) throw new Error('Contact not found.');

  const merged: BulkEmailContact = {
    ...rowToContact(target.data),
    ...updates,
    contact_id: contactId,
    user_id: userId,
    updated_at: nowIso(),
  };

  await updateSheetRow(
    accessToken,
    spreadsheetId,
    'Bulk_Email_Contacts',
    target.rowIndex,
    contactToRow(merged)
  );
  return merged;
}

export async function deleteBulkContact(
  userId: string,
  accessToken: string,
  contactId: string
): Promise<void> {
  const { spreadsheetId, sheetIds } = await ensureHrverseSpreadsheet(accessToken, userId);
  const rows = await readSheetRows(accessToken, spreadsheetId, 'Bulk_Email_Contacts');
  const indices = rows
    .filter((r) => r.data.user_id === userId && r.data.contact_id === contactId)
    .map((r) => r.rowIndex);
  if (indices.length > 0 && sheetIds.Bulk_Email_Contacts !== undefined) {
    await deleteSheetRows(accessToken, spreadsheetId, sheetIds.Bulk_Email_Contacts, indices);
  }
}

export async function saveBulkCampaign(
  userId: string,
  accessToken: string,
  input: Omit<BulkEmailCampaign, 'campaign_id' | 'user_id' | 'created_at' | 'updated_at'>,
  existingCampaignId?: string | null
): Promise<BulkEmailCampaign> {
  const { spreadsheetId } = await ensureHrverseSpreadsheet(accessToken, userId);
  const ts = nowIso();

  if (existingCampaignId) {
    const rows = await readSheetRows(accessToken, spreadsheetId, 'Bulk_Email_Campaigns');
    const target = rows.find(
      (r) => r.data.user_id === userId && r.data.campaign_id === existingCampaignId
    );
    if (target) {
      const merged: BulkEmailCampaign = {
        ...rowToCampaign(target.data),
        ...input,
        campaign_id: existingCampaignId,
        user_id: userId,
        updated_at: ts,
      };
      await updateSheetRow(
        accessToken,
        spreadsheetId,
        'Bulk_Email_Campaigns',
        target.rowIndex,
        campaignToRow(merged)
      );
      return merged;
    }
  }

  const created: BulkEmailCampaign = {
    ...input,
    campaign_id: `bcmp_${crypto.randomUUID()}`,
    user_id: userId,
    created_at: ts,
    updated_at: ts,
  };
  await appendSheetRows(accessToken, spreadsheetId, 'Bulk_Email_Campaigns', [campaignToRow(created)]);
  return created;
}

export async function updateBulkCampaign(
  userId: string,
  accessToken: string,
  campaignId: string,
  patch: Partial<BulkEmailCampaign>
): Promise<BulkEmailCampaign> {
  const { spreadsheetId } = await ensureHrverseSpreadsheet(accessToken, userId);
  const rows = await readSheetRows(accessToken, spreadsheetId, 'Bulk_Email_Campaigns');
  const target = rows.find((r) => r.data.user_id === userId && r.data.campaign_id === campaignId);
  if (!target) throw new Error('Campaign not found.');

  const merged: BulkEmailCampaign = {
    ...rowToCampaign(target.data),
    ...patch,
    campaign_id: campaignId,
    user_id: userId,
    updated_at: nowIso(),
  };
  await updateSheetRow(
    accessToken,
    spreadsheetId,
    'Bulk_Email_Campaigns',
    target.rowIndex,
    campaignToRow(merged)
  );
  return merged;
}

export async function appendBulkLogs(
  userId: string,
  accessToken: string,
  entries: Array<Omit<BulkEmailLog, 'log_id' | 'user_id' | 'created_at'>>
): Promise<BulkEmailLog[]> {
  if (entries.length === 0) return [];
  const { spreadsheetId } = await ensureHrverseSpreadsheet(accessToken, userId);
  const ts = nowIso();
  const created: BulkEmailLog[] = entries.map((e) => ({
    ...e,
    log_id: `blog_${crypto.randomUUID()}`,
    user_id: userId,
    created_at: ts,
  }));
  await appendSheetRows(accessToken, spreadsheetId, 'Bulk_Email_Logs', created.map(logToRow));
  return created;
}
