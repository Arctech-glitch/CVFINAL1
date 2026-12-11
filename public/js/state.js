export const STORAGE_KEY = 'cvforge_active_document';
export const CLOUD_META_STORAGE_KEY = 'cvforge_active_cloud_meta';
const memory=new Map();
const privateStorage={getItem:k=>memory.get(k)||null,setItem:(k,v)=>memory.set(k,v),removeItem:k=>memory.delete(k)};
export function clearPrivateDraft(){memory.clear();for(const k of [STORAGE_KEY,CLOUD_META_STORAGE_KEY]){try{localStorage.removeItem(k);}catch{}}}
clearPrivateDraft();

export function loadActiveCloudMeta() {
  try {
    const raw = privateStorage.getItem(CLOUD_META_STORAGE_KEY);
    if (!raw) return { cloudCvId: null, localCvId: null, extractionId: null };
    const parsed = JSON.parse(raw);
    return {
      cloudCvId: typeof parsed?.cloudCvId === 'string' && parsed.cloudCvId ? parsed.cloudCvId : null,
      localCvId: typeof parsed?.localCvId === 'string' && parsed.localCvId ? parsed.localCvId : null,
      extractionId: typeof parsed?.extractionId === 'string' && parsed.extractionId ? parsed.extractionId : null,
    };
  } catch {
    return { cloudCvId: null, localCvId: null, extractionId: null };
  }
}

export function saveActiveCloudMeta(meta) {
  try {
    privateStorage.setItem(
      CLOUD_META_STORAGE_KEY,
      JSON.stringify({
        cloudCvId: meta?.cloudCvId || null,
        localCvId: meta?.localCvId || null,
        extractionId: meta?.extractionId || null,
      })
    );
    return true;
  } catch {
    return false;
  }
}

