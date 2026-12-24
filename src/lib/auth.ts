import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

export const GOOGLE_WORKSPACE_SCOPES = [
  'https://www.googleapis.com/auth/gmail.compose',
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/drive.file',
];

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);

function buildGoogleProvider(forceConsent: boolean): GoogleAuthProvider {
  const p = new GoogleAuthProvider();
  for (const scope of GOOGLE_WORKSPACE_SCOPES) {
    p.addScope(scope);
  }
  if (forceConsent) {
    p.setCustomParameters({ prompt: 'select_account consent' });
  }
  return p;
}

const defaultProvider = buildGoogleProvider(false);
const consentProvider = buildGoogleProvider(true);

let isSigningIn = false;
// Google OAuth access token is held strictly in JS memory (never localStorage or sessionStorage).
let cachedAccessToken: string | null = null;

function formatFirebaseAuthError(err: unknown): string {
  const code = (err as { code?: string })?.code || '';
  switch (code) {
    case 'auth/popup-blocked':
      return 'Sign-in pop-up was blocked by your browser. Please allow pop-ups for this site and click Sign in with Google again.';
    case 'auth/popup-closed-by-user':
      return 'Sign-in pop-up was closed before completing. Please try again and approve the requested permissions.';
    case 'auth/cancelled-popup-request':
      return 'Another sign-in pop-up was already open. Please close extra pop-ups and try again.';
    case 'auth/unauthorized-domain':
      return `This app domain (${window.location.hostname}) is not authorized in Firebase Authentication. Add it to Firebase Console -> Authentication -> Settings -> Authorized domains.`;
    case 'auth/operation-not-allowed':
      return 'Google Sign-In is disabled in Firebase Authentication. Enable the Google provider in Firebase Console.';
    case 'auth/network-request-failed':
      return 'Network error while connecting to Google sign-in. Check your internet connection and try again.';
    case 'auth/internal-error':
      return 'Google sign-in encountered a temporary internal error (often caused by blocked third-party cookies or popup restrictions). Try allowing pop-ups or opening the app in a standalone tab.';
    default:
      if (err instanceof Error && err.message) {
        return code ? `${err.message} (${code})` : err.message;
      }
      return 'Sign-in was cancelled or blocked. Please allow pop-ups and try again.';
  }
}

export function initAuth(
  onAuthSuccess: (user: User, accessToken: string) => void,
  onAuthFailure: () => void
) {
  return onAuthStateChanged(auth, (user: User | null) => {
    if (user) {
      if (cachedAccessToken) {
        onAuthSuccess(user, cachedAccessToken);
      } else if (!isSigningIn) {
        cachedAccessToken = null;
        onAuthFailure();
      }
    } else {
      cachedAccessToken = null;
      onAuthFailure();
    }
  });
}

export async function googleSignIn(
  options: { forceConsent?: boolean } = {}
): Promise<{ user: User; accessToken: string }> {
  isSigningIn = true;
  try {
    const activeProvider = options.forceConsent ? consentProvider : defaultProvider;
    const result = await signInWithPopup(auth, activeProvider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error(
        'Google sign-in completed, but no Google Workspace access token was returned. Please grant Google Sheets, Drive, and Gmail permissions.'
      );
    }
    cachedAccessToken = credential.accessToken;
    return { user: result.user, accessToken: cachedAccessToken };
  } catch (err) {
    throw new Error(formatFirebaseAuthError(err));
  } finally {
    isSigningIn = false;
  }
}

export async function getAccessToken(): Promise<string | null> {
  return cachedAccessToken;
}

export async function getIdToken(forceRefresh = false): Promise<string | null> {
  if (!auth.currentUser) return null;
  try {
    return await auth.currentUser.getIdToken(forceRefresh);
  } catch {
    return null;
  }
}

export async function logout(): Promise<void> {
  cachedAccessToken = null;
  await auth.signOut();
}

export function clearCachedAccessToken(): void {
  cachedAccessToken = null;
}
