import { escapeHtml } from './state.js';

const ALLOWED_TAGS = new Set(['P', 'STRONG', 'B', 'EM', 'I', 'U', 'UL', 'OL', 'LI', 'BR', 'SPAN', 'DIV']);

export function sanitizeRichHtml(html) {
  if (!html) return '';
  const raw = String(html);
  if (!/<[a-z][\s\S]*>/i.test(raw)) {
    return `<p>${escapeHtml(raw)}</p>`;
  }
  const doc = new DOMParser().parseFromString(raw, 'text/html');
  const cleanNode = (node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      return escapeHtml(node.textContent || '');
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return '';
    const tag = node.tagName.toUpperCase();
    const children = Array.from(node.childNodes).map(cleanNode).join('');
    if (!ALLOWED_TAGS.has(tag)) return children;
    if (tag === 'BR') return '<br>';
    const lower = tag.toLowerCase();
    return `<${lower}>${children}</${lower}>`;
  };
  return Array.from(doc.body.childNodes).map(cleanNode).join('');
}

function formattedContent(content, className = 'cv-rich-content') {
  if (!content || !String(content).trim()) return '';
  if (/<[a-z][\s\S]*>/i.test(content)) {
    return `<div class="${className}">${sanitizeRichHtml(content)}</div>`;
  }
  return `<p class="cv-renderer__text">${escapeHtml(content)}</p>`;
}

