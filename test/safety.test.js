// What has to hold before ALAQSYBA is reachable from outside this computer: link import, login, uploads, backup, app files.
const os = require('os'); const fs = require('fs'); const path = require('path'); const http = require('http'); const dns = require('dns');
process.env.LUMEN_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-safe-')); process.env.LUMEN_TEST = '1';
const test = require('node:test'); const assert = require('node:assert');
const { fetchPublic, isPublic } = require('../server/docs/fetch-public');
const X = require('../server/docs/extract');
const { app, jobs } = require('../server/index.js');
const { db } = require('../server/db');
const REFUSED = /private network/;

let site, inner, innerHits = 0, sitePort, innerPort, answer = () => {}, server, base;
const listen = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => r(s.address().port)));
test.before(async () => {
  site = http.createServer((q, s) => answer(q, s)); inner = http.createServer((q, s) => { innerHits++; s.end('secret of the internal network'); });
  sitePort = await listen(site); innerPort = await listen(inner); server = app.listen(0); base = 'http://127.0.0.1:' + server.address().port;
});
test.after(() => { for (const s of [site, inner, server]) { s.close(); s.closeAllConnections(); } jobs.stop(); });
// In these tests one port on this computer plays the public site; everything else keeps the real rules.
const allowed = (ip, port) => port === sitePort || isPublic(ip);

