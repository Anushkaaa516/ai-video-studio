// Script -> Voice -> Visuals for one farmhouse video. Used by server.js.
const fs = require('fs'), path = require('path'), { spawnSync } = require('child_process');
const root = __dirname, GAP = 0.35;
const GKEY = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
const GBASE = 'https://generativelanguage.googleapis.com/v1beta';

// ---------- Gemini helpers ----------
async function gemini(p, body) {
  const r = await fetch(`${GBASE}/${p}`, { method: body ? 'POST' : 'GET', headers: { 'x-goog-api-key': GKEY, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) throw new Error(`Gemini ${r.status}: ${(j.error && j.error.message) || JSON.stringify(j).slice(0, 200)}`);
  return j;
}
let modelCache;
async function pickModel(kind) {
  const env = { image: 'GEMINI_IMAGE_MODEL', tts: 'GEMINI_TTS_MODEL', text: 'GEMINI_TEXT_MODEL' }[kind];
  if (process.env[env]) return process.env[env];
  if (!modelCache) modelCache = (await gemini('models?pageSize=200')).models.filter(m => (m.supportedGenerationMethods || []).includes('generateContent')).map(m => m.name.replace('models/', ''));
  const pool = modelCache.filter(n => kind === 'image' ? /image/.test(n) && !/imagen/.test(n)
    : kind === 'tts' ? /tts/.test(n) : /^gemini/.test(n) && !/image|tts|live|audio|embedding|robotics|computer/.test(n));
  if (!pool.length) throw new Error(`No Gemini ${kind} model for this key. Set ${env}.`);
  return pool.find(n => /flash/.test(n) && !/lite/.test(n)) || pool[0];
}

// ---------- wav helpers ----------
function readWav(file) {
  const b = fs.readFileSync(file);
  let o = 12, fmt = null, data = null;
  while (o < b.length - 8) {
    const id = b.toString('ascii', o, o + 4), size = b.readUInt32LE(o + 4);
    if (id === 'fmt ') fmt = b.subarray(o + 8, o + 8 + size);
    if (id === 'data') { data = b.subarray(o + 8, Math.min(o + 8 + size, b.length)); break; }
    o += 8 + size + (size % 2);
  }
  return { fmt, data, byteRate: fmt.readUInt32LE(8), blockAlign: fmt.readUInt16LE(12) };
}
function wavFromPcm(pcm, rate) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

// ---------- 2. SCRIPT ----------
const TAGS = ['HOOK', 'THE PLACE', 'WHAT YOU GET', 'RATES', 'BOOK NOW'];
const COLORS = { weekend: ['#2d6a4f', '#1b4332'], amenities: ['#e9a23b', '#7f4f24'], group: ['#e76f51', '#264653'] };
const joinList = a => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];

function templateScript(p, angle) {
  const am = (p.amenities || []).slice(0, 4);
  const place = `${p.name}${p.location ? ', ' + p.location : ''}.`;
  const cap = p.capacity ? ` Room for up to ${p.capacity} guests.` : '';
  const rate = p.pricePerNight ? `Stays start at ${p.pricePerNight} per night.` : 'Message us for dates and rates.';
  const book = p.phone ? `Call ${p.phone} to book.` : (p.bookingLink ? 'Book through the link in our bio.' : 'Message us to book.');
  const hooks = { weekend: 'Need a weekend away from the city?', amenities: `Here is what you get at ${p.name}.`, group: 'Planning a family get together?' };
  const places = { weekend: `Stay at ${place}${cap}`, amenities: `${place}${cap}`, group: `${place}${cap} Space for everyone to relax.` };
  const gets = am.length ? `You get ${joinList(am)}.` : 'Fresh air, open space and quiet.';
  return [hooks[angle] || hooks.weekend, places[angle] || places.weekend, gets, rate, book];
}

async function geminiScript(p, angle) {
  const model = await pickModel('text');
  const facts = { name: p.name, location: p.location, pricePerNight: p.pricePerNight, capacity: p.capacity, amenities: p.amenities, phone: p.phone, vibe: p.vibe };
  const j = await gemini(`models/${model}:generateContent`, {
    contents: [{ parts: [{ text: `Write a 30 second Instagram reel voiceover for a farmhouse booking business. Angle: ${angle}. Use ONLY these facts, invent nothing (no prices, discounts, distances or amenities not listed): ${JSON.stringify(facts)}. Plain words, no buzzwords. Exactly 5 lines: 1 hook, 2 the place, 3 what guests get, 4 the rate (if no price is given say to message for rates), 5 call to action to book. Each line one or two short sentences, about 55 words total. Return only a JSON array of 5 strings.` }] }],
    generationConfig: { responseMimeType: 'application/json' }
  });
  const arr = JSON.parse(j.candidates[0].content.parts[0].text);
  if (!Array.isArray(arr) || arr.length !== 5) throw new Error('bad script shape');
  return arr.map(String);
}

function makeCaption(p, angle) {
  const tags = ['farmhouse', 'weekendgetaway', 'farmstay', 'staycation', ...String(p.location || '').toLowerCase().split(/[^a-z]+/).filter(w => w.length > 3 && !['near', 'from', 'with'].includes(w))];
  return [`${p.name}${p.location ? ' · ' + p.location : ''}`,
    p.pricePerNight ? `From ${p.pricePerNight} per night.` : '',
    p.phone ? `Call ${p.phone} to book.` : '', p.bookingLink ? `Book: ${p.bookingLink}` : '',
    '', [...new Set(tags)].map(t => '#' + t).join(' ')].filter((x, i) => x || i === 4).join('\n');
}

// ---------- 3. VOICE ----------
async function geminiParts(lines) {
  const model = await pickModel('tts'), voice = process.env.GEMINI_VOICE || 'Kore', parts = [], tmp = path.join(root, '.tmp.wav');
  for (const l of lines) {
    const j = await gemini(`models/${model}:generateContent`, {
      contents: [{ parts: [{ text: 'Say in a warm, upbeat, clear voice, like a friendly farmhouse host: ' + l.text }] }],
      generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } } }
    });
    const inl = j.candidates[0].content.parts.find(x => x.inlineData).inlineData;
    fs.writeFileSync(tmp, wavFromPcm(Buffer.from(inl.data, 'base64'), +((/rate=(\d+)/.exec(inl.mimeType) || [])[1] || 24000)));
    parts.push(readWav(tmp));
  }
  fs.unlinkSync(tmp);
  return parts;
}
function sapiParts(lines, dir, voice = 'Zira', rate = 0) {
  voice = voice === 'David' ? 'David' : 'Zira'; rate = Math.max(-3, Math.min(3, parseInt(rate) || 0));
  fs.writeFileSync(path.join(dir, 'lines.json'), JSON.stringify(lines.map(l => l.text)), 'utf8');
  const r = spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(root, 'tts.ps1'), path.join(dir, 'lines.json'), dir, voice, String(rate)], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error('Voice step failed: ' + (r.stderr || r.stdout));
  const parts = lines.map((_, i) => readWav(path.join(dir, `line${i}.wav`)));
  lines.forEach((_, i) => fs.unlinkSync(path.join(dir, `line${i}.wav`)));
  fs.unlinkSync(path.join(dir, 'lines.json'));
  return parts;
}
function assemble(lines, dir, parts) {
  const { fmt, byteRate, blockAlign } = parts[0];
  const silence = Buffer.alloc(Math.round(byteRate * GAP / blockAlign) * blockAlign);
  const buffers = []; let t = 0;
  parts.forEach((p, i) => {
    const dur = p.data.length / byteRate;
    lines[i].start = +t.toFixed(3); lines[i].end = +(t + dur).toFixed(3);
    const words = lines[i].text.split(/\s+/), total = words.reduce((s, w) => s + w.length + 2, 0);
    let wt = lines[i].start;
    lines[i].words = words.map(w => { const wd = dur * (w.length + 2) / total, o = { w, start: +wt.toFixed(3), end: +(wt + wd).toFixed(3) }; wt += wd; return o; });
    buffers.push(p.data); t += dur;
    if (i < parts.length - 1) { buffers.push(silence); t += GAP; }
  });
  const pcm = Buffer.concat(buffers), h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); fmt.copy(h, 20, 0, 16); h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  fs.writeFileSync(path.join(dir, 'voice.wav'), Buffer.concat([h, pcm]));
  return +(t + 0.6).toFixed(2);
}

