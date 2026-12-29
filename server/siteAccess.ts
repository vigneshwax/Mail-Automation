import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';

const FREE_ATTEMPTS = 5;
const MIN_PAUSE_MINUTES = 1;
const MAX_PAUSE_MINUTES = 10;
const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const MAX_TRACKED_IPS = 2000;

interface AttemptState {
  failedAttempts: number;
  lockedUntil: number;
  lastPauseMinutes: number;
}

const attemptBuckets = new Map<string, AttemptState>();
const activeSessions = new Map<string, number>(); // sha256(token) -> expiresAt

// One-time in-memory fallback hash (only used when process.env.SITE_ACCESS_PASSWORD is unset)
let claimedSalt: Buffer | null = null;
let claimedHash: Buffer | null = null;

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function getClientKey(req: Request): string {
  return String(req.ip || req.socket?.remoteAddress || 'unknown').trim();
}

function getEnvPassword(): string {
  return String(process.env.SITE_ACCESS_PASSWORD ?? '');
}

function verifyAgainstEnvPassword(input: string, envPass: string): boolean {
  const a = crypto.createHash('sha256').update(input, 'utf8').digest();
  const b = crypto.createHash('sha256').update(envPass, 'utf8').digest();
  return crypto.timingSafeEqual(a, b);
}

function verifyAgainstClaimedHash(input: string): boolean {
  if (!claimedSalt || !claimedHash) return false;
  const derived = crypto.scryptSync(input, claimedSalt, claimedHash.length);
  return crypto.timingSafeEqual(derived, claimedHash);
}

export function isSitePasswordConfigured(): boolean {
  return getEnvPassword().length > 0 || (claimedSalt !== null && claimedHash !== null);
}

export function needsFirstRunSetup(): boolean {
  return !isSitePasswordConfigured();
}

export function setupFirstRunPassword(rawPassword: string): { ok: true } | { ok: false; error: string } {
  if (getEnvPassword().length > 0) {
    return { ok: false, error: 'A site password is already configured via server secrets.' };
  }
  if (claimedSalt !== null && claimedHash !== null) {
    return { ok: false, error: 'The site password has already been claimed.' };
  }
  const clean = String(rawPassword ?? '');
  if (clean.length < 4 || clean.length > 128) {
    return { ok: false, error: 'Password must be between 4 and 128 characters.' };
  }
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(clean, salt, 64);
  claimedSalt = salt;
  claimedHash = hash;
  return { ok: true };
}

function verifyPassword(input: string): boolean {
  const envPass = getEnvPassword();
  // Configured process.env secret always overrides any claimed fallback hash
  if (envPass.length > 0) {
    return verifyAgainstEnvPassword(input, envPass);
  }
  return verifyAgainstClaimedHash(input);
}

function getOrCreateAttemptState(clientKey: string): AttemptState {
  let state = attemptBuckets.get(clientKey);
  if (!state) {
    if (attemptBuckets.size >= MAX_TRACKED_IPS) {
      const oldestKey = attemptBuckets.keys().next().value;
      if (oldestKey) attemptBuckets.delete(oldestKey);
    }
    state = { failedAttempts: 0, lockedUntil: 0, lastPauseMinutes: 0 };
    attemptBuckets.set(clientKey, state);
  }
  return state;
}

export function getLockStatus(req: Request) {
  const clientKey = getClientKey(req);
  const state = attemptBuckets.get(clientKey);
  const now = Date.now();

  if (!state) {
    return {
      locked: false,
      retryAfterSeconds: 0,
      lockedUntil: 0,
      failedAttempts: 0,
      attemptsRemaining: FREE_ATTEMPTS,
      pauseMinutes: 0,
    };
  }

  const remainingMs = state.lockedUntil - now;
  const locked = remainingMs > 0;
  return {
    locked,
    retryAfterSeconds: locked ? Math.ceil(remainingMs / 1000) : 0,
    lockedUntil: locked ? state.lockedUntil : 0,
    failedAttempts: state.failedAttempts,
    attemptsRemaining: Math.max(0, FREE_ATTEMPTS - state.failedAttempts),
    pauseMinutes: locked ? state.lastPauseMinutes : 0,
  };
}

