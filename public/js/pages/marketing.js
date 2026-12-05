import { icons } from '../icons.js';
import { TEMPLATES_REGISTRY, getTemplateById } from '../templates.js';
import { DEFAULT_CV_DATA, escapeHtml } from '../state.js';
import { renderCVHtml } from '../renderer.js';

export function renderLandingPage(root) {
  const featured = [
    { id: 'apex-executive', name: 'Executive Prestige', category: 'Leadership & Strategy', tag: 'Executive', color: '#1e3a8a' },
    { id: 'silicon-modern', name: 'Silicon Elite', category: 'Tech & Engineering', tag: 'Most Popular', color: '#2563eb' },
    { id: 'nordic-minimal', name: 'Swiss Editorial', category: 'Minimalist & Design', tag: 'ATS Optimized', color: '#0f172a' },
    { id: 'oxford-academic', name: 'Academic Research', category: 'Academia & Science', tag: 'Comprehensive', color: '#0f766e' },
  ];

  root.innerHTML = `
    <div class="cv-landing">
      <section class="cv-hero-section">
        <div class="container">
          <div class="cv-hero-grid">
            <div class="cv-hero-content">
              <span class="cv-badge cv-badge--md cv-badge--accent">${icons.sparkles(14)} Built for modern ATS scanners &amp; recruiters</span>
              <h1 class="cv-hero-title">Build a CV that <span class="cv-hero-title__highlight">opens doors.</span></h1>
              <p class="cv-hero-subtitle">
                Craft a standout, ATS-optimized curriculum vitae in minutes. Choose from designer templates,
                tailor your narrative with rich-text controls, extract details from existing documents, and export pixel-perfect PDFs.
              </p>
              <div class="cv-hero-actions">
                <a href="#/create" class="cv-btn cv-btn--primary cv-btn--lg">Create my CV ${icons.arrowRight(18)}</a>
                <a href="#/templates" class="cv-btn cv-btn--secondary cv-btn--lg">${icons.layers(18)} Explore templates</a>
              </div>
              <div class="cv-hero-trust-list">
                <span class="cv-trust-item">${icons.checkCircle(16)} Free &amp; Instant</span>
                <span class="cv-trust-item">${icons.checkCircle(16)} ATS-Friendly Formatting</span>
                <span class="cv-trust-item">${icons.checkCircle(16)} No Sign-Up Needed</span>
              </div>
            </div>

            <div class="cv-hero-visual" aria-hidden="true">
              <div class="cv-mockup-wrapper">
                <div class="cv-mockup-badge">${icons.sparkles(14)} 98% ATS Match Rating</div>
                <div class="cv-resume-sheet">
                  <div class="cv-sheet-header">
                    <div class="cv-sheet-avatar">AM</div>
                    <div>
                      <div class="cv-sheet-name">Alex Morgan</div>
                      <div class="cv-sheet-role">Staff Software Engineer</div>
                      <div class="cv-sheet-contact">San Francisco, CA • alex.morgan@example.com • github.com/alexm</div>
                    </div>
                  </div>
                  <div>
                    <div class="cv-sheet-section-title">Professional Summary</div>
                    <p class="cv-sheet-text">High-impact engineer with 8+ years architecting scalable cloud systems and leading cross-functional product teams. Specialized in TypeScript, React, and distributed microservices.</p>
                  </div>
                  <div>
                    <div class="cv-sheet-section-title">Experience</div>
                    <div class="cv-sheet-item">
                      <div class="cv-sheet-item-row"><span class="cv-sheet-item-bold">Lead Platform Architect</span><span class="cv-sheet-item-meta">2021 — Present</span></div>
                      <div class="cv-sheet-item-sub">Vanguard Systems • San Francisco, CA</div>
                      <ul class="cv-sheet-bullets">
                        <li>Scaled core API throughput by 340% serving 45M+ daily requests.</li>
                        <li>Spearheaded design system migration reducing UI release cycles by 60%.</li>
                      </ul>
                    </div>
                    <div class="cv-sheet-item">
                      <div class="cv-sheet-item-row"><span class="cv-sheet-item-bold">Senior Full Stack Engineer</span><span class="cv-sheet-item-meta">2018 — 2021</span></div>
                      <div class="cv-sheet-item-sub">CloudScale Technologies</div>
                    </div>
                  </div>
                  <div>
                    <div class="cv-sheet-section-title">Core Competencies</div>
                    <div class="cv-sheet-tags"><span>TypeScript</span><span>React</span><span>Next.js</span><span>System Design</span><span>PostgreSQL</span><span>Cloud Architecture</span></div>
                  </div>
                </div>
                <div class="cv-mockup-floating-pill">${icons.download(16)} <span>Pixel-Perfect Vector PDF</span></div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section class="cv-stats-section">
        <div class="container">
          <div class="cv-stats-grid">
            <div class="cv-stat-box"><div class="cv-stat-number">50</div><div class="cv-stat-label">Designer Templates</div></div>
            <div class="cv-stat-divider"></div>
            <div class="cv-stat-box"><div class="cv-stat-number">100%</div><div class="cv-stat-label">ATS Parser Fidelity</div></div>
            <div class="cv-stat-divider"></div>
            <div class="cv-stat-box"><div class="cv-stat-number">&lt; 5m</div><div class="cv-stat-label">Average Build Time</div></div>
            <div class="cv-stat-divider"></div>
            <div class="cv-stat-box"><div class="cv-stat-number">0</div><div class="cv-stat-label">Paywalls or Subscriptions</div></div>
          </div>
        </div>
      </section>

      <section class="cv-features-section">
        <div class="container">
          <div class="cv-section-header">
            <span class="cv-badge cv-badge--md cv-badge--accent">Everything You Need</span>
            <h2 class="cv-section-title">Engineered for job seekers who want results</h2>
            <p class="cv-section-subtitle">CVForge pairs professional typographical standards with effortless controls so your skills and career trajectory shine on every recruiter's screen.</p>
          </div>
          <div class="cv-features-grid">
            <div class="cv-card cv-card--interactive cv-card--p-lg cv-feature-card">
              <div class="cv-feature-icon-wrapper">${icons.layers(24)}</div>
              <h3 class="cv-feature-card__title">50 Designer Templates</h3>
              <p class="cv-feature-card__desc">Curated for tech, executive leadership, finance, academia, and creative fields with strict ATS readability.</p>
              <ul class="cv-feature-card__checklist">
                <li>${icons.checkCircle(16)} 1-page &amp; multi-page optimized</li>
                <li>${icons.checkCircle(16)} Clean visual hierarchy</li>
                <li>${icons.checkCircle(16)} Industry-specific structure</li>
              </ul>
              <a href="#/templates" class="cv-btn cv-btn--outline cv-btn--sm">Browse templates ${icons.arrowRight(14)}</a>
            </div>
            <div class="cv-card cv-card--interactive cv-card--p-lg cv-feature-card">
              <div class="cv-feature-icon-wrapper">${icons.edit3(24)}</div>
              <h3 class="cv-feature-card__title">Rich-Text Editing</h3>
              <p class="cv-feature-card__desc">Format your achievements with real-time feedback, bold keywords, bullet lists, and instant live preview.</p>
              <ul class="cv-feature-card__checklist">
                <li>${icons.checkCircle(16)} Instant side-by-side preview</li>
                <li>${icons.checkCircle(16)} Easy item reordering</li>
                <li>${icons.checkCircle(16)} Custom typography &amp; color</li>
              </ul>
              <a href="#/editor/silicon-modern" class="cv-btn cv-btn--outline cv-btn--sm">Try live editor ${icons.arrowRight(14)}</a>
            </div>
            <div class="cv-card cv-card--interactive cv-card--p-lg cv-feature-card">
              <div class="cv-feature-icon-wrapper">${icons.upload(24)}</div>
              <h3 class="cv-feature-card__title">AI Document Import</h3>
              <p class="cv-feature-card__desc">Never start from a blank page. Upload marksheets, certificates, or an old resume in PDF, DOCX, or image format.</p>
              <ul class="cv-feature-card__checklist">
                <li>${icons.checkCircle(16)} PDF, DOCX, TXT &amp; Images</li>
                <li>${icons.checkCircle(16)} Auto-maps experience &amp; skills</li>
                <li>${icons.checkCircle(16)} Review step before editing</li>
              </ul>
              <a href="#/import" class="cv-btn cv-btn--outline cv-btn--sm">Import documents ${icons.arrowRight(14)}</a>
            </div>
            <div class="cv-card cv-card--interactive cv-card--p-lg cv-feature-card">
              <div class="cv-feature-icon-wrapper">${icons.download(24)}</div>
              <h3 class="cv-feature-card__title">Pixel-Perfect PDF Export</h3>
              <p class="cv-feature-card__desc">Generate sharp, vector-quality PDF documents that look identical in print and on screen with selectable text.</p>
              <ul class="cv-feature-card__checklist">
                <li>${icons.checkCircle(16)} Vector-sharp selectable text</li>
                <li>${icons.checkCircle(16)} A4 &amp; US Letter dimensions</li>
                <li>${icons.checkCircle(16)} Standalone HTML download</li>
              </ul>
              <a href="#/editor/silicon-modern" class="cv-btn cv-btn--outline cv-btn--sm">View sample export ${icons.arrowRight(14)}</a>
            </div>
          </div>
        </div>
      </section>

      <section class="cv-showcase-section">
        <div class="container">
          <div class="cv-section-header">
            <span class="cv-badge cv-badge--md cv-badge--neutral">Curated Collection</span>
            <h2 class="cv-section-title">Designed for every industry and career level</h2>
            <p class="cv-section-subtitle">From executive boardrooms to fast-growing startups, select a template that elevates your personal brand.</p>
          </div>
          <div class="cv-showcase-grid">
            ${featured
              .map(
                (t) => `
              <div class="cv-card cv-card--default cv-card--p-none cv-template-preview-card">
                <div class="cv-template-card__visual">
                  <div class="cv-template-miniature">
                    <div class="cv-template-miniature__top" style="border-top-color:${t.color}">
                      <div class="cv-miniature-line cv-miniature-line--bold"></div>
                      <div class="cv-miniature-line cv-miniature-line--sub"></div>
                      <div class="cv-miniature-divider"></div>
                      <div class="cv-miniature-row">
                        <div class="cv-miniature-col cv-miniature-col--wide"><div class="cv-miniature-line"></div><div class="cv-miniature-line"></div><div class="cv-miniature-line"></div></div>
                        <div class="cv-miniature-col"><div class="cv-miniature-line cv-miniature-line--short"></div><div class="cv-miniature-line cv-miniature-line--short"></div></div>
                      </div>
                    </div>
                  </div>
                  <div class="cv-template-card__tag"><span class="cv-badge cv-badge--sm cv-badge--accent">${escapeHtml(t.tag)}</span></div>
                </div>
                <div class="cv-template-card__info">
                  <div>
                    <h3 class="cv-template-card__name">${escapeHtml(t.name)}</h3>
                    <p class="cv-template-card__cat">${escapeHtml(t.category)}</p>
                  </div>
                  <a href="#/editor/${t.id}" class="cv-btn cv-btn--primary cv-btn--sm cv-btn--full">Use template ${icons.arrowRight(14)}</a>
                </div>
              </div>`
              )
              .join('')}
          </div>
          <div class="cv-showcase-footer">
            <a href="#/templates" class="cv-btn cv-btn--secondary cv-btn--md">Explore all templates ${icons.arrowRight(16)}</a>
          </div>
        </div>
      </section>

      <section class="cv-workflow-section">
        <div class="container">
          <div class="cv-section-header">
            <span class="cv-badge cv-badge--md cv-badge--accent">Seamless Process</span>
            <h2 class="cv-section-title">Three steps to a job-winning resume</h2>
            <p class="cv-section-subtitle">No bloated wizards, no paywalls at the end. An efficient workflow built for busy professionals.</p>
          </div>
          <div class="cv-steps-grid">
            <div class="cv-step-item"><div class="cv-step-number">01</div><h3 class="cv-step-title">Select your layout</h3><p class="cv-step-desc">Choose from 10 ATS-ready layouts or upload your existing documents to extract all details automatically.</p></div>
            <div class="cv-step-item"><div class="cv-step-number">02</div><h3 class="cv-step-title">Tailor your content</h3><p class="cv-step-desc">Use the split-screen editor to refine work experience, skills, projects, and appearance with real-time preview.</p></div>
            <div class="cv-step-item"><div class="cv-step-number">03</div><h3 class="cv-step-title">Export &amp; submit</h3><p class="cv-step-desc">Download a clean, vector-grade PDF or standalone HTML file ready for recruiters and ATS scanners.</p></div>
          </div>
        </div>
      </section>

      <section class="cv-trust-section">
        <div class="container">
          <div class="cv-trust-card">
            <div class="cv-trust-card__col">
              <div class="cv-trust-icon">${icons.shieldCheck(28)}</div>
              <h3 class="cv-trust-card__title">Local Draft Persistence</h3>
              <p class="cv-trust-card__text">Your edits auto-save directly to your browser’s local storage so your progress stays intact without requiring accounts or sign-ups.</p>
            </div>
            <div class="cv-trust-card__divider"></div>
            <div class="cv-trust-card__col">
              <div class="cv-trust-icon">${icons.zap(28)}</div>
              <h3 class="cv-trust-card__title">Fast, Zero-Bloat Architecture</h3>
              <p class="cv-trust-card__text">Powered by a lightweight Node/Express extraction server and an instant vanilla frontend that loads immediately with zero client bundle overhead.</p>
            </div>
          </div>
        </div>
      </section>

      <section class="cv-cta-section">
        <div class="container">
          <div class="cv-cta-banner">
            <div class="cv-cta-content">
              <span class="cv-badge cv-badge--md cv-badge--accent">Ready To Stand Out?</span>
              <h2 class="cv-cta-title">Build a CV that gets you hired today.</h2>
              <p class="cv-cta-desc">Start from a designer template or import your supporting documents in seconds.</p>
              <div class="cv-cta-actions">
                <a href="#/create" class="cv-btn cv-btn--primary cv-btn--lg">Create my CV ${icons.arrowRight(18)}</a>
                <a href="#/templates" class="cv-btn cv-btn--secondary cv-btn--lg">${icons.eye(18)} Explore templates</a>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  `;
}

