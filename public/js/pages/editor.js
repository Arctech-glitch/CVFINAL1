import { icons } from '../icons.js';
import { TEMPLATES_REGISTRY, getTemplateById } from '../templates.js';
import {
  DEFAULT_CV_DATA,
  escapeHtml,
  generateStableId,
  loadSavedCV,
  saveCVToStorage,
} from '../state.js';
import { renderCVHtml, sanitizeRichHtml } from '../renderer.js';
import { paginatePreview, setPaperZoom } from '../paginate.js';

const SECTION_META = [
  { id: 'personal', label: 'Personal' },
  { id: 'summary', label: 'Summary' },
  { id: 'experience', label: 'Experience' },
  { id: 'education', label: 'Education' },
  { id: 'skills', label: 'Skills' },
  { id: 'projects', label: 'Projects' },
  { id: 'certifications', label: 'Certifications' },
  { id: 'achievements', label: 'Achievements' },
  { id: 'languages', label: 'Languages' },
];

export function renderEditorPage(root, templateIdParam, navigate) {
  const scope=sessionSnapshot();let disposed=false;let cloudTimer;let saving=Promise.resolve();
  let cvData = loadSavedCV();
  if (templateIdParam && templateIdParam !== cvData.templateId) {
    const resolved = getTemplateById(templateIdParam);
    cvData.templateId = resolved.id;
    saveCVToStorage(cvData);
  }

  let activeTab = 'content';
  let selectedSection = 'personal';
  let zoomLevel = 100;
  let mobileView = 'edit';
  let pageSize = 'a4';
  let isFullscreenPreview = false;
  let isExportModalOpen = false;
  let saveTimer = null;

  const getTpl = () => getTemplateById(cvData.templateId);

  const flushCloud=async()=>{assertSession(scope);if(disposed)throw Error('Editor closed.');if(!getAuthState().user?.emailVerified)throw Error('Sign in and verify your email before saving or exporting.');clearTimeout(cloudTimer);saveCVToStorage(cvData);saving=saving.catch(()=>{}).then(async()=>{assertSession(scope);if(disposed)throw Error('Editor closed.');const result=await saveActiveCVToCloud();if(result?.cvData?.id)cvData.id=result.cvData.id;return result;});return saving;};
  const safeExport=async(fn)=>{try{await flushCloud();assertSession(scope);if(!disposed)await fn();}catch(e){alert(e.message||'Unable to save CV. Please retry.');}};
  const scheduleSave = () => {
    if(disposed||!sessionCurrent(scope))return;
    clearTimeout(cloudTimer);if(loadActiveCloudMeta().cloudCvId)cloudTimer=setTimeout(()=>flushCloud().catch(e=>{const el=root.querySelector('#ed-save-status');if(el)el.textContent=e.message||'Cloud save failed';}),5000);
    const statusEl = root.querySelector('#ed-save-status');
    if (statusEl) statusEl.textContent = 'Saving...';
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      cvData.updatedAt = new Date().toISOString();
      saveCVToStorage(cvData);
      const el = root.querySelector('#ed-save-status');
      if (el) el.textContent = 'Draft updated';
    }, 220);
  };

  const applyPageGeometry = (fallback = false) => {
    let styleEl = document.getElementById('cv-print-geometry-style');
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = 'cv-print-geometry-style';
      document.head.appendChild(styleEl);
    }
    styleEl.textContent = `@page { size: ${pageSize === 'letter' ? 'letter' : 'A4'} portrait; margin: ${fallback ? '10mm' : '0'}; }`;
  };

  const repaginate = () => {
    const previewRoot = root.querySelector('#cv-preview-root');
    if (!previewRoot) return;
    previewRoot.dataset.zoom = String(zoomLevel);
    paginatePreview(previewRoot, renderCVHtml(cvData, getTpl()), pageSize, ({fallback,pages}) => {
      applyPageGeometry(fallback);
      const status = root.querySelector('#paper-status');
      if (status) status.textContent = fallback ? 'Long entry · browser print pagination' : `${pages} page${pages === 1 ? '' : 's'}${pages > 1 ? ' · continuation layout' : ''}`;
    });
  };
  let paginationFrame;
  const updatePreviewOnly = () => {
    cancelAnimationFrame(paginationFrame);
    paginationFrame = requestAnimationFrame(repaginate);
    scheduleSave();
  };

  const moveItem = (arr, from, to) => {
    if (to < 0 || to >= arr.length) return;
    const [item] = arr.splice(from, 1);
    arr.splice(to, 0, item);
  };

  const resizePhotoToDataUrl = (file) =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          const max = 420;
          const scale = Math.min(1, max / Math.max(img.width, img.height));
          const canvas = document.createElement('canvas');
          canvas.width = Math.round(img.width * scale);
          canvas.height = Math.round(img.height * scale);
          canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL('image/jpeg', 0.86));
        };
        img.onerror = reject;
        img.src = reader.result;
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });

  const generateSampleAvatarUrl = () => {
    const canvas = document.createElement('canvas');
    canvas.width = 240;
    canvas.height = 240;
    const ctx = canvas.getContext('2d');
    const grad = ctx.createLinearGradient(0, 0, 240, 240);
    grad.addColorStop(0, '#243B5A');
    grad.addColorStop(1, '#172C4C');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 240, 240);
    const initials = (cvData.personal.fullName || 'AW')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0].toUpperCase())
      .join('');
    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 84px "Plus Jakarta Sans", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(initials || 'CV', 120, 124);
    return canvas.toDataURL('image/png');
  };

  const downloadStandaloneHtml = async () => {
    const tpl = getTpl();
    let rendererCss = '';
    try {
      const resp = await fetch('/styles/cv-renderer.css');
      if (resp.ok) rendererCss = await resp.text();
    } catch {
      // ignore if offline
    }
    const cvHtml = renderCVHtml(cvData, { ...tpl, layoutEngine: 'single-column', photoConfig: { ...tpl.photoConfig, placement: 'header-right' } });
    const title = `${cvData.personal.fullName || 'CV'} — Resume`;
    const doc = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtml(title)}</title>
