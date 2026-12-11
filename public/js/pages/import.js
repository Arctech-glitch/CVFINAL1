import { icons } from '../icons.js';
import { TEMPLATES_REGISTRY } from '../templates.js';
import {
  clearActiveCloudMeta,
  escapeHtml,
  generateStableId,
  mapBackendExtractToCVData,
  saveActiveCloudMeta,
  saveCVToStorage,
} from '../state.js';
import { getAuthState, subscribeAuthState, getValidIdToken } from '../auth.js';
import {
  persistConsentedExtraction,
  updatePersistedExtractionReview,
} from '../cloud-api.js';

import { DOCUMENT_MIME, MAX_DOCUMENT_BYTES as MAX_TOTAL_SIZE, MAX_FILE_BYTES as MAX_FILE_SIZE, MAX_DOCUMENTS as MAX_FILES, documentExtension } from '../document-formats.mjs';
import { mergeDocumentFacts } from '../document-merge.mjs';

const FORMATS = Object.keys(DOCUMENT_MIME);
const ACCEPTED_EXT = FORMATS.map(format => '.' + format);

const PRIMARY_CATEGORIES = [
  { id: 'resume', name: 'Existing CV / Resume', description: 'Your current or previous resume.' },
  { id: 'experience', name: 'Work Experience', description: 'Experience letters, employment records or job details.' },
  { id: 'education', name: 'Education Documents', description: 'Degree certificates, academic records or marksheets.' },
  { id: 'certificates', name: 'Certificates', description: 'Professional certifications and course certificates.' },
  { id: 'projects', name: 'Projects & Achievements', description: 'Project details, portfolios or achievement records.' },
];

const OTHER_CATEGORY = {
  id: 'other',
  name: 'Other Supporting Documents',
  description: 'Any additional relevant documents that do not fit the categories above.',
};

const reviewKeys = {
  experience: ['company', 'title', 'startDate', 'endDate'],
  education: ['school', 'degree', 'endDate'],
  projects: ['title', 'subtitle', 'startDate', 'endDate'],
  certifications: ['name', 'issuer', 'date'],
  languages: ['language'],
};

function retainReviewedRows(draft, previous, merged) {
  const normalize = value => value.trim().toLowerCase();
  const appendNew = (current, old, next, key) => {
    const priorKeys = new Set([...current, ...old].map(key));
    return [...current, ...next.filter(row => !priorKeys.has(key(row)))];
  };
  merged.skills = appendNew(draft.skills, previous.skills, merged.skills, normalize);
  for (const [section, fields] of Object.entries(reviewKeys)) {
    const key = row => JSON.stringify(fields.map(field => normalize(row[field] || '')));
    merged[section] = appendNew(draft[section], previous[section], merged[section], key);
  }
}

const formatSize = (bytes) =>
  bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

