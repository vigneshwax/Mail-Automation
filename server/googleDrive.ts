export interface DriveFileMeta {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
}

const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';

function sanitizeDriveQueryLiteral(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function sanitizeFilename(name: string): string {
  return String(name ?? 'resume')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[\\/:*?"<>|]/g, '_')
    .trim()
    .slice(0, 140) || 'resume';
}

async function driveJson<T>(
  url: string,
  accessToken: string,
  init: RequestInit = {}
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${accessToken}`);
  if (init.body && typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(url, { ...init, headers });
  if (!res.ok) {
    let detail = `Google Drive API error (${res.status})`;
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
    const err = new Error(`Google Drive: ${detail}`) as Error & {
      statusCode?: number;
      googleReason?: string;
    };
    err.statusCode = res.status;
    err.googleReason = reason;
    throw err;
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export async function findOrCreateFolder(
  accessToken: string,
  folderName: string,
  parentId?: string
): Promise<string> {
  const escaped = sanitizeDriveQueryLiteral(folderName);
  const parentClause = parentId ? ` and '${sanitizeDriveQueryLiteral(parentId)}' in parents` : '';
  const q = `name = '${escaped}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false${parentClause}`;
  const searchUrl = `${DRIVE_API}/files?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=5&supportsAllDrives=true&includeItemsFromAllDrives=true`;

  const found = await driveJson<{ files?: Array<{ id: string; name: string }> }>(
    searchUrl,
    accessToken
  );
  if (found.files?.[0]?.id) {
    return found.files[0].id;
  }

  const created = await driveJson<{ id: string }>(
    `${DRIVE_API}/files?fields=id&supportsAllDrives=true`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        name: folderName,
        mimeType: 'application/vnd.google-apps.folder',
        ...(parentId ? { parents: [parentId] } : {}),
      }),
    }
  );
  if (!created?.id) throw new Error(`Failed to create Drive folder "${folderName}".`);
  return created.id;
}

const folderCache = new Map<string, { rootFolderId: string; resumesRootId: string; userFolderId: string }>();
const inFlightFolderEnsure = new Map<
  string,
  Promise<{ rootFolderId: string; resumesRootId: string; userFolderId: string }>
>();

export function clearDriveFolderCacheForUser(userId: string) {
  folderCache.delete(userId);
}

export const DEFAULT_DRIVE_ROOT_FOLDER_ID = '1ipRzYMqr108Obx5nsoeM0VxIBeYdlwEG';

export function getConfiguredDriveRootFolderId(): string {
  return (process.env.GOOGLE_DRIVE_ROOT_FOLDER_ID || '').trim() || DEFAULT_DRIVE_ROOT_FOLDER_ID;
}

export async function checkDriveFolderAccess(
  accessToken: string,
  folderId: string
): Promise<{
  id: string;
  name: string;
  trashed: boolean;
  capabilities?: { canAddChildren?: boolean; canEdit?: boolean };
}> {
  return driveJson<{
    id: string;
    name: string;
    trashed: boolean;
    capabilities?: { canAddChildren?: boolean; canEdit?: boolean };
  }>(
    `${DRIVE_API}/files/${encodeURIComponent(folderId)}?fields=id,name,trashed,capabilities(canAddChildren,canEdit)&supportsAllDrives=true`,
    accessToken
  );
}

export async function ensureHrverseDriveFolders(
  accessToken: string,
  userId: string
): Promise<{ rootFolderId: string; resumesRootId: string; userFolderId: string }> {
  const cached = folderCache.get(userId);
  if (cached) return cached;

  const existing = inFlightFolderEnsure.get(userId);
  if (existing) return existing;

  const task = (async () => {
    const rootFolderId = getConfiguredDriveRootFolderId() || (await findOrCreateFolder(accessToken, 'HRVerse'));
    const resumesRootId = await findOrCreateFolder(accessToken, 'Resumes', rootFolderId);
    const safeUserFolder = userId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
    const userFolderId = await findOrCreateFolder(accessToken, safeUserFolder, resumesRootId);
    const result = { rootFolderId, resumesRootId, userFolderId };
    folderCache.set(userId, result);
    return result;
  })().finally(() => {
    inFlightFolderEnsure.delete(userId);
  });

  inFlightFolderEnsure.set(userId, task);
  return task;
}