export function renderCreatePage(root) {
  root.innerHTML = `
    <div class="cv-create-page">
      <div class="container">
        <div class="cv-create-header">
          <span class="cv-badge cv-badge--md cv-badge--accent">${icons.sparkles(14)} New Document Setup</span>
          <h1 class="cv-create-title">How would you like to start?</h1>
          <p class="cv-create-subtitle">Choose a starting path that matches your current workflow. You can customize templates and content anytime in the editor.</p>
        </div>

        <div class="cv-create-selection-grid" role="region" aria-label="Creation options">
          <a href="#/templates" class="cv-create-card">
            <div class="cv-create-card__icon-box">${icons.fileText(28)}</div>
            <div class="cv-create-card__content">
              <h2 class="cv-create-card__title">Create a CV</h2>
              <p class="cv-create-card__desc">Start building your professional CV from scratch and explore our 10 designer layouts.</p>
            </div>
            <div class="cv-create-card__action"><span>Explore designs</span> ${icons.arrowRight(18)}</div>
          </a>

          <a href="#/import" class="cv-create-card">
            <div class="cv-create-card__icon-box cv-create-card__icon-box--alt">${icons.upload(28)}</div>
            <div class="cv-create-card__content">
              <h2 class="cv-create-card__title">Import from documents</h2>
              <p class="cv-create-card__desc">Upload your existing resume, marksheets, degrees, and certificates to auto-build your CV.</p>
            </div>
            <div class="cv-create-card__action"><span>Upload files</span> ${icons.arrowRight(18)}</div>
          </a>
        </div>
      </div>
    </div>
  `;
}

