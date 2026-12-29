import crypto from 'crypto';
import type { VerifiedUser } from './auth.ts';

interface ServiceAccountCreds {
  clientEmail: string;
  privateKey: string;
}

const SCOPES = [
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/drive',
];

let cachedAccessToken: string | null = null;
let cachedTokenExpiresAt = 0;
let inFlightTokenPromise: Promise<string> | null = null;

function base64UrlEncode(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function parseServiceAccountJson(raw: string): ServiceAccountCreds | null {
  let candidate = raw.trim();
  if (!candidate) return null;

  const tryParse = (input: string): unknown | undefined => {
    try {
      let result = JSON.parse(input) as unknown;
      if (typeof result === 'string') {
        result = JSON.parse(result) as unknown;
      }
      return result;
    } catch {
      return undefined;
    }
  };

  let parsed = tryParse(candidate);

  // Strip accidental matching outer quotes from env var UIs
  if (
    parsed === undefined &&
    ((candidate.startsWith('"') && candidate.endsWith('"')) ||
      (candidate.startsWith("'") && candidate.endsWith("'")))
  ) {
    candidate = candidate.slice(1, -1).trim();
    parsed = tryParse(candidate);
  }

  // Support base64-encoded JSON if pasted without leading '{'
  if (parsed === undefined && !candidate.startsWith('{')) {
    try {
      const decoded = Buffer.from(candidate, 'base64').toString('utf8').trim();
      if (decoded.startsWith('{')) {
        parsed = tryParse(decoded);
      }
    } catch {
      // fall through to invalid format logging
    }
  }

  if (parsed === undefined) {
    console.error('[HRPilot ServiceAccount] Invalid GOOGLE_SERVICE_ACCOUNT_JSON format.');
    return null;
  }

  const obj = parsed as { client_email?: string; private_key?: string };
  const clientEmail = String(obj?.client_email || '').trim();
  const privateKey = String(obj?.private_key || '').replace(/\\n/g, '\n').trim();
  if (clientEmail && privateKey.includes('PRIVATE KEY')) {
    return { clientEmail, privateKey };
  }

  console.error(
    '[HRPilot ServiceAccount] GOOGLE_SERVICE_ACCOUNT_JSON is missing client_email or private_key.'
  );
  return null;
}

function loadServiceAccountCreds(): ServiceAccountCreds | null {
  const rawJson = process.env.GOOGLE_SERVICE_ACCOUNT_JSON || '';
  return parseServiceAccountJson(rawJson);
}

export function isServiceAccountConfigured(): boolean {
  return loadServiceAccountCreds() !== null;
}

export function getServiceAccountEmail(): string {
  return loadServiceAccountCreds()?.clientEmail ?? '';
}

export function getServiceAccountUser(): VerifiedUser {
  const creds = loadServiceAccountCreds();
  const uid = 'hrpilot_owner';
  const email = (process.env.SMTP_USER || creds?.clientEmail || 'owner@hrpilot.local')
    .trim()
    .toLowerCase();
  const displayName = (process.env.PUBLIC_CANDIDATE_NAME || 'HRPilot Owner').trim();
  return { uid, email, displayName };
}

/**
 * Generates and caches a short-lived Google OAuth access token from the server-side
 * Service Account secret so the bound Google Sheet & Drive folder stay connected
 * continuously without repeated browser sign-ins.
 */
export async function getServiceAccountAccessToken(): Promise<string> {
  const now = Date.now();
  if (cachedAccessToken && cachedTokenExpiresAt - 120_000 > now) {
    return cachedAccessToken;
  }

  if (inFlightTokenPromise) {
    return inFlightTokenPromise;
  }

  const task = (async () => {
    const creds = loadServiceAccountCreds();
    if (!creds) {
      throw new Error(
        'Persistent Google Sheets/Drive credentials are not configured. Set GOOGLE_SERVICE_ACCOUNT_JSON in Settings → Secrets.'
      );
    }

    const iat = Math.floor(Date.now() / 1000);
    const exp = iat + 3600;

    const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const payload = base64UrlEncode(
      JSON.stringify({
        iss: creds.clientEmail,
        scope: SCOPES.join(' '),
        aud: 'https://oauth2.googleapis.com/token',
        iat,
        exp,
      })
    );

    const signingInput = `${header}.${payload}`;
    const signer = crypto.createSign('RSA-SHA256');
    signer.update(signingInput);
    signer.end();
    const signature = base64UrlEncode(signer.sign(creds.privateKey));
    const assertion = `${signingInput}.${signature}`;

    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }).toString(),
    });

    if (!res.ok) {
      let detail = `Token exchange failed (${res.status})`;
      try {
        const errBody = (await res.json()) as { error_description?: string; error?: string };
        if (errBody.error_description || errBody.error) {
          detail = errBody.error_description || errBody.error || detail;
        }
      } catch {
        // ignore parse error
      }
      throw new Error(`Google Service Account auth failed: ${detail}`);
    }

    const data = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!data.access_token) {
      throw new Error('Google OAuth token endpoint did not return an access_token.');
    }

    cachedAccessToken = data.access_token;
    cachedTokenExpiresAt = Date.now() + Number(data.expires_in || 3600) * 1000;
    return cachedAccessToken;
  })().finally(() => {
    inFlightTokenPromise = null;
  });

  inFlightTokenPromise = task;
  return task;
}
