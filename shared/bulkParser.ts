import type { BulkValidationStatus } from './types.ts';
import { escapeHtml } from './templateEngine.ts';

export const BULK_EMAIL_RE = /^[^\s@,;<>]+@[^\s@,;<>]+\.[a-zA-Z]{2,}$/;

export interface ParsedBulkRow {
  tempId: string;
  lineNumber: number;
  rawLine: string;
  company_name: string;
  company_sector: string;
  email_address: string;
  validation_status: BulkValidationStatus;
  validation_reason: string;
}

function splitDelimitedLine(line: string, delimiter: ',' | '\t' | ';'): string[] {
  if (delimiter === '\t') {
    return line.split('\t').map((cell) => cell.trim());
  }
  const fields: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      fields.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current.trim());
  return fields;
}

function detectDelimiter(line: string): ',' | '\t' | ';' {
  if (line.includes('\t')) return '\t';
  if (line.includes(';')) {
    const commas = (line.match(/,/g) ?? []).length;
    const semis = (line.match(/;/g) ?? []).length;
    if (semis >= commas) return ';';
  }
  return ',';
}

function looksLikeHeaderRow(company: string, sector: string, email: string): boolean {
  const joined = `${company} ${sector} ${email}`.toLowerCase();
  if (BULK_EMAIL_RE.test(email)) return false;
  return (
    /(company|organization|organisation|employer)/.test(company.toLowerCase()) &&
    /(email|mail|contact)/.test(email.toLowerCase() || joined)
  );
}

export function classifyBulkRecord(
  company_name: string,
  company_sector: string,
  email_address: string,
  seenEmails: Set<string>,
  existingEmails: Set<string>
): { validation_status: BulkValidationStatus; validation_reason: string } {
  const company = company_name.trim();
  const sector = company_sector.trim();
  const email = email_address.trim().toLowerCase();

  if (!company && !email) {
    return {
      validation_status: 'Incomplete',
      validation_reason: 'Missing company name and email address.',
    };
  }
  if (!company) {
    return {
      validation_status: 'Incomplete',
      validation_reason: 'Missing company name.',
    };
  }
  if (!email) {
    return {
      validation_status: 'Incomplete',
      validation_reason: 'Missing email address.',
    };
  }
  if (!BULK_EMAIL_RE.test(email)) {
    return {
      validation_status: 'Invalid',
      validation_reason: `Invalid email format: "${email_address.trim()}".`,
    };
  }
  if (seenEmails.has(email)) {
    return {
      validation_status: 'Duplicate',
      validation_reason: 'Duplicate email in this import batch.',
    };
  }
  if (existingEmails.has(email)) {
    return {
      validation_status: 'Duplicate',
      validation_reason: 'Email already exists in saved contacts.',
    };
  }
  if (!sector) {
    return {
      validation_status: 'Incomplete',
      validation_reason: 'Missing company sector.',
    };
  }
  return {
    validation_status: 'Valid',
    validation_reason: 'Ready to save and contact.',
  };
}

export function parseBulkRows(
  rawRecords: Array<{ company_name: string; company_sector: string; email_address: string; rawLine?: string; lineNumber?: number }>,
  existingEmailList: string[] = []
): ParsedBulkRow[] {
  const existingEmails = new Set(existingEmailList.map((e) => e.trim().toLowerCase()).filter(Boolean));
  const seenEmails = new Set<string>();
  const out: ParsedBulkRow[] = [];

  rawRecords.forEach((rec, idx) => {
    const company = String(rec.company_name ?? '').trim();
    const sector = String(rec.company_sector ?? '').trim();
    const email = String(rec.email_address ?? '').trim().toLowerCase();

    const { validation_status, validation_reason } = classifyBulkRecord(
      company,
      sector,
      email,
      seenEmails,
      existingEmails
    );

    if (email && BULK_EMAIL_RE.test(email) && !seenEmails.has(email)) {
      seenEmails.add(email);
    }

    out.push({
      tempId: `tmp_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 7)}`,
      lineNumber: rec.lineNumber ?? idx + 1,
      rawLine: rec.rawLine ?? `${company}, ${sector}, ${email}`,
      company_name: company,
      company_sector: sector,
      email_address: email,
      validation_status,
      validation_reason,
    });
  });

  return out;
}

