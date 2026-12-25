import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { Request, Response, NextFunction } from 'express';

export interface VerifiedUser {
  uid: string;
  email: string;
  displayName: string;
}

export interface AuthedRequest extends Request {
  user?: VerifiedUser;
}

const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
let firebaseApiKey = '';
try {
  if (fs.existsSync(configPath)) {
    const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    firebaseApiKey = String(parsed.apiKey ?? '');
  }
} catch {
  firebaseApiKey = '';
}

const tokenCache = new Map<string, { user: VerifiedUser; expiresAt: number }>();

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Please sign in with Google.' });
    return;
  }

  const idToken = header.slice('Bearer '.length).trim();
  if (!idToken || idToken.length < 20) {
    res.status(401).json({ error: 'Invalid authentication token.' });
    return;
  }

  const key = hashToken(idToken);
  const cached = tokenCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    req.user = cached.user;
    next();
    return;
  }

  if (!firebaseApiKey) {
    res.status(500).json({ error: 'Authentication configuration is missing on the server.' });
    return;
  }

  try {
    const lookupRes = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseApiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );

    if (!lookupRes.ok) {
      let reason = `HTTP ${lookupRes.status}`;
      try {
        const errJson = (await lookupRes.json()) as { error?: { message?: string } };
        if (errJson?.error?.message) reason = errJson.error.message;
      } catch {
        // ignore parse error
      }
      console.warn('[HRPilot Auth] Firebase ID token lookup failed:', reason);
      res.status(401).json({
        error: `Session verification failed (${reason}). Please sign in with Google again.`,
        code: 'AUTH_REQUIRED',
      });
      return;
    }

    const data = (await lookupRes.json()) as {
      users?: Array<{ localId?: string; email?: string; displayName?: string }>;
    };
    const account = data.users?.[0];
    if (!account?.localId || !account?.email) {
      console.warn('[HRPilot Auth] Token lookup returned no localId or email.');
      res.status(401).json({
        error: 'Unable to verify your Google account email. Please sign in again.',
        code: 'AUTH_REQUIRED',
      });
      return;
    }

    const verified: VerifiedUser = {
      uid: account.localId,
      email: account.email.toLowerCase(),
      displayName: account.displayName ?? account.email.split('@')[0],
    };

    tokenCache.set(key, { user: verified, expiresAt: Date.now() + 5 * 60 * 1000 });
    req.user = verified;
    next();
  } catch (err) {
    console.error('[HRPilot Auth] Identity Toolkit lookup error:', err instanceof Error ? err.message : err);
    res.status(401).json({
      error: 'Unable to verify authentication session due to a network error. Please try again.',
      code: 'AUTH_REQUIRED',
    });
  }
}

/**
 * Simple in-memory sliding-window rate limiter keyed by user or IP.
 */
const rateBuckets = new Map<string, number[]>();

export function rateLimit(maxRequests: number, windowMs: number) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    const id = req.user?.uid ?? req.ip ?? 'anon';
    const key = `${req.path}:${id}`;
    const now = Date.now();
    const history = (rateBuckets.get(key) ?? []).filter((ts) => now - ts < windowMs);
    if (history.length >= maxRequests) {
      res.status(429).json({ error: 'Too many requests. Please wait a moment and try again.' });
      return;
    }
    history.push(now);
    rateBuckets.set(key, history);
    next();
  };
}
