import { icons } from './icons.js';
import { escapeHtml } from './state.js';
import { renderLandingPage, renderCreatePage, renderTemplatesPage } from './pages/marketing.js';
import { renderImportPage } from './pages/import.js';
import { renderEditorPage } from './pages/editor.js';
import { renderSavedPage } from './pages/saved.js';
import { saveActiveCVToCloud } from './cloud-api.js';
import {
  clearSessionNotice,
  getAuthState,
  initAuth,
  logoutUser,
  subscribeAuthState,
} from './auth.js';
import {
  mountAuthModalRoot,
  openAuthModal,
  syncAuthModalOnStateChange,
} from './components/auth-modal.js';

let currentCleanup = null;
let mobileMenuOpen = false;
let cloudSaveBusy = false;
let transientToast = null;
let transientToastTimer = null;

function showTransientToast(text, isError = false) {
  clearTimeout(transientToastTimer);
  transientToast = { text, isError };
  updateAuthUiInPlace();
  transientToastTimer = setTimeout(() => {
    transientToast = null;
    updateAuthUiInPlace();
  }, 4200);
}

async function triggerNavbarCloudSave() {
  if (cloudSaveBusy) return;
  cloudSaveBusy = true;
  updateAuthUiInPlace();
  try {
    const saved = await saveActiveCVToCloud({ saveAsNew: false });
    showTransientToast(`Saved “${saved?.cvData?.title || 'CV'}” to Cloud Firestore.`, false);
  } catch (err) {
    showTransientToast(err?.message || 'Could not save CV to Cloud Firestore.', true);
  } finally {
    cloudSaveBusy = false;
    updateAuthUiInPlace();
  }
}

function renderDesktopAuthControls(state, isEditor) {
  if (state.status === 'loading') {
    return `<button type="button" class="cv-btn cv-btn--secondary cv-btn--sm" id="nav-signin-btn">${icons.user(15)} Sign In</button>`;
  }

  if (state.user) {
    const label = state.user.name || state.user.email || 'Account';
    const shortLabel = label.length > 18 ? `${label.slice(0, 17)}…` : label;
    const verified = Boolean(state.user.emailVerified);
    const cloudSaveHtml =
      isEditor && verified
        ? `<button type="button" class="cv-btn cv-btn--outline cv-btn--sm" id="nav-cloud-save-btn" ${cloudSaveBusy ? 'disabled' : ''}>
            ${icons.cloud(15)} ${cloudSaveBusy ? 'Saving...' : 'Save to Cloud'}
          </button>`
        : '';
    return `
      ${cloudSaveHtml}
      <button type="button" class="cv-auth-nav-pill ${verified ? '' : 'cv-auth-nav-pill--unverified'}" id="nav-account-btn" title="${escapeHtml(state.user.email || label)}">
        <span class="cv-auth-nav-avatar">${escapeHtml((label[0] || 'U').toUpperCase())}</span>
        <span class="cv-auth-nav-name">${escapeHtml(shortLabel)}</span>
        <span class="cv-auth-nav-dot ${verified ? 'cv-auth-nav-dot--ok' : 'cv-auth-nav-dot--warn'}" title="${verified ? 'Email verified' : 'Email verification pending'}"></span>
        ${verified ? '' : '<span class="cv-auth-verify-chip">Verify</span>'}
      </button>
      <button type="button" class="cv-btn cv-btn--ghost cv-btn--sm" id="nav-signout-btn" title="Sign Out">${icons.logOut(15)}</button>`;
  }

  return `<button type="button" class="cv-btn cv-btn--secondary cv-btn--sm" id="nav-signin-btn">${icons.user(15)} Sign In</button>`;
}