test('addresses: private, local, shared (Tailscale), mapped and tunnelled ones are not public', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.100.100.100', '0.0.0.0', '224.0.0.1', '255.255.255.255', '::', '::1', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '64:ff9b::7f00:1', '2002:7f00:1::', 'not an ip']) assert.equal(isPublic(ip), false, ip);
  for (const ip of ['8.8.8.8', '172.32.0.1', '100.128.0.1', '2606:4700:4700::1111']) assert.equal(isPublic(ip), true, ip);
});
test('links written in every disguise of a local address are refused without a connection', async () => {
  for (const h of ['127.0.0.1', '2130706433', '0x7f.1', '0177.0.0.1', '127.1', '[::1]', '[::ffff:127.0.0.1]', 'localhost', '192.168.0.1']) await assert.rejects(fetchPublic(`http://${h}:${innerPort}/`), REFUSED, h);
  await assert.rejects(fetchPublic('file:///C:/Windows/win.ini'), /Only http/); assert.equal(innerHits, 0);
});
test('a public page that redirects into the internal network is stopped at the redirect', async () => {
  for (const to of [`http://127.0.0.1:${innerPort}/`, `http://localhost:${innerPort}/`, `//127.0.0.1:${innerPort}/x`]) { answer = (q, s) => { s.writeHead(302, { location: to }); s.end(); }; await assert.rejects(X.website(`http://127.0.0.1:${sitePort}/`, { allowed }), REFUSED, to); }
  answer = (q, s) => { s.writeHead(302, { location: 'file:///etc/passwd' }); s.end(); }; await assert.rejects(X.website(`http://127.0.0.1:${sitePort}/`, { allowed }), /Only http/);
  answer = (q, s) => { s.writeHead(302, { location: '/again' }); s.end(); }; await assert.rejects(X.website(`http://127.0.0.1:${sitePort}/`, { allowed }), /too many times/);
  assert.equal(innerHits, 0);
});
test('a public name that points to a private address is refused', async () => {
  const real = dns.lookup; dns.lookup = (n, o, cb) => cb(null, [{ address: '93.184.215.14', family: 4 }, { address: '127.0.0.1', family: 4 }]);
  try { await assert.rejects(fetchPublic(`http://looks-public.example:${innerPort}/`), REFUSED); } finally { dns.lookup = real; } assert.equal(innerHits, 0);
});
test('normal pages still work: one redirect, compression, other encodings, size limit', async () => {
  const html = Buffer.concat([Buffer.from('<html><head><title>Page</title></head><body><h2>One</h2><p>'), Buffer.from('caf\xe9 '.repeat(80), 'latin1'), Buffer.from('</p></body></html>')]);
  answer = (q, s) => { if (q.url === '/') { s.writeHead(301, { location: '/real' }); return s.end(); } s.writeHead(200, { 'content-type': 'text/html; charset=iso-8859-1', 'content-encoding': 'gzip' }); s.end(require('zlib').gzipSync(html)); };
  const r = await X.website(`http://127.0.0.1:${sitePort}/`, { allowed }); assert.equal(r.title, 'Page'); assert.match(r.units.map((u) => u.text).join(' '), /café café/);
  await assert.rejects(fetchPublic(`http://127.0.0.1:${sitePort}/real`, { allowed, max: 100 }), /larger than/);
});
test('login: wrong passwords are limited, and the cookie is Secure behind https', async () => {
  const post = (url, body, headers = {}) => fetch(base + url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  assert.ok(!(await post('/api/auth/register', { email: 'a@b.co', password: 'longpassword' })).headers.get('set-cookie').includes('Secure'));
  assert.equal((await post('/api/auth/register', { email: 'c@d.co', password: 'longpassword' })).status, 403, 'nobody else can create an account');
  const ok = await post('/api/auth/login', { email: 'a@b.co', password: 'longpassword' }, { 'x-forwarded-proto': 'https', 'x-forwarded-for': '203.0.113.5' }); assert.match(ok.headers.get('set-cookie'), /HttpOnly.*Secure/);
  let last; for (let i = 0; i < 12; i++) last = await post('/api/auth/login', { email: 'a@b.co', password: 'guess' + i }, { 'x-forwarded-for': '203.0.113.9' }); assert.equal(last.status, 429);
  assert.equal((await post('/api/auth/login', { email: 'a@b.co', password: 'longpassword' }, { 'x-forwarded-for': '203.0.113.5' })).status, 200, 'the owner is not locked out by a stranger');
});
test('uploads need a login, use multer 2 and keep the original name', async () => {
  assert.ok(+require('multer/package.json').version.split('.')[0] >= 2);
  const fd = () => { const f = new FormData(); f.append('files', new Blob(['A note about curves that is long enough to read.']), 'Лекция 1.txt'); return f; };
  assert.equal((await fetch(base + '/api/documents', { method: 'POST', body: fd() })).status, 401);
  const cookie = (await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'a@b.co', password: 'longpassword' }) })).headers.get('set-cookie').split(';')[0];
  const [d] = await (await fetch(base + '/api/documents', { method: 'POST', headers: { cookie }, body: fd() })).json(); assert.equal(d.name, 'Лекция 1.txt');
});
test('daily backup: a readable copy with the key, one per day, seven kept', () => {
  const { backup } = require('../server/backup'); const root = path.join(process.env.LUMEN_DATA, 'backups');
  for (let i = 1; i <= 9; i++) assert.equal(backup(`2026-01-0${i}`), true); assert.equal(backup('2026-01-09'), false);
  assert.deepEqual(fs.readdirSync(root), ['03', '04', '05', '06', '07', '08', '09'].map((d) => '2026-01-' + d));
  const copy = new (require('node:sqlite').DatabaseSync)(path.join(root, '2026-01-09', 'lumen.db'), { readOnly: true }); assert.equal(copy.prepare('SELECT count(*) n FROM users').get().n, 1); copy.close();
  assert.ok(fs.existsSync(path.join(root, '2026-01-09', 'secret.key')));
});
test('app files: manifest, icons and service worker are served, and private data is not cached', async () => {
  const m = await fetch(base + '/manifest.webmanifest'); assert.match(m.headers.get('content-type'), /manifest\+json/);
  for (const i of (await m.json()).icons) { const r = await fetch(base + i.src); assert.equal(r.headers.get('content-type'), 'image/png'); assert.equal(Buffer.from(await r.arrayBuffer()).readUInt32BE(16), parseInt(i.sizes, 10)); }
  const sw = await (await fetch(base + '/sw.js')).text(); assert.ok(!/cache\.put|\/api/.test(sw));
});
test('new name and look: fonts, pictures and icons are local files, and the old name is not shown', async () => {
  const css = await (await fetch(base + '/style.css')).text(); const fonts = [...css.matchAll(/url\((\/vendor\/[^)]+)\)/g)].map((m) => m[1]); assert.ok(fonts.length > 10); assert.ok(!/url\(["']?https?:/.test(css));
  const core = await (await fetch(base + '/js/core.js')).text(); const pics = [...core.slice(core.indexOf('const PICS'), core.indexOf('const pic =')).matchAll(/'?([\w-]+)'?: \[\d+, \d+, '([^']+)'\]/g)]; assert.equal(pics.length, 8);
  const files = [...fonts, ...['logo', 'logo-gold', ...pics.map((m) => m[1])].flatMap((n) => [`/img/${n}.webp`, `/img/${n}@2x.webp`]), '/icons/alaqsyba.ico', '/icons/favicon-32.png'];
  for (const f of files) { const r = await fetch(base + f); assert.equal(r.status, 200, f); assert.ok(!/html/.test(r.headers.get('content-type')), f + ' is missing'); await r.arrayBuffer(); }
  assert.equal((await (await fetch(base + '/manifest.webmanifest')).json()).name, 'ALAQSYBA');
  for (const f of ['/', '/offline.html', '/manifest.webmanifest', '/js/app.js', '/js/core.js', '/js/tools.js']) assert.ok(!/\bLumen\b/.test(await (await fetch(base + f)).text()), 'old name in ' + f);
});
test('settings saved by the first version become free once, and the owner can change them afterwards', () => {
  const file = path.join(process.env.LUMEN_DATA, 'old.db'); const run = () => JSON.parse(require('child_process').execFileSync(process.execPath, ['-e', "const {db}=require('./server/db');console.log(db.prepare('SELECT data FROM settings').get()?.data||'null')"], { cwd: path.join(__dirname, '..'), env: { ...process.env, LUMEN_DB: file } }));
  run(); const { DatabaseSync } = require('node:sqlite'); const paid = '{"budget":{"daily":1,"paidEnabled":true,"preferFree":false},"disabled":["gemini"]}';
  let o = new DatabaseSync(file); o.exec("PRAGMA user_version=0; INSERT INTO users(id,email,pass) VALUES('u','x','y')"); o.prepare('INSERT INTO settings VALUES(?,?)').run('u', paid); o.close();
  assert.deepEqual(run(), { budget: { daily: 1, paidEnabled: false, preferFree: true }, disabled: ['gemini'] });
  o = new DatabaseSync(file); o.prepare('UPDATE settings SET data=?').run(paid); o.close(); assert.equal(run().budget.paidEnabled, true);
});