// ---------- 4. VISUALS ----------
async function aiImages(p, lines, id, dir) {
  const model = await pickModel('image');
  const style = 'Vertical 9:16 photorealistic cinematic photo, golden hour, a peaceful countryside farmhouse getaway near a big Indian city. Generic atmosphere only. No text, no letters, no logos, no close-up faces.';
  await Promise.all(lines.map(async (l, i) => {
    const prompt = `${style} Mood for this line: "${l.text}"`;
    const run = cfg => gemini(`models/${model}:generateContent`, { contents: [{ parts: [{ text: prompt }] }], generationConfig: cfg });
    try {
      let j; try { j = await run({ responseModalities: ['IMAGE'], imageConfig: { aspectRatio: '9:16' } }); } catch (e) { j = await run({ responseModalities: ['TEXT', 'IMAGE'] }); }
      const inl = j.candidates[0].content.parts.find(x => x.inlineData).inlineData;
      const f = `scene${i}.${inl.mimeType.includes('jpeg') ? 'jpg' : 'png'}`;
      fs.writeFileSync(path.join(dir, f), Buffer.from(inl.data, 'base64'));
      l.imgUrl = `/episodes/${id}/${f}`;
    } catch (e) { console.log(`  (scene ${i + 1} image failed: ${e.message})`); }
  }));
}