function renderMobileAuthControls(state, isEditor) {
  if (state.user) {
    const label = state.user.name || state.user.email || 'Account';
    const verified = Boolean(state.user.emailVerified);
    const mobCloudSave =
      isEditor && verified
        ? `<button type="button" class="cv-btn cv-btn--outline cv-btn--md cv-btn--full" id="mob-cloud-save-btn" ${cloudSaveBusy ? 'disabled' : ''}>
            ${icons.cloud(16)} ${cloudSaveBusy ? 'Saving...' : 'Save Active CV to Cloud'}
          </button>`
        : '';
    return `
      ${mobCloudSave}
      <button type="button" class="cv-btn cv-btn--secondary cv-btn--md cv-btn--full" id="mob-account-btn">
        ${icons.user(16)}
        <span>${escapeHtml(label)} (${verified ? 'Verified' : 'Verify Email'})</span>
      </button>
      <button type="button" class="cv-btn cv-btn--ghost cv-btn--sm cv-btn--full" id="mob-signout-btn">
        ${icons.logOut(15)} Sign Out
      </button>`;
  }
  return `
    <button type="button" class="cv-btn cv-btn--secondary cv-btn--md cv-btn--full" id="mob-signin-btn">
      ${icons.user(16)} Sign In / Create Account
    </button>`;
}

function updateAuthUiInPlace() {
  const state = getAuthState();
  const route = parseRoute();
  const isEditor = route.segments[0] === 'editor';
  const deskContainer = document.getElementById('nav-auth-desktop');
  const mobContainer = document.getElementById('nav-auth-mobile');
  const toastContainer = document.getElementById('auth-session-toast-root');

  if (deskContainer) {
    deskContainer.innerHTML = renderDesktopAuthControls(state, isEditor);
    const signInBtn = deskContainer.querySelector('#nav-signin-btn');
    if (signInBtn) signInBtn.onclick = () => openAuthModal('login');
    const cloudSaveBtn = deskContainer.querySelector('#nav-cloud-save-btn');
    if (cloudSaveBtn) cloudSaveBtn.onclick = () => triggerNavbarCloudSave();
    const acctBtn = deskContainer.querySelector('#nav-account-btn');
    if (acctBtn) acctBtn.onclick = () => openAuthModal('account');
    const signOutBtn = deskContainer.querySelector('#nav-signout-btn');
    if (signOutBtn) signOutBtn.onclick = () => logoutUser();
  }

  if (mobContainer) {
    mobContainer.innerHTML = renderMobileAuthControls(state, isEditor);
    const closeDrawer = () => {
      mobileMenuOpen = false;
      const drawer = document.getElementById('nav-mobile-drawer');
      const toggleBtn = document.getElementById('nav-mobile-toggle');
      if (drawer) drawer.classList.remove('open');
      if (toggleBtn) toggleBtn.innerHTML = icons.menu(24);
    };
    const mobSignIn = mobContainer.querySelector('#mob-signin-btn');
    if (mobSignIn) mobSignIn.onclick = () => { closeDrawer(); openAuthModal('login'); };
    const mobCloudSave = mobContainer.querySelector('#mob-cloud-save-btn');
    if (mobCloudSave) mobCloudSave.onclick = () => { closeDrawer(); triggerNavbarCloudSave(); };
    const mobAcct = mobContainer.querySelector('#mob-account-btn');
    if (mobAcct) mobAcct.onclick = () => { closeDrawer(); openAuthModal('account'); };
    const mobOut = mobContainer.querySelector('#mob-signout-btn');
    if (mobOut) mobOut.onclick = () => { closeDrawer(); logoutUser(); };
  }

  if (toastContainer) {
    const activeMessage = transientToast?.text || state.sessionNotice || '';
    const isErr = Boolean(transientToast ? transientToast.isError : true);
    if (activeMessage) {
      toastContainer.innerHTML = `
        <div class="cv-auth-toast ${isErr ? '' : 'cv-auth-toast--ok'}" role="status">
          ${isErr ? icons.alertCircle(16) : icons.checkCircle(16)}
          <span>${escapeHtml(activeMessage)}</span>
          <button type="button" class="cv-auth-toast__close" id="auth-toast-dismiss" aria-label="Dismiss">${icons.x(14)}</button>
        </div>`;
      const dismissBtn = toastContainer.querySelector('#auth-toast-dismiss');
      if (dismissBtn) {
        dismissBtn.onclick = () => {
          transientToast = null;
          clearSessionNotice();
          updateAuthUiInPlace();
        };
      }
    } else {
      toastContainer.innerHTML = '';
    }
  }

  syncAuthModalOnStateChange();
}

