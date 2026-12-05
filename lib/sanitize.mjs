/**
 * Stage 2 Sanitization & Schema Validation Utilities.
 *
 * Enforces privacy & contract requirements from docs/firebase-contract.md:
 * - Store only CV-relevant sanitized facts.
 * - Never persist raw Aadhaar/PAN identifiers, government ID numbers,
 *   raw prompts containing uploaded documents, or arbitrary extra fields.
 * - Validate CV payloads against the public/js/state.js schema.
 */

const MAX_CV_JSON_BYTES = 500 * 1024; // Safely under Firestore 1 MiB document limit
const MAX_EXTRACTION_JSON_BYTES = 200 * 1024;
const VALID_DOC_ID_RE = /^[A-Za-z0-9_-]{3,64}$/;

// Indian PAN format: 5 uppercase letters + 4 digits + 1 uppercase letter (case-insensitive boundary check)
const PAN_RE = /\b[A-Z]{5}[0-9]{4}[A-Z]\b/gi;

// Labelled Passport / Voter ID / Aadhaar / PAN single-token identifiers (no spaces in token so adjacent text is never partially swallowed)
const LABELLED_GOV_ID_RE =
  /\b(?:aadhaar|aadhar|uidai|pan(?:\s*(?:no|number|card))?|passport(?:\s*(?:no|number))?|voter\s*id)\s*[:#-]?\s*[A-Z0-9-]{6,16}\b/gi;

// Unlabelled 12-digit Aadhaar-like sequences (4-4-4 grouped with spaces/hyphens, or standalone 12 digits starting 2-9 not preceded by '+' or digits)
const GROUPED_AADHAAR_RE = /(?<![+\d])\b[2-9]\d{3}[\s-]\d{4}[\s-]\d{4}\b(?!\d)/g;
const CONTIGUOUS_AADHAAR_RE = /(?<![+\d-])[2-9]\d{11}(?!\d)/g;

export class ValidationError extends Error {
  constructor(message, status = 400, code = 'validation/invalid-input') {
    super(message);
    this.name = 'ValidationError';
    this.status = status;
    this.code = code;
  }
}

export function isValidFirestoreDocId(id) {
  return typeof id === 'string' && VALID_DOC_ID_RE.test(id);
}

/**
 * Redacts Aadhaar, PAN, and labelled government ID patterns from free text.
 */
export function scrubSensitiveIdentifiers(value, maxLen = 4000) {
  if (value == null) return '';
  let text = String(value);
  if (text.length > maxLen) {
    text = text.slice(0, maxLen);
  }
  return text
    .replace(PAN_RE, '[REDACTED_PAN]')
    .replace(GROUPED_AADHAAR_RE, '[REDACTED_AADHAAR]')
    .replace(CONTIGUOUS_AADHAAR_RE, '[REDACTED_AADHAAR]')
    .replace(LABELLED_GOV_ID_RE, '[REDACTED_ID]')
    .trim();
}

function scrubPhoneField(value) {
  if (value == null) return '';
  const raw = String(value).trim().slice(0, 40);
  // Reject 12-digit grouped Aadhaar accidentally placed in phone without '+' country prefix
  if (!raw.startsWith('+') && /^(?:[2-9]\d{3}[\s-]\d{4}[\s-]\d{4}|[2-9]\d{11})$/.test(raw)) {
    return '';
  }
  const stripped = scrubSensitiveIdentifiers(raw, 40);
  const digits = stripped.replace(/\D/g, '');
  return /^\+?[\d(). -]+$/.test(stripped) && digits.length >= 7 && digits.length <= 15 ? stripped : '';
}

function sanitizeStringArray(arr, maxItems = 100, maxItemLen = 300) {
  if (!Array.isArray(arr)) return [];
  return arr
    .slice(0, maxItems)
    .map((item) => scrubSensitiveIdentifiers(item, maxItemLen))
    .filter(Boolean);
}

/**
 * Sanitizes raw extraction JSON to match the exact contract extraction schema:
 * { name, title, email, phone, location, link, summary, skills, languages,
 *   education: [{degree,institution,year,score}],
 *   experience: [{role,company,period,details}],
 *   certifications: [{name,issuer,year}] }
 *
 * Strips any unknown properties (such as raw prompt text, inline_data, binary blobs, or IDs).
 */
export function sanitizeExtractedData(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ValidationError('extractedData must be a JSON object.', 400, 'validation/invalid-extraction');
  }

  const rawBytes = Buffer.byteLength(JSON.stringify(raw), 'utf8');
  if (rawBytes > MAX_EXTRACTION_JSON_BYTES) {
    throw new ValidationError('extractedData exceeds maximum permitted size.', 413, 'validation/payload-too-large');
  }

  const normalizeCommaOrList = (val, maxLen = 1000) => {
    if (Array.isArray(val)) {
      return sanitizeStringArray(val, 60, 100).join(', ');
    }
    return scrubSensitiveIdentifiers(val, maxLen);
  };

  const education = Array.isArray(raw.education)
    ? raw.education.slice(0, 30).filter((e) => e && typeof e === 'object').map((e) => ({
        degree: scrubSensitiveIdentifiers(e.degree, 200),
        institution: scrubSensitiveIdentifiers(e.institution, 200),
        year: scrubSensitiveIdentifiers(e.year, 60),
        score: scrubSensitiveIdentifiers(e.score, 100),
      }))
    : [];

  const experience = Array.isArray(raw.experience)
    ? raw.experience.slice(0, 40).filter((x) => x && typeof x === 'object').map((x) => ({
        role: scrubSensitiveIdentifiers(x.role, 200),
        company: scrubSensitiveIdentifiers(x.company, 200),
        period: scrubSensitiveIdentifiers(x.period, 100),
        details: scrubSensitiveIdentifiers(x.details, 3000),
      }))
    : [];

  const certifications = Array.isArray(raw.certifications)
    ? raw.certifications.slice(0, 40).filter((c) => c && typeof c === 'object').map((c) => ({
        name: scrubSensitiveIdentifiers(c.name, 200),
        issuer: scrubSensitiveIdentifiers(c.issuer, 200),
        year: scrubSensitiveIdentifiers(c.year, 60),
      }))
    : [];

  return {
    name: scrubSensitiveIdentifiers(raw.name, 160),
    title: scrubSensitiveIdentifiers(raw.title, 200),
    email: scrubSensitiveIdentifiers(raw.email, 160),
    phone: scrubPhoneField(raw.phone),
    location: scrubSensitiveIdentifiers(raw.location, 200),
    link: scrubSensitiveIdentifiers(raw.link, 300),
    summary: scrubSensitiveIdentifiers(raw.summary, 2500),
    skills: normalizeCommaOrList(raw.skills, 1500),
    languages: normalizeCommaOrList(raw.languages, 600),
    education,
    experience,
    certifications,
    projects: Array.isArray(raw.projects) ? raw.projects.slice(0, 30)
      .filter((project) => project && typeof project === 'object').map((project) => ({
        title: scrubSensitiveIdentifiers(project.title, 200),
        subtitle: scrubSensitiveIdentifiers(project.subtitle, 200),
        link: scrubSensitiveIdentifiers(project.link, 300),
        period: scrubSensitiveIdentifiers(project.period, 100),
        description: scrubSensitiveIdentifiers(project.description, 2000),
      })) : [],
  };
}