export function renderCVHtml(cvData, template) {
  const {
    personal = {},
    summary = '',
    experience = [],
    education = [],
    skills = [],
    projects = [],
    certifications = [],
    achievements = [],
    languages = [],
    customSections = [],
    appearance = {},
  } = cvData;

  const effFont = appearance.fontFamily || template.fontFamily || 'inter';
  const effSpacing = appearance.spacingScale || template.spacingScale || 'standard';
  const safeColor = v => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : null;
  const primary = safeColor(appearance.customColor) || safeColor(template.primaryColor) || '#2563eb';
  const secondary = safeColor(appearance.customColor) || safeColor(template.secondaryColor) || primary;
  const accent = safeColor(appearance.customColor) || safeColor(template.accentColor) || primary;

  const fontClass =
    effFont === 'serif' ? 'cv-renderer--font-serif' : effFont === 'system' ? 'cv-renderer--font-system' : 'cv-renderer--font-inter';
  const spacingClass =
    effSpacing === 'compact' ? 'cv-renderer--spacing-compact' : effSpacing === 'relaxed' ? 'cv-renderer--spacing-relaxed' : 'cv-renderer--spacing-standard';
  const layoutClass = `cv-renderer--layout-${template.layoutEngine}`;
  const headerClass = `cv-renderer__header cv-renderer__header--${template.headerStyle}`;
  const customStyle = `--tpl-primary:${escapeHtml(primary)};--tpl-secondary:${escapeHtml(secondary)};--tpl-accent:${escapeHtml(accent)};`;

  const isPhotoSupported = !!template.photoConfig?.supported && /^data:image\/(?:jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/i.test(personal.photo?.url || '');

  const renderProfilePhoto = () => {
    if (!isPhotoSupported || !personal.photo?.url) return '';
    const photo = personal.photo;
    const shape = photo.shape || template.photoConfig?.defaultShape || 'rounded';
    const size = template.photoConfig?.size || 'md';
    const ratio = photo.aspectRatio || template.photoConfig?.aspectRatio || '1:1';
    const shapeClass = shape === 'circle' ? 'cv-photo--circle' : shape === 'square' ? 'cv-photo--square' : 'cv-photo--rounded';
    const ratioClass = ratio === '4:5' ? 'cv-photo--ratio-4-5' : 'cv-photo--ratio-1-1';
    const zoom = Number(photo.zoom) || 1;
    const posX = 50 + (Number(photo.position?.x) || 0);
    const posY = 50 + (Number(photo.position?.y) || 0);
    return `
      <div class="cv-profile-photo-frame ${shapeClass} cv-photo--size-${size} ${ratioClass}">
        <img src="${escapeHtml(photo.url)}" alt="${escapeHtml(personal.fullName || 'Profile')}" class="cv-profile-photo-img"
          style="object-fit:cover;transform:scale(${zoom});object-position:${posX}% ${posY}%;" />
      </div>`;
  };

  const contactItems = [personal.email, personal.phone, personal.location, personal.linkedin, personal.website]
    .filter(Boolean)
    .map((item) => `<span class="cv-renderer__contact-item">${escapeHtml(item)}</span>`)
    .join('');

  const renderHeader = () => {
    const placement = template.photoConfig?.placement;
    const nameHtml = `<h1 class="cv-renderer__name">${escapeHtml(personal.fullName || 'Your Name')}</h1>`;
    const roleHtml = personal.targetRole ? `<div class="cv-renderer__role">${escapeHtml(personal.targetRole)}</div>` : '';
    const contactHtml = `<div class="cv-renderer__contact">${contactItems}</div>`;

    if (isPhotoSupported && placement === 'header-right') {
      return `<header class="${headerClass}"><div style="display:flex;justify-content:space-between;align-items:center;width:100%;gap:20px;"><div>${nameHtml}${roleHtml}${contactHtml}</div>${renderProfilePhoto()}</div></header>`;
    }
    if (isPhotoSupported && placement === 'header-left') {
      return `<header class="${headerClass}"><div class="cv-header-photo-row">${renderProfilePhoto()}<div style="flex:1;">${nameHtml}${roleHtml}${contactHtml}</div></div></header>`;
    }
    return `<header class="${headerClass}"><div>${nameHtml}${roleHtml}</div>${contactHtml}</header>`;
  };

  const renderSummary = () =>
    summary && summary.replace(/<[^>]+>/g, '').trim()
      ? `<section class="cv-renderer__section"><h2 class="cv-renderer__section-heading">Professional Summary</h2>${formattedContent(summary)}</section>`
      : '';

  const renderExperience = () =>
    experience.length
      ? `<section class="cv-renderer__section"><h2 class="cv-renderer__section-heading">Work Experience</h2>${experience
          .map((item) => {
            const dateStr = item.startDate || item.endDate ? `<span class="cv-renderer__item-date">${escapeHtml(item.startDate)}${item.startDate && item.endDate ? ' — ' : ''}${escapeHtml(item.endDate)}</span>` : '';
            const bulletsHtml = item.bullets?.length
              ? `<ul class="cv-renderer__bullets">${item.bullets
                  .map((b) => `<li class="cv-renderer__bullet">${/<[a-z][\s\S]*>/i.test(b) ? sanitizeRichHtml(b) : escapeHtml(b)}</li>`)
                  .join('')}</ul>`
              : '';
            return `<div class="cv-renderer__item">
              <div class="cv-renderer__item-header">
                <div>
                  <span class="cv-renderer__item-title">${escapeHtml(item.title)}</span>
                  ${item.company ? `<span class="cv-renderer__item-sub">${item.title ? ' — ' : ''}${escapeHtml(item.company)}</span>` : ''}
                  ${item.location ? `<span class="cv-renderer__item-sub"> (${escapeHtml(item.location)})</span>` : ''}
                </div>
                ${dateStr}
              </div>
              ${item.description ? formattedContent(item.description) : ''}
              ${bulletsHtml}
            </div>`;
          })
          .join('')}</section>`
      : '';

  const renderProjects = () =>
    projects.length
      ? `<section class="cv-renderer__section"><h2 class="cv-renderer__section-heading">Key Projects &amp; Initiatives</h2>${projects
          .map((proj) => {
            const dateStr = proj.startDate || proj.endDate ? `<span class="cv-renderer__item-date">${escapeHtml(proj.startDate)}${proj.startDate && proj.endDate ? ' — ' : ''}${escapeHtml(proj.endDate)}</span>` : '';
            const hiHtml = proj.highlights?.length
              ? `<ul class="cv-renderer__bullets">${proj.highlights.map((h) => `<li class="cv-renderer__bullet">${escapeHtml(h)}</li>`).join('')}</ul>`
              : '';
            return `<div class="cv-renderer__item">
              <div class="cv-renderer__item-header">
                <div>
                  <span class="cv-renderer__item-title">${escapeHtml(proj.title)}</span>
                  ${proj.subtitle ? `<span class="cv-renderer__item-sub"> • ${escapeHtml(proj.subtitle)}</span>` : ''}
                  ${proj.link ? `<span class="cv-renderer__item-sub"> (${escapeHtml(proj.link)})</span>` : ''}
                </div>
                ${dateStr}
              </div>
              ${proj.description ? formattedContent(proj.description) : ''}
              ${hiHtml}
            </div>`;
          })
          .join('')}</section>`
      : '';

  const renderSkills = () =>
    skills.length
      ? `<section class="cv-renderer__section"><h2 class="cv-renderer__section-heading">Core Skills &amp; Competencies</h2><div class="cv-renderer__skills">${skills
          .map((s) => `<span class="cv-renderer__skill-badge">${escapeHtml(s)}</span>`)
          .join('')}</div></section>`
      : '';

  const renderEducation = () =>
    education.length
      ? `<section class="cv-renderer__section"><h2 class="cv-renderer__section-heading">Education</h2>${education
          .map((item) => {
            const dateStr = item.startDate || item.endDate ? `<span class="cv-renderer__item-date">${item.startDate ? escapeHtml(item.startDate) + ' — ' : ''}${escapeHtml(item.endDate)}</span>` : '';
            return `<div class="cv-renderer__item">
              <div class="cv-renderer__item-header">
                <div>
                  <span class="cv-renderer__item-title">${escapeHtml(item.degree)}</span>
                  ${item.school ? `<span class="cv-renderer__item-sub">${item.degree ? ' — ' : ''}${escapeHtml(item.school)}</span>` : ''}
                  ${item.location ? `<span class="cv-renderer__item-sub"> (${escapeHtml(item.location)})</span>` : ''}
                </div>
                ${dateStr}
              </div>
              ${item.honors ? `<p class="cv-renderer__text">${escapeHtml(item.honors)}</p>` : ''}
              ${item.description ? formattedContent(item.description) : ''}
            </div>`;
          })
          .join('')}</section>`
      : '';

  const renderCertifications = () =>
    certifications.length
      ? `<section class="cv-renderer__section"><h2 class="cv-renderer__section-heading">Certifications &amp; Credentials</h2>${certifications
          .map(
            (c) => `<div class="cv-renderer__item"><div class="cv-renderer__item-header"><div><span class="cv-renderer__item-title">${escapeHtml(c.name)}</span>${c.issuer ? `<span class="cv-renderer__item-sub"> — ${escapeHtml(c.issuer)}</span>` : ''}</div>${c.date ? `<span class="cv-renderer__item-date">${escapeHtml(c.date)}</span>` : ''}</div></div>`
          )
          .join('')}</section>`
      : '';

  const renderAchievements = () =>
    achievements.length
      ? `<section class="cv-renderer__section"><h2 class="cv-renderer__section-heading">Key Achievements</h2>${achievements
          .map(
            (a) => `<div class="cv-renderer__item"><div class="cv-renderer__item-header"><span class="cv-renderer__item-title">${escapeHtml(a.title)}</span>${a.date ? `<span class="cv-renderer__item-date">${escapeHtml(a.date)}</span>` : ''}</div>${a.description ? formattedContent(a.description) : ''}</div>`
          )
          .join('')}</section>`
      : '';

  const renderLanguages = () =>
    languages.length
      ? `<section class="cv-renderer__section"><h2 class="cv-renderer__section-heading">Languages</h2><div class="cv-renderer__languages-grid">${languages
          .map(
            (l) => `<div class="cv-renderer__language-item"><span class="cv-renderer__lang-name">${escapeHtml(l.language)}</span><span class="cv-renderer__lang-level">${escapeHtml(l.proficiency)}</span></div>`
          )
          .join('')}</div></section>`
      : '';

  const renderCustomSections = () =>
    customSections.length
      ? customSections
          .map(
            (cs) => `<section class="cv-renderer__section"><h2 class="cv-renderer__section-heading">${escapeHtml(cs.sectionTitle)}</h2>${cs.items
              .map(
                (it) => `<div class="cv-renderer__item">${it.title ? `<div class="cv-renderer__item-title">${escapeHtml(it.title)}</div>` : ''}${formattedContent(it.content)}</div>`
              )
              .join('')}</section>`
          )
          .join('')
      : '';

  let bodyHtml = '';
  const sidebarPhoto = isPhotoSupported && template.photoConfig?.placement === 'sidebar'
    ? `<div class="cv-sidebar-photo-wrap">${renderProfilePhoto()}</div>`
    : '';

  if (template.layoutEngine === 'left-sidebar') {
    bodyHtml = `<div class="cv-renderer__body-split">
      <aside class="cv-sidebar-col">${sidebarPhoto}${renderSkills()}${renderEducation()}${renderCertifications()}${renderLanguages()}</aside>
      <main class="cv-main-col">${renderSummary()}${renderExperience()}${renderProjects()}${renderAchievements()}${renderCustomSections()}</main>
    </div>`;
  } else if (template.layoutEngine === 'right-sidebar') {
    bodyHtml = `<div class="cv-renderer__body-split">
      <main class="cv-main-col">${renderSummary()}${renderExperience()}${renderProjects()}${renderCustomSections()}</main>
      <aside class="cv-sidebar-col">${sidebarPhoto}${renderSkills()}${renderEducation()}${renderCertifications()}${renderLanguages()}${renderAchievements()}</aside>
    </div>`;
  } else if (template.layoutEngine === 'two-column') {
    bodyHtml = `<main class="cv-renderer__body">
      <div class="cv-col-main">${renderSummary()}${renderExperience()}${renderProjects()}${renderCustomSections()}</div>
      <div class="cv-col-side">${renderSkills()}${renderEducation()}${renderCertifications()}${renderLanguages()}${renderAchievements()}</div>
    </main>`;
  } else if (template.layoutEngine === 'academic-centered') {
    bodyHtml = `<main class="cv-renderer__body">${renderEducation()}${renderSummary()}${renderExperience()}${renderProjects()}${renderCustomSections()}${renderCertifications()}${renderSkills()}${renderAchievements()}${renderLanguages()}</main>`;
  } else {
    bodyHtml = `<main class="cv-renderer__body">${renderSummary()}${renderExperience()}${renderProjects()}${renderSkills()}${renderEducation()}${renderCertifications()}${renderAchievements()}${renderLanguages()}${renderCustomSections()}</main>`;
  }

  return `<div class="cv-renderer ${fontClass} ${spacingClass} ${layoutClass}" style="${customStyle}">${renderHeader()}${bodyHtml}</div>`;
}
