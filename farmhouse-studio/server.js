// Farmhouse Studio server: pages, property data, photo upload, video saving, YouTube upload.
// Run: node server.js   then open http://localhost:3002
const http = require('http'), fs = require('fs'), path = require('path');
const { generate } = require('./pipeline');
const root = __dirname, PORT = +process.env.PORT || 3002;
const epRoot = path.join(root, 'episodes'), mediaRoot = path.join(root, 'media'), propFile = path.join(root, 'properties.json');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.wav': 'audio/wav', '.webm': 'video/webm', '.mp4': 'video/mp4', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };

// Optional .env file next to this script: YT_CLIENT_ID=... (never commit it)
try { fs.readFileSync(path.join(root, '.env'), 'utf8').split(/\r?\n/).forEach(l => { const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(l); if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, ''); }); } catch (e) {}

const readJson = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const send = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
const body = req => new Promise(r => { const c = []; req.on('data', d => c.push(d)); req.on('end', () => r(Buffer.concat(c))); });
const safe = s => path.basename(String(s)).replace(/[^\w.\- ]/g, '_');
const listEpisodes = () => fs.existsSync(epRoot) ? fs.readdirSync(epRoot).filter(d => fs.existsSync(path.join(epRoot, d, 'episode.json')))
  .map(d => readJson(path.join(epRoot, d, 'episode.json'))).sort((a, b) => b.id.localeCompare(a.id)) : [];

// ---------- YouTube upload (needs YT_CLIENT_ID, YT_CLIENT_SECRET, YT_REFRESH_TOKEN) ----------
async function uploadYouTube(ep, privacy) {
  const { YT_CLIENT_ID, YT_CLIENT_SECRET, YT_REFRESH_TOKEN } = process.env;
  if (!YT_CLIENT_ID || !YT_CLIENT_SECRET || !YT_REFRESH_TOKEN) throw new Error('YouTube is not connected yet. Add YT_CLIENT_ID, YT_CLIENT_SECRET and YT_REFRESH_TOKEN to the .env file (see README.md).');
  if (!ep.video) throw new Error('Record the video first.');
  const tr = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: YT_CLIENT_ID, client_secret: YT_CLIENT_SECRET, refresh_token: YT_REFRESH_TOKEN, grant_type: 'refresh_token' }) });
  const tj = await tr.json(); if (!tr.ok) throw new Error('Google sign-in failed: ' + (tj.error_description || tj.error));
  const file = fs.readFileSync(path.join(epRoot, ep.id, ep.video)), mime = ep.video.endsWith('mp4') ? 'video/mp4' : 'video/webm';
  const meta = { snippet: { title: (ep.title + ' #Shorts').slice(0, 100), description: ep.caption + '\n\n#Shorts', categoryId: '19' }, status: { privacyStatus: privacy || 'private', selfDeclaredMadeForKids: false } };
  const init = await fetch('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status', { method: 'POST',
    headers: { Authorization: 'Bearer ' + tj.access_token, 'content-type': 'application/json', 'X-Upload-Content-Type': mime, 'X-Upload-Content-Length': String(file.length) }, body: JSON.stringify(meta) });
  if (!init.ok) throw new Error('YouTube refused the upload: ' + (await init.text()).slice(0, 300));
  const up = await fetch(init.headers.get('location'), { method: 'PUT', headers: { 'content-type': mime }, body: file });
  const uj = await up.json(); if (!up.ok) throw new Error('YouTube upload failed: ' + JSON.stringify(uj).slice(0, 300));
  return `https://www.youtube.com/watch?v=${uj.id}`;
}