function parseRoute() {
  const hash = window.location.hash || '#/';
  const clean = hash.replace(/^#/, '');
  const [pathPart, queryPart] = clean.split('?');
  const segments = pathPart.split('/').filter(Boolean);
  const query = new URLSearchParams(queryPart || '');
  return { path: '/' + segments.join('/'), segments, query };
}

function navigate(hash) {
  window.location.hash = hash;
}

function renderShell(route) {
  const isEditor = route.segments[0] === 'editor';
  const app = document.getElementById('root');

  const navItem = (href, label, active) =>
    `<a href="${href}" class="cv-nav-link ${active ? 'cv-nav-link--active' : ''}">${label}</a>`;

  const mobileNavItem = (href, label, active) =>
    `<a href="${href}" class="cv-mobile-link ${active ? 'cv-mobile-link--active' : ''}">${label}</a>`;

  app.innerHTML = `
    <div class="cv-app-shell ${isEditor ? 'cv-app-shell--editor' : ''}">
      <header class="cv-navbar-header">
        <div class="container cv-navbar">
          <a href="#/" class="cv-brand" aria-label="CVForge Home">
            ${icons.logoMark(32)}
            <span>CV<span class="cv-brand__accent">Forge</span></span>
          </a>

          <nav class="cv-nav-links" aria-label="Main Navigation">
            ${navItem('#/', 'Home', route.path === '/')}
            ${navItem('#/templates', 'Templates', route.segments[0] === 'templates')}
            ${navItem('#/create', 'Create CV', route.segments[0] === 'create')}
            ${navItem('#/import', 'Import Document', route.segments[0] === 'import')}
            ${navItem('#/saved', 'Saved CVs', route.segments[0] === 'saved')}
          </nav>

          <div class="cv-navbar-actions">
            <div id="nav-auth-desktop" class="cv-nav-auth-slot"></div>
            <a href="#/create" class="cv-btn cv-btn--primary cv-btn--sm">${icons.plus(16)} Create my CV</a>
          </div>

          <button type="button" class="cv-mobile-toggle" id="nav-mobile-toggle" aria-label="Toggle Menu">
            ${mobileMenuOpen ? icons.x(24) : icons.menu(24)}
          </button>
        </div>

        <div class="cv-mobile-drawer ${mobileMenuOpen ? 'open' : ''}" id="nav-mobile-drawer">
          <nav class="cv-mobile-nav">
            ${mobileNavItem('#/', 'Home', route.path === '/')}
            ${mobileNavItem('#/templates', 'Templates', route.segments[0] === 'templates')}
            ${mobileNavItem('#/create', 'Create CV', route.segments[0] === 'create')}
            ${mobileNavItem('#/import', 'Import Document', route.segments[0] === 'import')}
            ${mobileNavItem('#/saved', 'Saved CVs', route.segments[0] === 'saved')}
            <div class="cv-mobile-drawer__actions">
              <div id="nav-auth-mobile" class="cv-mobile-auth-slot"></div>
              <a href="#/create" class="cv-btn cv-btn--primary cv-btn--md cv-btn--full">${icons.plus(16)} Create my CV</a>
            </div>
          </nav>
        </div>
      </header>

      <main id="page-root" class="cv-main-content ${isEditor ? 'cv-main-content--editor' : ''}"></main>

      ${isEditor
        ? ''
        : `<footer class="cv-footer">
            <div class="container">
              <div class="cv-footer__top">
                <div class="cv-footer__brand-col">
                  <a href="#/" class="cv-brand">${icons.logoMark(28)}<span>CV<span class="cv-brand__accent">Forge</span></span></a>
                  <p class="cv-footer__tagline">Build a CV that opens doors. Professional, modern, and ATS-optimized resume builder designed for ambitious professionals.</p>
                  <div class="cv-footer__privacy-badge">${icons.shieldCheck(16)} <span>Local Draft Storage • Server-Protected Extraction</span></div>
                </div>
                <div class="cv-footer__nav-grid">
                  <div class="cv-footer__col">
                    <h3 class="cv-footer__heading">Navigation</h3>
                    <ul class="cv-footer__list">
                      <li><a href="#/">Home</a></li>
                      <li><a href="#/templates">Template Gallery</a></li>
                      <li><a href="#/create">Create New CV</a></li>
                      <li><a href="#/import">Import Existing Document</a></li>
                      <li><a href="#/editor/silicon-modern">Live Editor Preview</a></li>
                    </ul>
                  </div>
                  <div class="cv-footer__col">
                    <h3 class="cv-footer__heading">Core Features</h3>
                    <ul class="cv-footer__list">
                      <li><a href="#/templates">10 Designer Templates</a></li>
                      <li><a href="#/create">ATS-Optimized Formatting</a></li>
                      <li><a href="#/editor/silicon-modern">Rich-Text Editing</a></li>
                      <li><a href="#/import">Document Import (PDF/DOCX)</a></li>
                      <li><a href="#/editor/silicon-modern">Pixel-Perfect PDF Export</a></li>
                    </ul>
                  </div>
                  <div class="cv-footer__col">
                    <h3 class="cv-footer__heading">Template Styles</h3>
                    <ul class="cv-footer__list">
                      <li><a href="#/templates?filter=modern">Modern Tech</a></li>
                      <li><a href="#/templates?filter=executive">Executive &amp; Leadership</a></li>
                      <li><a href="#/templates?filter=minimal">Minimal Clean</a></li>
                      <li><a href="#/templates?filter=academic">Academic &amp; Research</a></li>
                      <li><a href="#/templates?filter=creative">Creative Portfolio</a></li>
                    </ul>
                  </div>
                </div>
              </div>
              <div class="cv-footer__bottom">
                <p class="cv-footer__copyright">© ${new Date().getFullYear()} CVForge. Crafted for excellence.</p>
                <div class="cv-footer__highlights">
                  <span>${icons.sparkles(14)} Zero client bloat</span>
                  <span class="cv-footer__separator">•</span>
                  <span>ATS-ready layouts</span>
                  <span class="cv-footer__separator">•</span>
                  <span>Instant local storage</span>
                </div>
              </div>
            </div>
          </footer>`}
      <div id="auth-modal-root"></div>
      <div id="auth-session-toast-root"></div>
    </div>`;

  mountAuthModalRoot(document.getElementById('auth-modal-root'));
  updateAuthUiInPlace();

  const toggleBtn = document.getElementById('nav-mobile-toggle');
  const drawer = document.getElementById('nav-mobile-drawer');
  if (toggleBtn) {
    toggleBtn.onclick = () => {
      mobileMenuOpen = !mobileMenuOpen;
      drawer.classList.toggle('open', mobileMenuOpen);
      toggleBtn.innerHTML = mobileMenuOpen ? icons.x(24) : icons.menu(24);
    };
  }
  if (drawer) {
    drawer.onclick = (e) => {
      if (e.target.id === 'nav-mobile-drawer' || e.target.closest('a')) {
        mobileMenuOpen = false;
        drawer.classList.remove('open');
        if (toggleBtn) toggleBtn.innerHTML = icons.menu(24);
      }
    };
  }
}

function renderRoute() {
  if (typeof currentCleanup === 'function') {
    currentCleanup();
    currentCleanup = null;
  }
  mobileMenuOpen = false;

  const route = parseRoute();
  renderShell(route);
  const pageRoot = document.getElementById('page-root');

  if (route.path === '/' || route.segments.length === 0) {
    renderLandingPage(pageRoot);
  } else if (route.segments[0] === 'templates') {
    currentCleanup = renderTemplatesPage(pageRoot, route.query.get('filter') || 'all');
  } else if (route.segments[0] === 'create') {
    renderCreatePage(pageRoot);
  } else if (route.segments[0] === 'import') {
    currentCleanup = renderImportPage(pageRoot, navigate);
  } else if (route.segments[0] === 'saved') {
    currentCleanup = renderSavedPage(pageRoot, navigate);
  } else if (route.segments[0] === 'editor') {
    currentCleanup=renderEditorPage(pageRoot, route.segments[1] || 'silicon-modern', navigate);
  } else {
    pageRoot.innerHTML = `
      <div style="text-align:center;padding:96px 24px">
        <h1 style="margin-bottom:12px">Page Not Found</h1>
        <p style="margin-bottom:24px">The page you requested does not exist.</p>
        <a href="#/" class="cv-btn cv-btn--primary cv-btn--md">Return Home</a>
      </div>`;
  }

  window.scrollTo(0, 0);
}

window.addEventListener('hashchange', renderRoute);
window.addEventListener('DOMContentLoaded', () => {
  renderRoute();
  let uid=null;subscribeAuthState(s=>{const next=s.user?.uid||null;if(next!==uid){uid=next;location.hash='#/saved';renderRoute();}else updateAuthUiInPlace();});
  initAuth();
});
