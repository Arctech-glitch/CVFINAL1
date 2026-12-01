import { icons } from './icons.js';
import { renderLandingPage, renderCreatePage, renderTemplatesPage } from './pages/marketing.js';
import { renderImportPage } from './pages/import.js';
import { renderEditorPage } from './pages/editor.js';

let currentCleanup = null;
let mobileMenuOpen = false;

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
          </nav>

          <div class="cv-navbar-actions">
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
            <div class="cv-mobile-drawer__actions">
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
    </div>`;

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
    renderImportPage(pageRoot, navigate);
  } else if (route.segments[0] === 'editor') {
    renderEditorPage(pageRoot, route.segments[1] || 'silicon-modern', navigate);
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
window.addEventListener('DOMContentLoaded', renderRoute);
