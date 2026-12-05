export function fictionalGemini(payload) {
  const parts = payload.contents[0].parts;
  const documents = [];
  for (let pos = 0; pos < parts.length; pos += 2) {
    const { documentIndex: index, category } = JSON.parse(parts[pos].text);
    const text = parts[pos + 1].text || '';
    const mime = parts[pos + 1].inline_data?.mime_type;
    if (text.includes('simulate provider rejection')) return new Response(null, { status: 400 });
    if (text.includes('simulate empty recognition')) { documents.push({ index, facts: null }); continue; }
    const facts = {
      name: text.includes('Robin Quill') ? 'Robin Quill' : 'Avery Quill',
      skills: category === 'resume' ? 'Illustration, Layout' : 'illustration',
      experience: [{ role: 'Technical illustrator', company: 'Riverglass Studio', details: 'Created training diagrams' }],
      projects: [{ title: 'River Atlas', description: 'Illustrated a fictional map' }],
      ...(mime ? { title: 'Technical illustrator' } : {}),
    };
    if (text.includes('wrong phone test')) Object.assign(facts, { phone: '123456789', phoneEvidence: 'Phone: 123456789' });
    if (text.includes('Phone: +1 202 555 0108')) Object.assign(facts, { phone: '+1 202 555 0108', phoneEvidence: 'Phone: +1 202 555 0108' });
    documents.push({ index, facts });
  }
  return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify({ documents }) }] } }] });
}