// ---------- Instagram Reels upload (needs IG_USER_ID, IG_ACCESS_TOKEN, PUBLIC_BASE_URL) ----------
async function uploadInstagram(ep) {
  const { IG_USER_ID, IG_ACCESS_TOKEN, PUBLIC_BASE_URL } = process.env;
  if (!IG_USER_ID || !IG_ACCESS_TOKEN || !PUBLIC_BASE_URL) throw new Error('Instagram is not connected yet. Add IG_USER_ID, IG_ACCESS_TOKEN and PUBLIC_BASE_URL to the .env file (see README.md).');
  if (!ep.video) throw new Error('Record the video first.');
  if (!ep.video.endsWith('.mp4')) throw new Error('Instagram needs an MP4. Record again in Chrome, which saves MP4.');
  const G = 'https://graph.facebook.com/v21.0', form = o => new URLSearchParams({ ...o, access_token: IG_ACCESS_TOKEN });
  const videoUrl = `${PUBLIC_BASE_URL.replace(/\/$/, '')}/episodes/${ep.id}/${ep.video}`;
  const c = await (await fetch(`${G}/${IG_USER_ID}/media`, { method: 'POST', body: form({ media_type: 'REELS', video_url: videoUrl, caption: ep.caption, share_to_feed: 'true' }) })).json();
  if (!c.id) throw new Error('Instagram refused the video: ' + JSON.stringify(c.error || c).slice(0, 300));
  for (let i = 0; i < 40; i++) { // Instagram downloads and checks the video first
    await new Promise(r => setTimeout(r, 4000));
    const s = await (await fetch(`${G}/${c.id}?fields=status_code,status&access_token=${encodeURIComponent(IG_ACCESS_TOKEN)}`)).json();
    if (s.status_code === 'FINISHED') break;
    if (s.status_code === 'ERROR' || s.status_code === 'EXPIRED') throw new Error('Instagram could not process the video: ' + (s.status || s.status_code));
    if (i === 39) throw new Error('Instagram is still processing. Try again in a few minutes.');
  }
  const p = await (await fetch(`${G}/${IG_USER_ID}/media_publish`, { method: 'POST', body: form({ creation_id: c.id }) })).json();
  if (!p.id) throw new Error('Instagram would not publish: ' + JSON.stringify(p.error || p).slice(0, 300));
  const pl = await (await fetch(`${G}/${p.id}?fields=permalink&access_token=${encodeURIComponent(IG_ACCESS_TOKEN)}`)).json();
  return pl.permalink || 'posted (open your Instagram profile)';
}

const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://x'), url = decodeURIComponent(u.pathname);
    // Through the public tunnel, only finished videos may be fetched. The studio itself stays on this computer.
    const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req.headers.host || '');
    if (!local && !(req.method === 'GET' && /^\/episodes\/[\w-]+\/video\.(mp4|webm)$/.test(url))) { res.writeHead(403); return res.end('forbidden'); }
    if (url === '/api/status') return send(res, 200, { gemini: !!(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY), youtube: !!process.env.YT_REFRESH_TOKEN, instagram: !!(process.env.IG_ACCESS_TOKEN && process.env.IG_USER_ID && process.env.PUBLIC_BASE_URL) });
    if (url === '/api/properties' && req.method === 'GET') return send(res, 200, readJson(propFile));
    if (url === '/api/properties' && req.method === 'POST') { const arr = JSON.parse((await body(req)).toString()); fs.writeFileSync(propFile, JSON.stringify(arr, null, 2)); return send(res, 200, { ok: true }); }
    if (url === '/api/episodes') return send(res, 200, listEpisodes());
    let m;
    if (req.method === 'POST' && (m = /^\/api\/photo\/([\w-]+)\/(.+)$/.exec(url))) {
      const dir = path.join(mediaRoot, safe(m[1])); fs.mkdirSync(dir, { recursive: true });
      const name = safe(m[2]); fs.writeFileSync(path.join(dir, name), await body(req)); return send(res, 200, { name });
    }
    if (req.method === 'POST' && url === '/api/generate') {
      const { propertyId, angle, voice, rate } = JSON.parse((await body(req)).toString());
      const p = readJson(propFile).find(x => x.id === propertyId);
      return send(res, 200, await generate(p, angle, { voice, rate }));
    }
    if (req.method === 'POST' && (m = /^\/save\/([\w-]+)$/.exec(url))) {
      const dir = path.join(epRoot, m[1]), jf = path.join(dir, 'episode.json');
      if (!fs.existsSync(jf)) return send(res, 404, { error: 'no such episode' });
      const ext = u.searchParams.get('ext') === 'mp4' ? 'mp4' : 'webm';
      fs.writeFileSync(path.join(dir, 'video.' + ext), await body(req));
      const ep = readJson(jf); ep.video = 'video.' + ext; ep.recorded = new Date().toISOString();
      fs.writeFileSync(jf, JSON.stringify(ep, null, 2)); return send(res, 200, ep);
    }
    if (req.method === 'POST' && (m = /^\/api\/publish\/([\w-]+)$/.exec(url))) {
      const jf = path.join(epRoot, m[1], 'episode.json'), ep = readJson(jf);
      const { privacy, platform } = JSON.parse((await body(req)).toString() || '{}');
      const link = platform === 'instagram' ? await uploadInstagram(ep) : await uploadYouTube(ep, privacy);
      ep[platform === 'instagram' ? 'instagram' : 'youtube'] = link; fs.writeFileSync(jf, JSON.stringify(ep, null, 2)); return send(res, 200, { link });
    }
    // static files (page, episodes, media)
    const file = path.join(root, url === '/' ? 'index.html' : url);
    const blocked = /(^|[\\/])(\.env|server\.js|pipeline\.js|properties\.json)$/.test(file);
    if (!file.startsWith(root) || blocked || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': types[path.extname(file).toLowerCase()] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  } catch (e) { console.error(e.message); send(res, 500, { error: e.message }); }
});
server.listen(PORT, () => console.log(`Farmhouse Studio is live at http://localhost:${PORT}`));
