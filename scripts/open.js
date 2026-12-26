// What the desktop icon does: makes sure the server runs, then opens ALAQSYBA in its own window.
const { spawn, execFileSync } = require('child_process'); const fs = require('fs'); const path = require('path');
const setting = (k) => { try { return fs.readFileSync(path.join(__dirname, '..', '.env'), 'utf8').match(new RegExp(`^\\s*${k}\\s*=\\s*(\\d+)`, 'm'))?.[1]; } catch { return null; } };
const url = `http://127.0.0.1:${process.env.PORT || setting('PORT') || 3000}/`; const tasks = process.env.LUMEN_TASK ? [process.env.LUMEN_TASK] : ['ALAQSYBA', 'Lumen']; // the second is the name before the rename
const alive = () => fetch(url + 'api/me', { signal: AbortSignal.timeout(1500) }).then((r) => r.ok, () => false);
const quiet = (cmd, args) => { try { return execFileSync(cmd, args, { windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return ''; } };
(async () => {
  if (!await alive()) {
    tasks.forEach((t) => quiet('schtasks', ['/run', '/tn', t]));
    for (let i = 0; i < 40 && !await alive(); i++) {
      if (i === 8) spawn(process.execPath, [path.join(__dirname, 'background.js')], { detached: true, windowsHide: true, stdio: 'ignore' }).unref(); // no scheduled task on this computer
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  if (process.argv.includes('--check')) { console.log(await alive() ? 'running' : 'not running'); return; }
  // The default browser if it can show a site as an app window, so the saved login is the usual one.
  const choice = quiet('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https\\UserChoice', '/v', 'ProgId']);
  const dirs = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA].filter(Boolean);
  const find = (p) => dirs.map((d) => path.join(d, p)).find((f) => fs.existsSync(f));
  const chrome = find('Google\\Chrome\\Application\\chrome.exe'), edge = find('Microsoft\\Edge\\Application\\msedge.exe');
  const browser = /Chrome/i.test(choice) && chrome ? chrome : /MSEdge/i.test(choice) && edge ? edge : null;
  const app = browser ? spawn(browser, ['--app=' + url], { detached: true, stdio: 'ignore' }) : spawn('explorer.exe', [url], { detached: true, stdio: 'ignore' });
  app.on('error', () => {}); app.unref();
})();
