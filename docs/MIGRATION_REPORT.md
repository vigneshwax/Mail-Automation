# HRVerse — Supabase to Google Ecosystem Migration Report

## Architecture Changes

| Layer | Before (Supabase) | After (Google Ecosystem) |
|---|---|---|
| Database | Supabase PostgreSQL (`server/store.ts`) | Google Sheets API (`HRVerse Database`, 9 worksheets via `server/googleSheets.ts` + `server/googleStore.ts`) |
| File Storage | Supabase private bucket `resumes` (PDF only) | Google Drive API (`HRVerse/Resumes/<user_id>`, private PDF & DOCX via `server/googleDrive.ts`) |
| Authentication | Firebase Auth + Gmail send-only scope | Firebase Auth + combined Gmail, Sheets, and Drive OAuth 2.0 scopes (in-memory token only) |
| Email Sending | Gmail API (PDF attachment) | Gmail API (PDF & DOCX attachments, idempotency guard, explicit confirmation modal) |
| Backend Cleanup | `@supabase/supabase-js` & `/supabase/` | Completely removed from runtime code, dependencies, and env template |

## Table-to-Worksheet Mapping

| Old Supabase Table | New Google Sheets Worksheet | Notes |
|---|---|---|
| `profiles` | `Users` | Candidate profile, default template ID, default resume ID |
| `applications` | `Job_Applications` | Full application fields, stages, email status, idempotency key |
| `email_logs` | `Email_Tracking` | Gmail message/thread IDs, delivery status, errors |
| `resumes` | `Resume_Records` | Google Drive file IDs and metadata only (never file binaries) |
| `follow_ups` | `Follow_Up_Reminders` | Scheduled follow-up dates, notes, completion timestamps |
| `email_templates` | `Email_Templates` | Includes preserved HR Executive (Default Master) HTML template |
| `workflow_logs` | `Workflow_Logs` | Step-by-step execution audit trail |
| `notifications` | `Notifications` | Sent confirmations, failures, and optional Apps Script overdue alerts |
| `workflow_settings` + preference flags | `Settings` | Workflow toggles (`setting_type = workflow`) and user prefs (`setting_type = preferences`) |
| `gmail_connections` | Live session state | Token kept strictly in browser memory; no persistent OAuth tokens stored |

## Data Preservation Note

Runtime secrets for the previous Supabase project were injected externally and are not accessible on disk. If you previously stored application records or resume PDFs in Supabase before this migration:
1. Export rows from each Supabase table as CSV from the Supabase Table Editor.
2. Open your newly provisioned **HRVerse Database** Google Sheet and paste rows under the matching worksheet columns (preserving headers and `user_id`).
3. Re-upload any saved resume PDFs/DOCX files through **Resume Manager** so they are stored privately inside Google Drive and linked via `google_drive_file_id`.

## Security Safeguards

- All Sheets writes use `valueInputOption: 'RAW'` to prevent spreadsheet formula injection.
- Every server read, update, and delete validates `user_id === verifiedUser.uid` from the verified Firebase ID token.
- Resume files are verified by magic signature (`%PDF-` or `PK\x03\x04` DOCX header), capped at 10 MB, and never granted public Drive permissions.
- HTML templates are sanitized server-side and client-side (`sanitizeEmailHtml`) and capped at 49,000 characters to stay safely within Google Sheets' 50,000-character cell limit.
- Access tokens are never stored in `localStorage`, `sessionStorage`, or Google Sheets.