function createSiteSession(): string {
  const now = Date.now();
  // Prune expired sessions lazily
  for (const [k, exp] of activeSessions.entries()) {
    if (exp <= now) activeSessions.delete(k);
  }
  const token = crypto.randomBytes(32).toString('base64url');
  activeSessions.set(hashToken(token), now + SESSION_TTL_MS);
  return token;
}

export function extractSiteAccessToken(req: Request): string {
  const headerToken = String(req.headers['x-site-access-token'] ?? '').trim();
  if (headerToken) return headerToken;
  return '';
}

export function isValidSiteSession(req: Request): boolean {
  const token = extractSiteAccessToken(req);
  if (!token || token.length < 20) return false;
  const key = hashToken(token);
  const expiresAt = activeSessions.get(key);
  if (!expiresAt) return false;
  if (expiresAt <= Date.now()) {
    activeSessions.delete(key);
    return false;
  }
  return true;
}

export function revokeSiteSession(req: Request): void {
  const token = extractSiteAccessToken(req);
  if (!token) return;
  activeSessions.delete(hashToken(token));
}

export function attemptSiteUnlock(req: Request, rawPassword: string) {
  const clientKey = getClientKey(req);
  const now = Date.now();
  const state = getOrCreateAttemptState(clientKey);

  // Enforce active cooldown pause before checking password
  if (state.lockedUntil > now) {
    const retryAfterSeconds = Math.ceil((state.lockedUntil - now) / 1000);
    return {
      ok: false as const,
      status: 429,
      locked: true,
      retryAfterSeconds,
      lockedUntil: state.lockedUntil,
      failedAttempts: state.failedAttempts,
      attemptsRemaining: 0,
      pauseMinutes: state.lastPauseMinutes,
      error: `Too many incorrect attempts. Please wait ${retryAfterSeconds}s before trying again.`,
    };
  }

  const clean = String(rawPassword ?? '');
  if (verifyPassword(clean)) {
    attemptBuckets.delete(clientKey);
    const token = createSiteSession();
    return {
      ok: true as const,
      token,
      expiresInSeconds: Math.floor(SESSION_TTL_MS / 1000),
    };
  }

  state.failedAttempts += 1;
  const attemptsRemaining = Math.max(0, FREE_ATTEMPTS - state.failedAttempts);

  // After 5 wrong attempts, add an escalating 1–10 minute pause for every error
  if (state.failedAttempts >= FREE_ATTEMPTS) {
    const pauseMinutes = Math.min(
      MAX_PAUSE_MINUTES,
      Math.max(MIN_PAUSE_MINUTES, state.failedAttempts - FREE_ATTEMPTS + 1)
    );
    state.lastPauseMinutes = pauseMinutes;
    state.lockedUntil = now + pauseMinutes * 60_000;
    const retryAfterSeconds = pauseMinutes * 60;

    return {
      ok: false as const,
      status: 429,
      locked: true,
      retryAfterSeconds,
      lockedUntil: state.lockedUntil,
      failedAttempts: state.failedAttempts,
      attemptsRemaining: 0,
      pauseMinutes,
      error: `Incorrect password. Account paused for ${pauseMinutes} minute${pauseMinutes > 1 ? 's' : ''}.`,
    };
  }

  return {
    ok: false as const,
    status: 401,
    locked: false,
    retryAfterSeconds: 0,
    lockedUntil: 0,
    failedAttempts: state.failedAttempts,
    attemptsRemaining,
    pauseMinutes: 0,
    error: `Incorrect password. ${attemptsRemaining} attempt${attemptsRemaining === 1 ? '' : 's'} remaining before pause.`,
  };
}

export function requireSiteAccess(req: Request, res: Response, next: NextFunction) {
  if (!isValidSiteSession(req)) {
    res.status(401).json({
      error: 'Site password verification is required.',
      code: 'SITE_ACCESS_REQUIRED',
    });
    return;
  }
  next();
}