function sanitizeSafePhoto(photo) {
  if (!photo || typeof photo !== 'object' || !photo.url) return null;
  const url = String(photo.url).trim();
  // Allow only safe client-resized image data URLs (PNG/JPEG/WEBP) in Stage 2; block javascript:/external trackers
  if (!/^data:image\/(?:jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/i.test(url)) {
    return null;
  }
  if (url.length > 250 * 1024) {
    throw new ValidationError('Embedded profile photo exceeds size limit.', 413, 'validation/photo-too-large');
  }
  return {
    url,
    shape: ['circle', 'square', 'rounded'].includes(photo.shape) ? photo.shape : 'rounded',
    zoom: typeof photo.zoom === 'number' && Number.isFinite(photo.zoom) ? Math.min(3, Math.max(0.5, photo.zoom)) : 1,
    position: {
      x: Number.isFinite(Number(photo.position?.x)) ? Number(photo.position.x) : 0,
      y: Number.isFinite(Number(photo.position?.y)) ? Number(photo.position.y) : 0,
    },
    aspectRatio: photo.aspectRatio === '4:5' ? '4:5' : '1:1',
  };
}

/**
 * Validates and sanitizes a CV object matching public/js/state.js schema.
 * If stripPhoto is true (used for extractions.reviewedData), binary photo data URLs are omitted.
 */
export function sanitizeCVObject(raw, { forcedId = null, stripPhoto = false } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ValidationError('cvData must be a valid object.', 400, 'validation/invalid-cv');
  }

  const rawBytes = Buffer.byteLength(JSON.stringify(raw), 'utf8');
  if (rawBytes > MAX_CV_JSON_BYTES) {
    throw new ValidationError('CV payload exceeds maximum permitted size.', 413, 'validation/payload-too-large');
  }

  const p = raw.personal && typeof raw.personal === 'object' ? raw.personal : {};
  const templateId = scrubSensitiveIdentifiers(raw.templateId || 'silicon-modern', 64) || 'silicon-modern';
  if (!VALID_DOC_ID_RE.test(templateId)) {
    throw new ValidationError('Invalid templateId format.', 400, 'validation/invalid-template');
  }

  const idCandidate = forcedId || (isValidFirestoreDocId(raw.id) ? raw.id : 'cv-draft');
  const photo = stripPhoto ? null : sanitizeSafePhoto(p.photo);

  const personal = {
    fullName: scrubSensitiveIdentifiers(p.fullName, 160),
    targetRole: scrubSensitiveIdentifiers(p.targetRole, 200),
    email: scrubSensitiveIdentifiers(p.email, 160),
    phone: scrubPhoneField(p.phone),
    location: scrubSensitiveIdentifiers(p.location, 200),
    linkedin: scrubSensitiveIdentifiers(p.linkedin, 300),
    website: scrubSensitiveIdentifiers(p.website, 300),
    ...(photo ? { photo } : {}),
  };

  return {
    id: idCandidate,
    title: scrubSensitiveIdentifiers(raw.title || 'Untitled Resume', 160) || 'Untitled Resume',
    templateId,
    appearance: {
      customColor: scrubSensitiveIdentifiers(raw.appearance?.customColor, 32),
      fontFamily: scrubSensitiveIdentifiers(raw.appearance?.fontFamily, 32),
      spacingScale: scrubSensitiveIdentifiers(raw.appearance?.spacingScale, 32),
    },
    personal,
    summary: scrubSensitiveIdentifiers(raw.summary, 4000),
    experience: Array.isArray(raw.experience)
      ? raw.experience.slice(0, 40).filter(Boolean).map((exp, idx) => ({
          id: scrubSensitiveIdentifiers(exp.id || `exp-${idx + 1}`, 64),
          title: scrubSensitiveIdentifiers(exp.title, 200),
          company: scrubSensitiveIdentifiers(exp.company, 200),
          location: scrubSensitiveIdentifiers(exp.location, 200),
          startDate: scrubSensitiveIdentifiers(exp.startDate, 60),
          endDate: scrubSensitiveIdentifiers(exp.endDate, 60),
          bullets: sanitizeStringArray(exp.bullets, 30, 500),
          description: scrubSensitiveIdentifiers(exp.description, 2500),
        }))
      : [],
    education: Array.isArray(raw.education)
      ? raw.education.slice(0, 30).filter(Boolean).map((edu, idx) => ({
          id: scrubSensitiveIdentifiers(edu.id || `edu-${idx + 1}`, 64),
          degree: scrubSensitiveIdentifiers(edu.degree, 200),
          school: scrubSensitiveIdentifiers(edu.school, 200),
          location: scrubSensitiveIdentifiers(edu.location, 200),
          startDate: scrubSensitiveIdentifiers(edu.startDate, 60),
          endDate: scrubSensitiveIdentifiers(edu.endDate, 60),
          honors: scrubSensitiveIdentifiers(edu.honors, 200),
          description: scrubSensitiveIdentifiers(edu.description, 1500),
        }))
      : [],
    skills: sanitizeStringArray(raw.skills, 100, 100),
    projects: Array.isArray(raw.projects)
      ? raw.projects.slice(0, 30).filter(Boolean).map((proj, idx) => ({
          id: scrubSensitiveIdentifiers(proj.id || `proj-${idx + 1}`, 64),
          title: scrubSensitiveIdentifiers(proj.title, 200),
          subtitle: scrubSensitiveIdentifiers(proj.subtitle, 200),
          link: scrubSensitiveIdentifiers(proj.link, 300),
          startDate: scrubSensitiveIdentifiers(proj.startDate, 60),
          endDate: scrubSensitiveIdentifiers(proj.endDate, 60),
          description: scrubSensitiveIdentifiers(proj.description, 2000),
          highlights: sanitizeStringArray(proj.highlights, 20, 400),
        }))
      : [],
    certifications: Array.isArray(raw.certifications)
      ? raw.certifications.slice(0, 40).filter(Boolean).map((c, idx) => ({
          id: scrubSensitiveIdentifiers(c.id || `cert-${idx + 1}`, 64),
          name: scrubSensitiveIdentifiers(c.name, 200),
          issuer: scrubSensitiveIdentifiers(c.issuer, 200),
          date: scrubSensitiveIdentifiers(c.date, 60),
          url: scrubSensitiveIdentifiers(c.url, 300),
        }))
      : [],
    achievements: Array.isArray(raw.achievements)
      ? raw.achievements.slice(0, 30).filter(Boolean).map((a, idx) => ({
          id: scrubSensitiveIdentifiers(a.id || `ach-${idx + 1}`, 64),
          title: scrubSensitiveIdentifiers(a.title, 200),
          description: scrubSensitiveIdentifiers(a.description, 1500),
          date: scrubSensitiveIdentifiers(a.date, 60),
        }))
      : [],
    languages: Array.isArray(raw.languages)
      ? raw.languages.slice(0, 30).filter(Boolean).map((l, idx) => ({
          id: scrubSensitiveIdentifiers(l.id || `lang-${idx + 1}`, 64),
          language: scrubSensitiveIdentifiers(l.language, 100),
          proficiency: scrubSensitiveIdentifiers(l.proficiency, 100),
        }))
      : [],
    customSections: Array.isArray(raw.customSections)
      ? raw.customSections.slice(0, 15).filter(Boolean).map((cs, idx) => ({
          id: scrubSensitiveIdentifiers(cs.id || `custom-${idx + 1}`, 64),
          sectionTitle: scrubSensitiveIdentifiers(cs.sectionTitle || 'Custom Section', 120) || 'Custom Section',
          items: Array.isArray(cs.items)
            ? cs.items.slice(0, 30).filter(Boolean).map((it, ii) => ({
                id: scrubSensitiveIdentifiers(it.id || `item-${ii + 1}`, 64),
                title: scrubSensitiveIdentifiers(it.title, 200),
                content: scrubSensitiveIdentifiers(it.content, 2000),
              }))
            : [],
        }))
      : [],
    updatedAt: new Date().toISOString(),
  };
}
