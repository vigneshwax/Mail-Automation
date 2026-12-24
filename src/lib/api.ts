import { getAccessToken, getIdToken } from './auth.ts';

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
  if (!idToken) {
    throw new ApiError('Your session expired. Please sign in with Google again.', 401, 'AUTH_REQUIRED');
  }

  const headers = new Headers(customHeaders);
  headers.set('Authorization', `Bearer ${idToken}`);
  if (rest.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  if (includeGoogleToken || includeGmailToken) {
    const googleToken = await getAccessToken();
    if (!googleToken) {
      throw new ApiError(
        'Google Workspace authorization expired. Click Reconnect Google to continue.',
        401,
        'GOOGLE_AUTH_REQUIRED'
      );
    }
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
  if (!idToken || !googleToken) {
    throw new ApiError('Sign in with Google to download resumes.', 401, 'GOOGLE_AUTH_REQUIRED');
  }
  const res = await fetch(`/api/resumes/${encodeURIComponent(resumeId)}/download`, {
    headers: {
      Authorization: `Bearer ${idToken}`,
      'X-HRVerse-Workspace-Token': googleToken,
    },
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
  if (!idToken || !googleToken) {
    throw new ApiError('Sign in with Google to preview resumes.', 401, 'GOOGLE_AUTH_REQUIRED');
  }
  const res = await fetch(`/api/resumes/${encodeURIComponent(resumeId)}/preview`, {
    headers: {
      Authorization: `Bearer ${idToken}`,
      'X-HRVerse-Workspace-Token': googleToken,
    },
  });
  if (!res.ok) {
    throw new ApiError('Unable to preview resume file from Google Drive.', res.status);
  }
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}
