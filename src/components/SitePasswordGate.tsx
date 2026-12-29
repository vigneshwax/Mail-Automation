import { useEffect, useState } from 'react';
import { Lock, Eye, EyeOff, Clock, AlertCircle, ShieldCheck } from 'lucide-react';
import { setSiteAccessToken, siteAuthHeaders } from '../lib/siteAccessClient.ts';

interface SiteStatus {
  unlocked: boolean;
  needsSetup: boolean;
  locked: boolean;
  retryAfterSeconds: number;
  lockedUntil: number;
  failedAttempts: number;
  attemptsRemaining: number;
  pauseMinutes: number;
}

interface SitePasswordGateProps {
  onUnlocked: () => void;
}

function formatCountdown(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function SitePasswordGate({ onUnlocked }: SitePasswordGateProps) {
  const [loading, setLoading] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [attemptsRemaining, setAttemptsRemaining] = useState<number>(5);
  const [failedAttempts, setFailedAttempts] = useState<number>(0);
  const [lockedUntil, setLockedUntil] = useState<number>(0);
  const [pauseMinutes, setPauseMinutes] = useState<number>(0);
  const [secondsLeft, setSecondsLeft] = useState<number>(0);

  const fetchStatus = async () => {
    try {
      const res = await fetch('/api/site-auth/status', {
        headers: siteAuthHeaders(),
      });
      if (!res.ok) {
        setError('Unable to check site access status. Please refresh and try again.');
        return;
      }
      const data = (await res.json()) as SiteStatus;
      if (data.unlocked) {
        onUnlocked();
        return;
      }
      setNeedsSetup(Boolean(data.needsSetup));
      setAttemptsRemaining(typeof data.attemptsRemaining === 'number' ? data.attemptsRemaining : 5);
      setFailedAttempts(typeof data.failedAttempts === 'number' ? data.failedAttempts : 0);
      if (data.locked && data.retryAfterSeconds > 0) {
        const until = Date.now() + data.retryAfterSeconds * 1000;
        setLockedUntil(until);
        setSecondsLeft(data.retryAfterSeconds);
        setPauseMinutes(data.pauseMinutes || Math.ceil(data.retryAfterSeconds / 60));
      } else {
        setLockedUntil(0);
        setSecondsLeft(0);
      }
    } catch {
      setError('Network error while contacting server. Please retry.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchStatus();
  }, []);

  // Live 1-second countdown ticker during progressive pause
  useEffect(() => {
    if (!lockedUntil) {
      setSecondsLeft(0);
      return;
    }
    const tick = () => {
      const remaining = Math.ceil((lockedUntil - Date.now()) / 1000);
      if (remaining <= 0) {
        setLockedUntil(0);
        setSecondsLeft(0);
        setError(null);
      } else {
        setSecondsLeft(remaining);
      }
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [lockedUntil]);

  const isLocked = secondsLeft > 0;

  const handleSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password.length < 4) {
      setError('Password must be at least 4 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch('/api/site-auth/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        token?: string;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.token) {
        setError(data.error || 'Unable to set password.');
        await fetchStatus();
        return;
      }
      setSiteAccessToken(data.token);
      setPassword('');
      setConfirmPassword('');
      onUnlocked();
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLocked) return;
    if (!password) {
      setError('Please enter the access password.');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/site-auth/unlock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        token?: string;
        error?: string;
        code?: string;
        locked?: boolean;
        retryAfterSeconds?: number;
        attemptsRemaining?: number;
        failedAttempts?: number;
        pauseMinutes?: number;
      };

      if (data.code === 'SETUP_REQUIRED') {
        setNeedsSetup(true);
        setError(null);
        return;
      }

      if (!res.ok || !data.ok || !data.token) {
        setPassword('');
        if (typeof data.attemptsRemaining === 'number') {
          setAttemptsRemaining(data.attemptsRemaining);
        }
        if (typeof data.failedAttempts === 'number') {
          setFailedAttempts(data.failedAttempts);
        }
        if (data.locked && data.retryAfterSeconds && data.retryAfterSeconds > 0) {
          setLockedUntil(Date.now() + data.retryAfterSeconds * 1000);
          setSecondsLeft(data.retryAfterSeconds);
          setPauseMinutes(data.pauseMinutes || Math.ceil(data.retryAfterSeconds / 60));
        }
        setError(data.error || 'Incorrect password.');
        return;
      }

      setSiteAccessToken(data.token);
      setPassword('');
      onUnlocked();
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="text-center space-y-2">
          <div className="w-7 h-7 border-2 border-slate-300 border-t-indigo-900 rounded-full animate-spin mx-auto" />
          <p className="text-xs text-slate-500">Verifying access...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center px-4 py-10">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-8 shadow-sm space-y-6">
        <div className="text-center space-y-2">
          <div className="w-11 h-11 rounded-xl bg-indigo-50 border border-indigo-100 flex items-center justify-center mx-auto">
            {needsSetup ? (
              <ShieldCheck className="w-5 h-5 text-indigo-900" />
            ) : (
              <Lock className="w-5 h-5 text-indigo-900" />
            )}
          </div>
          <p className="text-lg font-bold tracking-tight text-slate-900 font-display">HRPilot</p>
          <h1 className="text-base font-semibold text-slate-900">
            {needsSetup ? 'Set Site Access Password' : 'Enter Access Password'}
          </h1>
          <p className="text-xs text-slate-500 leading-relaxed">
            {needsSetup
              ? 'First-run setup: create the access password required to open HRPilot.'
              : 'This website is password-protected. Enter the access password to continue.'}
          </p>
        </div>

        {needsSetup ? (
          <form onSubmit={handleSetup} className="space-y-4">
            <div>
              <label htmlFor="setup-pw" className="block text-xs font-medium text-slate-700 mb-1">
                New Access Password
              </label>
              <div className="relative">
                <input
                  id="setup-pw"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter password"
                  autoFocus
                  className="w-full pl-3.5 pr-10 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-700/20 focus:border-indigo-700"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div>
              <label htmlFor="setup-pw-confirm" className="block text-xs font-medium text-slate-700 mb-1">
                Confirm Password
              </label>
              <input
                id="setup-pw-confirm"
                type={showPassword ? 'text' : 'password'}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter password"
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-700/20 focus:border-indigo-700"
              />
            </div>

            {error && (
              <div className="flex items-start gap-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 text-sm font-medium text-white bg-indigo-900 rounded-lg hover:bg-indigo-800 disabled:opacity-60 transition-colors"
            >
              {submitting ? 'Saving password...' : 'Save Password & Unlock'}
            </button>

            <p className="text-[11px] text-slate-400 text-center leading-relaxed">
              For persistence across server restarts, also add <strong>SITE_ACCESS_PASSWORD</strong> in Settings → Secrets.
            </p>
          </form>
        ) : (
          <form onSubmit={handleUnlock} className="space-y-4">
            {isLocked && (
              <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-4 text-center space-y-1.5">
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-900">
                  <Clock className="w-4 h-4 text-amber-700" />
                  <span>Too many incorrect attempts</span>
                </div>
                <p className="text-3xl font-bold font-mono tracking-wider text-amber-900 tabular-nums">
                  {formatCountdown(secondsLeft)}
                </p>
                <p className="text-[11px] text-amber-800">
                  Paused for {pauseMinutes} minute{pauseMinutes === 1 ? '' : 's'} (escalates 1–10 min per wrong attempt after 5 errors).
                </p>
              </div>
            )}

            <div>
              <label htmlFor="site-pw" className="block text-xs font-medium text-slate-700 mb-1">
                Password
              </label>
              <div className="relative">
                <input
                  id="site-pw"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={isLocked || submitting}
                  placeholder={isLocked ? 'Locked during cooldown...' : 'Enter access password'}
                  autoFocus
                  className="w-full pl-3.5 pr-10 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-700/20 focus:border-indigo-700 disabled:bg-slate-100 disabled:text-slate-400"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {!isLocked && failedAttempts > 0 && (
              <div className="flex items-center justify-between text-xs px-1">
                <span className="text-slate-500">Wrong attempts: {failedAttempts}</span>
                <span className="font-medium text-amber-700 tabular-nums">
                  {attemptsRemaining > 0
                    ? `${attemptsRemaining} of 5 left before pause`
                    : 'Next error triggers cooldown pause'}
                </span>
              </div>
            )}

            {error && !isLocked && (
              <div className="flex items-start gap-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={isLocked || submitting}
              className="w-full py-2.5 text-sm font-medium text-white bg-indigo-900 rounded-lg hover:bg-indigo-800 disabled:opacity-50 transition-colors"
            >
              {isLocked
                ? `Try again in ${formatCountdown(secondsLeft)}`
                : submitting
                  ? 'Verifying...'
                  : 'Unlock HRPilot'}
            </button>

            <p className="text-[11px] text-slate-400 text-center">
              After 5 incorrect attempts, each error adds a 1–10 minute pause.
            </p>
          </form>
        )}
      </div>
    </div>
  );
}