export function parseBulkPasteText(text: string, existingEmailList: string[] = []): ParsedBulkRow[] {
  const lines = text.split(/\r?\n/);
  const rawRecords: Array<{
    company_name: string;
    company_sector: string;
    email_address: string;
    rawLine: string;
    lineNumber: number;
  }> = [];

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i].trim();
    if (!rawLine) continue;

    const delimiter = detectDelimiter(rawLine);
    const parts = splitDelimitedLine(rawLine, delimiter);

    let company = '';
    let sector = '';
    let email = '';

    if (parts.length >= 3) {
      company = parts[0];
      sector = parts[1];
      // Find email column if shifted, otherwise use column 3
      const foundEmail = parts.slice(2).find((p) => BULK_EMAIL_RE.test(p.toLowerCase()));
      email = foundEmail ?? parts[2];
    } else if (parts.length === 2) {
      company = parts[0];
      if (parts[1].includes('@')) {
        email = parts[1];
        sector = '';
      } else {
        sector = parts[1];
        email = '';
      }
    } else {
      const single = parts[0];
      if (single.includes('@')) {
        email = single;
      } else {
        company = single;
      }
    }

    if (rawRecords.length === 0 && looksLikeHeaderRow(company, sector, email)) {
      continue;
    }

    rawRecords.push({
      company_name: company,
      company_sector: sector,
      email_address: email,
      rawLine,
      lineNumber: i + 1,
    });
  }

  return parseBulkRows(rawRecords, existingEmailList);
}

export function revalidateBulkRows(
  rows: ParsedBulkRow[],
  existingEmailList: string[] = []
): ParsedBulkRow[] {
  const existingEmails = new Set(existingEmailList.map((e) => e.trim().toLowerCase()).filter(Boolean));
  const seenEmails = new Set<string>();

  return rows.map((row) => {
    const company = row.company_name.trim();
    const sector = row.company_sector.trim();
    const email = row.email_address.trim().toLowerCase();

    const { validation_status, validation_reason } = classifyBulkRecord(
      company,
      sector,
      email,
      seenEmails,
      existingEmails
    );

    if (email && BULK_EMAIL_RE.test(email) && !seenEmails.has(email)) {
      seenEmails.add(email);
    }

    return {
      ...row,
      company_name: company,
      company_sector: sector,
      email_address: email,
      validation_status,
      validation_reason,
    };
  });
}

export interface BulkPlaceholderContext {
  company_name: string;
  company_sector: string;
  contact_email: string;
  sender_name: string;
  sender_email: string;
  sender_phone?: string;
  job_role?: string;
  recruiter_name?: string;
  salutation?: string;
  company_location?: string;
  job_source?: string;
}

function buildBulkTokenMap(ctx: BulkPlaceholderContext): Record<string, string> {
  return {
    company_name: ctx.company_name || '',
    company_sector: ctx.company_sector || '',
    contact_email: ctx.contact_email || '',
    sender_name: ctx.sender_name || '',
    sender_email: ctx.sender_email || '',
    candidate_name: ctx.sender_name || '',
    user_name: ctx.sender_name || '',
    email: ctx.sender_email || '',
    user_email: ctx.sender_email || '',
    phone: ctx.sender_phone || '',
    job_role: ctx.job_role || ctx.company_sector || 'Open Opportunities',
    recruiter_name: ctx.recruiter_name || 'Hiring Team',
    salutation: ctx.salutation || '',
    company_location: ctx.company_location || '',
    job_source: ctx.job_source || '',
    job_source_url: ctx.job_source || '',
  };
}

export function renderBulkSubject(template: string, ctx: BulkPlaceholderContext): string {
  const map = buildBulkTokenMap(ctx);
  return String(template ?? '')
    .replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_match, key: string) => {
      const k = key.toLowerCase();
      return k in map ? map[k] : '';
    })
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function renderBulkHtml(template: string, ctx: BulkPlaceholderContext): string {
  const rawMap = buildBulkTokenMap(ctx);
  return String(template ?? '').replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_match, key: string) => {
    const k = key.toLowerCase();
    return k in rawMap ? escapeHtml(rawMap[k]) : '';
  });
}

/**
 * Inserts HTML fragments cleanly before </body> when using full HTML email documents,
 * or appends them directly for snippet-style emails.
 */
export function appendHtmlBeforeBodyClose(html: string, fragment: string): string {
  if (!fragment.trim()) return html;
  const closeIdx = html.search(/<\/body\s*>/i);
  if (closeIdx !== -1) {
    return `${html.slice(0, closeIdx)}\n${fragment}\n${html.slice(closeIdx)}`;
  }
  return `${html}\n${fragment}`;
}
