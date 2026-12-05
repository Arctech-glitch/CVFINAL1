import { icons } from '../icons.js';
import { escapeHtml } from '../state.js';
import {
  clearSessionNotice,
  getAuthState,
  loginWithEmail,
  loginWithGoogle,
  logoutUser,
  mapFirebaseAuthError,
  refreshEmailVerification,
  registerWithEmail,
  resendVerificationEmail,
} from '../auth.js';

let modalOpen = false;
let activeMode = 'login'; // 'login' | 'register' | 'account'
let busy = false;
let errorText = '';
let infoText = '';
let rootEl = null;
let keydownBound = false;

export function isAuthModalOpen() {
  return modalOpen;
}

export function openAuthModal(preferredMode = 'login') {
  const state = getAuthState();
  clearSessionNotice();
  errorText = '';
  infoText = '';
  busy = false;
  activeMode = state.user ? 'account' : preferredMode === 'register' ? 'register' : 'login';
  modalOpen = true;
  renderAuthModal();
}

export function closeAuthModal() {
  if (!modalOpen) return;
  modalOpen = false;
  busy = false;
  errorText = '';
  infoText = '';
  renderAuthModal();
}

export function mountAuthModalRoot(container) {
  rootEl = container;
  if (!keydownBound) {
    keydownBound = true;
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && modalOpen && !busy) {
        closeAuthModal();
      }
    });
  }
  renderAuthModal();
}

export function syncAuthModalOnStateChange() {
  if (!modalOpen) return;
  const state = getAuthState();
  if (state.user && activeMode !== 'account') {
    activeMode = 'account';
  } else if (!state.user && activeMode === 'account') {
    activeMode = 'login';
  }
  renderAuthModal();
}

function renderGoogleButton(label) {
  return `
    <button type="button" class="cv-btn cv-btn--secondary cv-btn--md cv-btn--full cv-auth-google-btn" id="auth-google-btn" ${busy ? 'disabled' : ''}>
      ${icons.google(18)}
      <span>${escapeHtml(label)}</span>
    </button>`;
}

function renderAccountBody(user) {
  const displayName = user.name || user.email || 'CVForge User';
  const verified = Boolean(user.emailVerified);

  return `
    <div class="cv-auth-account-panel">
      <div class="cv-auth-user-summary">
        <div class="cv-auth-avatar-lg">${escapeHtml((displayName[0] || 'U').toUpperCase())}</div>
        <div class="cv-auth-user-meta">
          <div class="cv-auth-user-name">${escapeHtml(displayName)}</div>
          <div class="cv-auth-user-email">${escapeHtml(user.email || '')}</div>
          <div style="margin-top:6px;">
            ${verified
              ? `<span class="cv-badge cv-badge--sm cv-badge--success">${icons.checkCircle(13)} Email Verified</span>`
              : `<span class="cv-badge cv-badge--sm cv-auth-badge--warn">${icons.mail(13)} Email Verification Pending</span>`}
          </div>
        </div>
      </div>

      ${verified
        ? `<div class="cv-auth-status-box cv-auth-status-box--ok">
            ${icons.shieldCheck(18)}
            <div>
              <strong>Account ready</strong>
              <p>You are signed in with a verified account. Local CV drafting, document import, and PDF export remain available anytime.</p>
            </div>
          </div>`
        : `<div class="cv-auth-status-box cv-auth-status-box--warn">
            ${icons.mail(18)}
            <div>
              <strong>Please verify your email address</strong>
              <p>Check your inbox for <strong>${escapeHtml(user.email)}</strong> and click the verification link, then refresh your status below. You can still use all local CV features in the meantime.</p>
            </div>
          </div>
          <div class="cv-auth-verify-actions">
            <button type="button" class="cv-btn cv-btn--primary cv-btn--md cv-btn--full" id="auth-refresh-verify" ${busy ? 'disabled' : ''}>
              ${busy ? 'Checking status...' : "I've Verified My Email — Refresh"}
            </button>
            <button type="button" class="cv-btn cv-btn--secondary cv-btn--sm cv-btn--full" id="auth-resend-verify" ${busy ? 'disabled' : ''}>
              Resend Verification Email
            </button>
          </div>`}

      <div class="cv-auth-account-footer">
        <button type="button" class="cv-btn cv-btn--ghost cv-btn--sm" id="auth-continue-app" ${busy ? 'disabled' : ''}>Continue to CVForge</button>
        <button type="button" class="cv-btn cv-btn--outline cv-btn--sm cv-auth-signout-btn" id="auth-signout-btn" ${busy ? 'disabled' : ''}>
          ${icons.logOut(15)} Sign Out
        </button>
      </div>
    </div>`;
}

