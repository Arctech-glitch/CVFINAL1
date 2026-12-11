import { clearPrivateDraft } from './state.js';
import {changeSession} from './session-security.js';

// Pinned Firebase Modular Web SDK version (Safeguard #3)
export const FIREBASE_WEB_SDK_VERSION = '11.6.0';
export const EXPECTED_PROJECT_ID = 'cvforge-2c4c1';

const FIREBASE_APP_CDN = `https://www.gstatic.com/firebasejs/${FIREBASE_WEB_SDK_VERSION}/firebase-app.js`;
const FIREBASE_AUTH_CDN = `https://www.gstatic.com/firebasejs/${FIREBASE_WEB_SDK_VERSION}/firebase-auth.js`;

const listeners = new Set();

let authState = {
  status: 'loading', // 'loading' | 'unconfigured' | 'guest' | 'authenticated'
  configured: false,
  user: null, // { uid, email, name, emailVerified, providerId }
  sessionNotice: null,
};

let initPromise = null;
let firebaseSdk = null;
let authInstance = null;
let syncedProfileUid = null;

async function ensureServerUserProfile(fbUser, normalized) {
  if (!fbUser || !normalized?.emailVerified) return;
  if (syncedProfileUid === normalized.uid) return;
  try {
    const idToken = await fbUser.getIdToken();
    const res = await fetch('/api/user', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ name: normalized.name || '' }),
    });
    if (res.ok) {
      syncedProfileUid = normalized.uid;
    }
  } catch {
    // Non-blocking if Firestore service-account credentials are not configured yet locally
  }
}

function notify() {
  const snapshot = getAuthState();
  if(changeSession(snapshot.user?.uid||null))clearPrivateDraft();
  for (const fn of listeners) {
    try {
      fn(snapshot);
    } catch {
      // ignore listener errors
    }
  }
}

export function getAuthState() {
  return {
    ...authState,
    user: authState.user ? { ...authState.user } : null,
  };
}

export function subscribeAuthState(listener) {
  listeners.add(listener);
  listener(getAuthState());
  return () => listeners.delete(listener);
}

export function clearSessionNotice() {
  if (authState.sessionNotice) {
    authState = { ...authState, sessionNotice: null };
    notify();
  }
}

export function mapFirebaseAuthError(error) {
  const code = String(error?.code || '');
  switch (code) {
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/missing-password':
      return 'Please enter your password.';
    case 'auth/weak-password':
      return 'Password must be at least 6 characters long.';
    case 'auth/email-already-in-use':
      return 'An account with this email already exists. Try signing in instead.';
    case 'auth/invalid-credential':
    case 'auth/user-not-found':
    case 'auth/wrong-password':
      return 'Incorrect email or password. Please try again.';
    case 'auth/user-disabled':
      return 'This account has been disabled.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a moment before trying again.';
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return 'Google sign-in was cancelled before completion.';
    case 'auth/popup-blocked':
      return 'Sign-in popup was blocked by your browser. Please allow popups for this site and try again.';
    case 'auth/unauthorized-domain':
      return 'This domain is not yet authorized in Firebase Authentication settings.';
    case 'auth/network-request-failed':
      return 'Network error while contacting Firebase Authentication. Check your connection.';
    case 'auth/requires-recent-login':
      return 'Please sign in again to complete this action.';
    case 'auth/internal-error':
      return 'Authentication service encountered an internal error. Please refresh and try again.';
    default:
      return error?.userMessage || 'Authentication could not be completed. Please try again.';
  }
}

function normalizeClientUser(fbUser, verifiedServerUser = null) {
  if (!fbUser) return null;
  const primaryProvider =
    verifiedServerUser?.signInProvider ||
    fbUser.providerData?.[0]?.providerId ||
    'password';

  return {
    uid: fbUser.uid,
    email: verifiedServerUser?.email || fbUser.email || '',
    name: verifiedServerUser?.name || fbUser.displayName || '',
    emailVerified:
      verifiedServerUser != null
        ? Boolean(verifiedServerUser.emailVerified)
        : Boolean(fbUser.emailVerified),
    providerId: primaryProvider,
  };
}