export async function findSpreadsheetByName(
  accessToken: string,
  name: string,
  parentId?: string
): Promise<string | null> {
  const escaped = sanitizeDriveQueryLiteral(name);
  const parentClause = parentId ? ` and '${sanitizeDriveQueryLiteral(parentId)}' in parents` : '';
  const q = `name = '${escaped}' and mimeType = 'application/vnd.google-apps.spreadsheet' and trashed = false${parentClause}`;
  const res = await driveJson<{ files?: Array<{ id: string; name: string }> }>(
    `${DRIVE_API}/files?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=5&supportsAllDrives=true&includeItemsFromAllDrives=true`,
    accessToken
  );
  return res.files?.[0]?.id ?? null;
}

export async function moveFileToFolder(
  accessToken: string,
  fileId: string,
  folderId: string
): Promise<void> {
  const meta = await driveJson<{ parents?: string[] }>(
    `${DRIVE_API}/files/${encodeURIComponent(fileId)}?fields=parents&supportsAllDrives=true`,
    accessToken
  );
  const previousParents = (meta.parents ?? []).filter((p) => p !== folderId).join(',');
  const removeQuery = previousParents ? `&removeParents=${encodeURIComponent(previousParents)}` : '';
  await driveJson(
    `${DRIVE_API}/files/${encodeURIComponent(fileId)}?addParents=${encodeURIComponent(folderId)}${removeQuery}&supportsAllDrives=true`,
    accessToken,
    { method: 'PATCH', body: JSON.stringify({}) }
  );
}

/**
 * Uploads a resume file (PDF or DOCX) into the user's private Google Drive folder.
 * Never sets public permissions.
 */
export async function uploadPrivateDriveFile(
  accessToken: string,
  folderId: string,
  filename: string,
  mimeType: string,
  content: Buffer
): Promise<DriveFileMeta> {
  const safeName = sanitizeFilename(filename);
  const boundary = `hrverse_drive_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

  const metadataPart = JSON.stringify({
    name: safeName,
    parents: [folderId],
    mimeType,
  });

  const bodyBuffer = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadataPart}\r\n` +
        `--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`,
      'utf8'
    ),
    content,
    Buffer.from(`\r\n--${boundary}--`, 'utf8'),
  ]);

  const res = await fetch(
    `${DRIVE_UPLOAD_API}/files?uploadType=multipart&fields=id,name,mimeType,size&supportsAllDrives=true`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
        'Content-Length': String(bodyBuffer.length),
      },
      body: bodyBuffer,
    }
  );

  if (!res.ok) {
    let detail = `Google Drive upload failed (${res.status})`;
    try {
      const errBody = (await res.json()) as { error?: { message?: string } };
      if (errBody?.error?.message) detail = errBody.error.message;
    } catch {
      // keep default
    }
    const err = new Error(detail) as Error & { statusCode?: number };
    err.statusCode = res.status;
    throw err;
  }

  return (await res.json()) as DriveFileMeta;
}

export async function downloadPrivateDriveFile(
  accessToken: string,
  fileId: string
): Promise<Buffer> {
  const res = await fetch(
    `${DRIVE_API}/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (!res.ok) {
    const err = new Error(`Unable to read resume from Google Drive (${res.status}).`) as Error & {
      statusCode?: number;
    };
    err.statusCode = res.status;
    throw err;
  }
  const arr = await res.arrayBuffer();
  return Buffer.from(arr);
}

export async function renamePrivateDriveFile(
  accessToken: string,
  fileId: string,
  newName: string
): Promise<DriveFileMeta> {
  return driveJson<DriveFileMeta>(
    `${DRIVE_API}/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType,size&supportsAllDrives=true`,
    accessToken,
    {
      method: 'PATCH',
      body: JSON.stringify({ name: sanitizeFilename(newName) }),
    }
  );
}

export async function deletePrivateDriveFile(
  accessToken: string,
  fileId: string
): Promise<void> {
  await driveJson<void>(
    `${DRIVE_API}/files/${encodeURIComponent(fileId)}?supportsAllDrives=true`,
    accessToken,
    { method: 'DELETE' }
  );
}