function renderAuthFormBody(configured) {
  const isRegister = activeMode === 'register';

  if (!configured) {
    return `
      <div class="cv-auth-status-box cv-auth-status-box--warn">
        ${icons.alertCircle(18)}
        <div>
          <strong>Sign-in not configured locally</strong>
          <p>Set <code style="font-family:var(--font-mono)">FIREBASE_WEB_API_KEY</code> in your local <code style="font-family:var(--font-mono)">.env</code> file to enable Firebase Authentication. Guest mode remains fully available without signing in.</p>
        </div>
      </div>
      <div style="display:flex;justify-content:flex-end;margin-top:8px;">
        <button type="button" class="cv-btn cv-btn--primary cv-btn--sm" id="auth-continue-guest">Continue as Guest</button>
      </div>`;
  }

  return `
    <div class="cv-auth-tabs" role="tablist">
      <button type="button" role="tab" aria-selected="${!isRegister}" class="cv-auth-tab ${!isRegister ? 'cv-auth-tab--active' : ''}" data-auth-mode="login" ${busy ? 'disabled' : ''}>Sign In</button>
      <button type="button" role="tab" aria-selected="${isRegister}" class="cv-auth-tab ${isRegister ? 'cv-auth-tab--active' : ''}" data-auth-mode="register" ${busy ? 'disabled' : ''}>Create Account</button>
    </div>

    ${renderGoogleButton(isRegister ? 'Continue with Google' : 'Sign in with Google')}

    <div class="cv-auth-divider"><span>or with email</span></div>

    <form id="auth-email-form" class="cv-auth-form" novalidate>
      ${isRegister
        ? `<div class="cv-auth-field">
            <label class="cv-auth-label" for="auth-name">Full Name</label>
            <input id="auth-name" name="name" type="text" autocomplete="name" class="cv-auth-input" placeholder="e.g. Priya Sharma" required ${busy ? 'disabled' : ''} />
          </div>`
        : ''}
      <div class="cv-auth-field">
        <label class="cv-auth-label" for="auth-email">Email Address</label>
        <input id="auth-email" name="email" type="email" autocomplete="email" class="cv-auth-input" placeholder="you@example.com" required ${busy ? 'disabled' : ''} />
      </div>
      <div class="cv-auth-field">
        <label class="cv-auth-label" for="auth-password">Password</label>
        <input id="auth-password" name="password" type="password" autocomplete="${isRegister ? 'new-password' : 'current-password'}" class="cv-auth-input" placeholder="${isRegister ? 'At least 6 characters' : 'Enter your password'}" required ${busy ? 'disabled' : ''} />
      </div>
      <button type="submit" class="cv-btn cv-btn--primary cv-btn--md cv-btn--full" ${busy ? 'disabled' : ''}>
        ${busy ? (isRegister ? 'Creating account...' : 'Signing in...') : isRegister ? 'Create Account & Send Verification' : 'Sign In'}
      </button>
    </form>

    <div class="cv-auth-guest-note">
      <span>No account required for local CV building.</span>
      <button type="button" class="cv-auth-guest-link" id="auth-continue-guest" ${busy ? 'disabled' : ''}>Continue as Guest</button>
    </div>`;
}

export function renderAuthModal() {
  if (!rootEl) return;
  if (!modalOpen) {
    rootEl.innerHTML = '';
    return;
  }

  const state = getAuthState();
  const title = state.user
    ? 'Your CVForge Account'
    : activeMode === 'register'
      ? 'Create your CVForge Account'
      : 'Sign in to CVForge';
  const subtitle = state.user
    ? 'Manage authentication and email verification status'
    : 'Sign in to prepare for cloud features, or continue anytime in Guest mode';

  const feedbackHtml = `
    ${errorText
      ? `<div class="cv-auth-alert cv-auth-alert--error" role="alert">${icons.alertCircle(17)}<span>${escapeHtml(errorText)}</span></div>`
      : ''}
    ${infoText
      ? `<div class="cv-auth-alert cv-auth-alert--info" role="status">${icons.checkCircle(17)}<span>${escapeHtml(infoText)}</span></div>`
      : ''}`;

  rootEl.innerHTML = `
    <div class="cv-print-modal-backdrop cv-auth-modal-backdrop" id="auth-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="auth-modal-title">
      <div class="cv-print-modal cv-auth-modal">
        <div class="cv-print-modal__header">
          <div class="cv-print-modal__header-left">
            <div class="cv-print-modal__icon-wrap">${icons.user(20)}</div>
            <div>
              <h2 class="cv-print-modal__title" id="auth-modal-title">${escapeHtml(title)}</h2>
              <div class="cv-modal-subtitle">${escapeHtml(subtitle)}</div>
            </div>
          </div>
          <button type="button" class="cv-print-modal__close" id="auth-modal-close" aria-label="Close" ${busy ? 'disabled' : ''}>${icons.x(18)}</button>
        </div>
        <div class="cv-print-modal__body cv-auth-modal__body">
          ${feedbackHtml}
          ${state.user ? renderAccountBody(state.user) : renderAuthFormBody(state.configured)}
        </div>
      </div>
    </div>`;

  bindModalEvents();
}

