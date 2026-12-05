const scalars = ['name', 'title', 'email', 'phone', 'location', 'link', 'summary'];
const groups = {
  education: { identity: ['degree', 'institution'], date: 'year', limit: 30 },
  experience: { identity: ['role', 'company'], date: 'period', notes: 'details', limit: 40 },
  certifications: { identity: ['name', 'issuer'], date: 'year', limit: 40 },
  projects: { identity: ['title', 'subtitle'], date: 'period', notes: 'description', limit: 30 },
};
const normalize = (value = '') => value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
const unique = (values) => [...new Map(values.filter(Boolean).map(value => [normalize(value), value])).values()];

export function mergeDocumentFacts(sources) {
  const data = Object.fromEntries(scalars.map(field => [field, '']));
  const warnings = new Set();
  for (const source of sources) {
    for (const field of scalars) {
      const value = source[field];
      if (!value) continue;
      const key = field === 'phone' ? (phone) => phone.replace(/\D/g, '') : normalize;
      if (!data[field]) data[field] = value;
      else if (key(data[field]) !== key(value)) warnings.add(`Documents disagree about the CV ${field}. Review the selected value.`);
    }
  }

  for (const field of ['skills', 'languages']) {
    data[field] = unique(sources.flatMap(source => (source[field] || '').split(/[,;\n]+/).map(value => value.trim())))
      .join(', ').slice(0, field === 'skills' ? 1500 : 600);
  }
  for (const [field, { identity, date, notes, limit }] of Object.entries(groups)) {
    const rows = [];
    for (const row of sources.flatMap(source => source[field] || [])) {
      if (!Object.values(row).some(Boolean)) continue;
      const sameIdentity = rows.filter(existing => identity.some(key => row[key] && existing[key]) &&
        identity.every(key => !row[key] || !existing[key] || normalize(row[key]) === normalize(existing[key])));
      const existing = sameIdentity.find(item => !item[date] || !row[date] || normalize(item[date]) === normalize(row[date]));
      if (!existing) {
        if (sameIdentity.length) warnings.add(`Documents give different dates for a record in ${field}. Review both entries.`);
        if (rows.length < limit) rows.push({ ...row });
        continue;
      }
      for (const [key, value] of Object.entries(row)) {
        if (!value) continue;
        if (!existing[key]) existing[key] = value;
        else if (key === notes) existing[key] = unique([...(existing[key].split('\n')), ...value.split('\n')]).join('\n').slice(0, 2000);
        else if (normalize(existing[key]) !== normalize(value)) warnings.add(`Documents disagree about a record in ${field}. Review the selected value.`);
      }
    }
    data[field] = rows;
  }
  return { data, warnings: [...warnings] };
}

export function hasDocumentFacts(data) {
  return Object.values(data).some(value => Array.isArray(value)
    ? value.some(row => Object.values(row).some(Boolean))
    : Boolean(value));
}