// ---------- run one video ----------
async function generate(p, angle = 'weekend', opts = {}) {
  const notes = [];
  if (!p || !p.name) throw new Error('Add a farmhouse name first.');
  let texts;
  if (GKEY) { try { texts = await geminiScript(p, angle); notes.push('script: Gemini'); } catch (e) { notes.push('Gemini script failed (' + e.message + '), used template'); } }
  if (!texts) texts = templateScript(p, angle);
  const lines = texts.map((text, i) => ({ text, tag: TAGS[i] }));
  const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const id = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12) + '-' + slug(p.name).slice(0, 24) + '-' + angle;
  const dir = path.join(root, 'episodes', id);
  fs.mkdirSync(dir, { recursive: true });

  let parts;
  if (GKEY) { try { parts = await geminiParts(lines); notes.push('voice: Gemini'); } catch (e) { notes.push('Gemini voice failed (' + e.message + '), used Windows voice'); } }
  if (!parts) { parts = sapiParts(lines, dir, opts.voice, opts.rate); notes.push('voice: Windows ' + (opts.voice === 'David' ? 'David' : 'Zira')); }
  const duration = assemble(lines, dir, parts);

  let aiVisuals = false;
  const photos = p.photos || [];
  if (photos.length) { lines.forEach((l, i) => { l.imgUrl = `/media/${p.id}/${encodeURIComponent(photos[i % photos.length])}`; }); notes.push(`visuals: ${photos.length} real photo(s)`); }
  else if (GKEY) { await aiImages(p, lines, id, dir); aiVisuals = lines.some(l => l.imgUrl); notes.push('visuals: Gemini images (no photos uploaded)'); }
  else notes.push('visuals: plain colour (upload photos for a better video)');

  const ep = { id, propertyId: p.id, title: p.name, angle, colors: COLORS[angle] || COLORS.weekend, duration, audio: 'voice.wav', lines, caption: makeCaption(p, angle), phone: p.phone || '', link: p.bookingLink || '', aiVisuals, notes, created: new Date().toISOString() };
  fs.writeFileSync(path.join(dir, 'episode.json'), JSON.stringify(ep, null, 2));
  return ep;
}

module.exports = { generate };
