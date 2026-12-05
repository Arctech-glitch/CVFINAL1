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

const MAX_FILE_SIZE = 4 * 1024 * 1024;
const MAX_FILES = 12;
const ACCEPTED_EXT = ['.pdf', '.docx', '.json', '.txt', '.jpg', '.jpeg', '.png', '.webp'];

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

const formatSize = (bytes) =>
  bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

export function renderImportPage(root, navigate) {
  let stagedFiles = [];
  let step = 'upload';
  let isExtracting = false;
  let error = null;
  let reviewCV = null;
  let selectedTemplateId = 'silicon-modern';
  let extractionConsentAccepted = false;
  let archiveConsent = false;
  let archiveNotice = null;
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
        error = { title: 'File Size Limit Exceeded', description: `"${file.name}" exceeds the 4 MB per-file limit.` };
        continue;
      }
      const dotIdx = file.name.lastIndexOf('.');
      const ext = dotIdx >= 0 ? file.name.slice(dotIdx).toLowerCase() : '';
      if (!ACCEPTED_EXT.includes(ext)) {
        error = { title: 'Unsupported File Format', description: `"${file.name}" is not supported. Upload PDF, DOCX, TXT, JSON, or Image (JPG, PNG, WEBP).` };
        continue;
      }
      const dup = stagedFiles.some((sf) => sf.name === file.name && sf.size === file.size);
      if (!dup) {
        if (stagedFiles.reduce((sum, sf) => sum + sf.size, 0) + file.size > MAX_FILE_SIZE) {
          error = { title: 'Combined File Size Limit Reached', description: 'All selected files together must be 4 MB or less. Compress or remove a document.' };
          continue;
        }
        stagedFiles.push({
          id: generateStableId('file'),
          file,
          categoryId: category.id,
          categoryName: category.name,
          name: file.name,
          size: file.size,
          format: ext.replace('.', '').toUpperCase() || 'FILE',
        });
      }
    }
    render();
  };

  const runExtraction = async () => {
    if (!stagedFiles.length || isExtracting) return;
    error = null;
    persistedExtractionId = null;
    cloudPersistNotice = null;
    archiveNotice = null;
    isExtracting = true;
    render();

    const startedAt = Date.now();
    try {
      let extractedRawPayload = null;
      // Check if a single structured CVForge JSON was uploaded
      const jsonOnly = stagedFiles.length === 1 && stagedFiles[0].name.toLowerCase().endsWith('.json');
      if (jsonOnly) {
        const text = await stagedFiles[0].file.text();
        const parsed = JSON.parse(text);
        extractedRawPayload = parsed;
        reviewCV = mapBackendExtractToCVData(parsed, selectedTemplateId);
      } else {
        const fd = new FormData();
        stagedFiles.forEach((sf) => fd.append('files', sf.file));
        const token = await getValidIdToken();
        if (!token || !getAuthState().user?.emailVerified) throw new Error('Sign in and verify your email before AI extraction.');
        if (!window.confirm('I agree to send these documents to Google Gemini for AI extraction. Do not upload Aadhaar, PAN, passport or other government IDs. Redact unnecessary sensitive information before continuing.')) throw new Error('AI processing consent was not given.');
        const res = await fetch('/api/extract', { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'X-Document-Consent': 'yes', ...(archiveConsent ? {'X-Archive-Consent': 'yes'} : {}) }, body: fd });
        const contentType = res.headers.get('content-type') || '';
        const payload = contentType.includes('application/json') ? await res.json() : { error: await res.text() };
        if (!res.ok) throw new Error(payload.error || 'Server extraction failed');
        if (archiveConsent) {
          const archived = res.headers.get('X-Archive-Status');
          archiveNotice = archived === 'stored' ? 'Original documents saved privately for up to 30 days.' : 'CV extraction succeeded, but original documents were not archived. Storage is disabled or temporarily unavailable.';
        }
        extractedRawPayload = payload;
        reviewCV = mapBackendExtractToCVData(payload, selectedTemplateId);
      }

      const auth = getAuthState();
      if (auth.user?.emailVerified && extractionConsentAccepted === true) {
        const categories = [...new Set(stagedFiles.map((f) => f.categoryId).filter(Boolean))].join(', ');
        const durationMs = Math.max(0, Date.now() - startedAt);
        try {
          const savedExt = await persistConsentedExtraction({
            consentAccepted: true,
            extractedData: extractedRawPayload,
            documentCategory: categories || 'other',
            durationMs,
          });
          persistedExtractionId = savedExt?.id || null;
          cloudPersistNotice = {
            tone: 'ok',
            text: 'Sanitized extracted facts saved to your CVForge cloud account per your consent.',
          };
        } catch (cloudErr) {
          cloudPersistNotice = {
            tone: 'warn',
            text: `Extraction succeeded locally, but cloud persistence could not complete (${cloudErr?.message || 'service unavailable'}).`,
          };
        }
      } else {
        clearActiveCloudMeta();
      }

      step = 'review';
    } catch (err) {
      error = { title: 'Extraction Failed', description: err.message || 'Unable to extract data from the uploaded documents.' };
    } finally {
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
            <div class="cv-import-loading-text">Extracting data from ${stagedFiles.length} document${stagedFiles.length > 1 ? 's' : ''}...</div>
            <div class="cv-import-loading-hint">Processing files on your CV Maker server. Please wait a moment.</div>
          </div>
        </div>`;
    }

    const otherCount = stagedFiles.filter((f) => f.categoryId === OTHER_CATEGORY.id).length;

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
          <span>Optional: Drag and drop files here anytime (PDF, DOCX, TXT, JSON, JPG, PNG up to 4 MB combined)</span>
        </div>

        <div class="cv-card cv-card--default cv-selected-docs-card">
          <div class="cv-selected-docs-header">
            <div>
              <h2 class="cv-selected-docs-title">Selected Documents (${stagedFiles.length})</h2>
              <p class="cv-selected-docs-desc">${stagedFiles.length === 0 ? 'No documents selected yet. Upload files from any category above.' : 'Review your selected documents before extracting your CV.'}</p>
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
                  </div>
                </div>
                <button type="button" class="cv-staged-file__remove-btn" data-remove="${sf.id}" aria-label="Remove ${escapeHtml(sf.name)}">${icons.x(16)}</button>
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
                  <span>Signed in as <strong>${escapeHtml(auth.user.email || '')}</strong> (unverified). AI document extraction requires verified email. JSON-only imports can still be processed locally.</span>
                </div>`;
            }
            return `
              <label class="cv-import-consent-box" for="import-cloud-consent">
                <input type="checkbox" id="import-cloud-consent" class="cv-import-consent-checkbox" ${extractionConsentAccepted ? 'checked' : ''} />
                <div class="cv-import-consent-copy">
                  <strong>Save sanitized extracted CV information to my cloud account</strong>
                  <span>Optional explicit consent: if checked, only sanitized CV-relevant facts are saved in Cloud Firestore. Original files are not included in this Firestore save. Separate archive consent below controls private R2 storage. Never upload Aadhaar/PAN or other government IDs.</span>
                </div>
              </label>
              <label class="cv-import-consent-box" for="import-archive-consent">
                <input type="checkbox" id="import-archive-consent" ${archiveConsent ? 'checked' : ''} />
                <span><strong>Keep original documents privately for up to 30 days (optional)</strong><br>Only successfully processed files are archived. Do not upload government IDs or unredacted sensitive documents. No public link or document gallery is provided. JSON-only local imports are not archived.</span>
              </label>
              <button type="button" class="cv-btn cv-btn--secondary cv-btn--sm" id="import-delete-archive">Delete my archived originals</button>`;
          })()}

          <div class="cv-continue-action-bar">
            <button type="button" id="import-continue" class="cv-btn cv-btn--primary cv-btn--lg" ${stagedFiles.length === 0 ? 'disabled' : ''}>
              Continue with selected documents ${icons.arrowRight(18)}
            </button>
          </div>
        </div>

        <div class="cv-import-formats-strip">
          <span class="cv-format-badge">.PDF</span>
          <span class="cv-format-badge">.DOCX</span>
          <span class="cv-format-badge">.TXT</span>
          <span class="cv-format-badge">.JSON</span>
          <span class="cv-format-badge">Images (.JPG, .PNG)</span>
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
        ${archiveNotice ? `<p role="status" class="cv-card" style="padding:12px">${escapeHtml(archiveNotice)}</p>` : ''}
        <div class="cv-review-header-bar">
          <div class="cv-review-doc-info">
            <span class="cv-selected-file__icon">${icons.fileText(28)}</span>
            <div>
              <div class="cv-review-doc-name">${stagedFiles.length > 1 ? `${stagedFiles.length} Documents Extracted` : escapeHtml(stagedFiles[0]?.name || 'Imported Resume')}</div>
              <div class="cv-review-doc-meta">
                ${d.experience.length} Positions • ${d.education.length} Education • ${d.certifications.length} Certifications • ${d.skills.length} Skills
              </div>
            </div>
          </div>
          <button type="button" id="rev-back" class="cv-btn cv-btn--ghost cv-btn--sm">← Upload Different Files</button>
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
    if (clearBtn) clearBtn.onclick = () => { stagedFiles = []; render(); };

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
      };
    }

    const archiveBox = root.querySelector('#import-archive-consent');
    if (archiveBox) archiveBox.onchange = e => { archiveConsent = Boolean(e.target.checked); };
    const deleteArchive = root.querySelector('#import-delete-archive');
    if (deleteArchive) deleteArchive.onclick = async () => {
      if (!window.confirm('Permanently delete your archived original files? Saved CVs and extracted facts remain.')) return;
      deleteArchive.disabled = true;
      try {
        const token = await getValidIdToken();
        if (!token) throw new Error('Sign in first.');
        let more = true, total = 0;
        for (let i=0; i<10 && more; i++) {
          const res = await fetch('/api/documents',{method:'DELETE',headers:{Authorization:'Bearer '+token,'X-Delete-Archive':'yes'}});
          const data = await res.json(); if (!res.ok) throw new Error(data.error || 'Deletion failed.');
          total += data.deleted; more = data.more;
        }
        window.alert(more ? `${total} documents deleted. Repeat to delete remaining originals.` : `${total} archived documents deleted.`);
      } catch(e) { window.alert(e.message || 'Deletion failed.'); } finally { deleteArchive.disabled=false; }
    };
    const contBtn = root.querySelector('#import-continue');
    if (contBtn) contBtn.onclick = runExtraction;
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
        try {
          await updatePersistedExtractionReview(persistedExtractionId, {
            consentAccepted: true,
            reviewedData: reviewCV,
          });
        } catch {
          // Non-blocking: local editor navigation still proceeds
        }
      } else {
        clearActiveCloudMeta();
      }

      navigate(`#/editor/${selectedTemplateId}`);
    };
  };

  const render = () => {
    root.innerHTML = `<div class="cv-import-page"><div class="container">${step === 'upload' ? renderUploadStep() : renderReviewStep()}</div></div>`;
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
      }
      if (hadInitialRender && step === 'upload' && !isExtracting) {
        render();
      }
    }
  });

  render();
  return () => unsubscribeAuth();
}
