// Opaque site access token is held strictly in JS memory (never localStorage or sessionStorage).
export const DEFAULT_SPREADSHEET_ID = '1m30kb36m43ZxoBLp28kGOVPC0Cipk4ehySria6EYdS0';
export const DEFAULT_DRIVE_FOLDER_ID = '1ipRzYMqr108Obx5nsoeM0VxIBeYdlwEG';

let cachedSiteToken: string | null = null;
let cachedPersistentSheets = false;
let cachedServiceAccountEmail = '';
let cachedDefaultSpreadsheetId = DEFAULT_SPREADSHEET_ID;
let cachedDefaultDriveFolderId = DEFAULT_DRIVE_FOLDER_ID;
const revokedListeners = new Set<() => void>();

export function getSiteAccessToken(): string | null {
  return cachedSiteToken;
}

export function setSiteAccessToken(token: string | null): void {
  cachedSiteToken = token ? String(token).trim() : null;
}

export function clearSiteAccessToken(): void {
  cachedSiteToken = null;
  cachedPersistentSheets = false;
  cachedServiceAccountEmail = '';
  cachedDefaultSpreadsheetId = DEFAULT_SPREADSHEET_ID;
  cachedDefaultDriveFolderId = DEFAULT_DRIVE_FOLDER_ID;
}

export function setServerWorkspaceConfig(cfg: {
  persistentSheetsConfigured?: boolean;
  serviceAccountEmail?: string;
  defaultSpreadsheetId?: string;
  defaultDriveFolderId?: string;
}): void {
  cachedPersistentSheets = Boolean(cfg.persistentSheetsConfigured);
  cachedServiceAccountEmail = String(cfg.serviceAccountEmail ?? '').trim();
  if (cfg.defaultSpreadsheetId) {
    cachedDefaultSpreadsheetId = String(cfg.defaultSpreadsheetId).trim();
  }
  if (cfg.defaultDriveFolderId) {
    cachedDefaultDriveFolderId = String(cfg.defaultDriveFolderId).trim();
  }
}

export function isPersistentSheetsConfigured(): boolean {
  return cachedPersistentSheets;
}

export function getCachedServiceAccountEmail(): string {
  return cachedServiceAccountEmail;
}

export function getCachedDefaultSpreadsheetId(): string {
  return cachedDefaultSpreadsheetId || DEFAULT_SPREADSHEET_ID;
}

export function getCachedDefaultDriveFolderId(): string {
  return cachedDefaultDriveFolderId || DEFAULT_DRIVE_FOLDER_ID;
}

export function siteAuthHeaders(): Record<string, string> {
  return cachedSiteToken ? { 'X-Site-Access-Token': cachedSiteToken } : {};
}

export function onSiteAccessRevoked(listener: () => void): () => void {
  revokedListeners.add(listener);
  return () => {
    revokedListeners.delete(listener);
  };
}

export function notifySiteAccessRevoked(): void {
  cachedSiteToken = null;
  for (const listener of revokedListeners) {
    try {
      listener();
    } catch {
      // ignore listener errors
    }
  }
}
