import { Buffer } from 'node:buffer';
import { readFile } from 'node:fs/promises';
import { crc32, deflateRawSync } from 'node:zlib';

export const fictionalCV = {
  id: 'fictional-quill', templateId: 'silicon-modern', title: 'Avery Quill CV',
  personal: { fullName: 'Avery Quill', email: 'avery@example.test', targetRole: 'Technical illustrator' },
  experience: [{ title: 'Technical illustrator', company: 'Riverglass Studio', bullets: ['Created training diagrams'] }],
  education: [{ degree: 'Design', school: 'Fictional River College' }],
  projects: [{ title: 'River Atlas', description: '<p>Illustrated a fictional map</p>' }],
  skills: ['Illustration'],
};

const namespace = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const paragraph = (text, properties = '') => `<w:p>${properties}<w:r><w:t>${text}</w:t></w:r></w:p>`;

export function docxFixture({ empty = false, imageOnly = false, encrypted = false, oversized = false, forgedSize = false, xmlInjection = false } = {}) {
  const body = empty ? '<w:p/>' : imageOnly ? '<w:p><w:r><w:drawing/></w:r></w:p>'
    : paragraph('Avery Quill') + paragraph('Illustration', '<w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr>') +
      `<w:tbl><w:tr><w:tc>${paragraph('Technical illustrator')}</w:tc><w:tc>${paragraph('Riverglass Studio')}</w:tc></w:tr></w:tbl>`;
  const entries = {
    '[Content_Types].xml': '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
    'word/document.xml': `${xmlInjection ? '<!DOCTYPE document []>' : ''}<w:document xmlns:w="${namespace}"><w:body>${body}</w:body></w:document>`,
    ...(!empty && !imageOnly ? { 'word/header1.xml': `<w:hdr xmlns:w="${namespace}">${paragraph('Avery Quill portfolio')}</w:hdr>` } : {}),
  };
  const localEntries = [], directory = [];
  let offset = 0;
  for (const [path, content] of Object.entries(entries)) {
    const name = Buffer.from(path), raw = Buffer.from(content), compressed = deflateRawSync(raw);
    const size = oversized ? 9 * 1024 * 1024 : forgedSize ? 1 : raw.length;
    const local = Buffer.alloc(30), central = Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(encrypted ? 1 : 0, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc32(raw), 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(name.length, 26);
    central.writeUInt32LE(0x02014b50);
    central.writeUInt16LE(20, 4);
    local.copy(central, 6, 4, 28);
    central.writeUInt32LE(offset, 42);
    localEntries.push(local, name, compressed);
    directory.push(central, name);
    offset += local.length + name.length + compressed.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(directory.length / 2, 8);
  end.writeUInt16LE(directory.length / 2, 10);
  end.writeUInt32LE(directory.reduce((size, entry) => size + entry.length, 0), 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...localEntries, ...directory, end]);
}

function stream(content, options = '') {
  return Buffer.concat([
    Buffer.from(`<< /Length ${content.length} ${options} >>\nstream\n`),
    Buffer.from(content), Buffer.from('\nendstream'),
  ]);
}

export function pdfFixture({ scan, encrypted } = {}) {
  const parts = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 130] /Contents 4 0 R /Resources ${
      scan ? '<< /XObject << /Img 5 0 R >> >>' : '<< /Font << /F1 5 0 R >> >>'} >>`,
    stream(scan ? 'q 400 0 0 130 0 0 cm /Img Do Q' : 'BT /F1 20 Tf 20 70 Td (Avery Quill - Technical illustrator) Tj ET'),
    scan ? stream(scan, '/Type /XObject /Subtype /Image /Width 400 /Height 130 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode')
      : '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  if (encrypted) parts.push('<< /Filter /Standard /V 1 /R 2 >>');
  const output = [Buffer.from('%PDF-1.4\n')];
  const positions = [];
  let length = output[0].length;
  parts.forEach((object, i) => {
    positions.push(length);
    const part = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), Buffer.from(object), Buffer.from('\nendobj\n')]);
    output.push(part);
    length += part.length;
  });
  const xref = positions.map(pos => String(pos).padStart(10, '0') + ' 00000 n \n').join('');
  output.push(Buffer.from(`xref\n0 ${parts.length + 1}\n0000000000 65535 f \n${xref}trailer\n<< /Size ${parts.length + 1} /Root 1 0 R ${encrypted ? '/Encrypt 6 0 R' : ''} >>\nstartxref\n${length}\n%%EOF\n`));
  return Buffer.concat(output);
}

export async function enabledFixtures() {
  const image = (extension) => readFile(new URL(`fictional-cv.${extension}`, import.meta.url));
  const jpg = await image('jpg');
  return [
    new File([pdfFixture()], 'cv.pdf', { type: 'application/pdf' }),
    new File([pdfFixture({ scan: jpg })], 'scan.pdf', { type: 'application/pdf' }),
    new File([docxFixture()], 'cv.docx'),
    new File([await image('png')], 'cv.png', { type: 'image/png' }),
    new File([jpg], 'cv.jpg', { type: 'image/jpeg' }),
    new File([jpg], 'cv.jpeg', { type: 'image/jpeg' }),
    new File([await image('webp')], 'cv.webp', { type: 'image/webp' }),
    new File([JSON.stringify(fictionalCV)], 'cv.json'),
    new File([JSON.stringify({ employee: 'Avery Quill', organization: 'Riverglass Studio' })], 'letter.json'),
    new File(['Avery Quill\nPhone: +1 202 555 0108\nTechnical illustrator'], 'cv.txt'),
    new File(['employee,organization,role\r\nAvery Quill,"Riverglass, Studio","Technical ""lead"" illustrator"'], 'cv.csv'),
  ];
}

export function extractionRequest(files, { consent = true, archive = false, headers = {}, host = 'https://cv.example' } = {}) {
  const body = new FormData();
  for (const [i, file] of files.entries()) {
    body.append('files', file);
    body.append('categories', i ? 'experience' : 'resume');
  }
  return new Request(host + '/api/extract', {
    method: 'POST', body,
    headers: { ...(consent ? { 'X-Document-Consent': 'yes' } : {}), ...(archive ? { 'X-Archive-Consent': 'yes' } : {}), ...headers },
  });
}
