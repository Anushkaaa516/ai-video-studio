// One command in, one short video out.
//   node make.js              -> picks the next dish nobody has covered yet
//   node make.js "Set dosa"   -> makes that dish
// Steps: 1 Topic -> 2 Script -> 3 Voice -> (4 Visuals, 5 Captions, 6 Posted happen in the page)
const fs = require('fs'), path = require('path'), { spawnSync, spawn } = require('child_process');
const { start, listEpisodes } = require('./server');

const root = __dirname;
const dishes = JSON.parse(fs.readFileSync(path.join(root, 'dishes.json'), 'utf8'));
const PORT = 3000;
const GAP = 0.35; // seconds of silence between lines

// ---------- 1. TOPIC ----------
function pickTopic(arg) {
  if (arg) {
    const d = dishes.find(x => x.name.toLowerCase() === arg.toLowerCase());
    if (d) return d;
    return { name: arg, emoji: '🍽️', colors: ['#ff9f1c', '#3a0ca3'], custom: true };
  }
  const done = new Set(listEpisodes().map(e => e.dish));
  return dishes.find(d => !done.has(d.name)) || dishes[listEpisodes().length % dishes.length];
}

// ---------- 2. SCRIPT ----------
async function writeScript(d, next) {
  const cta = `Follow Bangalore Bites. Tomorrow's bite: ${next.name}.`;
  if (process.env.ANTHROPIC_API_KEY && d.custom) {
    try {
      const r = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        body: JSON.stringify({
          model: 'claude-sonnet-5-5', max_tokens: 600,
          messages: [{ role: 'user', content: `Write a 30 second voiceover about the Bangalore food "${d.name}". Plain words, no buzzwords, no invented facts or prices. Return only JSON: {"hook":"","what":"","where":"","how":""}. Each value is one or two short sentences. About 60 words in total.` }]
        })
      });
      const j = await r.json();
      Object.assign(d, JSON.parse(j.content[0].text.match(/\{[\s\S]*\}/)[0]));
    } catch (e) { console.log('  (Claude script failed, using fallback:', e.message + ')'); }
  }
  if (!d.hook) {
    d.hook = `${d.name}. A Bangalore favourite.`; d.what = `Ask any local about ${d.name} and you will get a strong opinion.`;
    d.where = 'Find it at a tiffin room near you.'; d.how = 'Eat it hot, and eat it fresh.';
  }
  const tags = ['THE HOOK', 'WHAT IT IS', 'WHERE', 'HOW TO EAT', 'NEXT'];
  return [d.hook, d.what, d.where, d.how, cta].map((text, i) => ({ text, tag: tags[i] }));
}

// ---------- 3. VOICE ----------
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

function makeVoice(lines, dir) {
  fs.writeFileSync(path.join(dir, 'lines.json'), JSON.stringify(lines.map(l => l.text)), 'utf8');
  const r = spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(root, 'tts.ps1'), path.join(dir, 'lines.json'), dir], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error('Voice step failed: ' + (r.stderr || r.stdout));
  const parts = lines.map((_, i) => readWav(path.join(dir, `line${i}.wav`)));
  const { fmt, byteRate, blockAlign } = parts[0];
  const silence = Buffer.alloc(Math.round(byteRate * GAP / blockAlign) * blockAlign);
  const buffers = []; let t = 0;
  parts.forEach((p, i) => {
    const dur = p.data.length / byteRate;
    lines[i].start = +t.toFixed(3); lines[i].end = +(t + dur).toFixed(3);
    // 5. CAPTIONS: spread the words across the line, weighted by word length
    const words = lines[i].text.split(/\s+/), total = words.reduce((s, w) => s + w.length + 2, 0);
    let wt = lines[i].start;
    lines[i].words = words.map(w => {
      const wd = dur * (w.length + 2) / total, o = { w, start: +wt.toFixed(3), end: +(wt + wd).toFixed(3) };
      wt += wd; return o;
    });
    buffers.push(p.data); t += dur;
    if (i < parts.length - 1) { buffers.push(silence); t += GAP; }
  });
  const pcm = Buffer.concat(buffers), h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); fmt.copy(h, 20, 0, 16); h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  fs.writeFileSync(path.join(dir, 'voice.wav'), Buffer.concat([h, pcm]));
  for (let i = 0; i < parts.length; i++) fs.unlinkSync(path.join(dir, `line${i}.wav`));
  fs.unlinkSync(path.join(dir, 'lines.json'));
  return +(t + 0.6).toFixed(2);
}

// ---------- run ----------
(async () => {
  const d = { ...pickTopic(process.argv.slice(2).filter(a => !a.startsWith('--')).join(' ').trim()) };
  const idx = dishes.findIndex(x => x.name === d.name);
  const next = dishes[(idx + 1) % dishes.length];
  console.log(`1/6 Topic    ${d.name}`);
  const lines = await writeScript(d, next);
  console.log(`2/6 Script   ${lines.length} scenes, ${lines.reduce((n, l) => n + l.text.split(' ').length, 0)} words`);
  const id = new Date().toISOString().slice(0, 10) + '-' + d.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const dir = path.join(root, 'episodes', id);
  fs.mkdirSync(dir, { recursive: true });
  const duration = makeVoice(lines, dir);
  console.log(`3/6 Voice    ${duration}s of narration`);
  fs.writeFileSync(path.join(dir, 'episode.json'), JSON.stringify({ id, dish: d.name, emoji: d.emoji, colors: d.colors, duration, audio: 'voice.wav', lines }, null, 2));

  let opened = false;
  const server = await start(PORT, ep => {
    console.log(`6/6 Posted   ${ep.id}/video.webm`);
    setTimeout(() => process.exit(0), 800);
  }).catch(e => { if (e.code === 'EADDRINUSE') { console.log('Server already running on port ' + PORT + ', reusing it.'); return null; } throw e; });
  const link = `http://localhost:${PORT}/?make=${id}`;
  console.log(`4/6 Visuals  open ${link}`);
  console.log('5/6 Captions drawn onto the video in the page. Tap "Make the video" and wait about 30 seconds.');
  if (!process.argv.includes('--no-open')) spawn('cmd', ['/c', 'start', '', link], { detached: true, stdio: 'ignore' }).unref();
  if (!server) process.exit(0);
})().catch(e => { console.error(e.message); process.exit(1); });
