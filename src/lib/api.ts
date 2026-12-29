import { getAccessToken, getIdToken } from './auth.ts';
import {
  downloadLocalResumeBlob,
  handleLocalApiRequest,
  previewLocalResumeObjectUrl,
} from './localWorkspace.ts';
import {
  isPersistentSheetsConfigured,
  notifySiteAccessRevoked,
  siteAuthHeaders,
} from './siteAccessClient.ts';

export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function apiRequest<T = unknown>(
  url: string,
  options: RequestInit & { includeGmailToken?: boolean; includeGoogleToken?: boolean } = {}
): Promise<T> {
  const {
    includeGmailToken = false,
    includeGoogleToken = true,
    headers: customHeaders,
    ...rest
  } = options;

  const idToken = await getIdToken();
  const googleToken = await getAccessToken();
  const alwaysOnServer = isPersistentSheetsConfigured();

  // Local browser fallback only when neither Google sign-in nor always-on server Sheets/Drive are active
  if (!alwaysOnServer && (!idToken || ((includeGoogleToken || includeGmailToken) && !googleToken))) {
    return handleLocalApiRequest<T>(url, rest);
  }

  const headers = new Headers(customHeaders);
  if (idToken) {
    headers.set('Authorization', `Bearer ${idToken}`);
  }
  for (const [k, v] of Object.entries(siteAuthHeaders())) {
    headers.set(k, v);
  }
  if (rest.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  if ((includeGoogleToken || includeGmailToken) && googleToken) {
    headers.set('X-HRVerse-Workspace-Token', googleToken);
  }

  let res = await fetch(url, { ...rest, headers });
  let contentType = res.headers.get('content-type') || '';

  // Retry once on expired Firebase ID token (not when Google OAuth token itself needs consent)
  if (res.status === 401) {
    let payloadCode = '';
    if (contentType.includes('application/json')) {
      const cloned = res.clone();
      const parsed = (await cloned.json().catch(() => ({}))) as { code?: string };
      payloadCode = parsed.code || '';
    }
    if (payloadCode === 'SITE_ACCESS_REQUIRED') {
      notifySiteAccessRevoked();
      throw new ApiError('Site password session expired. Please unlock again.', 401, 'SITE_ACCESS_REQUIRED');
    }
    if (payloadCode !== 'GOOGLE_AUTH_REQUIRED' && payloadCode !== 'GMAIL_AUTH_REQUIRED') {
      const refreshedIdToken = await getIdToken(true);
      if (refreshedIdToken) {
        headers.set('Authorization', `Bearer ${refreshedIdToken}`);
        res = await fetch(url, { ...rest, headers });
        contentType = res.headers.get('content-type') || '';
      }
    }
  }

  if (!res.ok) {
    let errMsg = `Request failed (${res.status})`;
    let code: string | undefined;
    if (contentType.includes('application/json')) {
      const payload = (await res.json()) as { error?: string; code?: string };
      if (payload?.error) errMsg = payload.error;
      if (payload?.code) code = payload.code;
    }
    throw new ApiError(errMsg, res.status, code);
  }

  if (contentType.includes('application/json')) {
    return (await res.json()) as T;
  }
  return undefined as T;
}

export async function downloadResumeBlob(resumeId: string, filename: string): Promise<void> {
  const idToken = await getIdToken();
  const googleToken = await getAccessToken();
  const alwaysOnServer = isPersistentSheetsConfigured();
  if (!alwaysOnServer && (!idToken || !googleToken)) {
    downloadLocalResumeBlob(resumeId, filename);
    return;
  }
  const reqHeaders: Record<string, string> = { ...siteAuthHeaders() };
  if (idToken) reqHeaders.Authorization = `Bearer ${idToken}`;
  if (googleToken) reqHeaders['X-HRVerse-Workspace-Token'] = googleToken;
  const res = await fetch(`/api/resumes/${encodeURIComponent(resumeId)}/download`, {
    headers: reqHeaders,
  });
  if (!res.ok) {
    throw new ApiError('Unable to download resume file from Google Drive.', res.status);
  }
  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename || 'resume.pdf';
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(objectUrl);
}

export async function previewResumeObjectUrl(resumeId: string): Promise<string> {
  const idToken = await getIdToken();
  const googleToken = await getAccessToken();
  const alwaysOnServer = isPersistentSheetsConfigured();
  if (!alwaysOnServer && (!idToken || !googleToken)) {
    return previewLocalResumeObjectUrl(resumeId);
  }
  const reqHeaders: Record<string, string> = { ...siteAuthHeaders() };
  if (idToken) reqHeaders.Authorization = `Bearer ${idToken}`;
  if (googleToken) reqHeaders['X-HRVerse-Workspace-Token'] = googleToken;
  const res = await fetch(`/api/resumes/${encodeURIComponent(resumeId)}/preview`, {
    headers: reqHeaders,
  });
  if (!res.ok) {
    throw new ApiError('Unable to preview resume file from Google Drive.', res.status);
  }
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}
