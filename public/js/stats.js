// ALAQSYBA Core statistics: distributions, special functions and OLS with diagnostics. Deterministic, no AI.
'use strict';
(() => {
const lg = (x) => math.lgamma(x);
// Regularized incomplete beta I_x(a,b) via continued fraction (Numerical Recipes).
function betacf(x, a, b) { let qab = a + b, qap = a + 1, qam = a - 1, c = 1, d = 1 - qab * x / qap; if (Math.abs(d) < 1e-300) d = 1e-300; d = 1 / d; let h = d; for (let m = 1; m <= 300; m++) { const m2 = 2 * m; let aa = m * (b - m) * x / ((qam + m2) * (a + m2)); d = 1 + aa * d; if (Math.abs(d) < 1e-300) d = 1e-300; c = 1 + aa / c; if (Math.abs(c) < 1e-300) c = 1e-300; d = 1 / d; h *= d * c; aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2)); d = 1 + aa * d; if (Math.abs(d) < 1e-300) d = 1e-300; c = 1 + aa / c; if (Math.abs(c) < 1e-300) c = 1e-300; d = 1 / d; const del = d * c; h *= del; if (Math.abs(del - 1) < 3e-14) break; } return h; }
function ibeta(x, a, b) { if (x <= 0) return 0; if (x >= 1) return 1; const bt = Math.exp(lg(a + b) - lg(a) - lg(b) + a * Math.log(x) + b * Math.log(1 - x)); return x < (a + 1) / (a + b + 2) ? bt * betacf(x, a, b) / a : 1 - bt * betacf(1 - x, b, a) / b; }
// Regularized lower incomplete gamma P(a,x).
function gammap(a, x) { if (x <= 0) return 0; if (x < a + 1) { let ap = a, sum = 1 / a, del = sum; for (let n = 0; n < 500; n++) { ap++; del *= x / ap; sum += del; if (Math.abs(del) < Math.abs(sum) * 1e-15) break; } return sum * Math.exp(-x + a * Math.log(x) - lg(a)); } let b = x + 1 - a, c = 1e300, d = 1 / b, h = d; for (let i = 1; i < 500; i++) { const an = -i * (i - a); b += 2; d = an * d + b; if (Math.abs(d) < 1e-300) d = 1e-300; c = b + an / c; if (Math.abs(c) < 1e-300) c = 1e-300; d = 1 / d; const del = d * c; h *= del; if (Math.abs(del - 1) < 1e-15) break; } return 1 - Math.exp(-x + a * Math.log(x) - lg(a)) * h; }
const D = {
  normPdf: (x, m = 0, s = 1) => Math.exp(-0.5 * ((x - m) / s) ** 2) / (s * Math.sqrt(2 * Math.PI)),
  normCdf: (x, m = 0, s = 1) => 0.5 * (1 + math.erf((x - m) / (s * Math.SQRT2))),
  tPdf: (t, v) => Math.exp(lg((v + 1) / 2) - lg(v / 2) - 0.5 * Math.log(v * Math.PI) - (v + 1) / 2 * Math.log(1 + t * t / v)),
  tCdf: (t, v) => { const p = 0.5 * ibeta(v / (v + t * t), v / 2, 0.5); return t > 0 ? 1 - p : p; },
  chiPdf: (x, k) => x <= 0 ? 0 : Math.exp((k / 2 - 1) * Math.log(x) - x / 2 - (k / 2) * Math.LN2 - lg(k / 2)),
  chiCdf: (x, k) => gammap(k / 2, x / 2),
  fCdf: (f, d1, d2) => f <= 0 ? 0 : ibeta(d1 * f / (d1 * f + d2), d1 / 2, d2 / 2),
  binPmf: (k, n, p) => k < 0 || k > n ? 0 : Math.exp(lg(n + 1) - lg(k + 1) - lg(n - k + 1) + k * Math.log(p || 1e-300) + (n - k) * Math.log(1 - p || 1e-300)),
  poisPmf: (k, l) => k < 0 ? 0 : Math.exp(k * Math.log(l) - l - lg(k + 1)),
  expPdf: (x, l) => x < 0 ? 0 : l * Math.exp(-l * x), expCdf: (x, l) => x < 0 ? 0 : 1 - Math.exp(-l * x)
};
D.tInv = (p, v) => { let lo = -1e3, hi = 1e3; for (let i = 0; i < 200; i++) { const m = (lo + hi) / 2; if (D.tCdf(m, v) < p) lo = m; else hi = m; } return (lo + hi) / 2; };
D.normInv = (p) => { let lo = -40, hi = 40; for (let i = 0; i < 200; i++) { const m = (lo + hi) / 2; if (D.normCdf(m) < p) lo = m; else hi = m; } return (lo + hi) / 2; };
// Random numbers
const rnorm = () => { let u = 0, v = 0; while (!u) u = Math.random(); while (!v) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
const sd = (a) => { const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };

// OLS with classical and HC1 robust standard errors, F test, Breusch–Pagan, VIF and Durbin–Watson.
function ols(y, X, names, robust) {
  const n = y.length, k = X[0].length;
  if (n <= k) throw new Error(`Need more rows (${n}) than coefficients (${k}).`);
  const Xm = math.matrix(X), Xt = math.transpose(Xm);
  const XtX = math.multiply(Xt, Xm);
  if (Math.abs(math.det(XtX)) < 1e-10 * Math.pow(math.norm(XtX), k)) throw new Error('The regressors are perfectly collinear (one is a linear combination of others). Remove one.');
  const XtXi = math.inv(XtX);
  const b = math.multiply(XtXi, math.multiply(Xt, y)).toArray();
  const fit = X.map((r) => r.reduce((s, x, j) => s + x * b[j], 0));
  const e = y.map((v, i) => v - fit[i]);
  const sse = e.reduce((s, x) => s + x * x, 0), ym = mean(y), sst = y.reduce((s, v) => s + (v - ym) ** 2, 0);
  const s2 = sse / (n - k);
  let V;
  if (robust) { const meat = math.multiply(Xt, math.multiply(math.diag(e.map((x) => x * x)), Xm)); V = math.multiply(n / (n - k), math.multiply(XtXi, math.multiply(meat, XtXi))).toArray(); }
  else V = math.multiply(s2, XtXi).toArray();
  const se = b.map((_, j) => Math.sqrt(V[j][j]));
  const t = b.map((v, j) => v / se[j]);
  const p = t.map((x) => 2 * (1 - D.tCdf(Math.abs(x), n - k)));
  const tc = D.tInv(0.975, n - k);
  const r2 = 1 - sse / sst, adj = 1 - (1 - r2) * (n - 1) / (n - k);
  const hasConst = X.every((r) => r[0] === 1);
  const df1 = k - (hasConst ? 1 : 0); const F = df1 > 0 ? (r2 / df1) / ((1 - r2) / (n - k)) : NaN; const Fp = df1 > 0 ? 1 - D.fCdf(F, df1, n - k) : NaN;
  const dw = e.slice(1).reduce((s, x, i) => s + (x - e[i]) ** 2, 0) / sse;
  return { n, k, b, se, t, p, ci: b.map((v, j) => [v - tc * se[j], v + tc * se[j]]), r2, adj, F, Fp, df1, sse, s: Math.sqrt(s2), fit, e, dw, names, robust, hasConst };
}
function breuschPagan(X, e) { const e2 = e.map((x) => x * x); const r = ols(e2, X, null, false); const lm = r.n * r.r2; const df = r.k - 1; return { lm, df, p: 1 - D.chiCdf(lm, df) }; }
function vif(X, names) { const k = X[0].length; const out = []; for (let j = 1; j < k; j++) { const y = X.map((r) => r[j]); const Xo = X.map((r) => r.filter((_, i) => i !== j)); if (Xo[0].length < 2) { out.push({ name: names[j], vif: 1 }); continue; } const r = ols(y, Xo, null, false); out.push({ name: names[j], vif: 1 / Math.max(1e-12, 1 - r.r2) }); } return out; }
function parseCSV(text) {
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) { const c = text[i]; if (q) { if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; } else if (c === '"') q = true; else if (c === ',' || c === ';' || c === '\t') { row.push(cur); cur = ''; } else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); cur = ''; if (row.some((x) => x !== '')) rows.push(row); row = []; } else cur += c; }
  if (cur !== '' || row.length) { row.push(cur); if (row.some((x) => x !== '')) rows.push(row); }
  const head = rows.shift().map((h, i) => h.trim() || 'col' + (i + 1));
  const cols = Object.fromEntries(head.map((h, i) => [h, rows.map((r) => { const v = String(r[i] ?? '').trim().replace(/^(-?\d+),(\d+)$/, '$1.$2'); return v === '' || isNaN(+v) ? null : +v; })]));
  return { head, rows: rows.length, cols, numeric: head.filter((h) => cols[h].filter((v) => v != null).length >= rows.length * 0.8) };
}
L.Stats = { D, ibeta, gammap, rnorm, mean, sd, ols, breuschPagan, vif, parseCSV };
})();