async function verifySessionWithServer(fbUser, forceRefresh = false) {
  const idToken = await fbUser.getIdToken(forceRefresh);
  const res = await fetch('/api/auth-session', {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${idToken}`,
      Accept: 'application/json',
    },
  });

  let payload = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }

  if (!res.ok) {
    const err = new Error(payload?.error || 'Server session verification failed.');
    err.code = payload?.code || 'auth/session-rejected';
    err.status = res.status;
    throw err;
  }

  return payload?.user || null;
}

async function syncFirebaseUser(fbUser, { forceTokenRefresh = false } = {}) {
  if (!fbUser) {
    authState = {
      ...authState,
      status: 'guest',
      user: null,
    };
    notify();
    return null;
  }

  try {
    const serverUser = await verifySessionWithServer(fbUser, forceTokenRefresh);
    if(authInstance?.currentUser?.uid!==fbUser.uid)return null;
    const normalized = normalizeClientUser(fbUser, serverUser);
    authState = {
      ...authState,
      status: 'authenticated',
      user: normalized,
    };
    notify();
    ensureServerUserProfile(fbUser, normalized);
    return normalized;
  } catch (err) {
    if (err?.status === 401 || err?.status === 403) {
      if (firebaseSdk && authInstance) {
        try {
          await firebaseSdk.signOut(authInstance);
        } catch {
          // ignore signOut failure
        }
      }
      authState = {
        ...authState,
        status: 'guest',
        user: null,
        sessionNotice: err.message || 'Your session expired. Please sign in again.',
      };
      notify();
      return null;
    }

    if(authInstance?.currentUser?.uid!==fbUser.uid)return null;
    // Transient server error: fall back conservatively to client state without granting verified status blindly
    const fallbackUser = normalizeClientUser(fbUser, null);
    authState = {
      ...authState,
      status: 'authenticated',
      user: fallbackUser,
    };
    notify();
    return fallbackUser;
  }
}

export function initAuth() {
  if (initPromise) return initPromise;

  initPromise = (async () => {
    try {
      const res = await fetch('/api/auth-config', {
        method: 'GET',
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) {
        authState = { status: 'unconfigured', configured: false, user: null, sessionNotice: null };
        notify();
        return authState;
      }

      const data = await res.json();
      const cfg = data?.firebaseConfig;
      if (
        !data?.configured ||
        !cfg?.apiKey ||
        cfg?.projectId !== EXPECTED_PROJECT_ID
      ) {
        authState = { status: 'unconfigured', configured: false, user: null, sessionNotice: null };
        notify();
        return authState;
      }

      const [appMod, authMod] = await Promise.all([
        import(FIREBASE_APP_CDN),
        import(FIREBASE_AUTH_CDN),
      ]);

      firebaseSdk = authMod;
      const app = appMod.getApps().length ? appMod.getApp() : appMod.initializeApp(cfg);
      authInstance = authMod.getAuth(app);

      try {
        await authMod.setPersistence(authInstance, authMod.browserSessionPersistence);
      } catch {
        // Ignore if browser restricts localStorage persistence (e.g. strict private mode)
      }

      authState = { ...authState, configured: true };

      await new Promise((resolve) => {
        let firstResolved = false;
        authMod.onAuthStateChanged(authInstance, async (fbUser) => {
          await syncFirebaseUser(fbUser);
          if (!firstResolved) {
            firstResolved = true;
            resolve();
          }
        });
      });

      return getAuthState();
    } catch {
      authState = { status: 'unconfigured', configured: false, user: null, sessionNotice: null };
      notify();
      return getAuthState();
    }
  })();

  return initPromise;
}

function ensureConfigured() {
  if (!authInstance || !firebaseSdk) {
    const err = new Error('Authentication is not configured in this environment.');
    err.userMessage =
      'Firebase Authentication is not configured yet. Add FIREBASE_WEB_API_KEY in local .env to enable sign-in, or continue in Guest mode.';
    throw err;
  }
}

export async function registerWithEmail({ name, email, password }) {
  await initAuth();
  ensureConfigured();

  const cleanName = String(name || '').trim();
  const cleanEmail = String(email || '').trim();
  const cleanPassword = String(password || '');

  if (!cleanName) {
    const err = new Error('Name required');
    err.userMessage = 'Please enter your full name.';
    throw err;
  }
  if (!cleanEmail) {
    const err = new Error('Email required');
    err.code = 'auth/invalid-email';
    throw err;
  }
  if (cleanPassword.length < 6) {
    const err = new Error('Weak password');
    err.code = 'auth/weak-password';
    throw err;
  }

  const cred = await firebaseSdk.createUserWithEmailAndPassword(
    authInstance,
    cleanEmail,
    cleanPassword
  );

  if (cleanName) {
    await firebaseSdk.updateProfile(cred.user, { displayName: cleanName });
  }

  let verificationSent = false;
  try {
    await firebaseSdk.sendEmailVerification(cred.user);
    verificationSent = true;
  } catch {
    verificationSent = false;
  }

  const user = await syncFirebaseUser(cred.user, { forceTokenRefresh: true });
  return { user, verificationSent };
}

export async function loginWithEmail({ email, password }) {
  await initAuth();
  ensureConfigured();

  const cleanEmail = String(email || '').trim();
  const cleanPassword = String(password || '');

  if (!cleanEmail) {
    const err = new Error('Email required');
    err.code = 'auth/invalid-email';
    throw err;
  }
  if (!cleanPassword) {
    const err = new Error('Password required');
    err.code = 'auth/missing-password';
    throw err;
  }

  const cred = await resolveMfa(()=>firebaseSdk.signInWithEmailAndPassword(authInstance,cleanEmail,cleanPassword));
  await cred.user.reload();
  const user = await syncFirebaseUser(cred.user, { forceTokenRefresh: true });
  return { user };
}

export async function loginWithGoogle() {
  await initAuth();
  ensureConfigured();

  const provider = new firebaseSdk.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });

  const cred = await resolveMfa(()=>firebaseSdk.signInWithPopup(authInstance,provider));
  const user = await syncFirebaseUser(cred.user, { forceTokenRefresh: true });
  return { user };
}

export async function resendVerificationEmail() {
  await initAuth();
  ensureConfigured();

  const current = authInstance.currentUser;
  if (!current) {
    const err = new Error('Not signed in');
    err.userMessage = 'Please sign in first to request a verification email.';
    throw err;
  }

  await firebaseSdk.sendEmailVerification(current);
  return true;
}

export async function refreshEmailVerification() {
  await initAuth();
  ensureConfigured();

  const current = authInstance.currentUser;
  if (!current) return null;

  await current.reload();
  return syncFirebaseUser(current, { forceTokenRefresh: true });
}

export async function logoutUser(broadcast=true) {
  if(broadcast) logoutChannel?.postMessage("logout");
  await initAuth();
  if (authInstance && firebaseSdk) {
    await firebaseSdk.signOut(authInstance);
  }
  syncedProfileUid = null;
  clearPrivateDraft();
  changeSession(null);
  authState = {
    ...authState,
    status: authState.configured ? 'guest' : 'unconfigured',
    user: null,
    sessionNotice: null,
  };
  notify();
}

export async function getValidIdToken(forceRefresh = false) {
  await initAuth();
  if (!authInstance?.currentUser) return null;
  return authInstance.currentUser.getIdToken(forceRefresh);
}

const logoutChannel=typeof window!=='undefined'&&typeof BroadcastChannel==='function'?new BroadcastChannel('cvforge-logout-v3'):null;
if(logoutChannel)logoutChannel.onmessage=e=>{if(e.data==='logout')logoutUser(false).catch(()=>{clearPrivateDraft();changeSession(null);});};

async function resolveMfa(signIn){try{return await signIn();}catch(e){if(e.code!=='auth/multi-factor-auth-required')throw e;const resolver=firebaseSdk.getMultiFactorResolver(authInstance,e);const hint=resolver.hints.find(h=>h.factorId==='totp');if(!hint)throw Error('A supported TOTP second factor is required.');const code=window.prompt('Enter your authenticator code');if(!code||!/^\d{6}$/.test(code.trim()))throw Error('Authentication cancelled or invalid code.');return resolver.resolveSignIn(firebaseSdk.TotpMultiFactorGenerator.assertionForSignIn(hint.uid,code.trim()));}}