function bindModalEvents() {
  const backdrop = rootEl.querySelector('#auth-modal-backdrop');
  if (backdrop) {
    backdrop.onclick = (e) => {
      if (e.target.id === 'auth-modal-backdrop' && !busy) closeAuthModal();
    };
  }

  const closeBtn = rootEl.querySelector('#auth-modal-close');
  if (closeBtn) closeBtn.onclick = () => { if (!busy) closeAuthModal(); };

  const guestBtn = rootEl.querySelector('#auth-continue-guest');
  if (guestBtn) guestBtn.onclick = () => { if (!busy) closeAuthModal(); };

  const contBtn = rootEl.querySelector('#auth-continue-app');
  if (contBtn) contBtn.onclick = () => { if (!busy) closeAuthModal(); };

  rootEl.querySelectorAll('[data-auth-mode]').forEach((tab) => {
    tab.onclick = () => {
      if (busy) return;
      activeMode = tab.dataset.authMode;
      errorText = '';
      infoText = '';
      renderAuthModal();
    };
  });

  const googleBtn = rootEl.querySelector('#auth-google-btn');
  if (googleBtn) {
    googleBtn.onclick = async () => {
      busy = true;
      errorText = '';
      infoText = '';
      renderAuthModal();
      try {
        const { user } = await loginWithGoogle();
        busy = false;
        if (user?.emailVerified) {
          closeAuthModal();
        } else {
          activeMode = 'account';
          renderAuthModal();
        }
      } catch (err) {
        busy = false;
        errorText = mapFirebaseAuthError(err);
        renderAuthModal();
      }
    };
  }

  const form = rootEl.querySelector('#auth-email-form');
  if (form) {
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (busy) return;
      const fd = new FormData(form);
      const name = String(fd.get('name') || '');
      const email = String(fd.get('email') || '');
      const password = String(fd.get('password') || '');

      busy = true;
      errorText = '';
      infoText = '';
      renderAuthModal();

      try {
        if (activeMode === 'register') {
          const { verificationSent } = await registerWithEmail({ name, email, password });
          busy = false;
          activeMode = 'account';
          infoText = verificationSent
            ? 'Account created! A verification link has been sent to your email.'
            : 'Account created! Click "Resend Verification Email" below if you do not see the email.';
          renderAuthModal();
        } else {
          const { user } = await loginWithEmail({ email, password });
          busy = false;
          if (user?.emailVerified) {
            closeAuthModal();
          } else {
            activeMode = 'account';
            infoText = 'Signed in. Please verify your email address to unlock cloud persistence.';
            renderAuthModal();
          }
        }
      } catch (err) {
        busy = false;
        errorText = mapFirebaseAuthError(err);
        renderAuthModal();
      }
    };
  }

  const resendBtn = rootEl.querySelector('#auth-resend-verify');
  if (resendBtn) {
    resendBtn.onclick = async () => {
      busy = true;
      errorText = '';
      infoText = '';
      renderAuthModal();
      try {
        await resendVerificationEmail();
        busy = false;
        infoText = 'Verification email sent! Please check your inbox and spam folder.';
        renderAuthModal();
      } catch (err) {
        busy = false;
        errorText = mapFirebaseAuthError(err);
        renderAuthModal();
      }
    };
  }

  const refreshBtn = rootEl.querySelector('#auth-refresh-verify');
  if (refreshBtn) {
    refreshBtn.onclick = async () => {
      busy = true;
      errorText = '';
      infoText = '';
      renderAuthModal();
      try {
        const updated = await refreshEmailVerification();
        busy = false;
        if (updated?.emailVerified) {
          infoText = 'Email verified! Your account is now fully active.';
        } else {
          errorText = 'Your email is not marked verified yet. Click the link in your email first, then try again.';
        }
        renderAuthModal();
      } catch (err) {
        busy = false;
        errorText = mapFirebaseAuthError(err);
        renderAuthModal();
      }
    };
  }

  const signOutBtn = rootEl.querySelector('#auth-signout-btn');
  if (signOutBtn) {
    signOutBtn.onclick = async () => {
      busy = true;
      errorText = '';
      infoText = '';
      renderAuthModal();
      try {
        await logoutUser();
        busy = false;
        closeAuthModal();
      } catch (err) {
        busy = false;
        errorText = mapFirebaseAuthError(err);
        renderAuthModal();
      }
    };
  }
}