export function clearActiveCloudMeta() {
  try {
    privateStorage.removeItem(CLOUD_META_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

export function generateStableId(prefix = 'item') {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export const DEFAULT_CV_DATA = {
  id: 'default-cv',
  title: 'Senior Software Engineer CV',
  templateId: 'silicon-modern',
  appearance: {
    customColor: '',
    fontFamily: '',
    spacingScale: '',
  },
  personal: {
    fullName: 'Alexander Wright',
    targetRole: 'Principal Platform Architect & Engineering Lead',
    email: 'alexander.wright@domain.com',
    phone: '+1 (555) 019-2834',
    location: 'San Francisco, CA',
    linkedin: 'linkedin.com/in/awright',
    website: 'alexwright.dev',
  },
  summary:
    '<p>Engineering leader with <strong>10+ years specializing</strong> in distributed cloud systems, real-time data streaming, and scaling high-velocity engineering organizations. Proven track record growing platforms to <em>50M+ monthly active users</em> with 99.99% availability.</p>',
  experience: [
    {
      id: 'exp-1',
      title: 'Principal Software Engineer',
      company: 'Apex Systems Cloud',
      location: 'San Francisco, CA',
      startDate: '2022',
      endDate: 'Present',
      bullets: [
        'Designed micro-frontend architecture decreasing page bundle sizes by <strong>48%</strong> across 6 core user portals.',
        'Architected high-throughput event processing pipeline handling <strong>120,000 req/sec</strong> at sub-10ms p99 latency.',
        'Mentored 14 senior engineers and established company-wide TypeScript quality guidelines.',
      ],
      description:
        '<p>Spearheaded enterprise infrastructure modernization and distributed systems migration across 4 cross-functional agile teams.</p>',
    },
    {
      id: 'exp-2',
      title: 'Senior Full Stack Engineer',
      company: 'Hyperion Labs',
      location: 'San Francisco, CA',
      startDate: '2018',
      endDate: '2022',
      bullets: [
        'Led delivery of collaborative real-time editor using WebSocket protocols and CRDTs.',
        'Reduced continuous integration build times from <strong>18 minutes to 4.2 minutes</strong>.',
      ],
      description:
        '<p>Engineered core collaborative workspace components for Fortune 500 enterprise clients.</p>',
    },
  ],
  education: [
    {
      id: 'edu-1',
      degree: 'B.S. in Computer Science & Mathematics',
      school: 'University of California, Berkeley',
      location: 'Berkeley, CA',
      startDate: '2014',
      endDate: '2018',
      honors: 'Summa Cum Laude • Dean’s Honor List',
      description:
        '<p>Concentration in Distributed Algorithms, Advanced Operating Systems, and Applied Cryptography.</p>',
    },
  ],
  skills: [
    'TypeScript / JavaScript',
    'React & Next.js',
    'Node.js & Go',
    'PostgreSQL / Redis',
    'Kubernetes & Docker',
    'GraphQL / REST APIs',
    'System Architecture',
  ],
  projects: [
    {
      id: 'proj-1',
      title: 'ForgeCloud Engine',
      subtitle: 'Open-Source Distributed Cache Layer',
      link: 'github.com/awright/forge-cloud',
      startDate: '2023',
      endDate: 'Present',
      description:
        '<p>High-performance in-memory cache proxy achieving <strong>3.2x throughput</strong> over standard Redis clustering in microservice topologies.</p>',
      highlights: [
        'Adopted by over 450 production engineering teams globally.',
        'Over 3,800 GitHub stars and 40+ active open-source contributors.',
      ],
    },
  ],
  certifications: [
    {
      id: 'cert-1',
      name: 'AWS Certified Solutions Architect – Professional',
      issuer: 'Amazon Web Services',
      date: '2023',
      url: 'aws.amazon.com/verification',
    },
    {
      id: 'cert-2',
      name: 'Certified Kubernetes Administrator (CKA)',
      issuer: 'Cloud Native Computing Foundation',
      date: '2022',
      url: '',
    },
  ],
  achievements: [
    {
      id: 'ach-1',
      title: 'Apex Cloud Innovator of the Year',
      description:
        'Awarded for designing zero-downtime database migration strategy serving 20M+ concurrent accounts.',
      date: '2023',
    },
  ],
  languages: [
    { id: 'lang-1', language: 'English', proficiency: 'Native / Bilingual' },
    { id: 'lang-2', language: 'German', proficiency: 'Professional Working' },
  ],
  customSections: [
    {
      id: 'custom-1',
      sectionTitle: 'Publications & Patents',
      items: [
        {
          id: 'cust-item-1',
          title: 'Optimizing P2P Consensus in High-Latency Wireless Networks',
          content:
            '<p>Co-authored paper presented at <em>ACM SIGCOMM 2021</em>, demonstrating 35% latency reductions in edge nodes.</p>',
        },
      ],
    },
  ],
  updatedAt: new Date().toISOString(),
};

export function normalizeCVData(raw) {
  if (!raw || typeof raw !== 'object') return structuredClone(DEFAULT_CV_DATA);
  const d = raw;
  const p = d.personal && typeof d.personal === 'object' ? d.personal : {};
  const str = (v) => (v == null ? '' : String(v));

  return {
    id: typeof d.id === 'string' && d.id ? d.id : generateStableId('cv'),
    title: typeof d.title === 'string' && d.title.trim() ? d.title : 'Untitled Resume',
    templateId: typeof d.templateId === 'string' && d.templateId ? d.templateId : 'silicon-modern',
    appearance: {
      customColor: str(d.appearance?.customColor),
      fontFamily: str(d.appearance?.fontFamily),
      spacingScale: str(d.appearance?.spacingScale),
    },
    personal: {
      fullName: str(p.fullName),
      targetRole: str(p.targetRole),
      email: str(p.email),
      phone: str(p.phone),
      location: str(p.location),
      linkedin: str(p.linkedin),
      website: str(p.website),
      photo: p.photo && typeof p.photo === 'object' && p.photo.url
        ? {
            url: str(p.photo.url),
            shape: ['circle', 'square', 'rounded'].includes(p.photo.shape) ? p.photo.shape : 'rounded',
            zoom: typeof p.photo.zoom === 'number' ? p.photo.zoom : 1,
            position: {
              x: Number(p.photo.position?.x) || 0,
              y: Number(p.photo.position?.y) || 0,
            },
            aspectRatio: p.photo.aspectRatio === '4:5' ? '4:5' : '1:1',
          }
        : undefined,
    },
    summary: str(d.summary).trim()
      ? str(d.summary).trim().startsWith('<')
        ? str(d.summary)
        : `<p>${escapeHtml(str(d.summary))}</p>`
      : '',
    experience: Array.isArray(d.experience)
      ? d.experience.filter(Boolean).map((exp, idx) => ({
          id: exp.id || `exp-${idx + 1}`,
          title: str(exp.title),
          company: str(exp.company),
          location: str(exp.location),
          startDate: str(exp.startDate),
          endDate: str(exp.endDate),
          bullets: Array.isArray(exp.bullets) ? exp.bullets.map(str).filter(Boolean) : [],
          description: str(exp.description),
        }))
      : [],
    education: Array.isArray(d.education)
      ? d.education.filter(Boolean).map((edu, idx) => ({
          id: edu.id || `edu-${idx + 1}`,
          degree: str(edu.degree),
          school: str(edu.school),
          location: str(edu.location),
          startDate: str(edu.startDate),
          endDate: str(edu.endDate),
          honors: str(edu.honors),
          description: str(edu.description),
        }))
      : [],
    skills: Array.isArray(d.skills) ? d.skills.map(str).map((s) => s.trim()).filter(Boolean) : [],
    projects: Array.isArray(d.projects)
      ? d.projects.filter(Boolean).map((proj, idx) => ({
          id: proj.id || `proj-${idx + 1}`,
          title: str(proj.title),
          subtitle: str(proj.subtitle),
          link: str(proj.link),
          startDate: str(proj.startDate),
          endDate: str(proj.endDate),
          description: str(proj.description),
          highlights: Array.isArray(proj.highlights) ? proj.highlights.map(str).filter(Boolean) : [],
        }))
      : [],
    certifications: Array.isArray(d.certifications)
      ? d.certifications.filter(Boolean).map((c, idx) => ({
          id: c.id || `cert-${idx + 1}`,
          name: str(c.name),
          issuer: str(c.issuer),
          date: str(c.date),
          url: str(c.url),
        }))
      : [],
    achievements: Array.isArray(d.achievements)
      ? d.achievements.filter(Boolean).map((a, idx) => ({
          id: a.id || `ach-${idx + 1}`,
          title: str(a.title),
          description: str(a.description),
          date: str(a.date),
        }))
      : [],
    languages: Array.isArray(d.languages)
      ? d.languages.filter(Boolean).map((l, idx) => ({
          id: l.id || `lang-${idx + 1}`,
          language: str(l.language),
          proficiency: str(l.proficiency),
        }))
      : [],
    customSections: Array.isArray(d.customSections)
      ? d.customSections.filter(Boolean).map((cs, idx) => ({
          id: cs.id || `custom-${idx + 1}`,
          sectionTitle: str(cs.sectionTitle) || 'Custom Section',
          items: Array.isArray(cs.items)
            ? cs.items.filter(Boolean).map((it, itemIdx) => ({
                id: it.id || `item-${itemIdx + 1}`,
                title: str(it.title),
                content: str(it.content),
              }))
            : [],
        }))
      : [],
    updatedAt: typeof d.updatedAt === 'string' ? d.updatedAt : new Date().toISOString(),
  };
}

export function loadSavedCV() {
  try {
    const raw = privateStorage.getItem(STORAGE_KEY);
    return raw ? normalizeCVData(JSON.parse(raw)) : structuredClone(DEFAULT_CV_DATA);
  } catch {
    return structuredClone(DEFAULT_CV_DATA);
  }
}

export function saveCVToStorage(cvData) {
  try {
    privateStorage.setItem(STORAGE_KEY, JSON.stringify(cvData));
    return true;
  } catch {
    return false;
  }
}

export function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[c]));
}

/**
 * Maps the JSON returned by cv-maker backend (/api/extract) into CVForge CVData structure.
 */
export function mapBackendExtractToCVData(raw, templateId = 'silicon-modern') {
  const d = raw && typeof raw === 'object' ? raw : {};
  // If already a CVForge structured JSON file
  if (d.personal && typeof d.personal === 'object') {
    return normalizeCVData({ ...d, templateId });
  }

  const str = (v) => (v == null ? '' : String(v).trim());
  const link = str(d.link);
  const isLinkedin = /linkedin\.com/i.test(link);

  const splitList = (val) => {
    if (Array.isArray(val)) return val.map(str).filter(Boolean);
    if (typeof val === 'string') return val.split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean);
    return [];
  };

  const splitPeriod = (period) => {
    const p = str(period);
    if (!p) return { startDate: '', endDate: '' };
    const parts = p.split(/\s*(?:–|—|-|\bto\b)\s*/i).map((s) => s.trim()).filter(Boolean);
    if (parts.length >= 2) return { startDate: parts[0], endDate: parts.slice(1).join(' - ') };
    return { startDate: '', endDate: p };
  };

  const experience = Array.isArray(d.experience)
    ? d.experience.filter((x) => x && (x.role || x.company || x.details)).map((x, idx) => {
        const { startDate, endDate } = splitPeriod(x.period);
        const rawDetails = str(x.details);
        const lines = rawDetails
          .split(/\n+/)
          .map((l) => l.replace(/^[•\-*]\s*/, '').trim())
          .filter(Boolean);
        return {
          id: generateStableId(`exp${idx}`),
          title: str(x.role),
          company: str(x.company),
          location: '',
          startDate,
          endDate,
          bullets: lines.length > 1 ? lines : [],
          description: lines.length === 1 ? `<p>${escapeHtml(lines[0])}</p>` : '',
        };
      })
    : [];

  const education = Array.isArray(d.education)
    ? d.education.filter((x) => x && (x.degree || x.institution || x.year || x.score)).map((x, idx) => ({
        id: generateStableId(`edu${idx}`),
        degree: str(x.degree),
        school: str(x.institution),
        location: '',
        startDate: '',
        endDate: str(x.year),
        honors: str(x.score),
        description: '',
      }))
    : [];

  const certifications = Array.isArray(d.certifications)
    ? d.certifications.filter((x) => x && (x.name || x.issuer)).map((x, idx) => ({
        id: generateStableId(`cert${idx}`),
        name: str(x.name),
        issuer: str(x.issuer),
        date: str(x.year),
        url: '',
      }))
    : [];

  const languages = splitList(d.languages).map((lang, idx) => ({
    id: generateStableId(`lang${idx}`),
    language: lang,
    proficiency: '',
  }));

  const fullName = str(d.name);
  const summaryText = str(d.summary);

  return normalizeCVData({
    id: generateStableId('cv'),
    title: fullName ? `${fullName} — CV` : 'Imported Resume',
    templateId,
    personal: {
      fullName,
      targetRole: str(d.title),
      email: str(d.email),
      phone: str(d.phone),
      location: str(d.location),
      linkedin: isLinkedin ? link : '',
      website: !isLinkedin ? link : '',
    },
    summary: summaryText ? `<p>${escapeHtml(summaryText)}</p>` : '',
    experience,
    education,
    skills: splitList(d.skills),
    projects: Array.isArray(d.projects) ? d.projects.filter(project => project?.title || project?.description).map((project, idx) => {
      const { startDate, endDate } = splitPeriod(project.period);
      const link = str(project.link);
      return {
        id: generateStableId(`project${idx}`),
        title: str(project.title),
        subtitle: str(project.subtitle),
        link: /^https?:\/\//i.test(link) ? link : '',
        startDate,
        endDate,
        description: '',
        highlights: str(project.description).split(/\n+/).map(line => line.trim()).filter(Boolean),
      };
    }) : [],
    certifications,
    achievements: [],
    languages,
    customSections: [],
    updatedAt: new Date().toISOString(),
  });
}
