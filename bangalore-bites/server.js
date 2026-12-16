// Tiny local server: serves the page and saves finished videos (step 6: Posted).
const http = require('http'), fs = require('fs'), path = require('path');
const root = __dirname, epRoot = path.join(root, 'episodes');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.wav': 'audio/wav', '.webm': 'video/webm', '.css': 'text/css' };

function listEpisodes() {
  if (!fs.existsSync(epRoot)) return [];
  return fs.readdirSync(epRoot)
    .filter(d => fs.existsSync(path.join(epRoot, d, 'episode.json')))
    .map(d => JSON.parse(fs.readFileSync(path.join(epRoot, d, 'episode.json'), 'utf8')))
    .sort((a, b) => b.id.localeCompare(a.id));
}

function start(port = 3000, onSaved) {
  const server = http.createServer((req, res) => {
    const url = decodeURIComponent(req.url.split('?')[0]);
    if (url === '/api/episodes') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(listEpisodes()));
    }
    if (req.method === 'POST' && url.startsWith('/save/')) {
      const id = path.basename(url.slice(6));
      const dir = path.join(epRoot, id), jf = path.join(dir, 'episode.json');
      if (!fs.existsSync(jf)) { res.writeHead(404); return res.end('no such episode'); }
      const chunks = [];
      req.on('data', c => chunks.push(c));
      req.on('end', () => {
        fs.writeFileSync(path.join(dir, 'video.webm'), Buffer.concat(chunks));
        const ep = JSON.parse(fs.readFileSync(jf, 'utf8'));
        ep.video = 'video.webm'; ep.posted = new Date().toISOString();
        fs.writeFileSync(jf, JSON.stringify(ep, null, 2));
        res.writeHead(200); res.end('ok');
        if (onSaved) onSaved(ep);
      });
      return;
    }
    const file = path.join(root, url === '/' ? 'index.html' : url);
    if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(port, () => resolve(server));
  });
}

module.exports = { start, listEpisodes };
if (require.main === module) start(3000).then(() => console.log('Bangalore Bites is live at http://localhost:3000'));
