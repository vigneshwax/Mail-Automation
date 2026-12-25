import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertCircle,
  AlignLeft,
  Ban,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Code2,
  Copy,
  Edit3,
  Eye,
  FileSpreadsheet,
  FileText,
  History,
  LayoutTemplate,
  Loader2,
  Mail,
  Maximize2,
  Monitor,
  Paperclip,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  Smartphone,
  Trash2,
  Upload,
  WrapText,
  X,
} from 'lucide-react';
import {
  BULK_PLACEHOLDER_TOKENS,
  type BulkBootstrap,
  type BulkContactStatus,
  type BulkEmailCampaign,
  type BulkEmailContact,
  type BulkEmailLog,
  type BulkValidationStatus,
  type CandidateProfile,
  type EmailTemplate,
  type ResumeFile,
} from '../../../shared/types.ts';
import {
  appendHtmlBeforeBodyClose,
  parseBulkPasteText,
  parseBulkRows,
  renderBulkHtml,
  renderBulkSubject,
  revalidateBulkRows,
  type ParsedBulkRow,
} from '../../../shared/bulkParser.ts';
import { escapeHtml, sanitizeEmailHtml } from '../../../shared/templateEngine.ts';
import { apiRequest, ApiError } from '../../lib/api.ts';
import { HtmlPreviewFrame } from '../HtmlPreviewFrame.tsx';
import { ConfirmActionModal } from '../ConfirmActionModal.tsx';

type OutreachStep = 'import' | 'compose' | 'review' | 'history';

interface BatchResultItem {
  contact_id: string;
  company_name: string;
  email_address: string;
  status: 'Drafted' | 'Sent' | 'Skipped' | 'Failed';
  gmail_draft_id?: string | null;
  gmail_message_id?: string | null;
  message: string;
}

interface BulkOutreachViewProps {
  profile: CandidateProfile;
  templates: EmailTemplate[];
  resumes: ResumeFile[];
  senderEmail: string;
  gmailTokenReady: boolean;
  onRequireGmailReconnect: () => void;
  onToast: (type: 'success' | 'error', text: string) => void;
}

const DEFAULT_HTML_BODY = `<div style="font-family: Arial, Helvetica, sans-serif; color: #1e293b; line-height: 1.65; font-size: 14px;">
  <p style="margin: 0 0 14px;">Dear Hiring Team at <strong>{{company_name}}</strong>,</p>
  <p style="margin: 0 0 14px;">I am reaching out to express my interest in potential opportunities within your organization in the <strong>{{company_sector}}</strong> sector. I would be glad to connect regarding current or upcoming openings that match my background.</p>
  <p style="margin: 0 0 14px;">If you are the right point of contact, I would greatly appreciate a brief conversation or guidance on how best to submit my profile.</p>
  <p style="margin: 0;">Best regards,<br /><strong>{{sender_name}}</strong><br /><span style="color:#475569;">{{sender_email}}</span></p>
</div>`;

const VALIDATION_STYLES: Record<BulkValidationStatus, string> = {
  Valid: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  Duplicate: 'bg-amber-50 text-amber-800 border-amber-200',
  Incomplete: 'bg-orange-50 text-orange-800 border-orange-200',
  Invalid: 'bg-red-50 text-red-800 border-red-200',
};

const STATUS_STYLES: Record<BulkContactStatus, string> = {
  Pending: 'bg-slate-100 text-slate-700 border-slate-200',
  Drafted: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  Sent: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  Failed: 'bg-red-50 text-red-800 border-red-200',
  Unsubscribed: 'bg-rose-50 text-rose-800 border-rose-200',
  'Do Not Contact': 'bg-rose-50 text-rose-800 border-rose-200',
};

const CAMPAIGN_STATUS_STYLES: Record<BulkEmailCampaign['campaign_status'], string> = {
  Draft: 'bg-slate-100 text-slate-700 border-slate-200',
  Drafted: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  Sending: 'bg-blue-50 text-blue-800 border-blue-200',
  Completed: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  Partial: 'bg-amber-50 text-amber-800 border-amber-200',
  Failed: 'bg-red-50 text-red-800 border-red-200',
};

function formatDate(iso: string | null): string {
  if (!iso) return '—';
  return iso.slice(0, 16).replace('T', ' ');
}

function findColumnIndex(headers: string[], patterns: RegExp[]): number {
  return headers.findIndex((h) => patterns.some((p) => p.test(h.trim().toLowerCase())));
}

