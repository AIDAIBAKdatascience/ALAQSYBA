// Downloads a link given by the user. It must never reach this computer or its network: every address is checked
// after DNS, at the moment of connecting, and again for every redirect.
const http = require('http'); const https = require('https'); const dns = require('dns'); const net = require('net'); const zlib = require('zlib');

const closed = new net.BlockList();
for (const [a, p] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]]) closed.addSubnet(a, p, 'ipv4');
// IPv6: only global unicast (2000::/3) is public; the ranges inside it that wrap or tunnel other addresses are not.
const open6 = new net.BlockList(); open6.addSubnet('2000::', 3, 'ipv6');
for (const [a, p] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]]) closed.addSubnet(a, p, 'ipv6');
const isPublic = (ip) => net.isIPv4(ip) ? !closed.check(ip, 'ipv4') : net.isIPv6(ip) ? open6.check(ip, 'ipv6') && !closed.check(ip, 'ipv6') : false;
const REFUSED = 'Links to private network addresses are not allowed.';

function once(u, { allowed, signal, max }) {
  return new Promise((resolve, reject) => {
    const port = +u.port || (u.protocol === 'https:' ? 443 : 80); const host = u.hostname.replace(/^\[|\]$/g, '');
    if (net.isIP(host) && !allowed(host, port)) return reject(new Error(REFUSED));
    // The checked address is the one that gets connected to, so a second DNS answer cannot swap it.
    const lookup = (name, opts, cb) => dns.lookup(name, { ...opts, all: true }, (e, list) => {
      if (e) return cb(new Error('This site was not found.'));
      if (!list.length || list.some((x) => !allowed(x.address, port))) return cb(new Error(REFUSED));
      return opts.all ? cb(null, list) : cb(null, list[0].address, list[0].family);
    });
    const req = (u.protocol === 'https:' ? https : http).get(u, { lookup, signal, agent: false, headers: { 'user-agent': 'Mozilla/5.0 (Lumen study reader)', accept: 'text/html,application/xhtml+xml,application/pdf,text/plain', 'accept-encoding': 'gzip, deflate, br' } }, (res) => {
      const { statusCode: status, headers } = res;
      if ([301, 302, 303, 307, 308].includes(status) && headers.location) { res.destroy(); return resolve({ status, location: headers.location }); }
      const enc = String(headers['content-encoding'] || '').toLowerCase(); const unzip = { gzip: zlib.createGunzip, br: zlib.createBrotliDecompress, deflate: zlib.createInflate }[enc]?.();
      const chunks = []; let n = 0; const out = unzip ? res.pipe(unzip) : res;
      res.on('error', reject); out.on('error', reject);
      out.on('data', (c) => { n += c.length; if (n > max) { res.destroy(); unzip?.destroy(); reject(new Error(`This page is larger than ${Math.round(max / 1e6)} MB.`)); } else chunks.push(c); });
      out.on('end', () => resolve({ status, type: headers['content-type'] || '', body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
  });
}
// `allowed` exists for tests, which need one local server to play the public site.
async function fetchPublic(url, { allowed = isPublic, timeout = 30000, max = 60e6 } = {}) {
  let u = new URL(url); const signal = AbortSignal.timeout(timeout);
  for (let hop = 0; hop <= 5; hop++) {
    if (!/^https?:$/.test(u.protocol)) throw new Error('Only http and https links are supported.');
    let r; try { r = await once(u, { allowed, signal, max }); } catch (e) { throw signal.aborted ? new Error('The page did not answer in time.') : e; }
    if (!r.location) return { ...r, url: u.href };
    u = new URL(r.location, u);
  }
  throw new Error('This link redirects too many times.');
}
module.exports = { fetchPublic, isPublic };
