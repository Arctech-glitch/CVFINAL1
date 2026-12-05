import { sanitizeCVObject, sanitizeExtractedData } from '../sanitize.mjs';

const object = (value) => value && typeof value === 'object' && !Array.isArray(value);
const sections = {
  experience: ['title', 'company'],
  education: ['degree', 'school'],
  projects: ['title'],
  certifications: ['name'],
  achievements: ['title'],
  languages: ['language'],
  customSections: ['sectionTitle'],
};
const contactFields = ['fullName', 'targetRole', 'email', 'phone', 'location', 'linkedin', 'website'];

export function isCVForgeExport(value) {
  return object(value) && typeof value.id === 'string' && /^[\w-]{3,64}$/.test(value.id) &&
    typeof value.templateId === 'string' && /^[\w-]{3,64}$/.test(value.templateId) &&
    object(value.personal) && typeof value.personal.fullName === 'string' &&
    contactFields.every(field => value.personal[field] === undefined || typeof value.personal[field] === 'string') &&
    ['experience', 'education', 'skills'].every(field => Array.isArray(value[field])) &&
    value.skills.every(skill => typeof skill === 'string') &&
    Object.entries(sections).every(([field, keys]) => value[field] === undefined ||
      (Array.isArray(value[field]) && value[field].every(row => object(row) &&
        keys.every(key => typeof row[key] === 'string'))));
}

const stripMarkup = (text) => text.replace(/<[^>]*>/g, '').trim();
const safeRichText = (text) => text.replace(/<\/?(?:p|b|strong|i|em|u|li|ol|ul)>|<br\s*\/?>|[<>]/gi, match => {
  if (match === '<') return '&lt;';
  if (match === '>') return '&gt;';
  return match.toLowerCase();
});
const period = (start, end) => [start, end].filter(Boolean).join(' – ');

export function readCVForgeExport(value) {
  const cv = sanitizeCVObject(value);
  cv.updatedAt = typeof value.updatedAt === 'string' && /^\d{4}-\d\d-\d\dT/.test(value.updatedAt)
    ? value.updatedAt.slice(0, 32) : '1970-01-01T00:00:00.000Z';
  cv.summary = safeRichText(cv.summary);
  for (const field of ['experience', 'education', 'projects', 'achievements']) {
    for (const row of cv[field]) row.description = safeRichText(row.description);
  }
  for (const section of cv.customSections) {
    for (const item of section.items) item.content = safeRichText(item.content);
  }
  const p = cv.personal;
  const facts = sanitizeExtractedData({
    name: p.fullName, title: p.targetRole, email: p.email, phone: p.phone, location: p.location,
    link: p.linkedin || p.website, summary: stripMarkup(cv.summary), skills: cv.skills,
    languages: cv.languages.map(row => row.language),
    education: cv.education.map(row => ({ degree: row.degree, institution: row.school, year: row.endDate, score: row.honors })),
    experience: cv.experience.map(row => ({
      role: row.title, company: row.company, period: period(row.startDate, row.endDate),
      details: [...row.bullets, stripMarkup(row.description)].filter(Boolean).join('\n'),
    })),
    certifications: cv.certifications.map(row => ({ name: row.name, issuer: row.issuer, year: row.date })),
    projects: cv.projects.map(row => ({
      title: row.title, subtitle: row.subtitle, link: row.link, period: period(row.startDate, row.endDate),
      description: [...row.highlights, stripMarkup(row.description)].filter(Boolean).join('\n'),
    })),
  });
  return { facts, cv };
}