<link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap" rel="stylesheet" />
<style>
${rendererCss}
body{margin:0;padding:24px;background:#f1f5f9;display:flex;justify-content:center}
@media print{@page{size:${pageSize === 'letter' ? 'letter' : 'A4'};margin:10mm}body{display:block;padding:0;background:#fff}.cv-renderer,.cv-renderer__body,.cv-renderer__section,.cv-renderer__item{display:block!important;break-inside:auto!important;overflow:visible!important}.cv-renderer__section,.cv-renderer__item{margin-bottom:12px}p,li{widows:3;orphans:3}}
</style>
</head>
<body>${cvHtml}</body>
</html>`;
    const blob = new Blob([doc], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(cvData.personal.fullName || 'my').replace(/[^\w]+/g, '_')}_CV.html`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const renderRte = (id, label, htmlValue) => `
    <div class="cv-form-group">
      <label class="cv-label">${escapeHtml(label)}</label>
      <div class="cv-rte-wrapper">
        <div class="cv-rte-toolbar">
          <button type="button" class="cv-rte-btn" data-rte-cmd="bold" data-rte-target="${id}" title="Bold"><strong>B</strong></button>
          <button type="button" class="cv-rte-btn" data-rte-cmd="italic" data-rte-target="${id}" title="Italic"><em>I</em></button>
          <button type="button" class="cv-rte-btn" data-rte-cmd="underline" data-rte-target="${id}" title="Underline"><u>U</u></button>
          <button type="button" class="cv-rte-btn" data-rte-cmd="insertUnorderedList" data-rte-target="${id}" title="Bullet List">• List</button>
        </div>
        <div id="${id}" class="cv-rte-editor" contenteditable="true" data-rte-id="${id}">${sanitizeRichHtml(htmlValue)}</div>
      </div>
    </div>`;

  const renderContentForm = () => {
    const tpl = getTpl();
    if (selectedSection === 'personal') {
      const p = cvData.personal;
      const photo = p.photo;
      const photoSupported = tpl.photoConfig?.supported;
      return `
        <div class="cv-section-form-container">
          <div class="cv-form-header">
            <h2 class="cv-form-title">Personal Information</h2>
            ${photoSupported ? '<span class="cv-badge cv-badge--sm cv-badge--accent">Photo Supported</span>' : '<span class="cv-badge cv-badge--sm cv-badge--neutral">Text-Only Template</span>'}
          </div>

          <div class="cv-photo-manager">
            <div class="cv-photo-manager__header">
              <h3 class="cv-photo-manager__title">Profile Photo</h3>
              ${!photoSupported ? '<span style="font-size:0.72rem;color:var(--text-muted)">Switch to Silicon Elite, Executive Prestige, or Product Leader to display photo</span>' : ''}
            </div>
            ${photo?.url
              ? `<div class="cv-photo-edit-layout">
                  <div class="cv-photo-preview-row">
                    <div class="cv-photo-thumbnail-box shape-${photo.shape || 'rounded'} ${photo.aspectRatio === '4:5' ? 'ratio-4-5' : ''}">
                      <img src="${escapeHtml(photo.url)}" alt="Profile preview" class="cv-photo-thumbnail-img"
                        style="transform:scale(${photo.zoom || 1});object-position:${50 + (photo.position?.x || 0)}% ${50 + (photo.position?.y || 0)}%;" />
                    </div>
                    <div style="flex:1;display:flex;flex-direction:column;gap:8px;">
                      <div class="cv-photo-shape-toggles">
                        ${['circle', 'rounded', 'square'].map((s) => `<button type="button" class="cv-photo-shape-btn ${(photo.shape || 'rounded') === s ? 'cv-photo-shape-btn--active' : ''}" data-photo-shape="${s}">${s[0].toUpperCase() + s.slice(1)}</button>`).join('')}
                      </div>
                      <div class="cv-photo-shape-toggles">
                        ${['1:1', '4:5'].map((r) => `<button type="button" class="cv-photo-shape-btn ${(photo.aspectRatio || '1:1') === r ? 'cv-photo-shape-btn--active' : ''}" data-photo-ratio="${r}">${r}</button>`).join('')}
                      </div>
                    </div>
                  </div>
                  <div class="cv-photo-controls-grid">
                    <div class="cv-photo-slider-group">
                      <div class="cv-photo-slider-label"><span>Zoom</span><span>${Number(photo.zoom || 1).toFixed(1)}x</span></div>
                      <input type="range" min="1" max="2.5" step="0.1" value="${photo.zoom || 1}" id="photo-zoom" class="cv-photo-slider" />
                    </div>
                    <div class="cv-photo-slider-group">
                      <div class="cv-photo-slider-label"><span>Horizontal Offset</span><span>${photo.position?.x || 0}%</span></div>
                      <input type="range" min="-40" max="40" step="2" value="${photo.position?.x || 0}" id="photo-x" class="cv-photo-slider" />
                    </div>
                    <div class="cv-photo-slider-group">
                      <div class="cv-photo-slider-label"><span>Vertical Offset</span><span>${photo.position?.y || 0}%</span></div>
                      <input type="range" min="-40" max="40" step="2" value="${photo.position?.y || 0}" id="photo-y" class="cv-photo-slider" />
                    </div>
                  </div>
                  <div class="cv-photo-actions-row">
                    <button type="button" id="photo-replace-btn" class="cv-photo-replace-btn">Replace Photo</button>
                    <button type="button" id="photo-remove-btn" class="cv-photo-remove-btn">Remove</button>
                  </div>
                </div>`
              : `<div class="cv-photo-dropzone" id="photo-dropzone">
                  ${icons.upload(22)}
                  <div class="cv-photo-dropzone__heading">Upload profile photo</div>
                  <div class="cv-photo-dropzone__hint">JPG, PNG, or WEBP</div>
                </div>
                <div class="cv-photo-sample-cta">
                  <span>No photo handy?</span>
                  <button type="button" id="photo-sample-btn" class="cv-photo-sample-btn">Use sample avatar</button>
                </div>`}
            <input type="file" id="photo-file-input" accept="image/*" style="display:none" />
          </div>

          <div class="cv-edit-fields">
            <div class="cv-form-group"><label class="cv-label">Full Name</label><input class="cv-input" data-personal="fullName" value="${escapeHtml(p.fullName)}" /></div>
            <div class="cv-form-group"><label class="cv-label">Target Role / Title</label><input class="cv-input" data-personal="targetRole" value="${escapeHtml(p.targetRole)}" /></div>
            <div class="cv-grid-2">
              <div class="cv-form-group"><label class="cv-label">Email</label><input class="cv-input" data-personal="email" value="${escapeHtml(p.email)}" /></div>
              <div class="cv-form-group"><label class="cv-label">Phone</label><input class="cv-input" data-personal="phone" value="${escapeHtml(p.phone)}" /></div>
            </div>
            <div class="cv-form-group"><label class="cv-label">Location</label><input class="cv-input" data-personal="location" value="${escapeHtml(p.location)}" /></div>
            <div class="cv-grid-2">
              <div class="cv-form-group"><label class="cv-label">LinkedIn</label><input class="cv-input" data-personal="linkedin" value="${escapeHtml(p.linkedin || '')}" /></div>
              <div class="cv-form-group"><label class="cv-label">Website / Portfolio</label><input class="cv-input" data-personal="website" value="${escapeHtml(p.website || '')}" /></div>
            </div>
          </div>
        </div>`;
    }

    if (selectedSection === 'summary') {
      return `
        <div class="cv-section-form-container">
          <div class="cv-form-header"><h2 class="cv-form-title">Professional Summary</h2></div>
          ${renderRte('rte-summary', 'Executive Summary', cvData.summary)}
        </div>`;
    }

    if (selectedSection === 'experience') {
      return `
        <div class="cv-section-form-container">
          <div class="cv-form-header"><h2 class="cv-form-title">Work Experience (${cvData.experience.length})</h2></div>
          <div class="cv-repeatable-list">
            ${cvData.experience
              .map(
                (item, i) => `
              <div class="cv-repeatable-card">
                <div class="cv-card-header">
                  <h3 class="cv-card-title">${escapeHtml(item.title || `Position ${i + 1}`)}</h3>
                  <div class="cv-card-actions">
                    <button type="button" class="cv-btn-icon" data-move="experience:${i}:-1" ${i === 0 ? 'disabled' : ''}>↑</button>
                    <button type="button" class="cv-btn-icon" data-move="experience:${i}:1" ${i === cvData.experience.length - 1 ? 'disabled' : ''}>↓</button>
                    <button type="button" class="cv-btn-icon cv-btn-icon--danger" data-del="experience:${i}">✕</button>
                  </div>
                </div>
                <div class="cv-grid-2">
                  <div class="cv-form-group"><label class="cv-label">Job Title</label><input class="cv-input" data-item="experience:${i}:title" value="${escapeHtml(item.title)}" /></div>
                  <div class="cv-form-group"><label class="cv-label">Company</label><input class="cv-input" data-item="experience:${i}:company" value="${escapeHtml(item.company)}" /></div>
                </div>
                <div class="cv-grid-2">
                  <div class="cv-form-group"><label class="cv-label">Start Date</label><input class="cv-input" data-item="experience:${i}:startDate" value="${escapeHtml(item.startDate)}" /></div>
                  <div class="cv-form-group"><label class="cv-label">End Date</label><input class="cv-input" data-item="experience:${i}:endDate" value="${escapeHtml(item.endDate)}" /></div>
                </div>
                <div class="cv-form-group"><label class="cv-label">Location</label><input class="cv-input" data-item="experience:${i}:location" value="${escapeHtml(item.location)}" /></div>
                <div class="cv-form-group"><label class="cv-label">Role Overview</label><textarea class="cv-textarea" data-item="experience:${i}:description">${escapeHtml((item.description || '').replace(/<[^>]+>/g, ''))}</textarea></div>
                <div class="cv-form-group"><label class="cv-label">Key Bullet Points (one per line)</label><textarea class="cv-textarea" data-bullets="experience:${i}">${escapeHtml((item.bullets || []).map((b) => b.replace(/<[^>]+>/g, '')).join('\n'))}</textarea></div>
              </div>`
              )
              .join('')}
          </div>
          <button type="button" class="cv-btn-add" data-add="experience">${icons.plus(16)} Add Work Experience</button>
        </div>`;
    }

    if (selectedSection === 'education') {
      return `
        <div class="cv-section-form-container">
          <div class="cv-form-header"><h2 class="cv-form-title">Education (${cvData.education.length})</h2></div>
          <div class="cv-repeatable-list">
            ${cvData.education
              .map(
                (item, i) => `
              <div class="cv-repeatable-card">
                <div class="cv-card-header">
                  <h3 class="cv-card-title">${escapeHtml(item.degree || `Education ${i + 1}`)}</h3>
                  <div class="cv-card-actions">
                    <button type="button" class="cv-btn-icon" data-move="education:${i}:-1" ${i === 0 ? 'disabled' : ''}>↑</button>
                    <button type="button" class="cv-btn-icon" data-move="education:${i}:1" ${i === cvData.education.length - 1 ? 'disabled' : ''}>↓</button>
                    <button type="button" class="cv-btn-icon cv-btn-icon--danger" data-del="education:${i}">✕</button>
                  </div>
                </div>
                <div class="cv-form-group"><label class="cv-label">Degree / Class</label><input class="cv-input" data-item="education:${i}:degree" value="${escapeHtml(item.degree)}" /></div>
                <div class="cv-form-group"><label class="cv-label">School / University / Board</label><input class="cv-input" data-item="education:${i}:school" value="${escapeHtml(item.school)}" /></div>
                <div class="cv-grid-2">
                  <div class="cv-form-group"><label class="cv-label">Start Year</label><input class="cv-input" data-item="education:${i}:startDate" value="${escapeHtml(item.startDate)}" /></div>
                  <div class="cv-form-group"><label class="cv-label">End Year / Graduation</label><input class="cv-input" data-item="education:${i}:endDate" value="${escapeHtml(item.endDate)}" /></div>
                </div>
                <div class="cv-form-group"><label class="cv-label">Marks / CGPA / Honors</label><input class="cv-input" data-item="education:${i}:honors" value="${escapeHtml(item.honors)}" /></div>
                <div class="cv-form-group"><label class="cv-label">Notes / Coursework</label><textarea class="cv-textarea" data-item="education:${i}:description">${escapeHtml((item.description || '').replace(/<[^>]+>/g, ''))}</textarea></div>
              </div>`
              )
              .join('')}
          </div>
          <button type="button" class="cv-btn-add" data-add="education">${icons.plus(16)} Add Education</button>
        </div>`;
    }

    if (selectedSection === 'skills') {
      return `
        <div class="cv-section-form-container">
          <div class="cv-form-header"><h2 class="cv-form-title">Core Skills (${cvData.skills.length})</h2></div>
          <div class="cv-add-skill-row">
            <input type="text" id="ed-new-skill" class="cv-input" placeholder="Add skill (e.g. TypeScript, SQL)..." />
            <button type="button" id="ed-add-skill-btn" class="cv-btn cv-btn--primary cv-btn--sm">Add</button>
          </div>
          <div class="cv-skills-pills">
            ${cvData.skills.map((s, i) => `<span class="cv-skill-chip">${escapeHtml(s)} <button type="button" class="cv-skill-remove-btn" data-del-skill="${i}">✕</button></span>`).join('')}
          </div>
        </div>`;
    }

    if (selectedSection === 'projects') {
      return `
        <div class="cv-section-form-container">
          <div class="cv-form-header"><h2 class="cv-form-title">Projects (${cvData.projects.length})</h2></div>
          <div class="cv-repeatable-list">
            ${cvData.projects
              .map(
                (item, i) => `
              <div class="cv-repeatable-card">
                <div class="cv-card-header">
                  <h3 class="cv-card-title">${escapeHtml(item.title || `Project ${i + 1}`)}</h3>
                  <div class="cv-card-actions">
                    <button type="button" class="cv-btn-icon" data-move="projects:${i}:-1" ${i === 0 ? 'disabled' : ''}>↑</button>
                    <button type="button" class="cv-btn-icon" data-move="projects:${i}:1" ${i === cvData.projects.length - 1 ? 'disabled' : ''}>↓</button>
                    <button type="button" class="cv-btn-icon cv-btn-icon--danger" data-del="projects:${i}">✕</button>
                  </div>
                </div>
                <div class="cv-form-group"><label class="cv-label">Project Title</label><input class="cv-input" data-item="projects:${i}:title" value="${escapeHtml(item.title)}" /></div>
                <div class="cv-grid-2">
                  <div class="cv-form-group"><label class="cv-label">Subtitle / Tech</label><input class="cv-input" data-item="projects:${i}:subtitle" value="${escapeHtml(item.subtitle)}" /></div>
                  <div class="cv-form-group"><label class="cv-label">Link</label><input class="cv-input" data-item="projects:${i}:link" value="${escapeHtml(item.link)}" /></div>
                </div>
                <div class="cv-grid-2">
                  <div class="cv-form-group"><label class="cv-label">Start</label><input class="cv-input" data-item="projects:${i}:startDate" value="${escapeHtml(item.startDate)}" /></div>
                  <div class="cv-form-group"><label class="cv-label">End</label><input class="cv-input" data-item="projects:${i}:endDate" value="${escapeHtml(item.endDate)}" /></div>
                </div>
                <div class="cv-form-group"><label class="cv-label">Description</label><textarea class="cv-textarea" data-item="projects:${i}:description">${escapeHtml((item.description || '').replace(/<[^>]+>/g, ''))}</textarea></div>
              </div>`
              )
              .join('')}
          </div>
          <button type="button" class="cv-btn-add" data-add="projects">${icons.plus(16)} Add Project</button>
        </div>`;
    }

    if (selectedSection === 'certifications') {
      return `
        <div class="cv-section-form-container">
          <div class="cv-form-header"><h2 class="cv-form-title">Certifications (${cvData.certifications.length})</h2></div>
          <div class="cv-repeatable-list">
            ${cvData.certifications
              .map(
                (item, i) => `
              <div class="cv-repeatable-card">
                <div class="cv-card-header">
                  <h3 class="cv-card-title">${escapeHtml(item.name || `Certification ${i + 1}`)}</h3>
                  <div class="cv-card-actions"><button type="button" class="cv-btn-icon cv-btn-icon--danger" data-del="certifications:${i}">✕</button></div>
                </div>
                <div class="cv-form-group"><label class="cv-label">Certificate Name</label><input class="cv-input" data-item="certifications:${i}:name" value="${escapeHtml(item.name)}" /></div>
                <div class="cv-grid-2">
                  <div class="cv-form-group"><label class="cv-label">Issuer</label><input class="cv-input" data-item="certifications:${i}:issuer" value="${escapeHtml(item.issuer)}" /></div>
                  <div class="cv-form-group"><label class="cv-label">Year / Date</label><input class="cv-input" data-item="certifications:${i}:date" value="${escapeHtml(item.date)}" /></div>
                </div>
              </div>`
              )
              .join('')}
          </div>
          <button type="button" class="cv-btn-add" data-add="certifications">${icons.plus(16)} Add Certification</button>
        </div>`;
    }

    if (selectedSection === 'achievements') {
      return `
        <div class="cv-section-form-container">
          <div class="cv-form-header"><h2 class="cv-form-title">Achievements (${cvData.achievements.length})</h2></div>
          <div class="cv-repeatable-list">
            ${cvData.achievements
              .map(
                (item, i) => `
              <div class="cv-repeatable-card">
                <div class="cv-card-header">
                  <h3 class="cv-card-title">${escapeHtml(item.title || `Achievement ${i + 1}`)}</h3>
                  <div class="cv-card-actions"><button type="button" class="cv-btn-icon cv-btn-icon--danger" data-del="achievements:${i}">✕</button></div>
                </div>
                <div class="cv-grid-2">
                  <div class="cv-form-group"><label class="cv-label">Title</label><input class="cv-input" data-item="achievements:${i}:title" value="${escapeHtml(item.title)}" /></div>
                  <div class="cv-form-group"><label class="cv-label">Date</label><input class="cv-input" data-item="achievements:${i}:date" value="${escapeHtml(item.date)}" /></div>
                </div>
                <div class="cv-form-group"><label class="cv-label">Description</label><textarea class="cv-textarea" data-item="achievements:${i}:description">${escapeHtml((item.description || '').replace(/<[^>]+>/g, ''))}</textarea></div>
              </div>`
              )
              .join('')}
          </div>
          <button type="button" class="cv-btn-add" data-add="achievements">${icons.plus(16)} Add Achievement</button>
        </div>`;
    }

    if (selectedSection === 'languages') {
      return `
        <div class="cv-section-form-container">
          <div class="cv-form-header"><h2 class="cv-form-title">Languages (${cvData.languages.length})</h2></div>
          <div class="cv-repeatable-list">
            ${cvData.languages
              .map(
                (item, i) => `
              <div class="cv-repeatable-card">
                <div class="cv-card-header">
                  <h3 class="cv-card-title">${escapeHtml(item.language || `Language ${i + 1}`)}</h3>
                  <div class="cv-card-actions"><button type="button" class="cv-btn-icon cv-btn-icon--danger" data-del="languages:${i}">✕</button></div>
                </div>
                <div class="cv-grid-2">
                  <div class="cv-form-group"><label class="cv-label">Language</label><input class="cv-input" data-item="languages:${i}:language" value="${escapeHtml(item.language)}" /></div>
                  <div class="cv-form-group"><label class="cv-label">Proficiency</label><input class="cv-input" data-item="languages:${i}:proficiency" value="${escapeHtml(item.proficiency)}" /></div>
                </div>
              </div>`
              )
              .join('')}
          </div>
          <button type="button" class="cv-btn-add" data-add="languages">${icons.plus(16)} Add Language</button>
        </div>`;
    }

    const customIdx = cvData.customSections.findIndex((cs) => cs.id === selectedSection);
    if (customIdx >= 0) {
      const cs = cvData.customSections[customIdx];
      return `
        <div class="cv-section-form-container">
          <div class="cv-form-header">
            <h2 class="cv-form-title">${escapeHtml(cs.sectionTitle)}</h2>
            <button type="button" class="cv-btn-icon cv-btn-icon--danger" data-del-custom-sec="${customIdx}">Delete Section</button>
          </div>
          <div class="cv-form-group"><label class="cv-label">Section Heading</label><input class="cv-input" data-custom-title="${customIdx}" value="${escapeHtml(cs.sectionTitle)}" /></div>
          <div class="cv-repeatable-list">
            ${cs.items
              .map(
                (it, ii) => `
              <div class="cv-repeatable-card">
                <div class="cv-card-header">
                  <h3 class="cv-card-title">${escapeHtml(it.title || `Entry ${ii + 1}`)}</h3>
                  <button type="button" class="cv-btn-icon cv-btn-icon--danger" data-del-custom-item="${customIdx}:${ii}">✕</button>
                </div>
                <div class="cv-form-group"><label class="cv-label">Title</label><input class="cv-input" data-custom-item="${customIdx}:${ii}:title" value="${escapeHtml(it.title)}" /></div>
                <div class="cv-form-group"><label class="cv-label">Content</label><textarea class="cv-textarea" data-custom-item="${customIdx}:${ii}:content">${escapeHtml((it.content || '').replace(/<[^>]+>/g, ''))}</textarea></div>
              </div>`
              )
              .join('')}
          </div>
          <button type="button" class="cv-btn-add" data-add-custom-item="${customIdx}">${icons.plus(16)} Add Entry</button>
        </div>`;
    }

    return '';
  };

  const renderAppearanceTab = () => {
    const tpl = getTpl();
    const currentColor = cvData.appearance?.customColor || tpl.primaryColor;
    return `
      <div class="cv-appearance-box">
        <div class="cv-form-header"><h2 class="cv-form-title">Template &amp; Theme</h2></div>

        <div class="cv-form-group">
          <label class="cv-label">Accent Colour</label>
          <div class="cv-color-row">
            <input type="color" id="ed-color-picker" class="cv-color-input" value="${escapeHtml(currentColor)}" />
            <span style="font-size:0.8125rem;font-family:var(--font-mono)">${escapeHtml(currentColor)}</span>
            ${cvData.appearance?.customColor ? '<button type="button" id="ed-color-reset" class="cv-btn cv-btn--ghost cv-btn--sm">Reset</button>' : ''}
          </div>
        </div>

        <div class="cv-grid-2">
          <div class="cv-form-group">
            <label class="cv-label">Typography</label>
            <select id="ed-font-select" class="cv-select">
              <option value="" ${!cvData.appearance?.fontFamily ? 'selected' : ''}>Template Default</option>
              <option value="inter" ${cvData.appearance?.fontFamily === 'inter' ? 'selected' : ''}>Modern Sans (Jakarta)</option>
              <option value="serif" ${cvData.appearance?.fontFamily === 'serif' ? 'selected' : ''}>Executive Serif</option>
              <option value="system" ${cvData.appearance?.fontFamily === 'system' ? 'selected' : ''}>System UI</option>
            </select>
          </div>
          <div class="cv-form-group">
            <label class="cv-label">Spacing Density</label>
            <select id="ed-spacing-select" class="cv-select">
              <option value="" ${!cvData.appearance?.spacingScale ? 'selected' : ''}>Template Default</option>
              <option value="compact" ${cvData.appearance?.spacingScale === 'compact' ? 'selected' : ''}>Compact</option>
              <option value="standard" ${cvData.appearance?.spacingScale === 'standard' ? 'selected' : ''}>Standard</option>
              <option value="relaxed" ${cvData.appearance?.spacingScale === 'relaxed' ? 'selected' : ''}>Relaxed</option>
            </select>
          </div>
        </div>

        <div class="cv-form-group">
          <label class="cv-label">Print Paper Format</label>
          <div class="cv-photo-shape-toggles">
            <button type="button" class="cv-photo-shape-btn ${pageSize === 'a4' ? 'cv-photo-shape-btn--active' : ''}" data-pagesize="a4">A4 (210 × 297 mm)</button>
            <button type="button" class="cv-photo-shape-btn ${pageSize === 'letter' ? 'cv-photo-shape-btn--active' : ''}" data-pagesize="letter">US Letter</button>
          </div>
        </div>

        <div class="cv-form-group">
          <label class="cv-label">Switch Design Family</label>
          <div class="cv-template-cards-grid">
            ${TEMPLATES_REGISTRY.map(
              (t) => `
              <button type="button" class="cv-template-mini-card ${tpl.id === t.id ? 'cv-template-mini-card--active' : ''}" data-switch-tpl="${t.id}">
                <div class="cv-mini-card-header">
                  <span class="cv-mini-card-name">${escapeHtml(t.name)}</span>
                  <span class="cv-mini-card-color" style="background-color:${t.primaryColor}"></span>
                </div>
                <span class="cv-mini-card-desc">${escapeHtml(t.categoryLabel)}</span>
              </button>`
            ).join('')}
          </div>
        </div>
      </div>`;
  };

  const renderSectionsTab = () => `
    <div class="cv-section-form-container">
      <div class="cv-form-header"><h2 class="cv-form-title">Manage Sections</h2></div>
      <div class="cv-manage-sections-list">
        ${SECTION_META.map((sec) => {
          const count = Array.isArray(cvData[sec.id]) ? cvData[sec.id].length : '';
          return `
            <div class="cv-manage-section-item">
              <span class="cv-manage-section-name">${escapeHtml(sec.label)} ${count !== '' ? `<span class="cv-badge cv-badge--sm cv-badge--neutral">${count}</span>` : ''}</span>
              <button type="button" class="cv-btn cv-btn--ghost cv-btn--sm" data-jump-sec="${sec.id}">Edit →</button>
            </div>`;
        }).join('')}
        ${cvData.customSections
          .map(
            (cs) => `
          <div class="cv-manage-section-item">
            <span class="cv-manage-section-name">${escapeHtml(cs.sectionTitle)} <span class="cv-badge cv-badge--sm cv-badge--accent">${cs.items.length}</span></span>
            <button type="button" class="cv-btn cv-btn--ghost cv-btn--sm" data-jump-sec="${cs.id}">Edit →</button>
          </div>`
          )
          .join('')}
      </div>
      <button type="button" id="ed-add-custom-sec" class="cv-btn-add">${icons.plus(16)} Add Custom Section</button>
      <div style="display:flex;gap:8px;margin-top:8px;">
        <button type="button" id="ed-reset-sample" class="cv-btn cv-btn--secondary cv-btn--sm" style="flex:1">Load Sample CV</button>
        <button type="button" id="ed-clear-blank" class="cv-btn cv-btn--ghost cv-btn--sm" style="flex:1;color:#c53030">Start Blank</button>
      </div>
    </div>`;

  const renderExportModal = () => {
    if (!isExportModalOpen) return '';
    const tpl = getTpl();
    return `
      <div class="cv-print-modal-backdrop" id="export-modal-backdrop" role="dialog" aria-modal="true">
        <div class="cv-print-modal">
          <div class="cv-print-modal__header">
            <div class="cv-print-modal__header-left">
              <div class="cv-print-modal__icon-wrap">${icons.printer(22)}</div>
              <div>
                <h2 class="cv-print-modal__title">Export CV as PDF</h2>
                <div class="cv-print-modal__meta">
                  <span class="cv-print-modal__candidate">${escapeHtml(cvData.personal.fullName || 'Untitled CV')}</span>
                  <span>•</span>
                  <span class="cv-badge cv-badge--sm cv-badge--accent">${escapeHtml(tpl.name)}</span>
                </div>
              </div>
            </div>
            <button type="button" class="cv-print-modal__close" id="export-modal-close" aria-label="Close">${icons.x(18)}</button>
          </div>
          <div class="cv-print-modal__body">
            <div class="cv-print-section">
              <label class="cv-print-section__label">1. Choose Page Format</label>
              <p class="cv-print-section__desc">Select standard A4 or US Letter. Margins and layouts calibrate automatically.</p>
              <div class="cv-page-format-grid">
                <button type="button" class="cv-page-format-card ${pageSize === 'a4' ? 'cv-page-format-card--active' : ''}" data-modal-size="a4">
                  <div class="cv-page-format-card__header"><span class="cv-page-format-card__name">A4 Format</span><span class="cv-page-format-card__badge">Default</span></div>
                  <div class="cv-page-format-card__dimensions">210 × 297 mm</div>
                  <div class="cv-page-format-card__desc">Standard format for UK, Europe, Asia, India, Australia, and Africa.</div>
                </button>
                <button type="button" class="cv-page-format-card ${pageSize === 'letter' ? 'cv-page-format-card--active' : ''}" data-modal-size="letter">
                  <div class="cv-page-format-card__header"><span class="cv-page-format-card__name">US Letter</span><span class="cv-page-format-card__badge">North America</span></div>
                  <div class="cv-page-format-card__dimensions">8.5 × 11.0 in</div>
                  <div class="cv-page-format-card__desc">Standard format for employers in the United States and Canada.</div>
                </button>
              </div>
            </div>
            <div class="cv-print-guide-card">
              <div class="cv-print-guide-card__header">${icons.sparkles(16)} <span class="cv-print-guide-card__title">Recommended Browser Print Settings</span></div>
              <p class="cv-print-guide-card__desc">When the browser print dialog opens, select these options for vector-sharp PDF export:</p>
              <div class="cv-print-checklist">
                <div class="cv-print-check-item"><span class="cv-print-check-icon">${icons.checkCircle(16)}</span><div><strong>Destination:</strong> Set to <em>“Save as PDF”</em>.</div></div>
                <div class="cv-print-check-item"><span class="cv-print-check-icon">${icons.checkCircle(16)}</span><div><strong>Background Graphics:</strong> <em>Enable</em> to preserve banner colours and badges.</div></div>
                <div class="cv-print-check-item"><span class="cv-print-check-icon">${icons.checkCircle(16)}</span><div><strong>Headers and Footers:</strong> <em>Disable</em> so no browser URLs appear.</div></div>
              </div>
            </div>
            <div class="cv-print-preview-cta">
              <div class="cv-print-preview-cta__text"><strong>Want to check page layout first?</strong> Inspect your CV in full-screen distraction-free mode.</div>
              <button type="button" class="cv-btn cv-btn--ghost cv-btn--sm" id="export-modal-fullscreen">${icons.eye(15)} Full-Screen Preview</button>
            </div>
          </div>
          <div class="cv-print-modal__footer">
            <button type="button" class="cv-btn cv-btn--ghost cv-btn--md" id="export-modal-cancel">Cancel</button>
            <button type="button" class="cv-btn cv-btn--primary cv-btn--md" id="export-modal-print">${icons.printer(18)} Open Print Dialog / Save as PDF</button>
          </div>
        </div>
      </div>`;
  };

  const render = () => {
    const tpl = getTpl();
    applyPageGeometry();

    const allNavPills = [
      ...SECTION_META,
      ...cvData.customSections.map((cs) => ({ id: cs.id, label: cs.sectionTitle })),
    ];

    root.innerHTML = `
      <div class="cv-editor-page ${isFullscreenPreview ? 'cv-editor-page--fullscreen-preview' : ''}">
        ${isFullscreenPreview
          ? `<div class="cv-preview-fullscreen-bar">
              <div class="cv-preview-fullscreen-bar__left">
                <button type="button" class="cv-preview-exit-btn" id="ed-exit-fullscreen">${icons.minimize2(16)} Exit Preview</button>
                <span class="cv-preview-fullscreen-title">${escapeHtml(cvData.title)} — ${escapeHtml(tpl.name)}</span>
              </div>
              <div class="cv-preview-fullscreen-bar__center">
                <div class="cv-page-size-toggle">
                  <button type="button" class="cv-page-size-btn ${pageSize === 'a4' ? 'cv-page-size-btn--active' : ''}" data-pagesize="a4">A4</button>
                  <button type="button" class="cv-page-size-btn ${pageSize === 'letter' ? 'cv-page-size-btn--active' : ''}" data-pagesize="letter">Letter</button>
                </div>
              </div>
              <div class="cv-preview-fullscreen-bar__right">
                <button type="button" class="cv-btn cv-btn--primary cv-btn--sm" id="ed-fs-print">${icons.printer(16)} Print / Save PDF</button>
              </div>
            </div>`
          : `<div class="cv-editor-toolbar">
              <div class="cv-editor-toolbar__left">
                <a href="#/templates" class="cv-editor-back-link">← Templates</a>
                <input type="text" id="ed-doc-title" class="cv-doc-title-input" value="${escapeHtml(cvData.title)}" aria-label="Document title" />
                <div class="cv-editor-status-wrap">
                  <span class="cv-badge cv-badge--sm cv-badge--accent">${escapeHtml(tpl.name)}</span>
                  <span class="cv-editor-saved-status" id="ed-save-status">✓ Saved</span>
                </div>
              </div>
              <div class="cv-editor-toolbar__right">
                <div class="cv-mobile-view-toggle">
                  <button type="button" class="cv-mobile-toggle-btn ${mobileView === 'edit' ? 'cv-mobile-toggle-btn--active' : ''}" data-mob="edit">Edit</button>
                  <button type="button" class="cv-mobile-toggle-btn ${mobileView === 'preview' ? 'cv-mobile-toggle-btn--active' : ''}" data-mob="preview">Preview</button>
                </div>
                <select id="ed-quick-tpl" class="cv-quick-tpl-select" aria-label="Quick template switch">
                  ${TEMPLATES_REGISTRY.map((t) => `<option value="${t.id}" ${t.id === tpl.id ? 'selected' : ''}>${escapeHtml(t.name)}</option>`).join('')}
                </select>
                <button type="button" class="cv-btn cv-btn--ghost cv-btn--sm" id="ed-download-html" title="Download standalone HTML">${icons.download(16)}</button>
                <button type="button" class="cv-btn cv-btn--secondary cv-btn--sm" id="ed-open-fullscreen" title="Full-screen preview">${icons.maximize2(16)}</button>
                <button type="button" class="cv-btn cv-btn--primary cv-btn--sm" id="ed-open-export">${icons.printer(16)} Export PDF</button>
              </div>
            </div>`}

        <div class="cv-editor-workspace cv-editor-workspace--mobile-${mobileView}">
          <aside class="cv-editor-sidebar">
            <div class="cv-sidebar-top-bar">
              <div class="cv-sidebar-tabs">
                ${['content', 'appearance', 'sections'].map((tab) => `<button type="button" class="cv-sidebar-tab ${activeTab === tab ? 'cv-sidebar-tab--active' : ''}" data-tab="${tab}">${tab[0].toUpperCase() + tab.slice(1)}</button>`).join('')}
              </div>
              ${activeTab === 'content'
                ? `<div class="cv-section-nav-strip">${allNavPills
                    .map((s) => `<button type="button" class="cv-section-nav-pill ${selectedSection === s.id ? 'cv-section-nav-pill--active' : ''}" data-sec="${s.id}">${escapeHtml(s.label)}</button>`)
                    .join('')}</div>`
                : ''}
            </div>
            <div class="cv-sidebar-scroll-area" id="ed-sidebar-scroll">
              ${activeTab === 'content' ? renderContentForm() : activeTab === 'appearance' ? renderAppearanceTab() : renderSectionsTab()}
            </div>
          </aside>

          <section class="cv-editor-preview-canvas">
            <div class="cv-canvas-bar">
              <div class="cv-canvas-bar__info">${icons.eye(16)} <span>Live Preview • ${escapeHtml(tpl.name)}</span></div>
              <div class="cv-canvas-bar__actions">
                <span class="cv-canvas-badge">${pageSize.toUpperCase()}</span><span class="cv-paper-status" id="paper-status" role="status"></span>
                <div class="cv-zoom-controls">
                  <button type="button" class="cv-zoom-btn" id="zoom-out">−</button>
                  <span class="cv-zoom-level" id="zoom-val">${zoomLevel}%</span>
                  <button type="button" class="cv-zoom-btn" id="zoom-in">+</button>
                  <button type="button" class="cv-zoom-btn" id="zoom-reset">Reset</button>
                </div>
              </div>
            </div>
            <div class="cv-preview-scroll-area">
              <div class="cv-preview-zoom-container" id="cv-preview-root" style="transform:scale(${zoomLevel / 100})">
                
              </div>
            </div>
          </section>
        </div>
        ${renderExportModal()}
      </div>`;

    bindEvents();
    cancelAnimationFrame(paginationFrame);
    repaginate();
    document.fonts?.ready.then(() => { if (root.querySelector('#cv-preview-root')) repaginate(); });
  };

  const bindEvents = () => {
    const titleInp = root.querySelector('#ed-doc-title');
    if (titleInp) titleInp.oninput = (e) => { cvData.title = e.target.value; scheduleSave(); };

    const quickSel = root.querySelector('#ed-quick-tpl');
    if (quickSel) {
      quickSel.onchange = (e) => {
        cvData.templateId = e.target.value;
        saveCVToStorage(cvData);
        navigate(`#/editor/${e.target.value}`);
      };
    }

    root.querySelectorAll('[data-mob]').forEach((b) => {
      b.onclick = () => { mobileView = b.dataset.mob; render(); };
    });

    root.querySelectorAll('[data-tab]').forEach((b) => {
      b.onclick = () => { activeTab = b.dataset.tab; render(); };
    });

    root.querySelectorAll('[data-sec]').forEach((b) => {
      b.onclick = () => { selectedSection = b.dataset.sec; render(); };
    });

    // Live inputs (never re-render form on typing so focus stays smooth)
    root.querySelectorAll('[data-personal]').forEach((inp) => {
      inp.oninput = () => {
        cvData.personal[inp.dataset.personal] = inp.value;
        updatePreviewOnly();
      };
    });

    root.querySelectorAll('[data-item]').forEach((inp) => {
      inp.oninput = () => {
        const [listName, idx, field] = inp.dataset.item.split(':');
        cvData[listName][Number(idx)][field] = inp.value;
        updatePreviewOnly();
      };
    });

    root.querySelectorAll('[data-bullets]').forEach((ta) => {
      ta.oninput = () => {
        const [listName, idx] = ta.dataset.bullets.split(':');
        cvData[listName][Number(idx)].bullets = ta.value.split('\n').map((s) => s.trim()).filter(Boolean);
        updatePreviewOnly();
      };
    });

    // Lightweight Rich Text Toolbar & Editor
    root.querySelectorAll('.cv-rte-btn').forEach((btn) => {
      btn.onmousedown = (e) => {
        e.preventDefault();
        const target = root.querySelector(`#${btn.dataset.rteTarget}`);
        if (!target) return;
        target.focus();
        document.execCommand(btn.dataset.rteCmd, false, null);
        if (btn.dataset.rteTarget === 'rte-summary') {
          cvData.summary = sanitizeRichHtml(target.innerHTML);
          updatePreviewOnly();
        }
      };
    });

    const rteSummary = root.querySelector('#rte-summary');
    if (rteSummary) {
      rteSummary.oninput = () => {
        cvData.summary = sanitizeRichHtml(rteSummary.innerHTML);
        updatePreviewOnly();
      };
    }

    // Add / Move / Delete repeatable items
    root.querySelectorAll('[data-add]').forEach((btn) => {
      btn.onclick = () => {
        const k = btn.dataset.add;
        const defaults = {
          experience: { id: generateStableId('exp'), title: 'New Role', company: 'Company Name', location: '', startDate: '2024', endDate: 'Present', bullets: [], description: '' },
          education: { id: generateStableId('edu'), degree: 'Degree / Qualification', school: 'Institution', location: '', startDate: '', endDate: '2024', honors: '', description: '' },
          projects: { id: generateStableId('proj'), title: 'Project Title', subtitle: '', link: '', startDate: '', endDate: '', description: '', highlights: [] },
          certifications: { id: generateStableId('cert'), name: 'Certification Name', issuer: 'Issuer', date: '2024', url: '' },
          achievements: { id: generateStableId('ach'), title: 'Achievement Title', description: '', date: '2024' },
          languages: { id: generateStableId('lang'), language: 'Language', proficiency: 'Fluent' },
        };
        cvData[k].push(defaults[k]);
        saveCVToStorage(cvData);
        scheduleSave();
        render();
      };
    });

    root.querySelectorAll('[data-del]').forEach((btn) => {
      btn.onclick = () => {
        const [k, i] = btn.dataset.del.split(':');
        cvData[k].splice(Number(i), 1);
        saveCVToStorage(cvData);
        scheduleSave();
        render();
      };
    });

    root.querySelectorAll('[data-move]').forEach((btn) => {
      btn.onclick = () => {
        const [k, i, dir] = btn.dataset.move.split(':');
        moveItem(cvData[k], Number(i), Number(i) + Number(dir));
        saveCVToStorage(cvData);
        scheduleSave();
        render();
      };
    });

    // Skills
    const addSkill = () => {
      const inp = root.querySelector('#ed-new-skill');
      const val = inp?.value.trim();
      if (val && !cvData.skills.includes(val)) {
        cvData.skills.push(val);
        saveCVToStorage(cvData);
        scheduleSave();
        render();
      }
    };
    const addSkillBtn = root.querySelector('#ed-add-skill-btn');
    if (addSkillBtn) addSkillBtn.onclick = addSkill;
    const skillInp = root.querySelector('#ed-new-skill');
    if (skillInp) skillInp.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); addSkill(); } };
    root.querySelectorAll('[data-del-skill]').forEach((b) => {
      b.onclick = () => { cvData.skills.splice(Number(b.dataset.delSkill), 1); saveCVToStorage(cvData); scheduleSave(); render(); };
    });

    // Custom sections
    const addCustomBtn = root.querySelector('#ed-add-custom-sec');
    if (addCustomBtn) {
      addCustomBtn.onclick = () => {
        const id = generateStableId('custom');
        cvData.customSections.push({ id, sectionTitle: 'Publications / Volunteering', items: [{ id: generateStableId('ci'), title: 'New Entry', content: '' }] });
        selectedSection = id;
        activeTab = 'content';
        saveCVToStorage(cvData);
        scheduleSave();
        render();
      };
    }
    root.querySelectorAll('[data-custom-title]').forEach((inp) => {
      inp.oninput = () => { cvData.customSections[Number(inp.dataset.customTitle)].sectionTitle = inp.value; updatePreviewOnly(); };
    });
    root.querySelectorAll('[data-custom-item]').forEach((inp) => {
      inp.oninput = () => {
        const [ci, ii, f] = inp.dataset.customItem.split(':');
        cvData.customSections[Number(ci)].items[Number(ii)][f] = inp.value;
        updatePreviewOnly();
      };
    });
    root.querySelectorAll('[data-add-custom-item]').forEach((b) => {
      b.onclick = () => { cvData.customSections[Number(b.dataset.addCustomItem)].items.push({ id: generateStableId('ci'), title: '', content: '' }); saveCVToStorage(cvData); scheduleSave(); render(); };
    });
    root.querySelectorAll('[data-del-custom-item]').forEach((b) => {
      b.onclick = () => {
        const [ci, ii] = b.dataset.delCustomItem.split(':');
        cvData.customSections[Number(ci)].items.splice(Number(ii), 1);
        saveCVToStorage(cvData);
        scheduleSave();
        render();
      };
    });
    root.querySelectorAll('[data-del-custom-sec]').forEach((b) => {
      b.onclick = () => {
        cvData.customSections.splice(Number(b.dataset.delCustomSec), 1);
        selectedSection = 'personal';
        saveCVToStorage(cvData);
        scheduleSave();
        render();
      };
    });

    // Profile photo controls
    const photoInput = root.querySelector('#photo-file-input');
    if (photoInput) {
      photoInput.onchange = async (e) => {
        const f = e.target.files?.[0];
        if (!f) return;
        const dataUrl = await resizePhotoToDataUrl(f);
        const tpl = getTpl();
        cvData.personal.photo = {
          url: dataUrl,
          shape: cvData.personal.photo?.shape || tpl.photoConfig?.defaultShape || 'rounded',
          zoom: 1,
          position: { x: 0, y: 0 },
          aspectRatio: cvData.personal.photo?.aspectRatio || tpl.photoConfig?.aspectRatio || '1:1',
        };
        saveCVToStorage(cvData);
        scheduleSave();
        render();
      };
    }
    const dz = root.querySelector('#photo-dropzone');
    if (dz) dz.onclick = () => photoInput?.click();
    const repBtn = root.querySelector('#photo-replace-btn');
    if (repBtn) repBtn.onclick = () => photoInput?.click();
    const remBtn = root.querySelector('#photo-remove-btn');
    if (remBtn) remBtn.onclick = () => { cvData.personal.photo = undefined; saveCVToStorage(cvData); scheduleSave(); render(); };
    const sampleBtn = root.querySelector('#photo-sample-btn');
    if (sampleBtn) {
      sampleBtn.onclick = () => {
        const tpl = getTpl();
        cvData.personal.photo = {
          url: generateSampleAvatarUrl(),
          shape: tpl.photoConfig?.defaultShape || 'rounded',
          zoom: 1,
          position: { x: 0, y: 0 },
          aspectRatio: tpl.photoConfig?.aspectRatio || '1:1',
        };
        saveCVToStorage(cvData);
        scheduleSave();
        render();
      };
    }
    root.querySelectorAll('[data-photo-shape]').forEach((b) => {
      b.onclick = () => { cvData.personal.photo.shape = b.dataset.photoShape; saveCVToStorage(cvData); scheduleSave(); render(); };
    });
    root.querySelectorAll('[data-photo-ratio]').forEach((b) => {
      b.onclick = () => { cvData.personal.photo.aspectRatio = b.dataset.photoRatio; saveCVToStorage(cvData); scheduleSave(); render(); };
    });
    const zoomSlider = root.querySelector('#photo-zoom');
    if (zoomSlider) zoomSlider.oninput = (e) => { cvData.personal.photo.zoom = Number(e.target.value); updatePreviewOnly(); };
    const xSlider = root.querySelector('#photo-x');
    if (xSlider) xSlider.oninput = (e) => { cvData.personal.photo.position.x = Number(e.target.value); updatePreviewOnly(); };
    const ySlider = root.querySelector('#photo-y');
    if (ySlider) ySlider.oninput = (e) => { cvData.personal.photo.position.y = Number(e.target.value); updatePreviewOnly(); };

    // Appearance tab
    const colorPick = root.querySelector('#ed-color-picker');
    if (colorPick) colorPick.oninput = (e) => { cvData.appearance.customColor = e.target.value; updatePreviewOnly(); };
    const colorReset = root.querySelector('#ed-color-reset');
    if (colorReset) colorReset.onclick = () => { cvData.appearance.customColor = ''; saveCVToStorage(cvData); scheduleSave(); render(); };
    const fontSel = root.querySelector('#ed-font-select');
    if (fontSel) fontSel.onchange = (e) => { cvData.appearance.fontFamily = e.target.value; saveCVToStorage(cvData); scheduleSave(); render(); };
    const spacingSel = root.querySelector('#ed-spacing-select');
    if (spacingSel) spacingSel.onchange = (e) => { cvData.appearance.spacingScale = e.target.value; saveCVToStorage(cvData); scheduleSave(); render(); };
    root.querySelectorAll('[data-switch-tpl]').forEach((b) => {
      b.onclick = () => {
        cvData.templateId = b.dataset.switchTpl;
        saveCVToStorage(cvData);
        navigate(`#/editor/${b.dataset.switchTpl}`);
      };
    });

    // Sections tab
    root.querySelectorAll('[data-jump-sec]').forEach((b) => {
      b.onclick = () => { selectedSection = b.dataset.jumpSec; activeTab = 'content'; render(); };
    });
    const resetSample = root.querySelector('#ed-reset-sample');
    if (resetSample) {
      resetSample.onclick = () => {
        const keepTpl = cvData.templateId;
        cvData = structuredClone(DEFAULT_CV_DATA);
        cvData.templateId = keepTpl;
        saveCVToStorage(cvData);
        scheduleSave();
        render();
      };
    }
    const clearBlank = root.querySelector('#ed-clear-blank');
    if (clearBlank) {
      clearBlank.onclick = () => {
        cvData = {
          id: generateStableId('cv'),
          title: 'Untitled Resume',
          templateId: cvData.templateId,
          appearance: { customColor: '', fontFamily: '', spacingScale: '' },
          personal: { fullName: '', targetRole: '', email: '', phone: '', location: '', linkedin: '', website: '' },
          summary: '',
          experience: [],
          education: [],
          skills: [],
          projects: [],
          certifications: [],
          achievements: [],
          languages: [],
          customSections: [],
          updatedAt: new Date().toISOString(),
        };
        selectedSection = 'personal';
        activeTab = 'content';
        saveCVToStorage(cvData);
        scheduleSave();
        render();
      };
    }

    // Zoom & Page Size
    const setZoom = (val) => {
      zoomLevel = Math.max(60, Math.min(130, val));
      const p = root.querySelector('#cv-preview-root');
      const v = root.querySelector('#zoom-val');
      if (p) setPaperZoom(p, zoomLevel);
      if (v) v.textContent = `${zoomLevel}%`;
    };
    root.querySelector('#zoom-out').onclick = () => setZoom(zoomLevel - 10);
    root.querySelector('#zoom-in').onclick = () => setZoom(zoomLevel + 10);
    root.querySelector('#zoom-reset').onclick = () => setZoom(100);

    root.querySelectorAll('[data-pagesize]').forEach((b) => {
      b.onclick = () => { pageSize = b.dataset.pagesize; render(); };
    });

    // Fullscreen, HTML Download, Export Modal
    const openFs = root.querySelector('#ed-open-fullscreen');
    if (openFs) openFs.onclick = () => { isFullscreenPreview = true; render(); };
    const exitFs = root.querySelector('#ed-exit-fullscreen');
    if (exitFs) exitFs.onclick = () => { isFullscreenPreview = false; render(); };
    const fsPrint = root.querySelector('#ed-fs-print');
    if (fsPrint) fsPrint.onclick = () => safeExport(()=>{repaginate();window.print();});

    const dlHtmlBtn = root.querySelector('#ed-download-html');
    if (dlHtmlBtn) dlHtmlBtn.onclick = () => safeExport(downloadStandaloneHtml);

    const openExport = root.querySelector('#ed-open-export');
    if (openExport) openExport.onclick = () => { isExportModalOpen = true; render(); };

    // Export modal bindings
    const closeModal = () => { isExportModalOpen = false; render(); };
    const backdrop = root.querySelector('#export-modal-backdrop');
    if (backdrop) backdrop.onclick = (e) => { if (e.target.id === 'export-modal-backdrop') closeModal(); };
    const closeBtn = root.querySelector('#export-modal-close');
    if (closeBtn) closeBtn.onclick = closeModal;
    const cancelBtn = root.querySelector('#export-modal-cancel');
    if (cancelBtn) cancelBtn.onclick = closeModal;
    const fsFromModal = root.querySelector('#export-modal-fullscreen');
    if (fsFromModal) fsFromModal.onclick = () => { isExportModalOpen = false; isFullscreenPreview = true; render(); };
    const printBtn = root.querySelector('#export-modal-print');
    if (printBtn) printBtn.onclick = () => safeExport(()=>{isExportModalOpen=false;render();repaginate();window.print();});
    root.querySelectorAll('[data-modal-size]').forEach((b) => {
      b.onclick = () => { pageSize = b.dataset.modalSize; render(); };
    });
  };

  render();
  return ()=>{disposed=true;clearTimeout(saveTimer);clearTimeout(cloudTimer);cancelAnimationFrame(paginationFrame);};
}

import {getAuthState} from '../auth.js';
import {saveActiveCVToCloud} from '../cloud-api.js';
import {loadActiveCloudMeta} from '../state.js';
import {sessionSnapshot,sessionCurrent,assertSession} from '../session-security.js';