export function BulkOutreachView({
  profile,
  templates,
  resumes,
  senderEmail,
  gmailTokenReady,
  onRequireGmailReconnect,
  onToast,
}: BulkOutreachViewProps) {
  const [step, setStep] = useState<OutreachStep>('import');
  const [data, setData] = useState<BulkBootstrap>({ contacts: [], campaigns: [], logs: [] });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [permissionNeeded, setPermissionNeeded] = useState(false);

  // Import staging state
  const [pasteText, setPasteText] = useState('');
  const [stagedRows, setStagedRows] = useState<ParsedBulkRow[]>([]);
  const [stagedFilter, setStagedFilter] = useState<'all' | 'Valid' | 'issues'>('all');
  const [savingImport, setSavingImport] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Saved contacts filters & selection
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [searchQuery, setSearchQuery] = useState('');
  const [sectorFilter, setSectorFilter] = useState('All');
  const [statusFilter, setStatusFilter] = useState('All');

  // Contact edit / delete / history modals
  const [editingContact, setEditingContact] = useState<BulkEmailContact | null>(null);
  const [editDraft, setEditDraft] = useState({
    company_name: '',
    company_sector: '',
    email_address: '',
    contact_status: 'Pending' as BulkContactStatus,
  });
  const [savingEdit, setSavingEdit] = useState(false);
  const [deletingContact, setDeletingContact] = useState<BulkEmailContact | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);
  const [historyContact, setHistoryContact] = useState<BulkEmailContact | null>(null);

  // Composer state
  const [activeCampaignId, setActiveCampaignId] = useState<string | null>(null);
  const [campaignName, setCampaignName] = useState(() => `Outreach Campaign ${new Date().toISOString().slice(0, 10)}`);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>('');
  const [loadedTemplateName, setLoadedTemplateName] = useState<string | null>(null);
  const [targetJobRole, setTargetJobRole] = useState('');
  const [emailSubject, setEmailSubject] = useState('Exploring Opportunities at {{company_name}}');
  const [emailBody, setEmailBody] = useState(DEFAULT_HTML_BODY);
  const [includeSignature, setIncludeSignature] = useState(Boolean(profile.email_signature?.trim()));
  const [signature, setSignature] = useState(profile.email_signature || '');
  const [includeOptOut, setIncludeOptOut] = useState(true);
  const [selectedResumeId, setSelectedResumeId] = useState<string>(profile.default_resume_id || '');
  const [previewMode, setPreviewMode] = useState<'desktop' | 'mobile'>('desktop');
  const [previewIndex, setPreviewIndex] = useState(0);
  const [focusedField, setFocusedField] = useState<'subject' | 'body'>('body');
  const [editorWrap, setEditorWrap] = useState(true);
  const [bodyPreviewOpen, setBodyPreviewOpen] = useState(false);
  const [editorExpanded, setEditorExpanded] = useState(false);
  const [copiedHtml, setCopiedHtml] = useState(false);
  const subjectInputRef = useRef<HTMLInputElement | null>(null);
  const bodyTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  // Review / Send state
  const [draftingBusy, setDraftingBusy] = useState(false);
  const [sendingBusy, setSendingBusy] = useState(false);
  const [confirmSendOpen, setConfirmSendOpen] = useState(false);
  const [confirmChecked, setConfirmChecked] = useState(false);
  const [batchResults, setBatchResults] = useState<{
    action: 'Draft' | 'Send';
    campaignId: string;
    items: BatchResultItem[];
  } | null>(null);

  // Campaign History modal
  const [inspectCampaign, setInspectCampaign] = useState<BulkEmailCampaign | null>(null);

  const loadBulkData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const result = await apiRequest<BulkBootstrap>('/api/bulk/bootstrap');
      setData(result);
      setPermissionNeeded(false);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'GOOGLE_PERMISSION_REQUIRED') {
        setPermissionNeeded(true);
      }
      setLoadError(err instanceof Error ? err.message : 'Unable to load Bulk Email Outreach data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadBulkData();
  }, [loadBulkData]);

  const senderName = (profile.candidate_name || senderEmail.split('@')[0] || 'Sender').trim();

  const existingEmails = useMemo(
    () => data.contacts.map((c) => c.email_address.trim().toLowerCase()).filter(Boolean),
    [data.contacts]
  );

  // Dashboard KPIs computed strictly from Google Sheets records
  const kpis = useMemo(() => {
    const totalImported = data.contacts.length;
    const validContacts = data.contacts.filter((c) => c.validation_status === 'Valid').length;
    const invalidContacts = data.contacts.filter((c) => c.validation_status !== 'Valid').length;
    const draftedContacts = data.contacts.filter((c) => c.contact_status === 'Drafted').length;
    const sentContacts = data.contacts.filter((c) => c.contact_status === 'Sent').length;
    const failedContacts = data.contacts.filter((c) => c.contact_status === 'Failed').length;
    const suppressedContacts = data.contacts.filter(
      (c) => c.contact_status === 'Unsubscribed' || c.contact_status === 'Do Not Contact'
    ).length;
    const pendingContacts = data.contacts.filter((c) => c.contact_status === 'Pending').length;
    const draftsCreated = data.logs.filter(
      (l) => l.action_type === 'Draft' && l.send_status === 'Drafted'
    ).length;
    const denom = Math.max(0, totalImported - suppressedContacts);
    const completionPct = denom > 0 ? Math.round((sentContacts / denom) * 100) : 0;

    return {
      totalImported,
      validContacts,
      invalidContacts,
      draftsCreated: Math.max(draftsCreated, draftedContacts),
      sentContacts,
      failedContacts,
      pendingContacts,
      suppressedContacts,
      completionPct,
    };
  }, [data]);

  const sectors = useMemo(() => {
    const unique = Array.from(
      new Set(data.contacts.map((c) => c.company_sector.trim()).filter(Boolean))
    ).sort();
    return ['All', ...unique];
  }, [data.contacts]);

  const filteredContacts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return data.contacts.filter((c) => {
      if (sectorFilter !== 'All' && c.company_sector.trim() !== sectorFilter) return false;
      if (statusFilter !== 'All') {
        if (['Valid', 'Duplicate', 'Incomplete', 'Invalid'].includes(statusFilter)) {
          if (c.validation_status !== statusFilter) return false;
        } else if (c.contact_status !== statusFilter) {
          return false;
        }
      }
      if (!q) return true;
      return (
        c.company_name.toLowerCase().includes(q) ||
        c.company_sector.toLowerCase().includes(q) ||
        c.email_address.toLowerCase().includes(q)
      );
    });
  }, [data.contacts, searchQuery, sectorFilter, statusFilter]);

  const selectedContacts = useMemo(
    () => data.contacts.filter((c) => selectedIds.has(c.contact_id)),
    [data.contacts, selectedIds]
  );

  const reviewBreakdown = useMemo(() => {
    const suppressed = selectedContacts.filter(
      (c) => c.contact_status === 'Unsubscribed' || c.contact_status === 'Do Not Contact'
    );
    const invalid = selectedContacts.filter(
      (c) =>
        c.contact_status !== 'Unsubscribed' &&
        c.contact_status !== 'Do Not Contact' &&
        (c.validation_status === 'Invalid' || !c.email_address.includes('@'))
    );
    const eligible = selectedContacts.filter(
      (c) =>
        c.contact_status !== 'Unsubscribed' &&
        c.contact_status !== 'Do Not Contact' &&
        c.validation_status !== 'Invalid' &&
        c.email_address.includes('@')
    );
    return { eligible, suppressed, invalid };
  }, [selectedContacts]);

  const previewContact = useMemo(() => {
    const list = reviewBreakdown.eligible.length > 0 ? reviewBreakdown.eligible : selectedContacts.length > 0 ? selectedContacts : data.contacts;
    if (list.length === 0) {
      return {
        company_name: 'Evolv Clothing Company',
        company_sector: 'Garment Manufacturer',
        email_address: 'careers@evolvclothing.com',
      };
    }
    const safeIdx = Math.min(Math.max(previewIndex, 0), list.length - 1);
    return list[safeIdx];
  }, [reviewBreakdown.eligible, selectedContacts, data.contacts, previewIndex]);

  const buildPreviewHtml = useCallback(
    (contact: { company_name: string; company_sector: string; email_address: string }) => {
      let rendered = renderBulkHtml(sanitizeEmailHtml(emailBody), {
        company_name: contact.company_name,
        company_sector: contact.company_sector,
        contact_email: contact.email_address,
        sender_name: senderName,
        sender_email: senderEmail,
        sender_phone: profile.phone || '',
        job_role: targetJobRole.trim(),
      });
      const footerChunks: string[] = [];
      if (includeSignature && signature.trim()) {
        footerChunks.push(
          `<div style="max-width:620px;margin:20px auto 0;padding:12px 16px 0;border-top:1px solid #e2e8f0;font-family:Arial,sans-serif;font-size:13px;line-height:1.5;color:#334155;">${escapeHtml(signature.trim()).replace(/\r?\n/g, '<br />')}</div>`
        );
      }
      if (includeOptOut) {
        const safeSender = escapeHtml(senderEmail || 'sender@example.com');
        footerChunks.push(
          `<div style="max-width:620px;margin:16px auto 16px;padding:12px 16px 0;border-top:1px solid #e2e8f0;font-family:Arial,sans-serif;font-size:11px;line-height:1.5;color:#64748b;">If you prefer not to receive future outreach from ${escapeHtml(senderName)}, reply to <a href="mailto:${safeSender}?subject=Unsubscribe" style="color:#475569;text-decoration:underline;">${safeSender}</a> with "Unsubscribe" and we will update our records immediately.</div>`
        );
      }
      if (footerChunks.length > 0) {
        rendered = appendHtmlBeforeBodyClose(rendered, footerChunks.join('\n'));
      }
      return sanitizeEmailHtml(rendered);
    },
    [emailBody, includeOptOut, includeSignature, profile.phone, senderEmail, senderName, signature, targetJobRole]
  );

  const previewSubject = useMemo(
    () =>
      renderBulkSubject(emailSubject, {
        company_name: previewContact.company_name,
        company_sector: previewContact.company_sector,
        contact_email: previewContact.email_address,
        sender_name: senderName,
        sender_email: senderEmail,
        sender_phone: profile.phone || '',
        job_role: targetJobRole.trim(),
      }),
    [emailSubject, previewContact, profile.phone, senderEmail, senderName, targetJobRole]
  );

  const usesJobRoleToken = useMemo(
    () => /\{\{\s*job_role\s*\}\}/i.test(`${emailSubject} ${emailBody}`),
    [emailSubject, emailBody]
  );

  const stagedCounts = useMemo(() => {
    const counts = { total: stagedRows.length, Valid: 0, Duplicate: 0, Incomplete: 0, Invalid: 0 };
    for (const r of stagedRows) counts[r.validation_status] += 1;
    return counts;
  }, [stagedRows]);

  const visibleStagedRows = useMemo(() => {
    if (stagedFilter === 'Valid') return stagedRows.filter((r) => r.validation_status === 'Valid');
    if (stagedFilter === 'issues') return stagedRows.filter((r) => r.validation_status !== 'Valid');
    return stagedRows;
  }, [stagedRows, stagedFilter]);

  // ---------- Import handlers ----------

  const handleParsePaste = () => {
    if (!pasteText.trim()) {
      onToast('error', 'Paste at least one company record first.');
      return;
    }
    const parsed = parseBulkPasteText(pasteText, existingEmails);
    setStagedRows(parsed);
    setStagedFilter('all');
    onToast('success', `Parsed ${parsed.length} record${parsed.length === 1 ? '' : 's'}. Review before saving.`);
  };

  const handleFileImport = async (file: File | undefined) => {
    if (!file) return;
    try {
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.csv') || lower.endsWith('.txt')) {
        const text = await file.text();
        const parsed = parseBulkPasteText(text, existingEmails);
        setStagedRows(parsed);
        setStagedFilter('all');
        onToast('success', `Imported ${parsed.length} rows from ${file.name}.`);
      } else if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
        const buffer = await file.arrayBuffer();
        const wb = XLSX.read(buffer, { type: 'array' });
        const firstSheet = wb.SheetNames[0];
        if (!firstSheet) {
          onToast('error', 'No worksheets found in the uploaded Excel file.');
          return;
        }
        const matrix = XLSX.utils.sheet_to_json<string[]>(wb.Sheets[firstSheet], {
          header: 1,
          defval: '',
          blankrows: false,
        });
        if (matrix.length === 0) {
          onToast('error', 'The uploaded Excel file is empty.');
          return;
        }
        const headerRow = (matrix[0] || []).map((cell) => String(cell ?? ''));
        const companyCol = findColumnIndex(headerRow, [/company/, /org/, /employer/, /^name$/]);
        const sectorCol = findColumnIndex(headerRow, [/sector/, /industry/, /category/]);
        const emailCol = findColumnIndex(headerRow, [/email/, /mail/, /contact/]);
        const hasHeader = companyCol !== -1 || sectorCol !== -1 || emailCol !== -1;

        const dataRows = hasHeader ? matrix.slice(1) : matrix;
        const rawRecords = dataRows.map((row, idx) => {
          const cells = row.map((c) => String(c ?? '').trim());
          return {
            company_name: cells[companyCol >= 0 ? companyCol : 0] ?? '',
            company_sector: cells[sectorCol >= 0 ? sectorCol : 1] ?? '',
            email_address: cells[emailCol >= 0 ? emailCol : 2] ?? '',
            lineNumber: hasHeader ? idx + 2 : idx + 1,
          };
        });
        const parsed = parseBulkRows(rawRecords, existingEmails);
        setStagedRows(parsed);
        setStagedFilter('all');
        onToast('success', `Imported ${parsed.length} rows from ${file.name}.`);
      } else {
        onToast('error', 'Please upload a .csv, .xlsx, or .xls file.');
      }
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to parse uploaded file.');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const updateStagedRow = (tempId: string, patch: Partial<Pick<ParsedBulkRow, 'company_name' | 'company_sector' | 'email_address'>>) => {
    setStagedRows((prev) =>
      revalidateBulkRows(
        prev.map((row) => (row.tempId === tempId ? { ...row, ...patch } : row)),
        existingEmails
      )
    );
  };

  const removeStagedRow = (tempId: string) => {
    setStagedRows((prev) =>
      revalidateBulkRows(
        prev.filter((row) => row.tempId !== tempId),
        existingEmails
      )
    );
  };

  const handleSaveImported = async (mode: 'all' | 'valid') => {
    const records = mode === 'valid' ? stagedRows.filter((r) => r.validation_status === 'Valid') : stagedRows;
    if (records.length === 0) {
      onToast('error', mode === 'valid' ? 'No valid records to import.' : 'No staged records to import.');
      return;
    }
    setSavingImport(true);
    try {
      const resp = await apiRequest<{ contacts: BulkEmailContact[] }>('/api/bulk/contacts/import', {
        method: 'POST',
        body: JSON.stringify({
          records: records.map((r) => ({
            company_name: r.company_name,
            company_sector: r.company_sector,
            email_address: r.email_address,
            validation_status: r.validation_status,
          })),
        }),
      });
      await loadBulkData();
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const c of resp.contacts) {
          if (c.validation_status === 'Valid') next.add(c.contact_id);
        }
        return next;
      });
      if (mode === 'all') {
        setStagedRows([]);
        setPasteText('');
      } else {
        // Retain non-valid rows so nothing is silently discarded
        setStagedRows((prev) =>
          revalidateBulkRows(
            prev.filter((r) => r.validation_status !== 'Valid'),
            [...existingEmails, ...records.map((r) => r.email_address.toLowerCase())]
          )
        );
      }
      onToast('success', `Saved ${resp.contacts.length} contact${resp.contacts.length === 1 ? '' : 's'} to Google Sheets.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to save imported contacts.');
    } finally {
      setSavingImport(false);
    }
  };

  // ---------- Saved contact actions ----------

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const allVisibleSelected =
    filteredContacts.length > 0 && filteredContacts.every((c) => selectedIds.has(c.contact_id));

  const toggleSelectAllVisible = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        for (const c of filteredContacts) next.delete(c.contact_id);
      } else {
        for (const c of filteredContacts) next.add(c.contact_id);
      }
      return next;
    });
  };

  const openEditContact = (contact: BulkEmailContact) => {
    setEditingContact(contact);
    setEditDraft({
      company_name: contact.company_name,
      company_sector: contact.company_sector,
      email_address: contact.email_address,
      contact_status: contact.contact_status,
    });
  };

  const handleSaveEditContact = async () => {
    if (!editingContact) return;
    setSavingEdit(true);
    try {
      await apiRequest(`/api/bulk/contacts/${encodeURIComponent(editingContact.contact_id)}`, {
        method: 'PATCH',
        body: JSON.stringify(editDraft),
      });
      await loadBulkData();
      setEditingContact(null);
      onToast('success', 'Contact updated in Google Sheets.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to update contact.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleToggleDnc = async (contact: BulkEmailContact) => {
    const isSuppressed = contact.contact_status === 'Unsubscribed' || contact.contact_status === 'Do Not Contact';
    const nextStatus: BulkContactStatus = isSuppressed ? 'Pending' : 'Do Not Contact';
    try {
      await apiRequest(`/api/bulk/contacts/${encodeURIComponent(contact.contact_id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ contact_status: nextStatus }),
      });
      await loadBulkData();
      onToast('success', `${contact.company_name} marked as ${nextStatus}.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to update opt-out status.');
    }
  };

  const handleDeleteContact = async () => {
    if (!deletingContact) return;
    setDeletingBusy(true);
    try {
      await apiRequest(`/api/bulk/contacts/${encodeURIComponent(deletingContact.contact_id)}`, {
        method: 'DELETE',
      });
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.delete(deletingContact.contact_id);
        return next;
      });
      setDeletingContact(null);
      await loadBulkData();
      onToast('success', 'Contact deleted.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to delete contact.');
    } finally {
      setDeletingBusy(false);
    }
  };

  // ---------- Composer template & placeholder handlers ----------

  const handleLoadExistingTemplate = (templateId: string) => {
    setSelectedTemplateId(templateId);
    if (!templateId) {
      setLoadedTemplateName(null);
      setEmailSubject('Exploring Opportunities at {{company_name}}');
      setEmailBody(DEFAULT_HTML_BODY);
      setIncludeSignature(Boolean(profile.email_signature?.trim()));
      onToast('success', 'Reset to default bulk outreach message.');
      return;
    }
    const tpl = templates.find((t) => t.id === templateId);
    if (!tpl) return;
    setEmailSubject(tpl.subject_template || 'Exploring Opportunities at {{company_name}}');
    setEmailBody(tpl.html_body || DEFAULT_HTML_BODY);
    setLoadedTemplateName(tpl.name);
    // Avoid duplicating signatures when loading full standalone HTML email templates
    if (/<\/body\s*>/i.test(tpl.html_body || '')) {
      setIncludeSignature(false);
    }
    onToast('success', `Loaded "${tpl.name}" template. Placeholders personalize automatically per company.`);
  };

  const insertPlaceholder = (token: string) => {
    if (focusedField === 'subject') {
      const el = subjectInputRef.current;
      if (el && typeof el.selectionStart === 'number' && typeof el.selectionEnd === 'number') {
        const start = el.selectionStart;
        const end = el.selectionEnd;
        const next = `${emailSubject.slice(0, start)}${token}${emailSubject.slice(end)}`;
        setEmailSubject(next);
        requestAnimationFrame(() => {
          el.focus();
          const pos = start + token.length;
          el.setSelectionRange(pos, pos);
        });
      } else {
        setEmailSubject((prev) => `${prev}${prev.endsWith(' ') || !prev ? '' : ' '}${token}`);
      }
      return;
    }

    const el = bodyTextareaRef.current;
    if (el && typeof el.selectionStart === 'number' && typeof el.selectionEnd === 'number') {
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const next = `${emailBody.slice(0, start)}${token}${emailBody.slice(end)}`;
      setEmailBody(next);
      requestAnimationFrame(() => {
        el.focus();
        const pos = start + token.length;
        el.setSelectionRange(pos, pos);
      });
    } else {
      setEmailBody((prev) => `${prev}${token}`);
    }
  };

  const handleFormatHtml = () => {
    const voidTags = new Set([
      'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr',
    ]);
    const tokens = emailBody
      .replace(/>\s+</g, '><')
      .split(/(<[^>]+>)/g)
      .map((t) => t.trim())
      .filter(Boolean);

    let indent = 0;
    const formatted: string[] = [];
    for (const tok of tokens) {
      if (tok.startsWith('</')) {
        indent = Math.max(0, indent - 1);
        formatted.push(`${'  '.repeat(indent)}${tok}`);
      } else if (tok.startsWith('<')) {
        const tagMatch = tok.match(/^<([a-zA-Z0-9-]+)/);
        const tag = tagMatch?.[1]?.toLowerCase() ?? '';
        const isSelfClosing =
          tok.endsWith('/>') ||
          tok.startsWith('<!') ||
          tok.startsWith('<?') ||
          voidTags.has(tag);
        formatted.push(`${'  '.repeat(indent)}${tok}`);
        if (!isSelfClosing && tag) indent += 1;
      } else {
        formatted.push(`${'  '.repeat(indent)}${tok}`);
      }
    }
    setEmailBody(formatted.join('\n'));
    onToast('success', 'HTML formatting tidied cleanly.');
  };

  const handleCopyHtml = async () => {
    try {
      await navigator.clipboard.writeText(emailBody);
      setCopiedHtml(true);
      window.setTimeout(() => setCopiedHtml(false), 1800);
    } catch {
      onToast('error', 'Unable to copy HTML to clipboard.');
    }
  };

  const bodyStats = useMemo(() => {
    const lines = emailBody ? emailBody.split(/\r?\n/).length : 0;
    const chars = emailBody.length;
    const foundTokens = Array.from(
      new Set((emailBody.match(/\{\{\s*[a-zA-Z0-9_]+\s*\}\}/g) ?? []).map((t) => t.replace(/\s+/g, '')))
    );
    return { lines, chars, foundTokens };
  }, [emailBody]);

  // ---------- Save Drafts & Send Emails ----------

  const handleSaveDrafts = async (overrideIds?: string[]) => {
    const ids = overrideIds ?? Array.from(selectedIds);
    if (ids.length === 0) {
      onToast('error', 'Select at least one company contact first.');
      return;
    }
    if (!campaignName.trim() || !emailSubject.trim() || !emailBody.trim()) {
      onToast('error', 'Campaign name, subject, and email body are required.');
      return;
    }
    setDraftingBusy(true);
    try {
      const resp = await apiRequest<{
        campaign: BulkEmailCampaign;
        results: BatchResultItem[];
      }>('/api/bulk/drafts', {
        method: 'POST',
        includeGmailToken: true,
        body: JSON.stringify({
          campaign_id: activeCampaignId,
          campaign_name: campaignName.trim(),
          subject: emailSubject.trim(),
          html_body: emailBody,
          include_signature: includeSignature,
          signature,
          include_opt_out: includeOptOut,
          resume_id: selectedResumeId || null,
          job_role: targetJobRole.trim() || undefined,
          contact_ids: ids,
        }),
      });
      setActiveCampaignId(resp.campaign.campaign_id);
      setBatchResults({ action: 'Draft', campaignId: resp.campaign.campaign_id, items: resp.results });
      await loadBulkData();
      const drafted = resp.results.filter((r) => r.status === 'Drafted').length;
      const failed = resp.results.filter((r) => r.status === 'Failed').length;
      onToast(
        failed > 0 && drafted === 0 ? 'error' : 'success',
        `Created/updated ${drafted} Gmail draft${drafted === 1 ? '' : 's'}${failed > 0 ? ` (${failed} failed)` : ''}. No emails were sent.`
      );
    } catch (err) {
      if (err instanceof ApiError && err.code === 'GOOGLE_PERMISSION_REQUIRED') {
        setPermissionNeeded(true);
      }
      onToast('error', err instanceof Error ? err.message : 'Failed to create Gmail drafts.');
    } finally {
      setDraftingBusy(false);
    }
  };

  const handleConfirmSend = async (overrideIds?: string[]) => {
    const ids = overrideIds ?? Array.from(selectedIds);
    if (ids.length === 0) return;
    setSendingBusy(true);
    try {
      const resp = await apiRequest<{
        campaign: BulkEmailCampaign;
        results: BatchResultItem[];
      }>('/api/bulk/send', {
        method: 'POST',
        includeGmailToken: true,
        body: JSON.stringify({
          campaign_id: activeCampaignId,
          campaign_name: campaignName.trim(),
          subject: emailSubject.trim(),
          html_body: emailBody,
          include_signature: includeSignature,
          signature,
          include_opt_out: includeOptOut,
          resume_id: selectedResumeId || null,
          job_role: targetJobRole.trim() || undefined,
          contact_ids: ids,
          confirmed: true,
        }),
      });
      setActiveCampaignId(resp.campaign.campaign_id);
      setBatchResults({ action: 'Send', campaignId: resp.campaign.campaign_id, items: resp.results });
      setConfirmSendOpen(false);
      setConfirmChecked(false);
      await loadBulkData();
      const sent = resp.results.filter((r) => r.status === 'Sent').length;
      const failed = resp.results.filter((r) => r.status === 'Failed').length;
      const skipped = resp.results.filter((r) => r.status === 'Skipped').length;
      onToast(
        failed > 0 && sent === 0 ? 'error' : 'success',
        `Submitted ${sent} individual email${sent === 1 ? '' : 's'} to Gmail${failed > 0 ? `, ${failed} failed` : ''}${skipped > 0 ? `, ${skipped} skipped` : ''}.`
      );
    } catch (err) {
      if (err instanceof ApiError && err.code === 'GOOGLE_PERMISSION_REQUIRED') {
        setPermissionNeeded(true);
      }
      onToast('error', err instanceof Error ? err.message : 'Bulk send failed.');
    } finally {
      setSendingBusy(false);
    }
  };

  const retryFailedFromBatch = () => {
    if (!batchResults) return;
    const failedIds = batchResults.items.filter((i) => i.status === 'Failed').map((i) => i.contact_id);
    if (failedIds.length === 0) return;
    setSelectedIds(new Set(failedIds));
    if (batchResults.action === 'Draft') {
      handleSaveDrafts(failedIds);
    } else {
      setConfirmChecked(false);
      setConfirmSendOpen(true);
    }
  };

  const loadCampaignIntoComposer = (campaign: BulkEmailCampaign, onlyFailed = false) => {
    setActiveCampaignId(campaign.campaign_id);
    setCampaignName(campaign.campaign_name);
    setEmailSubject(campaign.email_subject);
    setEmailBody(campaign.email_body);

    const logsForCampaign = data.logs.filter((l) => l.campaign_id === campaign.campaign_id && l.contact_id);
    const contactStatusByCamp = new Map<string, { sent: boolean; failed: boolean }>();
    for (const l of logsForCampaign) {
      const cid = l.contact_id!;
      const cur = contactStatusByCamp.get(cid) ?? { sent: false, failed: false };
      if (l.action_type === 'Send' && l.send_status === 'Success') cur.sent = true;
      if (l.send_status === 'Failed') cur.failed = true;
      contactStatusByCamp.set(cid, cur);
    }
    const targetIds = new Set<string>();
    for (const [cid, st] of contactStatusByCamp.entries()) {
      if (onlyFailed) {
        if (st.failed && !st.sent) targetIds.add(cid);
      } else {
        targetIds.add(cid);
      }
    }
    if (targetIds.size > 0) setSelectedIds(targetIds);
    setInspectCampaign(null);
    setStep(onlyFailed ? 'review' : 'compose');
  };

  const contactHistoryLogs = useMemo(() => {
    if (!historyContact) return [];
    return data.logs.filter(
      (l) =>
        l.contact_id === historyContact.contact_id ||
        (historyContact.email_address &&
          l.recipient_email.toLowerCase() === historyContact.email_address.toLowerCase())
    );
  }, [data.logs, historyContact]);

  const campaignLogs = useMemo(() => {
    if (!inspectCampaign) return [];
    return data.logs.filter((l) => l.campaign_id === inspectCampaign.campaign_id);
  }, [data.logs, inspectCampaign]);

  const failedInInspectCampaign = useMemo(() => {
    if (!inspectCampaign) return 0;
    const map = new Map<string, { sent: boolean; failed: boolean }>();
    for (const l of campaignLogs) {
      if (!l.contact_id) continue;
      const st = map.get(l.contact_id) ?? { sent: false, failed: false };
      if (l.action_type === 'Send' && l.send_status === 'Success') st.sent = true;
      if (l.send_status === 'Failed') st.failed = true;
      map.set(l.contact_id, st);
    }
    let count = 0;
    for (const st of map.values()) {
      if (st.failed && !st.sent) count += 1;
    }
    return count;
  }, [inspectCampaign, campaignLogs]);

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 font-display tracking-tight">
            Bulk Email Outreach
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Import company contacts, personalize outreach, create individual Gmail drafts, or send safely with Google Sheets tracking.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={loadBulkData}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveCampaignId(null);
              setCampaignName(`Outreach Campaign ${new Date().toISOString().slice(0, 10)}`);
              setBatchResults(null);
              setStep('compose');
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-indigo-900 rounded-lg hover:bg-indigo-800 whitespace-nowrap"
          >
            <Mail className="w-3.5 h-3.5" />
            New Campaign
          </button>
        </div>
      </div>

      {/* Gmail permission banner if needed */}
      {(permissionNeeded || !gmailTokenReady) && (
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 px-4 py-3 bg-amber-50 border border-amber-200 rounded-xl">
          <div className="flex items-start gap-2.5 text-xs text-amber-900">
            <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
            <div>
              <p className="font-semibold">Gmail Draft &amp; Send permission required</p>
              <p className="text-amber-800 mt-0.5">
                Reconnect your Google account once to authorize creating Gmail drafts and sending individual outreach emails.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onRequireGmailReconnect}
            className="px-3.5 py-2 text-xs font-medium text-white bg-amber-700 rounded-lg hover:bg-amber-800 whitespace-nowrap shrink-0"
          >
            Reconnect Google
          </button>
        </div>
      )}

      {/* Campaign Dashboard KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
        {[
          { label: 'Total Imported', value: kpis.totalImported, tone: 'text-slate-900' },
          { label: 'Valid Contacts', value: kpis.validContacts, tone: 'text-emerald-700' },
          { label: 'Invalid / Issues', value: kpis.invalidContacts, tone: 'text-amber-700' },
          { label: 'Drafts Created', value: kpis.draftsCreated, tone: 'text-indigo-800' },
          { label: 'Submitted', value: kpis.sentContacts, tone: 'text-emerald-700' },
          { label: 'Failed', value: kpis.failedContacts, tone: 'text-red-700' },
          { label: 'Pending', value: kpis.pendingContacts, tone: 'text-slate-700' },
          { label: 'Completion', value: `${kpis.completionPct}%`, tone: 'text-indigo-900' },
        ].map((card) => (
          <div key={card.label} className="bg-white border border-slate-200 rounded-xl px-3.5 py-3">
            <p className="text-[11px] font-medium text-slate-500 truncate">{card.label}</p>
            <p className={`text-lg font-bold mt-1 tabular-nums ${card.tone}`}>{card.value}</p>
          </div>
        ))}
      </div>

      {/* 3-Step Navigation + History */}
      <div className="bg-white border border-slate-200 rounded-xl p-1.5 flex flex-wrap gap-1.5">
        {[
          { id: 'import' as OutreachStep, label: 'STEP 1 — IMPORT CONTACTS', badge: data.contacts.length },
          { id: 'compose' as OutreachStep, label: 'STEP 2 — COMPOSE EMAIL', badge: selectedIds.size },
          { id: 'review' as OutreachStep, label: 'STEP 3 — REVIEW AND SEND', badge: reviewBreakdown.eligible.length },
          { id: 'history' as OutreachStep, label: 'CAMPAIGN HISTORY', badge: data.campaigns.length },
        ].map((tab) => {
          const active = step === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStep(tab.id)}
              className={`flex-1 min-w-[180px] flex items-center justify-center gap-2 px-3 py-2.5 rounded-lg text-xs font-semibold tracking-wide transition-colors ${
                active
                  ? 'bg-indigo-900 text-white shadow-sm'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              {tab.id === 'history' && <History className="w-3.5 h-3.5 shrink-0" />}
              <span className="truncate">{tab.label}</span>
              <span
                className={`px-1.5 py-0.5 rounded text-[10px] tabular-nums ${
                  active ? 'bg-white/20 text-white' : 'bg-slate-200/70 text-slate-700'
                }`}
              >
                {tab.badge}
              </span>
            </button>
          );
        })}
      </div>

      {loadError && !loading && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-4 flex items-center justify-between gap-3 text-xs text-red-800">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{loadError}</span>
          </div>
          <button
            type="button"
            onClick={loadBulkData}
            className="px-3 py-1.5 bg-white border border-red-300 rounded-lg font-medium hover:bg-red-50"
          >
            Retry
          </button>
        </div>
      )}

      {/* ==================== STEP 1: IMPORT CONTACTS ==================== */}
      {step === 'import' && (
        <div className="space-y-6">
          {/* Paste & File Import Card */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900">Import Company Contacts</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Paste comma-separated, tab-separated (from Excel), or semicolon-separated records — one company per line: <span className="font-medium text-slate-700">Company Name, Sector, Email</span>.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".csv,.xlsx,.xls,.txt"
                  className="hidden"
                  onChange={(e) => handleFileImport(e.target.files?.[0])}
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
                  Import CSV / Excel
                </button>
              </div>
            </div>

            <textarea
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              rows={6}
              placeholder={`Evolv Clothing Company, Garment Manufacturer, careers@evolvclothing.com\nABC Textiles, Textile Manufacturing, hr@abctextiles.com\nXYZ Fashion, Fashion Retail, jobs@xyzfashion.com`}
              className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-xs font-mono leading-relaxed text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-700/20 focus:border-indigo-700"
            />

            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-[11px] text-slate-500">
                Invalid, incomplete, and duplicate rows are flagged clearly and never silently discarded.
              </p>
              <div className="flex items-center gap-2">
                {pasteText && (
                  <button
                    type="button"
                    onClick={() => setPasteText('')}
                    className="px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-lg"
                  >
                    Clear Text
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleParsePaste}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-indigo-900 rounded-lg hover:bg-indigo-800"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Parse &amp; Validate
                </button>
              </div>
            </div>
          </div>

          {/* Staged Preview Table */}
          {stagedRows.length > 0 && (
            <div className="bg-white border border-indigo-200 rounded-xl overflow-hidden">
              <div className="px-5 py-4 bg-indigo-50/50 border-b border-indigo-100 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-slate-900 mr-1">Import Preview</span>
                  <span className="text-xs px-2 py-0.5 rounded-full bg-white border border-slate-200 text-slate-700 tabular-nums">
                    Total: {stagedCounts.total}
                  </span>
                  <span className="text-xs px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 tabular-nums">
                    Valid: {stagedCounts.Valid}
                  </span>
                  <span className="text-xs px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 tabular-nums">
                    Duplicate: {stagedCounts.Duplicate}
                  </span>
                  <span className="text-xs px-2 py-0.5 rounded-full bg-orange-50 border border-orange-200 text-orange-800 tabular-nums">
                    Incomplete: {stagedCounts.Incomplete}
                  </span>
                  <span className="text-xs px-2 py-0.5 rounded-full bg-red-50 border border-red-200 text-red-800 tabular-nums">
                    Invalid: {stagedCounts.Invalid}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={stagedFilter}
                    onChange={(e) => setStagedFilter(e.target.value as 'all' | 'Valid' | 'issues')}
                    className="text-xs border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
                  >
                    <option value="all">Show All ({stagedCounts.total})</option>
                    <option value="Valid">Valid Only ({stagedCounts.Valid})</option>
                    <option value="issues">Issues Only ({stagedCounts.total - stagedCounts.Valid})</option>
                  </select>
                  <button
                    type="button"
                    disabled={savingImport || stagedCounts.Valid === 0}
                    onClick={() => handleSaveImported('valid')}
                    className="px-3 py-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-300 rounded-lg hover:bg-emerald-100 disabled:opacity-50 whitespace-nowrap"
                  >
                    Save Valid Only ({stagedCounts.Valid})
                  </button>
                  <button
                    type="button"
                    disabled={savingImport}
                    onClick={() => handleSaveImported('all')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-indigo-900 rounded-lg hover:bg-indigo-800 disabled:opacity-50 whitespace-nowrap"
                  >
                    {savingImport && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    Save All ({stagedCounts.total})
                  </button>
                  <button
                    type="button"
                    onClick={() => setStagedRows([])}
                    className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
                    title="Clear staged rows"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto max-h-[360px] overflow-y-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 border-b border-slate-200 sticky top-0 text-slate-600">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold">#</th>
                      <th className="px-4 py-2.5 font-semibold">Company Name</th>
                      <th className="px-4 py-2.5 font-semibold">Company Sector</th>
                      <th className="px-4 py-2.5 font-semibold">Email Address</th>
                      <th className="px-4 py-2.5 font-semibold">Validation</th>
                      <th className="px-4 py-2.5 font-semibold text-right">Remove</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {visibleStagedRows.map((row) => (
                      <tr key={row.tempId} className={row.validation_status === 'Valid' ? 'bg-white' : 'bg-amber-50/30'}>
                        <td className="px-4 py-2 text-slate-400 tabular-nums">{row.lineNumber}</td>
                        <td className="px-4 py-2">
                          <input
                            type="text"
                            value={row.company_name}
                            onChange={(e) => updateStagedRow(row.tempId, { company_name: e.target.value })}
                            placeholder="Company name"
                            className="w-full min-w-[160px] px-2 py-1 border border-slate-200 rounded bg-white text-xs"
                          />
                        </td>
                        <td className="px-4 py-2">
                          <input
                            type="text"
                            value={row.company_sector}
                            onChange={(e) => updateStagedRow(row.tempId, { company_sector: e.target.value })}
                            placeholder="Sector"
                            className="w-full min-w-[140px] px-2 py-1 border border-slate-200 rounded bg-white text-xs"
                          />
                        </td>
                        <td className="px-4 py-2">
                          <input
                            type="text"
                            value={row.email_address}
                            onChange={(e) => updateStagedRow(row.tempId, { email_address: e.target.value })}
                            placeholder="email@company.com"
                            className="w-full min-w-[190px] px-2 py-1 border border-slate-200 rounded bg-white text-xs font-mono"
                          />
                        </td>
                        <td className="px-4 py-2">
                          <span className={`inline-flex px-2 py-0.5 rounded-full border text-[11px] font-medium ${VALIDATION_STYLES[row.validation_status]}`}>
                            {row.validation_status}
                          </span>
                          <p className="text-[10px] text-slate-500 mt-0.5">{row.validation_reason}</p>
                        </td>
                        <td className="px-4 py-2 text-right">
                          <button
                            type="button"
                            onClick={() => removeStagedRow(row.tempId)}
                            className="p-1 text-slate-400 hover:text-red-600 rounded"
                            aria-label="Remove staged row"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Saved Company Contacts Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Saved Company Contacts ({data.contacts.length})
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Select companies to include in your outreach campaign. Unsubscribed &amp; Do Not Contact rows are automatically excluded.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search company, sector, email..."
                    className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-slate-50 focus:bg-white w-52"
                  />
                </div>
                <select
                  value={sectorFilter}
                  onChange={(e) => setSectorFilter(e.target.value)}
                  className="text-xs border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white max-w-[160px]"
                >
                  {sectors.map((sec) => (
                    <option key={sec} value={sec}>
                      {sec === 'All' ? 'All Sectors' : sec}
                    </option>
                  ))}
                </select>
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="text-xs border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
                >
                  <option value="All">All Statuses</option>
                  <optgroup label="Campaign Status">
                    <option value="Pending">Pending</option>
                    <option value="Drafted">Drafted</option>
                    <option value="Sent">Sent</option>
                    <option value="Failed">Failed</option>
                    <option value="Unsubscribed">Unsubscribed</option>
                    <option value="Do Not Contact">Do Not Contact</option>
                  </optgroup>
                  <optgroup label="Validation">
                    <option value="Valid">Valid</option>
                    <option value="Duplicate">Duplicate</option>
                    <option value="Incomplete">Incomplete</option>
                    <option value="Invalid">Invalid</option>
                  </optgroup>
                </select>
                {selectedIds.size > 0 && (
                  <button
                    type="button"
                    onClick={() => setStep('compose')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-indigo-900 rounded-lg hover:bg-indigo-800 whitespace-nowrap"
                  >
                    Compose for {selectedIds.size} Selected
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {loading ? (
              <div className="p-10 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin text-indigo-800" />
                Loading contacts from Google Sheets...
              </div>
            ) : filteredContacts.length === 0 ? (
              <div className="p-10 text-center space-y-2">
                <FileText className="w-8 h-8 text-slate-300 mx-auto" />
                <p className="text-sm font-medium text-slate-700">No contacts match your view</p>
                <p className="text-xs text-slate-500">
                  Paste company records above or upload a CSV/Excel file to populate your Google Sheets contact list.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="px-4 py-3 w-10">
                        <input
                          type="checkbox"
                          checked={allVisibleSelected}
                          onChange={toggleSelectAllVisible}
                          aria-label="Select all visible contacts"
                          className="rounded border-slate-300 text-indigo-900"
                        />
                      </th>
                      <th className="px-4 py-3 font-semibold">Company Name</th>
                      <th className="px-4 py-3 font-semibold">Company Sector</th>
                      <th className="px-4 py-3 font-semibold">Email Address</th>
                      <th className="px-4 py-3 font-semibold">Validation Status</th>
                      <th className="px-4 py-3 font-semibold">Campaign Status</th>
                      <th className="px-4 py-3 font-semibold">Last Contacted</th>
                      <th className="px-4 py-3 font-semibold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredContacts.map((contact) => {
                      const isChecked = selectedIds.has(contact.contact_id);
                      const isSuppressed =
                        contact.contact_status === 'Unsubscribed' ||
                        contact.contact_status === 'Do Not Contact';
                      return (
                        <tr key={contact.contact_id} className={isChecked ? 'bg-indigo-50/35' : 'bg-white hover:bg-slate-50'}>
                          <td className="px-4 py-3">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => toggleSelect(contact.contact_id)}
                              aria-label={`Select ${contact.company_name}`}
                              className="rounded border-slate-300 text-indigo-900"
                            />
                          </td>
                          <td className="px-4 py-3 font-medium text-slate-900 whitespace-nowrap">
                            {contact.company_name || <span className="text-slate-400 italic">(missing)</span>}
                          </td>
                          <td className="px-4 py-3 text-slate-600 whitespace-nowrap">
                            {contact.company_sector || <span className="text-slate-400 italic">—</span>}
                          </td>
                          <td className="px-4 py-3 font-mono text-slate-700 whitespace-nowrap">
                            {contact.email_address || <span className="text-slate-400 italic">(missing)</span>}
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            <span className={`inline-flex px-2 py-0.5 rounded-full border text-[11px] font-medium ${VALIDATION_STYLES[contact.validation_status]}`}>
                              {contact.validation_status}
                            </span>
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            <span className={`inline-flex px-2 py-0.5 rounded-full border text-[11px] font-medium ${STATUS_STYLES[contact.contact_status]}`}>
                              {contact.contact_status}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-slate-500 tabular-nums whitespace-nowrap">
                            {formatDate(contact.last_contacted)}
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap text-right">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => openEditContact(contact)}
                                title="Edit contact"
                                className="p-1.5 text-slate-500 hover:text-indigo-900 hover:bg-indigo-50 rounded-lg"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setHistoryContact(contact)}
                                title="View activity history"
                                className="p-1.5 text-slate-500 hover:text-indigo-900 hover:bg-indigo-50 rounded-lg"
                              >
                                <History className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleToggleDnc(contact)}
                                title={isSuppressed ? 'Restore contact' : 'Mark Do Not Contact'}
                                className={`p-1.5 rounded-lg ${isSuppressed ? 'text-rose-700 bg-rose-50 hover:bg-rose-100' : 'text-slate-500 hover:text-amber-800 hover:bg-amber-50'}`}
                              >
                                <Ban className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeletingContact(contact)}
                                title="Delete contact"
                                className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-lg"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== STEP 2: COMPOSE EMAIL ==================== */}
      {step === 'compose' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Editor Column */}
          <div className="xl:col-span-7 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-slate-900">Compose Personalized Email</h2>
              <span className="text-xs font-medium text-indigo-800 bg-indigo-50 border border-indigo-200 px-2.5 py-0.5 rounded-full">
                {selectedIds.size} selected
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Campaign Name</label>
                <input
                  type="text"
                  value={campaignName}
                  onChange={(e) => setCampaignName(e.target.value)}
                  placeholder="e.g. Q1 Garment Sector Outreach"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-700/20 focus:border-indigo-700"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Sender Gmail Account</label>
                <input
                  type="text"
                  readOnly
                  value={senderEmail || 'Not connected'}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-slate-50 text-slate-600 font-mono"
                />
              </div>
            </div>

            {/* Existing HRPilot HTML Email Template Selector */}
            {templates.length > 0 && (
              <div className="bg-indigo-50/60 border border-indigo-200 rounded-lg p-3.5 space-y-2.5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-indigo-950">
                    <LayoutTemplate className="w-4 h-4 text-indigo-800 shrink-0" />
                    <span>Use Existing HTML Email Template</span>
                  </div>
                  {loadedTemplateName && (
                    <span className="text-[11px] font-medium text-indigo-800 truncate">
                      Loaded: {loadedTemplateName}
                    </span>
                  )}
                </div>
                <div className="flex flex-col sm:flex-row gap-2">
                  <select
                    value={selectedTemplateId}
                    onChange={(e) => handleLoadExistingTemplate(e.target.value)}
                    aria-label="Choose existing HTML email template"
                    className="flex-1 min-w-0 px-3 py-2 text-xs border border-indigo-200 rounded-lg bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-700/20 focus:border-indigo-700"
                  >
                    <option value="">Default Bulk Outreach Message</option>
                    {templates.map((tpl) => (
                      <option key={tpl.id} value={tpl.id}>
                        {tpl.name} ({tpl.category}){tpl.is_default ? ' — Default' : ''}
                      </option>
                    ))}
                  </select>
                  {selectedTemplateId && (
                    <button
                      type="button"
                      onClick={() => handleLoadExistingTemplate('')}
                      className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0"
                    >
                      Reset to Default
                    </button>
                  )}
                </div>
                {usesJobRoleToken && (
                  <div className="pt-1">
                    <label className="block text-[11px] font-medium text-indigo-950 mb-1">
                      Target Role for <span className="font-mono">{'{{JOB_ROLE}}'}</span> (defaults to each company’s sector if blank)
                    </label>
                    <input
                      type="text"
                      value={targetJobRole}
                      onChange={(e) => setTargetJobRole(e.target.value)}
                      placeholder="e.g. HR Executive"
                      className="w-full px-3 py-1.5 text-xs border border-indigo-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-indigo-700/20 focus:border-indigo-700"
                    />
                  </div>
                )}
              </div>
            )}

            {/* Placeholder Chips */}
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1.5">
              <p className="text-[11px] font-medium text-slate-600">
                Click a placeholder to insert into the active field ({focusedField === 'subject' ? 'Subject' : 'Email Body'}). Existing template tokens like <span className="font-mono">{'{{COMPANY_NAME}}'}</span>, <span className="font-mono">{'{{CANDIDATE_NAME}}'}</span>, <span className="font-mono">{'{{PHONE}}'}</span>, <span className="font-mono">{'{{EMAIL}}'}</span>, and <span className="font-mono">{'{{JOB_ROLE}}'}</span> also personalize automatically.
              </p>
              <div className="flex flex-wrap gap-1.5">
                {BULK_PLACEHOLDER_TOKENS.map((token) => (
                  <button
                    key={token}
                    type="button"
                    onClick={() => insertPlaceholder(token)}
                    className="px-2 py-1 text-[11px] font-mono bg-white border border-slate-300 text-indigo-900 rounded hover:bg-indigo-50 hover:border-indigo-300"
                  >
                    {token}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Email Subject</label>
              <input
                ref={subjectInputRef}
                type="text"
                value={emailSubject}
                onFocus={() => setFocusedField('subject')}
                onChange={(e) => setEmailSubject(e.target.value)}
                placeholder="Exploring Opportunities at {{company_name}}"
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-700/20 focus:border-indigo-700"
              />
            </div>

            <div className="rounded-xl border border-slate-700 bg-slate-900 overflow-hidden shadow-sm">
              {/* Editor Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 bg-slate-800/90 border-b border-slate-700">
                <div className="flex items-center gap-2 min-w-0">
                  <Code2 className="w-4 h-4 text-indigo-300 shrink-0" />
                  <span className="text-xs font-semibold text-slate-100 whitespace-nowrap">
                    Email Body
                  </span>
                  <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-200 border border-indigo-400/30 whitespace-nowrap">
                    HTML
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setBodyPreviewOpen((v) => !v)}
                    title={bodyPreviewOpen ? 'Switch back to HTML code' : 'Preview rendered email'}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors ${
                      bodyPreviewOpen
                        ? 'bg-indigo-600 text-white hover:bg-indigo-500'
                        : 'bg-indigo-500/20 text-indigo-100 border border-indigo-400/40 hover:bg-indigo-500/30'
                    }`}
                  >
                    {bodyPreviewOpen ? <Code2 className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                    <span>{bodyPreviewOpen ? 'Code' : 'Preview'}</span>
                  </button>
                  {!bodyPreviewOpen && (
                    <>
                      <button
                        type="button"
                        onClick={handleFormatHtml}
                        title="Format HTML indentation"
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-200 bg-slate-700/70 hover:bg-slate-600 rounded-md transition-colors"
                      >
                        <AlignLeft className="w-3 h-3" />
                        <span className="hidden sm:inline">Format</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditorWrap((w) => !w)}
                        title={editorWrap ? 'Disable word wrap' : 'Enable word wrap'}
                        className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md transition-colors ${
                          editorWrap
                            ? 'bg-indigo-600/40 text-indigo-100 border border-indigo-400/40'
                            : 'text-slate-200 bg-slate-700/70 hover:bg-slate-600'
                        }`}
                      >
                        <WrapText className="w-3 h-3" />
                        <span className="hidden sm:inline">Wrap</span>
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={handleCopyHtml}
                    title="Copy HTML"
                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-200 bg-slate-700/70 hover:bg-slate-600 rounded-md transition-colors"
                  >
                    {copiedHtml ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                    <span className="hidden sm:inline">{copiedHtml ? 'Copied' : 'Copy'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditorExpanded(true)}
                    title="Expand HTML editor"
                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-200 bg-slate-700/70 hover:bg-slate-600 rounded-md transition-colors"
                  >
                    <Maximize2 className="w-3 h-3" />
                    <span className="hidden sm:inline">Expand</span>
                  </button>
                </div>
              </div>

              {/* Code Editor Input / Inline Preview */}
              {bodyPreviewOpen ? (
                <div className="bg-slate-100 p-3 min-h-[380px] max-h-[620px] overflow-auto">
                  <HtmlPreviewFrame
                    html={buildPreviewHtml(previewContact)}
                    mode={previewMode}
                    title="Inline HTML Email Preview"
                    iframeClassName="min-h-[420px]"
                  />
                </div>
              ) : (
                <textarea
                  ref={bodyTextareaRef}
                  value={emailBody}
                  onFocus={() => setFocusedField('body')}
                  onChange={(e) => setEmailBody(e.target.value)}
                  rows={16}
                  spellCheck={false}
                  wrap={editorWrap ? 'soft' : 'off'}
                  placeholder="Write or paste your HTML email template here..."
                  aria-label="HTML email body editor"
                  className={`block w-full min-h-[380px] max-h-[620px] resize-y px-4 py-3.5 text-xs font-mono leading-6 bg-slate-900 text-slate-100 placeholder:text-slate-500 border-0 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-indigo-500/60 ${
                    editorWrap ? 'whitespace-pre-wrap break-words' : 'whitespace-pre overflow-x-auto'
                  }`}
                />
              )}

              {/* Footer Status Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 bg-slate-950/70 border-t border-slate-800 text-[11px] text-slate-400">
                <div className="flex items-center gap-3 tabular-nums">
                  <span>{bodyStats.lines} lines</span>
                  <span>{bodyStats.chars.toLocaleString()} chars</span>
                </div>
                <div className="flex items-center gap-1.5 min-w-0 truncate">
                  {bodyStats.foundTokens.length > 0 ? (
                    <span className="text-emerald-300 truncate">
                      {bodyStats.foundTokens.length} placeholder{bodyStats.foundTokens.length === 1 ? '' : 's'}:{' '}
                      <span className="font-mono text-slate-300">
                        {bodyStats.foundTokens.slice(0, 4).join(', ')}
                        {bodyStats.foundTokens.length > 4 ? ` +${bodyStats.foundTokens.length - 4}` : ''}
                      </span>
                    </span>
                  ) : (
                    <span className="text-slate-500">No dynamic placeholders detected</span>
                  )}
                </div>
              </div>
            </div>

            {/* Attachment & Compliance */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1 flex items-center gap-1.5">
                  <Paperclip className="w-3.5 h-3.5 text-slate-500" />
                  Optional Attachment (Google Drive)
                </label>
                <select
                  value={selectedResumeId}
                  onChange={(e) => setSelectedResumeId(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">No attachment</option>
                  {resumes.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.display_label || r.file_name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col justify-end gap-2">
                <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeSignature}
                    onChange={(e) => setIncludeSignature(e.target.checked)}
                    className="rounded border-slate-300 text-indigo-900"
                  />
                  Append optional signature
                </label>
                <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeOptOut}
                    onChange={(e) => setIncludeOptOut(e.target.checked)}
                    className="rounded border-slate-300 text-indigo-900"
                  />
                  Include opt-out / unsubscribe footer
                </label>
              </div>
            </div>

            {includeSignature && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Optional Signature</label>
                <textarea
                  value={signature}
                  onChange={(e) => setSignature(e.target.value)}
                  rows={3}
                  placeholder={`Warm regards,\n${senderName}\n${profile.phone || ''}`}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setStep('import')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                Back to Contacts
              </button>
              <button
                type="button"
                onClick={() => setStep('review')}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-indigo-900 rounded-lg hover:bg-indigo-800"
              >
                Continue to Review &amp; Send
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Live Preview Column */}
          <div className="xl:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-3 xl:sticky xl:top-20">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">Personalized Preview</h3>
                <p className="text-[11px] text-slate-500 truncate">
                  {previewContact.company_name} · {previewContact.email_address}
                </p>
              </div>
              <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
                <button
                  type="button"
                  onClick={() => setPreviewMode('desktop')}
                  className={`p-1.5 rounded-md ${previewMode === 'desktop' ? 'bg-white text-indigo-900 shadow-sm' : 'text-slate-500'}`}
                  aria-label="Desktop preview"
                >
                  <Monitor className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewMode('mobile')}
                  className={`p-1.5 rounded-md ${previewMode === 'mobile' ? 'bg-white text-indigo-900 shadow-sm' : 'text-slate-500'}`}
                  aria-label="Mobile preview"
                >
                  <Smartphone className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs">
              <p className="text-slate-500">
                <span className="font-semibold text-slate-700">Subject:</span> {previewSubject || '—'}
              </p>
            </div>

            <HtmlPreviewFrame
              html={buildPreviewHtml(previewContact)}
              mode={previewMode}
              title="Bulk Email Preview"
              iframeClassName="min-h-[580px]"
            />
          </div>
        </div>
      )}

      {/* ==================== STEP 3: REVIEW AND SEND ==================== */}
      {step === 'review' && (
        <div className="space-y-6">
          {/* Action & Summary Banner */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-slate-900">
                Review Campaign: {campaignName || 'Untitled Campaign'}
              </h2>
              <p className="text-xs text-slate-600">
                <span className="font-semibold text-emerald-700">{reviewBreakdown.eligible.length} eligible</span>
                {reviewBreakdown.suppressed.length > 0 && (
                  <> · <span className="font-semibold text-rose-700">{reviewBreakdown.suppressed.length} skipped (opt-out / DNC)</span></>
                )}
                {reviewBreakdown.invalid.length > 0 && (
                  <> · <span className="font-semibold text-red-700">{reviewBreakdown.invalid.length} invalid email</span></>
                )}
                {' '}· Each email is sent individually via Gmail API (recipients never see each other).
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => setStep('compose')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                Edit Email
              </button>
              <button
                type="button"
                disabled={draftingBusy || sendingBusy || reviewBreakdown.eligible.length === 0}
                onClick={() => handleSaveDrafts()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-indigo-900 bg-indigo-50 border border-indigo-300 rounded-lg hover:bg-indigo-100 disabled:opacity-50 whitespace-nowrap"
              >
                {draftingBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Mail className="w-3.5 h-3.5" />}
                Save Drafts ({reviewBreakdown.eligible.length})
              </button>
              <button
                type="button"
                disabled={sendingBusy || draftingBusy || reviewBreakdown.eligible.length === 0}
                onClick={() => {
                  setConfirmChecked(false);
                  setConfirmSendOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-indigo-900 rounded-lg hover:bg-indigo-800 disabled:opacity-50 whitespace-nowrap"
              >
                {sendingBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                Send Emails ({reviewBreakdown.eligible.length})
              </button>
            </div>
          </div>

          {selectedContacts.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-3">
              <p className="text-sm font-semibold text-slate-800">No contacts selected yet</p>
              <p className="text-xs text-slate-500">Go back to Step 1 and check the companies you want to include.</p>
              <button
                type="button"
                onClick={() => setStep('import')}
                className="px-4 py-2 text-xs font-medium text-white bg-indigo-900 rounded-lg hover:bg-indigo-800"
              >
                Select Contacts
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
              {/* Recipient List */}
              <div className="xl:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-slate-900">
                    Selected Recipients ({selectedContacts.length})
                  </h3>
                  <span className="text-[11px] text-slate-500">Click a row to preview</span>
                </div>
                <div className="max-h-[460px] overflow-y-auto divide-y divide-slate-100">
                  {selectedContacts.map((c, idx) => {
                    const isSuppressed = c.contact_status === 'Unsubscribed' || c.contact_status === 'Do Not Contact';
                    const isInvalid = c.validation_status === 'Invalid' || !c.email_address.includes('@');
                    return (
                      <button
                        key={c.contact_id}
                        type="button"
                        onClick={() => setPreviewIndex(idx)}
                        className="w-full px-5 py-3 text-left flex items-center justify-between gap-3 hover:bg-slate-50"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-slate-900 truncate">{c.company_name || '(Missing company)'}</p>
                          <p className="text-[11px] text-slate-500 truncate">
                            {c.company_sector || 'No sector'} · <span className="font-mono">{c.email_address || '(missing email)'}</span>
                          </p>
                        </div>
                        <div className="shrink-0">
                          {isSuppressed ? (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-rose-50 text-rose-800 border border-rose-200">
                              Will Skip ({c.contact_status})
                            </span>
                          ) : isInvalid ? (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-red-50 text-red-800 border border-red-200">
                              Invalid Email
                            </span>
                          ) : (
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-medium border ${STATUS_STYLES[c.contact_status]}`}>
                              {c.contact_status}
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Preview Switcher */}
              <div className="xl:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold text-slate-900 truncate">Sample Personalized Email</h3>
                    <p className="text-[11px] text-slate-500 truncate">To: {previewContact.email_address}</p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => setPreviewIndex((i) => Math.max(0, i - 1))}
                      className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-50"
                      aria-label="Previous recipient"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewIndex((i) => Math.min(Math.max(0, selectedContacts.length - 1), i + 1))}
                      className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-50"
                      aria-label="Next recipient"
                    >
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <div className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs">
                  <span className="font-semibold text-slate-700">Subject:</span> {previewSubject}
                </div>
                <HtmlPreviewFrame
                  html={buildPreviewHtml(previewContact)}
                  mode="desktop"
                  title="Review Email Preview"
                  iframeClassName="min-h-[340px]"
                />
              </div>
            </div>
          )}

          {/* Latest Batch Results */}
          {batchResults && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    {batchResults.action === 'Draft' ? 'Gmail Draft Results' : 'Gmail Submission Results'}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    {batchResults.action === 'Send'
                      ? 'Status reflects Gmail API submission acceptance — not guaranteed inbox delivery.'
                      : 'Drafts are saved in your Gmail Drafts folder and recorded in Google Sheets.'}
                  </p>
                </div>
                {batchResults.items.some((i) => i.status === 'Failed') && (
                  <button
                    type="button"
                    onClick={retryFailedFromBatch}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg hover:bg-red-100"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Retry Failed Only ({batchResults.items.filter((i) => i.status === 'Failed').length})
                  </button>
                )}
              </div>
              <div className="overflow-x-auto max-h-[320px] overflow-y-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 sticky top-0">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold">Company</th>
                      <th className="px-4 py-2.5 font-semibold">Email</th>
                      <th className="px-4 py-2.5 font-semibold">Status</th>
                      <th className="px-4 py-2.5 font-semibold">Gmail ID</th>
                      <th className="px-4 py-2.5 font-semibold">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {batchResults.items.map((item) => (
                      <tr key={`${item.contact_id}-${item.status}`}>
                        <td className="px-4 py-2.5 font-medium text-slate-900">{item.company_name}</td>
                        <td className="px-4 py-2.5 font-mono text-slate-600">{item.email_address}</td>
                        <td className="px-4 py-2.5">
                          {item.status === 'Sent' || item.status === 'Drafted' ? (
                            <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              {item.status === 'Sent' ? 'Submitted to Gmail' : 'Draft Saved'}
                            </span>
                          ) : item.status === 'Skipped' ? (
                            <span className="inline-flex items-center gap-1 text-slate-600 font-medium">
                              <Clock className="w-3.5 h-3.5" />
                              Skipped
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-red-700 font-medium">
                              <AlertCircle className="w-3.5 h-3.5" />
                              Failed
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-[11px] text-slate-500">
                          {item.gmail_message_id || item.gmail_draft_id || '—'}
                        </td>
                        <td className="px-4 py-2.5 text-slate-600">{item.message}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ==================== CAMPAIGN HISTORY ==================== */}
      {step === 'history' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200">
            <h2 className="text-base font-semibold text-slate-900">
              Campaign History ({data.campaigns.length})
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Inspect past outreach campaigns, review recipient statuses, or retry only failed submissions.
            </p>
          </div>
          {data.campaigns.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <History className="w-8 h-8 text-slate-300 mx-auto" />
              <p className="text-sm font-medium text-slate-700">No campaigns yet</p>
              <p className="text-xs text-slate-500">Save drafts or send your first bulk campaign to see it recorded here.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Campaign</th>
                    <th className="px-4 py-3 font-semibold">Subject</th>
                    <th className="px-4 py-3 font-semibold">Selected</th>
                    <th className="px-4 py-3 font-semibold">Drafts</th>
                    <th className="px-4 py-3 font-semibold">Submitted</th>
                    <th className="px-4 py-3 font-semibold">Failed</th>
                    <th className="px-4 py-3 font-semibold">Completion</th>
                    <th className="px-4 py-3 font-semibold">Status</th>
                    <th className="px-4 py-3 font-semibold">Updated</th>
                    <th className="px-4 py-3 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.campaigns.map((camp) => {
                    const pct = camp.selected_contacts > 0 ? Math.min(100, Math.round((camp.sent_count / camp.selected_contacts) * 100)) : 0;
                    return (
                      <tr key={camp.campaign_id} className="hover:bg-slate-50">
                        <td className="px-4 py-3 font-semibold text-slate-900 whitespace-nowrap">{camp.campaign_name}</td>
                        <td className="px-4 py-3 text-slate-600 max-w-[220px] truncate">{camp.email_subject}</td>
                        <td className="px-4 py-3 tabular-nums text-slate-700">{camp.selected_contacts}</td>
                        <td className="px-4 py-3 tabular-nums text-indigo-800 font-medium">{camp.draft_count}</td>
                        <td className="px-4 py-3 tabular-nums text-emerald-700 font-medium">{camp.sent_count}</td>
                        <td className="px-4 py-3 tabular-nums text-red-700 font-medium">{camp.failed_count}</td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <div className="flex items-center gap-2">
                            <div className="w-16 h-1.5 bg-slate-200 rounded-full overflow-hidden">
                              <div className="h-full bg-indigo-900" style={{ width: `${pct}%` }} />
                            </div>
                            <span className="tabular-nums text-[11px] text-slate-600">{pct}%</span>
                          </div>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span className={`inline-flex px-2 py-0.5 rounded-full border text-[11px] font-medium ${CAMPAIGN_STATUS_STYLES[camp.campaign_status]}`}>
                            {camp.campaign_status}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-slate-500 tabular-nums whitespace-nowrap">
                          {formatDate(camp.updated_at)}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setInspectCampaign(camp)}
                            className="px-3 py-1.5 text-[11px] font-medium text-indigo-900 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100"
                          >
                            Open Campaign
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ==================== MODALS ==================== */}

      {/* Explicit Send Confirmation Screen */}
      {confirmSendOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-[2px] p-4" role="dialog" aria-modal="true">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden">
            <div className="flex items-start justify-between px-5 py-4 border-b border-slate-200">
              <div>
                <h2 className="text-base font-semibold text-slate-900">Confirm Bulk Email Send</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Each recipient receives an individual email via your connected Gmail account ({senderEmail}).
                </p>
              </div>
              <button
                type="button"
                disabled={sendingBusy}
                onClick={() => setConfirmSendOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              <div className="grid grid-cols-3 gap-3 text-xs">
                <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3">
                  <p className="text-emerald-700 font-medium">Recipients to Send</p>
                  <p className="text-lg font-bold text-emerald-900 tabular-nums">{reviewBreakdown.eligible.length}</p>
                </div>
                <div className="bg-rose-50 border border-rose-200 rounded-lg p-3">
                  <p className="text-rose-700 font-medium">Skipped (Opt-out)</p>
                  <p className="text-lg font-bold text-rose-900 tabular-nums">{reviewBreakdown.suppressed.length}</p>
                </div>
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                  <p className="text-slate-600 font-medium">Invalid Skipped</p>
                  <p className="text-lg font-bold text-slate-800 tabular-nums">{reviewBreakdown.invalid.length}</p>
                </div>
              </div>

              <div className="text-xs bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1">
                <p><span className="font-semibold text-slate-700">Campaign:</span> {campaignName}</p>
                <p><span className="font-semibold text-slate-700">Subject:</span> {previewSubject}</p>
                <p><span className="font-semibold text-slate-700">Sample To:</span> {previewContact.company_name} ({previewContact.email_address})</p>
              </div>

              <div className="border border-slate-200 rounded-lg max-h-40 overflow-y-auto divide-y divide-slate-100 text-xs">
                {reviewBreakdown.eligible.map((c) => (
                  <div key={c.contact_id} className="px-3 py-2 flex items-center justify-between gap-2">
                    <span className="font-medium text-slate-800 truncate">{c.company_name}</span>
                    <span className="font-mono text-slate-500 truncate">{c.email_address}</span>
                  </div>
                ))}
              </div>

              <label className="flex items-start gap-2.5 text-xs text-slate-700 bg-amber-50 border border-amber-200 rounded-lg p-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={confirmChecked}
                  onChange={(e) => setConfirmChecked(e.target.checked)}
                  className="mt-0.5 rounded border-amber-400 text-indigo-900"
                />
                <span>
                  I confirm these {reviewBreakdown.eligible.length} recipient addresses are accurate, I have reviewed the sample personalized message, and I want HRPilot to submit these individual emails through my connected Gmail API.
                </span>
              </label>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={sendingBusy}
                onClick={() => setConfirmSendOpen(false)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!confirmChecked || sendingBusy || reviewBreakdown.eligible.length === 0}
                onClick={() => handleConfirmSend()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-indigo-900 rounded-lg hover:bg-indigo-800 disabled:opacity-50"
              >
                {sendingBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                {sendingBusy ? 'Sending individually...' : `Confirm & Send ${reviewBreakdown.eligible.length} Emails`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Contact Modal */}
      {editingContact && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-[2px] p-4" role="dialog" aria-modal="true">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md shadow-xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
              <h2 className="text-base font-semibold text-slate-900">Edit Company Contact</h2>
              <button type="button" onClick={() => setEditingContact(null)} className="p-1.5 text-slate-400 hover:bg-slate-100 rounded-lg">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Company Name</label>
                <input
                  type="text"
                  value={editDraft.company_name}
                  onChange={(e) => setEditDraft((p) => ({ ...p, company_name: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Company Sector</label>
                <input
                  type="text"
                  value={editDraft.company_sector}
                  onChange={(e) => setEditDraft((p) => ({ ...p, company_sector: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Email Address</label>
                <input
                  type="email"
                  value={editDraft.email_address}
                  onChange={(e) => setEditDraft((p) => ({ ...p, email_address: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Contact Status</label>
                <select
                  value={editDraft.contact_status}
                  onChange={(e) => setEditDraft((p) => ({ ...p, contact_status: e.target.value as BulkContactStatus }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                >
                  <option value="Pending">Pending</option>
                  <option value="Drafted">Drafted</option>
                  <option value="Sent">Sent</option>
                  <option value="Failed">Failed</option>
                  <option value="Unsubscribed">Unsubscribed</option>
                  <option value="Do Not Contact">Do Not Contact</option>
                </select>
              </div>
            </div>
            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingContact(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingEdit}
                onClick={handleSaveEditContact}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-indigo-900 rounded-lg hover:bg-indigo-800 disabled:opacity-50"
              >
                {savingEdit && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Save Changes
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Contact Activity History Drawer/Modal */}
      {historyContact && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-[2px] p-4" role="dialog" aria-modal="true">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[85vh] flex flex-col shadow-xl overflow-hidden">
            <div className="flex items-start justify-between px-5 py-4 border-b border-slate-200">
              <div>
                <h2 className="text-base font-semibold text-slate-900">{historyContact.company_name}</h2>
                <p className="text-xs text-slate-500 font-mono mt-0.5">{historyContact.email_address}</p>
              </div>
              <button type="button" onClick={() => setHistoryContact(null)} className="p-1.5 text-slate-400 hover:bg-slate-100 rounded-lg">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto space-y-2.5">
              {contactHistoryLogs.length === 0 ? (
                <p className="text-xs text-slate-500 text-center py-6">No activity logs recorded for this contact yet.</p>
              ) : (
                contactHistoryLogs.map((log: BulkEmailLog) => (
                  <div key={log.log_id} className="border border-slate-200 rounded-lg p-3 text-xs space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">{log.action_type} · {log.send_status}</span>
                      <span className="text-[11px] text-slate-500 tabular-nums">{formatDate(log.created_at)}</span>
                    </div>
                    {log.email_subject && <p className="text-slate-700">Subject: {log.email_subject}</p>}
                    {log.gmail_draft_id && <p className="font-mono text-[11px] text-indigo-800">Draft ID: {log.gmail_draft_id}</p>}
                    {log.gmail_message_id && <p className="font-mono text-[11px] text-emerald-800">Message ID: {log.gmail_message_id}</p>}
                    {log.error_message && <p className="text-red-700">{log.error_message}</p>}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Inspect Past Campaign Modal */}
      {inspectCampaign && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-[2px] p-4" role="dialog" aria-modal="true">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-4xl max-h-[88vh] flex flex-col shadow-2xl overflow-hidden">
            <div className="flex items-start justify-between px-5 py-4 border-b border-slate-200 gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900">{inspectCampaign.campaign_name}</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Subject: {inspectCampaign.email_subject} · {inspectCampaign.draft_count} drafts · {inspectCampaign.sent_count} submitted · {inspectCampaign.failed_count} failed
                </p>
              </div>
              <button type="button" onClick={() => setInspectCampaign(null)} className="p-1.5 text-slate-400 hover:bg-slate-100 rounded-lg">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <span className={`inline-flex px-2.5 py-0.5 rounded-full border text-xs font-medium ${CAMPAIGN_STATUS_STYLES[inspectCampaign.campaign_status]}`}>
                {inspectCampaign.campaign_status}
              </span>
              <div className="flex items-center gap-2">
                {failedInInspectCampaign > 0 && (
                  <button
                    type="button"
                    onClick={() => loadCampaignIntoComposer(inspectCampaign, true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg hover:bg-red-100"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Retry Failed ({failedInInspectCampaign})
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => loadCampaignIntoComposer(inspectCampaign, false)}
                  className="px-3 py-1.5 text-xs font-medium text-white bg-indigo-900 rounded-lg hover:bg-indigo-800"
                >
                  Load into Composer
                </button>
              </div>
            </div>
            <div className="overflow-auto flex-1">
              <table className="w-full text-xs text-left">
                <thead className="bg-white border-b border-slate-200 text-slate-600 sticky top-0">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">Company</th>
                    <th className="px-4 py-2.5 font-semibold">Recipient</th>
                    <th className="px-4 py-2.5 font-semibold">Action</th>
                    <th className="px-4 py-2.5 font-semibold">Status</th>
                    <th className="px-4 py-2.5 font-semibold">Gmail Draft / Message ID</th>
                    <th className="px-4 py-2.5 font-semibold">Time</th>
                    <th className="px-4 py-2.5 font-semibold">Error / Note</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {campaignLogs.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                        No logs recorded for this campaign.
                      </td>
                    </tr>
                  ) : (
                    campaignLogs.map((l) => (
                      <tr key={l.log_id}>
                        <td className="px-4 py-2.5 font-medium text-slate-900 whitespace-nowrap">{l.company_name}</td>
                        <td className="px-4 py-2.5 font-mono text-slate-600 whitespace-nowrap">{l.recipient_email}</td>
                        <td className="px-4 py-2.5 text-slate-700">{l.action_type}</td>
                        <td className="px-4 py-2.5">
                          <span className={`font-medium ${l.send_status === 'Success' ? 'text-emerald-700' : l.send_status === 'Drafted' ? 'text-indigo-800' : l.send_status === 'Failed' ? 'text-red-700' : 'text-slate-600'}`}>
                            {l.send_status}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 font-mono text-[11px] text-slate-500">
                          {l.gmail_message_id || l.gmail_draft_id || '—'}
                        </td>
                        <td className="px-4 py-2.5 text-slate-500 tabular-nums whitespace-nowrap">
                          {formatDate(l.sent_at || l.created_at)}
                        </td>
                        <td className="px-4 py-2.5 text-red-700">{l.error_message || '—'}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Expanded Fullscreen HTML Editor Modal */}
      {editorExpanded && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Expanded HTML Email Body Editor"
        >
          <div className="bg-slate-900 border border-slate-700 rounded-xl w-full max-w-6xl h-[88vh] flex flex-col shadow-2xl overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 bg-slate-800 border-b border-slate-700">
              <div className="flex items-center gap-2">
                <Code2 className="w-4 h-4 text-indigo-300" />
                <span className="text-sm font-semibold text-white">HTML Email Body Editor</span>
                {loadedTemplateName && (
                  <span className="text-[11px] text-indigo-200 bg-indigo-500/20 border border-indigo-400/30 rounded px-2 py-0.5">
                    {loadedTemplateName}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleFormatHtml}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-200 bg-slate-700 hover:bg-slate-600 rounded-lg"
                >
                  <AlignLeft className="w-3.5 h-3.5" />
                  Format HTML
                </button>
                <button
                  type="button"
                  onClick={() => setEditorWrap((w) => !w)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg ${
                    editorWrap ? 'bg-indigo-600/50 text-white' : 'bg-slate-700 text-slate-200 hover:bg-slate-600'
                  }`}
                >
                  <WrapText className="w-3.5 h-3.5" />
                  Wrap
                </button>
                <button
                  type="button"
                  onClick={handleCopyHtml}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-200 bg-slate-700 hover:bg-slate-600 rounded-lg"
                >
                  {copiedHtml ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedHtml ? 'Copied' : 'Copy'}
                </button>
                <button
                  type="button"
                  onClick={() => setEditorExpanded(false)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-500 rounded-lg"
                >
                  Done
                </button>
              </div>
            </div>
            <div className="flex-1 grid grid-cols-1 lg:grid-cols-2 min-h-0">
              <textarea
                value={emailBody}
                onChange={(e) => setEmailBody(e.target.value)}
                spellCheck={false}
                wrap={editorWrap ? 'soft' : 'off'}
                className={`w-full h-full p-4 text-xs font-mono leading-6 bg-slate-900 text-slate-100 border-0 border-b lg:border-b-0 lg:border-r border-slate-700 focus:outline-none resize-none ${
                  editorWrap ? 'whitespace-pre-wrap break-words' : 'whitespace-pre overflow-x-auto'
                }`}
              />
              <div className="h-full bg-slate-100 overflow-auto p-3">
                <HtmlPreviewFrame
                  html={buildPreviewHtml(previewContact)}
                  mode="desktop"
                  title="Expanded Email Preview"
                  iframeClassName="min-h-[600px] h-full"
                />
              </div>
            </div>
            <div className="flex items-center justify-between px-4 py-2 bg-slate-950 border-t border-slate-800 text-[11px] text-slate-400">
              <span className="tabular-nums">
                {bodyStats.lines} lines · {bodyStats.chars.toLocaleString()} characters
              </span>
              <span className="truncate font-mono text-emerald-300">
                {bodyStats.foundTokens.join('  ')}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Delete Contact Modal */}
      <ConfirmActionModal
        open={Boolean(deletingContact)}
        title="Delete Company Contact"
        description={`Remove "${deletingContact?.company_name || deletingContact?.email_address}" from your Google Sheets Bulk Email Outreach list? Past campaign logs are preserved.`}
        confirmLabel="Delete Contact"
        destructive
        busy={deletingBusy}
        onCancel={() => setDeletingContact(null)}
        onConfirm={handleDeleteContact}
      />
    </div>
  );
}