export function renderTemplatesPage(root, initialFilter = 'all') {
  let activeCategory = initialFilter || 'all';
  let searchQuery = '';
  let modalTemplateId = null;

  const categories = [
    { id: 'all', label: 'All Families (10)' },
    { id: 'modern', label: 'Tech & Modern' },
    { id: 'executive', label: 'Executive & Finance' },
    { id: 'minimal', label: 'Minimalist & ATS' },
    { id: 'academic', label: 'Academic & Science' },
    { id: 'creative', label: 'Creative & Portfolio' },
    { id: 'graduate', label: 'Early Career & Grads' },
  ];

  root.innerHTML = `
    <div class="cv-templates-page">
      <section class="cv-templates-header">
        <div class="container">
          <span class="cv-badge cv-badge--md cv-badge--accent">${icons.sparkles(14)} Curated Design System</span>
          <h1 class="cv-templates-title">Explore 50 Distinct Resume Design Families</h1>
          <p class="cv-templates-subtitle">Recruiter-approved, art-directed layouts designed with deliberate typography, balanced grid hierarchies, and text-first ATS-oriented options.</p>
          <div class="cv-filter-bar">
            <div class="cv-filter-tabs" id="tpl-tabs">
              ${categories
                .map(
                  (c) => `<button type="button" class="cv-filter-tab ${activeCategory === c.id ? 'cv-filter-tab--active' : ''}" data-cat="${c.id}">${c.label}</button>`
                )
                .join('')}
            </div>
            <div class="cv-search-box">
              <input type="text" id="tpl-search" class="cv-search-input" placeholder="Search by role, style, or family..." aria-label="Search templates" />
            </div>
          </div>
        </div>
      </section>

      <section class="cv-templates-grid-section">
        <div class="container">
          <div id="tpl-grid-container"></div>
          <div class="cv-templates-import-banner">
            <div>
              <h3 class="cv-import-banner__title">Have an existing resume ready?</h3>
              <p class="cv-import-banner__desc">Import your existing documents and apply any of these 10 art-directed design families with real-time layout adaptation.</p>
            </div>
            <a href="#/import" class="cv-btn cv-btn--secondary cv-btn--md">Import document ${icons.arrowRight(16)}</a>
          </div>
        </div>
      </section>
      <div id="tpl-modal-root"></div>
    </div>
  `;

  const renderGrid = () => {
    const q = searchQuery.trim().toLowerCase();
    const list = TEMPLATES_REGISTRY.filter((tpl) => {
      const catOk = activeCategory === 'all' || tpl.category === activeCategory;
      const searchOk =
        !q ||
        tpl.name.toLowerCase().includes(q) ||
        tpl.family.toLowerCase().includes(q) ||
        tpl.categoryLabel.toLowerCase().includes(q) ||
        tpl.description.toLowerCase().includes(q) ||
        (tpl.tag && tpl.tag.toLowerCase().includes(q));
      return catOk && searchOk;
    });

    const container = root.querySelector('#tpl-grid-container');
    if (!list.length) {
      container.innerHTML = `
        <div class="cv-empty-state">
          <h3>No matching templates found</h3>
          <p>Try selecting a different category or clearing your search term.</p>
          <button type="button" id="tpl-reset" class="cv-btn cv-btn--secondary cv-btn--sm">Reset filters</button>
        </div>`;
      container.querySelector('#tpl-reset').onclick = () => {
        activeCategory = 'all';
        searchQuery = '';
        root.querySelector('#tpl-search').value = '';
        root.querySelectorAll('#tpl-tabs .cv-filter-tab').forEach((b) => b.classList.toggle('cv-filter-tab--active', b.dataset.cat === 'all'));
        renderGrid();
      };
      return;
    }

    container.innerHTML = `<div class="cv-templates-grid">${list
      .map(
        (tpl) => `
      <div class="cv-tpl-card">
        <div class="cv-tpl-card__preview">
          <div class="cv-tpl-real-miniature"><div class="cv-tpl-real-miniature__scale">${renderCVHtml(DEFAULT_CV_DATA, tpl)}</div></div>
          <div class="cv-tpl-card__badges">
            ${tpl.tag ? `<span class="cv-badge cv-badge--sm cv-badge--accent">${escapeHtml(tpl.tag)}</span>` : '<span></span>'}
            <span class="cv-tpl-badge-pages">${escapeHtml(tpl.pages)}</span>
          </div>
          <div class="cv-tpl-card__overlay">
            <button type="button" class="cv-tpl-overlay-btn" data-preview="${tpl.id}">${icons.eye(15)} <span>Quick Preview</span></button>
          </div>
        </div>
        <div class="cv-tpl-card__content">
          <div>
            <div class="cv-tpl-card__meta">
              <span class="cv-tpl-family-dot" style="background-color:${tpl.primaryColor}"></span>
              <span class="cv-tpl-category">${escapeHtml(tpl.family)}</span>
            </div>
            <h3 class="cv-tpl-card__title">${escapeHtml(tpl.name)}</h3>
            <p class="cv-tpl-card__desc">${escapeHtml(tpl.description)}</p>
          </div>
          <div class="cv-tpl-card__actions">
            <a href="#/editor/${tpl.id}" class="cv-btn cv-btn--primary cv-btn--sm cv-btn--full">Use this template ${icons.arrowRight(14)}</a>
            <button type="button" class="cv-btn cv-btn--ghost cv-btn--sm" data-preview="${tpl.id}">${icons.eye(14)} Preview</button>
          </div>
        </div>
      </div>`
      )
      .join('')}</div>`;
  };

  const renderModal = () => {
    const modalRoot = root.querySelector('#tpl-modal-root');
    if (!modalTemplateId) {
      modalRoot.innerHTML = '';
      return;
    }
    const tpl = getTemplateById(modalTemplateId);
    modalRoot.innerHTML = `
      <div class="cv-modal-backdrop" id="tpl-modal-backdrop" role="dialog" aria-modal="true">
        <div class="cv-modal-window" id="tpl-modal-window">
          <div class="cv-modal-header">
            <div>
              <h2 class="cv-modal-title">${escapeHtml(tpl.name)}</h2>
              <span class="cv-modal-subtitle">Family: <strong>${escapeHtml(tpl.family)}</strong> • Layout: ${escapeHtml(tpl.layoutEngine)} • Typography: ${escapeHtml(tpl.fontFamily)}</span>
            </div>
            <button type="button" class="cv-modal-close-btn" id="tpl-modal-close" aria-label="Close Preview">✕</button>
          </div>
          <div class="cv-modal-body"><div class="cv-modal-cv-container">${renderCVHtml(DEFAULT_CV_DATA, tpl)}</div></div>
          <div class="cv-modal-footer">
            <button type="button" class="cv-btn cv-btn--ghost cv-btn--md" id="tpl-modal-close-2">Close Preview</button>
            <a href="#/editor/${tpl.id}" class="cv-btn cv-btn--primary cv-btn--md">Use this template ${icons.arrowRight(16)}</a>
          </div>
        </div>
      </div>`;

    modalRoot.querySelector('#tpl-modal-backdrop').onclick = (e) => {
      if (e.target.id === 'tpl-modal-backdrop') {
        modalTemplateId = null;
        renderModal();
      }
    };
    modalRoot.querySelector('#tpl-modal-close').onclick = () => {
      modalTemplateId = null;
      renderModal();
    };
    modalRoot.querySelector('#tpl-modal-close-2').onclick = () => {
      modalTemplateId = null;
      renderModal();
    };
  };

  root.querySelector('#tpl-tabs').onclick = (e) => {
    const btn = e.target.closest('[data-cat]');
    if (!btn) return;
    activeCategory = btn.dataset.cat;
    root.querySelectorAll('#tpl-tabs .cv-filter-tab').forEach((b) => b.classList.toggle('cv-filter-tab--active', b.dataset.cat === activeCategory));
    renderGrid();
  };

  root.querySelector('#tpl-search').oninput = (e) => {
    searchQuery = e.target.value;
    renderGrid();
  };

  root.querySelector('#tpl-grid-container').onclick = (e) => {
    const btn = e.target.closest('[data-preview]');
    if (!btn) return;
    modalTemplateId = btn.dataset.preview;
    renderModal();
  };

  const onKey = (e) => {
    if (e.key === 'Escape' && modalTemplateId) {
      modalTemplateId = null;
      renderModal();
    }
  };
  window.addEventListener('keydown', onKey);
  renderGrid();

  return () => window.removeEventListener('keydown', onKey);
}