export function renderImportPage(root, navigate) {
  let disposed=false;let activeController;
  let stagedFiles = [];
  let step = 'upload';
  let isExtracting = false;
  let error = null;
  let reviewCV = null;
  let selectedTemplateId = 'silicon-modern';
  let extractionConsentAccepted = false;
  let archiveConsent = false;
  let consentModalOpen = false;
  let pendingRetryId = null;
  let consentChecks = [false, false, false];
  let lastFocusedEl = null;
  let modalKeydownHandler = null;
  let deleteArchiveConfirmOpen = false;
  let deleteArchiveBusy = false;
  let archiveFeedback = null;
  const archiveNotices = new Set();
  const warnings = new Set();
  let extractedFacts = null;
  let persistedExtractionId = null;
  let cloudPersistNotice = null;

  const stageFiles = (fileList, category) => {
    error = null;
    for (const file of fileList) {
      if (stagedFiles.length >= MAX_FILES) {
        error = { title: 'File Count Limit Reached', description: `Maximum ${MAX_FILES} files can be processed in a single extraction request.` };
        break;
      }
      if (file.size > MAX_FILE_SIZE) {
        error = { title: 'File Size Limit Exceeded', description: `"${file.name}" exceeds the 5 MB per-file limit. Please compress this document.` };
        continue;
      }
      const ext = documentExtension(file.name);
      const message = !Object.hasOwn(DOCUMENT_MIME, ext) ? 'Unsupported file format.' : !file.size ? 'This file is empty.' : '';
      const dup = stagedFiles.some((sf) => sf.name === file.name && sf.size === file.size);
      if (!dup) {
        if (stagedFiles.reduce((sum, sf) => sum + sf.size, 0) + file.size > MAX_TOTAL_SIZE) {
          error = { title: 'Combined File Size Limit Reached', description: 'All selected files together must be 15 MB or less. Compress or remove a document.' };
          continue;
        }
        stagedFiles.push({
          id: generateStableId('file'),
          file,
          categoryId: category.id,
          categoryName: category.name,
          name: file.name,
          size: file.size,
          format: ext.toUpperCase() || 'FILE',
          status: message ? 'failed' : 'ready',
          message,
          canRetry: !message,
        });
      }
    }
    render();
  };

  const successfulCount = () => stagedFiles.filter(file => file.status === 'processed').length;

  const closeConsentModal = (restoreFocus = true) => {
    consentModalOpen = false;
    pendingRetryId = null;
    consentChecks = [false, false, false];
    if (modalKeydownHandler) {
      window.removeEventListener('keydown', modalKeydownHandler);
      modalKeydownHandler = null;
    }
    const returnTarget = restoreFocus ? lastFocusedEl : null;
    lastFocusedEl = null;
    render();
    if (returnTarget && typeof returnTarget.focus === 'function' && returnTarget.isConnected) {
      returnTarget.focus();
    }
  };

  const openExtractionConsentModal = (retryId = null) => {
    const batch = stagedFiles.filter(file => retryId ? file.id === retryId && file.canRetry : file.status === 'ready');
    if (isExtracting) return;
    if (!batch.length) {
      if (reviewCV) { step = 'review'; render(); }
      return;
    }
    const owner = getAuthState().user;
    if (!owner?.emailVerified) {
      error = { title: 'Verification Required', description: 'Sign in and verify your email before processing documents.' };
      render();
      return;
    }
    error = null;
    pendingRetryId = retryId || null;
    consentChecks = [false, false, false];
    consentModalOpen = true;
    lastFocusedEl = document.activeElement;
    render();
    const firstCheck = root.querySelector('#consent-check-0');
    if (firstCheck) firstCheck.focus();
  };

  const runExtraction = async (retryId, consentConfirmed = false) => {
    if (consentConfirmed !== true) return;
    const batch = stagedFiles.filter(file => retryId ? file.id === retryId && file.canRetry : file.status === 'ready');
    if (isExtracting) return;
    if (!batch.length) {
      if (reviewCV) { step = 'review'; render(); }
      return;
    }
    error = null;
    isExtracting = true;
    batch.forEach(file => { file.status = 'processing'; file.message = ''; });
    render();

    const scope=sessionSnapshot();
    const {controller,release}=scopedController();activeController=controller;
    const startedAt = Date.now();
    try {
      const token = await getValidIdToken();
      assertSession(scope);
      const owner = getAuthState().user;
      if (!token || !owner?.emailVerified) throw new Error('Sign in and verify your email before processing documents.');
      const saveOriginals = archiveConsent;
      const fd = new FormData();
      batch.forEach(file => { fd.append('files', file.file); fd.append('categories', file.categoryId); });
      const res = await fetch('/api/extract', {
        method: 'POST', signal:controller.signal,
        headers: { Authorization: 'Bearer ' + token, 'X-Document-Consent': 'yes', ...(extractionConsentAccepted?{'X-Save-Extraction-Consent':'yes'}:{}), ...(saveOriginals ? { 'X-Archive-Consent': 'yes' } : {}) },
        body: fd,
      });
      const payload = await res.json().catch(() => ({}));
      release();
      assertSession(scope);if(disposed)return;
      const { processing, ...facts } = payload;
      for (const item of processing?.files || []) {
        const file = batch[item.index];
        if (!file) continue;
        file.status = item.status;
        file.message = item.message || '';
        file.canRetry = item.status !== 'processed' && !['password-protected', 'invalid-signature', 'unsupported-format'].includes(item.code);
      }
      if (!res.ok) throw new Error(payload.error || 'Document processing failed. Please retry.');
      if (saveOriginals) {
        const archiveStatus = res.headers.get('X-Archive-Status');
        archiveNotices.add(archiveStatus === 'stored'
          ? 'Successfully processed originals in this upload were saved privately for up to 30 days.'
          : 'Some successfully processed originals could not be archived. Your extracted CV is available.');
      }

      for (const warning of processing.warnings || []) warnings.add(warning);
      if (extractedFacts) {
        const previousFacts = extractedFacts;
        const merged = mergeDocumentFacts([extractedFacts, facts]);
        extractedFacts = merged.data;
        for (const warning of merged.warnings) warnings.add(warning);
        const additions = mapBackendExtractToCVData(extractedFacts, selectedTemplateId);
        // Keep fields already reviewed and carry over sections specific to a native CVForge export.
        const previous = mapBackendExtractToCVData(previousFacts, selectedTemplateId);
        for (const field of Object.keys(reviewCV.personal)) {
          if (reviewCV.personal[field] !== previous.personal[field] || !additions.personal[field]) {
            additions.personal[field] = reviewCV.personal[field];
          }
        }
        if (reviewCV.summary !== previous.summary || !additions.summary) additions.summary = reviewCV.summary;
        retainReviewedRows(reviewCV, previous, additions);
        for (const field of ['id', 'title', 'appearance', 'achievements', 'customSections']) additions[field] = reviewCV[field];
        reviewCV = additions;
      } else {
        extractedFacts = facts;
        reviewCV = mapBackendExtractToCVData(processing.cv || facts, selectedTemplateId);
      }

      persistedExtractionId=processing?.extractionId||null;
      cloudPersistNotice=null;
      step='review';
    } catch (err) {
      if(!sessionCurrent(scope))return;
      error = { title: 'Extraction Failed', description: err.message || 'Unable to extract data from the uploaded documents.' };
      batch.filter(file => file.status === 'processing').forEach(file => {
        file.status = 'failed';
        file.message = error.description;
      });
    } finally {
      release();if(disposed||!sessionCurrent(scope))return;
      batch.filter(file => file.status === 'processing').forEach(file => { file.status = 'ready'; });
      isExtracting = false;
      render();
    }
  };

  const renderUploadStep = () => {
    const errorHtml = error
      ? `<div class="cv-import-error-card" role="alert">${icons.alertCircle(22)}<div><div class="cv-import-error-title">${escapeHtml(error.title)}</div><p class="cv-import-error-desc">${escapeHtml(error.description)}</p></div></div>`
      : '';

    if (isExtracting) {
      return `
        ${errorHtml}
        <div class="cv-import-content">
          <div class="cv-card cv-card--default cv-import-loading-box">
            <div class="cv-spinner"></div>
            <div class="cv-import-loading-text" role="status">Processing selected documents</div>
            <ul>${stagedFiles.filter(file => file.status === 'processing').map(file => `<li>${escapeHtml(file.name)} · Processing</li>`).join('')}</ul>
          </div>
        </div>`;
    }

    const otherCount = stagedFiles.filter((f) => f.categoryId === OTHER_CATEGORY.id).length;
    const totalStagedBytes = stagedFiles.reduce((sum, sf) => sum + sf.size, 0);

    return `
      <div class="cv-import-header">
        <span class="cv-badge cv-badge--md cv-badge--accent">${icons.sparkles(14)} CVForge Document Extractor</span>
        <h1 class="cv-import-title">Build your CV from documents</h1>
        <p class="cv-import-subtitle">Upload your existing resume and supporting documents. Select only the categories that apply to you.</p>
      </div>
      ${errorHtml}
      <div class="cv-import-content">
        <div class="cv-card cv-card--default cv-category-checklist-card">
          <div class="cv-checklist-header">
            <h2 class="cv-checklist-title">Document Categories</h2>
            <span class="cv-checklist-badge">All categories are optional</span>
          </div>
          <div class="cv-category-rows-list">
            ${PRIMARY_CATEGORIES.map((cat) => {
              const count = stagedFiles.filter((f) => f.categoryId === cat.id).length;
              return `
                <div class="cv-category-row">
                  <div class="cv-category-row__info">
                    <div class="cv-category-row__name-wrapper">
                      <h3 class="cv-category-row__name">${escapeHtml(cat.name)}</h3>
                      ${count > 0 ? `<span class="cv-category-count-badge">${count} ${count === 1 ? 'file' : 'files'} selected</span>` : ''}
                    </div>
                    <p class="cv-category-row__desc">${escapeHtml(cat.description)}</p>
                  </div>
                  <div class="cv-category-row__action">
                    <label for="upload-${cat.id}" class="cv-category-upload-btn">${icons.upload(16)} <span>Upload</span></label>
                    <input id="upload-${cat.id}" data-cat="${cat.id}" type="file" class="cv-hidden-file-input" accept="${ACCEPTED_EXT.join(',')}" multiple />
                  </div>
                </div>`;
            }).join('')}
          </div>
        </div>

        <div class="cv-other-documents-card">
          <div class="cv-other-docs__row">
            <div>
              <div class="cv-category-row__name-wrapper">
                <h3 class="cv-other-docs__title">${escapeHtml(OTHER_CATEGORY.name)}</h3>
                ${otherCount > 0 ? `<span class="cv-category-count-badge">${otherCount} selected</span>` : ''}
              </div>
              <p class="cv-other-docs__desc">${escapeHtml(OTHER_CATEGORY.description)}</p>
            </div>
            <div>
              <label for="upload-other" class="cv-category-upload-btn cv-category-upload-btn--secondary">${icons.upload(16)} <span>Upload</span></label>
              <input id="upload-other" data-cat="${OTHER_CATEGORY.id}" type="file" class="cv-hidden-file-input" accept="${ACCEPTED_EXT.join(',')}" multiple />
            </div>
          </div>
        </div>

        <div class="cv-subtle-dropzone" id="import-dropzone">
          ${icons.upload(18)}
          <span>Drag and drop files here (up to 15 MB combined; 5 MB/file)</span>
        </div>

        <div class="cv-card cv-card--default cv-selected-docs-card">
          <div class="cv-selected-docs-header">
            <div>
              <h2 class="cv-selected-docs-title">Selected Documents (${stagedFiles.length})</h2>
              <p class="cv-selected-docs-desc">${stagedFiles.length === 0 ? 'No documents selected yet. Upload files from any category above (up to 5 MB/file, 15 MB combined).' : `${formatSize(totalStagedBytes)} of 15 MB combined limit used — review your documents before extracting.`}</p>
            </div>
            ${stagedFiles.length > 0 ? `<button type="button" class="cv-clear-all-btn" id="import-clear-all">Clear all</button>` : ''}
          </div>
          ${stagedFiles.length > 0
            ? `<div class="cv-staged-files-list">${stagedFiles
                .map(
                  (sf) => `
              <div class="cv-staged-file-item">
                <span class="cv-staged-file__icon">${icons.fileText(20)}</span>
                <div class="cv-staged-file__details">
                  <span class="cv-staged-file__name" title="${escapeHtml(sf.name)}">${escapeHtml(sf.name)}</span>
                  <div class="cv-staged-file__meta">
                    <span class="cv-staged-file__category">${escapeHtml(sf.categoryName)}</span>
                    <span>•</span><span>${escapeHtml(sf.format)}</span>
                    <span>•</span><span>${formatSize(sf.size)}</span>
                    <span>•</span><span>${sf.status === 'processed' ? 'Extracted' : sf.status === 'failed' ? escapeHtml(sf.message) : 'Ready to validate'}</span>
                  </div>
                </div>
                ${sf.status === 'failed' && sf.canRetry ? `<button type="button" class="cv-btn cv-btn--secondary cv-btn--sm" data-retry="${sf.id}">Retry</button>` : ''}
                ${sf.status !== 'processed' ? `<button type="button" class="cv-staged-file__remove-btn" data-remove="${sf.id}" aria-label="Remove ${escapeHtml(sf.name)}">${icons.x(16)}</button>` : ''}
              </div>`
                )
                .join('')}</div>`
            : `<div class="cv-staged-empty-box">${icons.fileText(28)}<span>Select one or more documents above to begin.</span></div>`}

          ${(() => {
            const auth = getAuthState();
            if (!auth.user) return '';
            if (!auth.user.emailVerified) {
              return `
                <div class="cv-import-consent-box cv-import-consent-box--muted">
                  ${icons.mail(17)}
                  <span>Signed in as <strong>${escapeHtml(auth.user.email || '')}</strong> (unverified). Document processing requires verified email.</span>
                </div>`;
            }
            return `
              <div class="cv-import-consent-group" role="group" aria-label="Optional cloud storage and archive preferences">
                <label class="cv-import-consent-card ${extractionConsentAccepted ? 'cv-import-consent-card--selected' : ''}" for="import-cloud-consent">
                  <input type="checkbox" id="import-cloud-consent" class="cv-import-consent-checkbox" ${extractionConsentAccepted ? 'checked' : ''} />
                  <span class="cv-import-consent-card__icon" aria-hidden="true">${icons.cloud(18)}</span>
                  <div class="cv-import-consent-copy">
                    <div class="cv-import-consent-card__header">
                      <strong>Save sanitized extracted CV information to my cloud account</strong>
                      <span class="cv-import-consent-card__tag">Optional</span>
                    </div>
                    <span>If checked, only sanitized CV-relevant facts are saved in Cloud Firestore. Original files are not included in this Firestore save. Never upload Aadhaar/PAN or other government IDs.</span>
                  </div>
                </label>
                <label class="cv-import-consent-card cv-import-consent-card--archive ${archiveConsent ? 'cv-import-consent-card--selected' : ''}" for="import-archive-consent">
                  <input type="checkbox" id="import-archive-consent" class="cv-import-consent-checkbox" ${archiveConsent ? 'checked' : ''} />
                  <span class="cv-import-consent-card__icon" aria-hidden="true">${icons.shieldCheck(18)}</span>
                  <div class="cv-import-consent-copy">
                    <div class="cv-import-consent-card__header">
                      <strong>Keep original documents privately for up to 30 days</strong>
                      <span class="cv-import-consent-card__tag">Optional</span>
                    </div>
                    <span>Only successfully processed files are archived in private R2 storage. Do not upload government IDs or unredacted sensitive documents.</span>
                  </div>
                </label>
              </div>
              <div class="cv-import-archive-actions">
                <button type="button" class="cv-btn cv-btn--secondary cv-btn--sm" id="import-delete-archive" ${deleteArchiveBusy ? 'disabled' : ''}>${deleteArchiveBusy ? 'Deleting archived originals...' : 'Delete my archived originals'}</button>
                ${deleteArchiveConfirmOpen ? `
                  <div class="cv-import-archive-confirm" role="region" aria-label="Confirm archive deletion">
                    <p>Permanently delete your archived original files? Your saved CVs and extracted facts will remain untouched.</p>
                    <div class="cv-import-archive-confirm__btns">
                      <button type="button" class="cv-btn cv-btn--primary cv-btn--sm" id="import-delete-archive-confirm" ${deleteArchiveBusy ? 'disabled' : ''}>Confirm Delete</button>
                      <button type="button" class="cv-btn cv-btn--secondary cv-btn--sm" id="import-delete-archive-cancel" ${deleteArchiveBusy ? 'disabled' : ''}>Cancel</button>
                    </div>
                  </div>` : ''}
                ${archiveFeedback ? `
                  <div class="cv-auth-alert ${archiveFeedback.tone === 'error' ? 'cv-auth-alert--error' : 'cv-auth-alert--info'}" role="status" style="width:100%;">
                    ${archiveFeedback.tone === 'error' ? icons.alertCircle(16) : icons.checkCircle(16)}
                    <span>${escapeHtml(archiveFeedback.text)}</span>
                  </div>` : ''}
              </div>`;
          })()}

          <div class="cv-continue-action-bar">
            <button type="button" id="import-continue" class="cv-btn cv-btn--primary cv-btn--lg" ${!reviewCV && !stagedFiles.some(file => file.status === 'ready') ? 'disabled' : ''}>
              ${reviewCV && !stagedFiles.some(file => file.status === 'ready') ? 'Return to review' : 'Continue with selected documents'} ${icons.arrowRight(18)}
            </button>
          </div>
        </div>

        <div class="cv-import-formats-strip">
          ${FORMATS.map(format => `<span class="cv-format-badge">.${format.toUpperCase()}</span>`).join('')}
        </div>

        <div class="cv-import-security-grid">
          <div class="cv-security-item">
            ${icons.shieldCheck(22)}
            <div>
              <h3 class="cv-security-title">Server-Protected API Key</h3>
              <p class="cv-security-desc">Extraction runs through the secure server backend (<code style="font-family:var(--font-mono)">/api/extract</code>) so your Gemini API key stays strictly on the server.</p>
            </div>
          </div>
          <div class="cv-security-item">
            ${icons.checkCircle(22)}
            <div>
              <h3 class="cv-security-title">Review Before Editing</h3>
              <p class="cv-security-desc">Verify extracted contact details, education, work experience, and skills before launching the live split-screen CV editor.</p>
            </div>
          </div>
        </div>

        <div class="cv-import-fallback">
          <span>Prefer to pick a design first?</span>
          <a href="#/templates" class="cv-btn cv-btn--secondary cv-btn--sm">Explore 50 Designer Templates</a>
        </div>
      </div>`;
  };

  const renderReviewStep = () => {
    const d = reviewCV;
    return `
      <div class="cv-review-container">
        ${[...archiveNotices].map(notice => `<p role="status" class="cv-card" style="padding:12px">${escapeHtml(notice)}</p>`).join('')}
        ${warnings.size ? `<ul class="cv-card" role="status">${[...warnings].map(warning => `<li>${escapeHtml(warning)}</li>`).join('')}</ul>` : ''}
        ${stagedFiles.some(file => file.status !== 'processed') ? `<ul class="cv-card" aria-label="Files awaiting extraction">${stagedFiles.filter(file => file.status !== 'processed').map(file => `<li>${escapeHtml(file.name)} · ${escapeHtml(file.message || 'Ready to validate')}</li>`).join('')}</ul>` : ''}
        <div class="cv-review-header-bar">
          <div class="cv-review-doc-info">
            <span class="cv-selected-file__icon">${icons.fileText(28)}</span>
            <div>
              <div class="cv-review-doc-name">${successfulCount()} of ${stagedFiles.length} documents extracted</div>
              <div class="cv-review-doc-meta">
                ${d.experience.length} Positions • ${d.education.length} Education • ${d.certifications.length} Certifications • ${d.skills.length} Skills
              </div>
            </div>
          </div>
          <button type="button" id="rev-back" class="cv-btn cv-btn--ghost cv-btn--sm">← Manage Uploaded Files</button>
        </div>

        <div class="cv-review-engine-banner">
          ${icons.sparkles(18)}
          <span><strong>Extraction Complete</strong> — Review and refine the extracted information below, choose a template, and open the full editor.</span>
        </div>
        ${cloudPersistNotice
          ? `<div class="cv-auth-alert ${cloudPersistNotice.tone === 'ok' ? 'cv-auth-alert--info' : 'cv-auth-alert--error'}" role="status">
              ${cloudPersistNotice.tone === 'ok' ? icons.cloud(17) : icons.alertCircle(17)}
              <span>${escapeHtml(cloudPersistNotice.text)}</span>
            </div>`
          : ''}

        <div>
          <div class="cv-review-template-title">Select Starting Template</div>
          <div class="cv-review-template-grid" id="rev-tpl-grid">
            ${TEMPLATES_REGISTRY.map(
              (tpl) => `
              <button type="button" class="cv-review-tpl-card ${selectedTemplateId === tpl.id ? 'cv-review-tpl-card--active' : ''}" data-tpl="${tpl.id}">
                <span class="cv-review-tpl-dot" style="background-color:${tpl.primaryColor}"></span>
                <span class="cv-review-tpl-name">${escapeHtml(tpl.name)}</span>
                <span class="cv-review-tpl-cat">${escapeHtml(tpl.categoryLabel)}</span>
              </button>`
            ).join('')}
          </div>
        </div>

        <div class="cv-review-card">
          <div class="cv-review-section-header"><h2 class="cv-review-card-title">Personal Information</h2></div>
          <div class="cv-review-grid">
            <div class="cv-review-field"><label class="cv-review-label">Full Name</label><input class="cv-review-input" data-p="fullName" value="${escapeHtml(d.personal.fullName)}" /></div>
            <div class="cv-review-field"><label class="cv-review-label">Target Role / Title</label><input class="cv-review-input" data-p="targetRole" value="${escapeHtml(d.personal.targetRole)}" /></div>
            <div class="cv-review-field"><label class="cv-review-label">Email</label><input class="cv-review-input" data-p="email" value="${escapeHtml(d.personal.email)}" /></div>
            <div class="cv-review-field"><label class="cv-review-label">Phone</label><input class="cv-review-input" data-p="phone" value="${escapeHtml(d.personal.phone)}" /></div>
            <div class="cv-review-field"><label class="cv-review-label">Location</label><input class="cv-review-input" data-p="location" value="${escapeHtml(d.personal.location)}" /></div>
            <div class="cv-review-field"><label class="cv-review-label">LinkedIn / Website</label><input class="cv-review-input" data-p="linkedin" value="${escapeHtml(d.personal.linkedin || d.personal.website || '')}" /></div>
          </div>
          <div class="cv-review-field">
            <label class="cv-review-label">Professional Summary</label>
            <textarea class="cv-review-textarea" id="rev-summary">${escapeHtml(d.summary.replace(/<[^>]+>/g, ''))}</textarea>
          </div>
        </div>

        <div class="cv-review-card">
          <div class="cv-review-section-header">
            <h2 class="cv-review-card-title">Work Experience (${d.experience.length})</h2>
            <button type="button" class="cv-btn cv-btn--outline cv-btn--sm" id="rev-add-exp">+ Add Role</button>
          </div>
          ${d.experience.length === 0 ? '<p style="font-size:0.875rem">No work experience detected. You can add roles here or in the editor.</p>' : ''}
          ${d.experience
            .map(
              (exp, i) => `
            <div class="cv-review-item-box">
              <div class="cv-review-item-top">
                <strong style="font-size:0.875rem;color:var(--navy)">Position ${i + 1}</strong>
                <button type="button" class="cv-review-item-del" data-del-exp="${i}">Remove</button>
              </div>
              <div class="cv-review-grid">
                <div class="cv-review-field"><label class="cv-review-label">Role / Title</label><input class="cv-review-input" data-exp="${i}:title" value="${escapeHtml(exp.title)}" /></div>
                <div class="cv-review-field"><label class="cv-review-label">Company</label><input class="cv-review-input" data-exp="${i}:company" value="${escapeHtml(exp.company)}" /></div>
                <div class="cv-review-field"><label class="cv-review-label">Start Date</label><input class="cv-review-input" data-exp="${i}:startDate" value="${escapeHtml(exp.startDate)}" /></div>
                <div class="cv-review-field"><label class="cv-review-label">End Date</label><input class="cv-review-input" data-exp="${i}:endDate" value="${escapeHtml(exp.endDate)}" /></div>
              </div>
              <div class="cv-review-field">
                <label class="cv-review-label">Highlights (one per line)</label>
                <textarea class="cv-review-textarea" data-exp-lines="${i}">${escapeHtml((exp.bullets?.length ? exp.bullets : [exp.description.replace(/<[^>]+>/g, '')]).filter(Boolean).join('\n'))}</textarea>
              </div>
            </div>`
            )
            .join('')}
        </div>

        <div class="cv-review-card">
          <div class="cv-review-section-header">
            <h2 class="cv-review-card-title">Education (${d.education.length})</h2>
            <button type="button" class="cv-btn cv-btn--outline cv-btn--sm" id="rev-add-edu">+ Add Education</button>
          </div>
          ${d.education
            .map(
              (edu, i) => `
            <div class="cv-review-item-box">
              <div class="cv-review-item-top">
                <strong style="font-size:0.875rem;color:var(--navy)">Qualification ${i + 1}</strong>
                <button type="button" class="cv-review-item-del" data-del-edu="${i}">Remove</button>
              </div>
              <div class="cv-review-grid">
                <div class="cv-review-field"><label class="cv-review-label">Degree / Class</label><input class="cv-review-input" data-edu="${i}:degree" value="${escapeHtml(edu.degree)}" /></div>
                <div class="cv-review-field"><label class="cv-review-label">Institution / Board</label><input class="cv-review-input" data-edu="${i}:school" value="${escapeHtml(edu.school)}" /></div>
                <div class="cv-review-field"><label class="cv-review-label">Year</label><input class="cv-review-input" data-edu="${i}:endDate" value="${escapeHtml(edu.endDate)}" /></div>
                <div class="cv-review-field"><label class="cv-review-label">Marks / CGPA / Honors</label><input class="cv-review-input" data-edu="${i}:honors" value="${escapeHtml(edu.honors)}" /></div>
              </div>
            </div>`
            )
            .join('')}
        </div>

        <div class="cv-review-card">
          <div class="cv-review-section-header"><h2 class="cv-review-card-title">Skills (${d.skills.length})</h2></div>
          <div class="cv-review-skills-tags">
            ${d.skills.map((s, i) => `<span class="cv-review-skill-pill">${escapeHtml(s)} <button type="button" data-del-skill="${i}" aria-label="Remove skill">✕</button></span>`).join('')}
          </div>
          <div class="cv-add-skill-row">
            <input type="text" id="rev-new-skill" class="cv-review-input" placeholder="Add a skill and press Enter..." />
            <button type="button" id="rev-add-skill-btn" class="cv-btn cv-btn--secondary cv-btn--sm">Add</button>
          </div>
        </div>

        <div class="cv-review-bottom-actions">
          <span style="font-size:0.875rem;color:var(--slate-teal)">Everything looks good? Open the split-screen editor to customize layout &amp; export PDF.</span>
          <button type="button" id="rev-open-editor" class="cv-btn cv-btn--primary cv-btn--lg">Open in CV Editor ${icons.arrowRight(18)}</button>
        </div>
      </div>`;
  };

  const bindUploadEvents = () => {
    root.querySelectorAll('.cv-hidden-file-input').forEach((inp) => {
      inp.onchange = (e) => {
        if (!e.target.files?.length) return;
        const catId = inp.dataset.cat;
        const cat = PRIMARY_CATEGORIES.find((c) => c.id === catId) || OTHER_CATEGORY;
        stageFiles(Array.from(e.target.files), cat);
        e.target.value = '';
      };
    });

    const dz = root.querySelector('#import-dropzone');
    if (dz) {
      dz.ondragover = (e) => { e.preventDefault(); dz.classList.add('cv-subtle-dropzone--active'); };
      dz.ondragleave = () => dz.classList.remove('cv-subtle-dropzone--active');
      dz.ondrop = (e) => {
        e.preventDefault();
        dz.classList.remove('cv-subtle-dropzone--active');
        if (e.dataTransfer?.files?.length) stageFiles(Array.from(e.dataTransfer.files), OTHER_CATEGORY);
      };
    }

    const clearBtn = root.querySelector('#import-clear-all');
    if (clearBtn) clearBtn.onclick = () => {
      stagedFiles = [];
      reviewCV = null;
      extractedFacts = null;
      warnings.clear();
      archiveNotices.clear();
      persistedExtractionId = null;
      cloudPersistNotice = null;
      error = null;
      render();
    };

    root.querySelectorAll('[data-retry]').forEach(button => {
      button.onclick = () => openExtractionConsentModal(button.dataset.retry);
    });

    root.querySelectorAll('[data-remove]').forEach((btn) => {
      btn.onclick = () => {
        stagedFiles = stagedFiles.filter((f) => f.id !== btn.dataset.remove);
        render();
      };
    });

    const consentCheckbox = root.querySelector('#import-cloud-consent');
    if (consentCheckbox) {
      consentCheckbox.onchange = (e) => {
        extractionConsentAccepted = Boolean(e.target.checked);
        consentCheckbox.closest('.cv-import-consent-card')?.classList.toggle('cv-import-consent-card--selected', extractionConsentAccepted);
      };
    }

    const archiveBox = root.querySelector('#import-archive-consent');
    if (archiveBox) {
      archiveBox.onchange = (e) => {
        archiveConsent = Boolean(e.target.checked);
        archiveBox.closest('.cv-import-consent-card')?.classList.toggle('cv-import-consent-card--selected', archiveConsent);
      };
    }

    const deleteArchive = root.querySelector('#import-delete-archive');
    if (deleteArchive) {
      deleteArchive.onclick = () => {
        archiveFeedback = null;
        deleteArchiveConfirmOpen = !deleteArchiveConfirmOpen;
        render();
      };
    }
    const cancelDeleteArchive = root.querySelector('#import-delete-archive-cancel');
    if (cancelDeleteArchive) {
      cancelDeleteArchive.onclick = () => {
        deleteArchiveConfirmOpen = false;
        render();
      };
    }
    const confirmDeleteArchive = root.querySelector('#import-delete-archive-confirm');
    if (confirmDeleteArchive) {
      confirmDeleteArchive.onclick = async () => {
        if (deleteArchiveBusy) return;
        deleteArchiveBusy = true;
        archiveFeedback = null;
        render();
        try {
          const token = await getValidIdToken();
          if (!token) throw new Error('Sign in first.');
          let more = true, total = 0;
          for (let i = 0; i < 10 && more; i++) {
            const res = await fetch('/api/documents', { method: 'DELETE', headers: { Authorization: 'Bearer ' + token, 'X-Delete-Archive': 'yes' } });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Deletion failed.');
            total += data.deleted;
            more = data.more;
          }
          deleteArchiveConfirmOpen = false;
          archiveFeedback = {
            tone: 'info',
            text: more ? `${total} documents deleted. Repeat to delete remaining originals.` : `${total} archived documents deleted.`,
          };
        } catch (e) {
          archiveFeedback = { tone: 'error', text: e.message || 'Deletion failed.' };
        } finally {
          deleteArchiveBusy = false;
          render();
        }
      };
    }

    const contBtn = root.querySelector('#import-continue');
    if (contBtn) contBtn.onclick = () => openExtractionConsentModal();

    bindConsentModalEvents();
  };

  const renderConsentModal = () => {
    if (!consentModalOpen) return '';
    const items = [
      'I consent to CVForge processing my selected documents.',
      'I understand documents requiring AI recognition are sent to Google Gemini.',
      'I understand Aadhaar, PAN, passport, and other sensitive government IDs should be redacted before uploading.',
    ];
    const allChecked = consentChecks.every(Boolean);
    return `
      <div class="cv-print-modal-backdrop" id="consent-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="consent-modal-title" aria-describedby="consent-modal-desc">
        <div class="cv-print-modal cv-consent-modal">
          <div class="cv-print-modal__header cv-consent-modal__header">
            <div class="cv-print-modal__header-left">
              <div class="cv-print-modal__icon-wrap cv-consent-modal__icon">${icons.shieldCheck(22)}</div>
              <div>
                <h2 class="cv-print-modal__title" id="consent-modal-title">Confirm Document Processing</h2>
                <div class="cv-modal-subtitle">Review and acknowledge all three items to continue</div>
              </div>
            </div>
            <button type="button" class="cv-print-modal__close" id="consent-modal-close" aria-label="Cancel and close">${icons.x(18)}</button>
          </div>
          <div class="cv-consent-modal__body">
            <p class="cv-consent-modal__intro" id="consent-modal-desc">Please confirm the following before CVForge processes your uploaded files:</p>
            <div class="cv-consent-checklist">
              ${items.map((text, idx) => `
                <label class="cv-consent-item ${consentChecks[idx] ? 'cv-consent-item--checked' : ''}" for="consent-check-${idx}">
                  <input type="checkbox" id="consent-check-${idx}" class="cv-import-consent-checkbox" data-consent-idx="${idx}" ${consentChecks[idx] ? 'checked' : ''} />
                  <span class="cv-consent-item__text">${escapeHtml(text)}</span>
                </label>`).join('')}
            </div>
            <p class="cv-consent-modal__note">Optional cloud saving and 30-day R2 archive storage remain controlled solely by your selections on the previous screen.</p>
          </div>
          <div class="cv-print-modal__footer cv-consent-modal__footer">
            <button type="button" class="cv-btn cv-btn--secondary cv-btn--md" id="consent-modal-cancel">Cancel</button>
            <button type="button" class="cv-btn cv-btn--primary cv-btn--md" id="consent-modal-continue" ${allChecked ? '' : 'disabled'}>Continue</button>
          </div>
        </div>
      </div>`;
  };

  const bindConsentModalEvents = () => {
    if (modalKeydownHandler) {
      window.removeEventListener('keydown', modalKeydownHandler);
      modalKeydownHandler = null;
    }
    if (!consentModalOpen) return;

    const backdrop = root.querySelector('#consent-modal-backdrop');
    const closeBtn = root.querySelector('#consent-modal-close');
    const cancelBtn = root.querySelector('#consent-modal-cancel');
    const continueBtn = root.querySelector('#consent-modal-continue');

    if (backdrop) {
      backdrop.onclick = (e) => {
        if (e.target.id === 'consent-modal-backdrop') closeConsentModal(true);
      };
    }
    if (closeBtn) closeBtn.onclick = () => closeConsentModal(true);
    if (cancelBtn) cancelBtn.onclick = () => closeConsentModal(true);

    root.querySelectorAll('[data-consent-idx]').forEach((box) => {
      box.onchange = () => {
        const idx = Number(box.dataset.consentIdx);
        consentChecks[idx] = Boolean(box.checked);
        box.closest('.cv-consent-item')?.classList.toggle('cv-consent-item--checked', consentChecks[idx]);
        if (continueBtn) continueBtn.disabled = !consentChecks.every(Boolean);
      };
    });

    if (continueBtn) {
      continueBtn.onclick = () => {
        if (!consentChecks.every(Boolean)) return;
        const targetRetryId = pendingRetryId;
        closeConsentModal(false);
        runExtraction(targetRetryId, true);
      };
    }

    modalKeydownHandler = (e) => {
      if (!consentModalOpen) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        closeConsentModal(true);
        return;
      }
      if (e.key === 'Tab' && backdrop) {
        const focusables = Array.from(
          backdrop.querySelectorAll('button:not(:disabled), input:not(:disabled), [tabindex]:not([tabindex="-1"])')
        );
        if (!focusables.length) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', modalKeydownHandler);
  };

  const bindReviewEvents = () => {
    root.querySelector('#rev-back').onclick = () => { step = 'upload'; error = null; render(); };

    root.querySelector('#rev-tpl-grid').onclick = (e) => {
      const btn = e.target.closest('[data-tpl]');
      if (!btn) return;
      selectedTemplateId = btn.dataset.tpl;
      reviewCV.templateId = selectedTemplateId;
      root.querySelectorAll('.cv-review-tpl-card').forEach((c) => c.classList.toggle('cv-review-tpl-card--active', c.dataset.tpl === selectedTemplateId));
    };

    root.querySelectorAll('[data-p]').forEach((inp) => {
      inp.oninput = () => {
        const key = inp.dataset.p;
        if (key === 'linkedin') {
          if (/linkedin\.com/i.test(inp.value)) {
            reviewCV.personal.linkedin = inp.value;
            reviewCV.personal.website = '';
          } else {
            reviewCV.personal.website = inp.value;
            reviewCV.personal.linkedin = '';
          }
        } else {
          reviewCV.personal[key] = inp.value;
        }
      };
    });

    root.querySelector('#rev-summary').oninput = (e) => {
      const val = e.target.value.trim();
      reviewCV.summary = val ? `<p>${escapeHtml(val)}</p>` : '';
    };

    root.querySelectorAll('[data-exp]').forEach((inp) => {
      inp.oninput = () => {
        const [i, field] = inp.dataset.exp.split(':');
        reviewCV.experience[Number(i)][field] = inp.value;
      };
    });

    root.querySelectorAll('[data-exp-lines]').forEach((ta) => {
      ta.oninput = () => {
        const idx = Number(ta.dataset.expLines);
        const lines = ta.value.split('\n').map((l) => l.trim()).filter(Boolean);
        reviewCV.experience[idx].bullets = lines;
        reviewCV.experience[idx].description = '';
      };
    });

    root.querySelectorAll('[data-del-exp]').forEach((b) => {
      b.onclick = () => { reviewCV.experience.splice(Number(b.dataset.delExp), 1); render(); };
    });

    root.querySelector('#rev-add-exp').onclick = () => {
      reviewCV.experience.push({ id: generateStableId('exp'), title: '', company: '', location: '', startDate: '', endDate: '', bullets: [], description: '' });
      render();
    };

    root.querySelectorAll('[data-edu]').forEach((inp) => {
      inp.oninput = () => {
        const [i, field] = inp.dataset.edu.split(':');
        reviewCV.education[Number(i)][field] = inp.value;
      };
    });

    root.querySelectorAll('[data-del-edu]').forEach((b) => {
      b.onclick = () => { reviewCV.education.splice(Number(b.dataset.delEdu), 1); render(); };
    });

    root.querySelector('#rev-add-edu').onclick = () => {
      reviewCV.education.push({ id: generateStableId('edu'), degree: '', school: '', location: '', startDate: '', endDate: '', honors: '', description: '' });
      render();
    };

    root.querySelectorAll('[data-del-skill]').forEach((b) => {
      b.onclick = () => { reviewCV.skills.splice(Number(b.dataset.delSkill), 1); render(); };
    });

    const addSkill = () => {
      const inp = root.querySelector('#rev-new-skill');
      const val = inp.value.trim();
      if (val && !reviewCV.skills.includes(val)) {
        reviewCV.skills.push(val);
        render();
      }
    };
    root.querySelector('#rev-add-skill-btn').onclick = addSkill;
    root.querySelector('#rev-new-skill').onkeydown = (e) => {
      if (e.key === 'Enter') { e.preventDefault(); addSkill(); }
    };

    root.querySelector('#rev-open-editor').onclick = async () => {
      reviewCV.templateId = selectedTemplateId;
      reviewCV.updatedAt = new Date().toISOString();
      saveCVToStorage(reviewCV);

      if (extractionConsentAccepted === true && persistedExtractionId) {
        saveActiveCloudMeta({
          cloudCvId: null,
          localCvId: reviewCV.id,
          extractionId: persistedExtractionId,
        });

      } else {
        clearActiveCloudMeta();
      }

      navigate(`#/editor/${selectedTemplateId}`);
    };
  };

  const render = () => {
    root.innerHTML = `<div class="cv-import-page"><div class="container">${step === 'upload' ? renderUploadStep() : renderReviewStep()}</div>${step === 'upload' ? renderConsentModal() : ''}</div>`;
    if (step === 'upload') bindUploadEvents();
    else bindReviewEvents();
  };

  let lastAuthKey = '';
  const unsubscribeAuth = subscribeAuthState((st) => {
    const key = `${st.status}:${st.user?.uid || ''}:${Boolean(st.user?.emailVerified)}`;
    if (key !== lastAuthKey) {
      const hadInitialRender = lastAuthKey !== '';
      lastAuthKey = key;
      if (!st.user?.emailVerified) {
        extractionConsentAccepted = false;
        archiveConsent = false;
        deleteArchiveConfirmOpen = false;
        archiveFeedback = null;
        if (consentModalOpen) closeConsentModal(false);
      }
      if (hadInitialRender && step === 'upload' && !isExtracting) {
        render();
      }
    }
  });

  render();
  return () => {
    disposed = true;
    activeController?.abort();
    if (modalKeydownHandler) {
      window.removeEventListener('keydown', modalKeydownHandler);
      modalKeydownHandler = null;
    }
    unsubscribeAuth();
    stagedFiles = [];
    reviewCV = null;
    extractedFacts = null;
  };
}

import {sessionSnapshot,assertSession,sessionCurrent,scopedController} from '../session-security.js';
