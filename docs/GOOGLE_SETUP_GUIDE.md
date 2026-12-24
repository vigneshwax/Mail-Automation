# HRVerse — Google Ecosystem Setup Guide

HRVerse runs entirely on **Google Sheets** (database), **Google Drive** (private PDF/DOCX resume storage), **Google OAuth 2.0** (authentication), and **Gmail API** (email sending). No Supabase or AI APIs are used.

## 1. Google Cloud Console APIs

Enable the following APIs in your Google Cloud project (`gen-lang-client-0825903961` or your own project when self-hosting):

1. **Google Sheets API**
2. **Google Drive API**
3. **Gmail API**

## 2. OAuth Consent Screen & Scopes

HRVerse uses client-side Google OAuth via Firebase Authentication (`signInWithPopup`). OAuth access tokens are held **strictly in JavaScript memory** (never saved in `localStorage` or `sessionStorage`) and forwarded to server endpoints via the `X-HRVerse-Workspace-Token` header.

Required scopes:
- `https://www.googleapis.com/auth/gmail.send` (send-only email submission after explicit user confirmation)
- `https://www.googleapis.com/auth/spreadsheets` (create/read/write `HRVerse Database`)
- `https://www.googleapis.com/auth/drive.file` (create and manage HRVerse's private folder and uploaded resume files only)

## 3. Automatic Spreadsheet & Folder Provisioning

On first sign-in, HRVerse automatically creates inside the signed-in user's Google Drive:
- Root folder: `HRVerse/`
- Resume folder: `HRVerse/Resumes/<user_id>/` (strictly private; no public sharing permissions)
- Spreadsheet: `HRVerse Database` (moved neatly into `HRVerse/`) with 9 frozen-header worksheets:
  1. `Users`
  2. `Job_Applications`
  3. `Email_Tracking`
  4. `Resume_Records`
  5. `Follow_Up_Reminders`
  6. `Email_Templates`
  7. `Workflow_Logs`
  8. `Notifications`
  9. `Settings`

To bind an existing spreadsheet or root Drive folder instead of auto-creating one, set these optional environment variables on the server:
- `GOOGLE_SHEETS_SPREADSHEET_ID`
- `GOOGLE_DRIVE_ROOT_FOLDER_ID`

## 4. Optional Scheduled Follow-Up Alerts

Overdue follow-up notifications are checked when the workspace loads. To also check automatically every morning when HRVerse is closed:
1. Open your **HRVerse Database** spreadsheet in Google Sheets.
2. Open **Extensions → Apps Script**.
3. Copy `/apps-script/followUpTrigger.gs` into `Code.gs` and save.
4. Add a **Time-driven → Day timer** trigger for `checkOverdueFollowUps`.

## 5. Self-Hosted Deployment

1. Copy `.env.example` to `.env` (leave empty vars optional if using auto-provisioning).
2. Run `npm install && npm run build`.
3. Start the server with `npm start` (`tsx server.ts`) on port `3000` (or `PORT`).
