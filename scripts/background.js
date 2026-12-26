// Keeps the ALAQSYBA server running without a window. Started by Windows at sign-in (see install-windows.ps1).
// Restarts the server if it stops, and writes what the terminal would show to data/lumen.log.
const { spawn } = require('child_process'); const fs = require('fs'); const path = require('path');
const root = path.join(__dirname, '..'); const data = path.resolve(root, process.env.LUMEN_DATA || 'data'); fs.mkdirSync(data, { recursive: true });
const logFile = path.join(data, 'lumen.log');
let fails = 0;
function run() {
  try { if (fs.statSync(logFile).size > 1e6) fs.renameSync(logFile, logFile + '.old'); } catch {}
  const log = fs.openSync(logFile, 'a'); fs.writeSync(log, `\n${new Date().toISOString()} starting\n`); const t = Date.now();
  const child = spawn(process.execPath, [path.join(root, 'server', 'index.js')], { cwd: root, windowsHide: true, stdio: ['ignore', log, log] });
  child.on('error', () => {});
  child.on('close', (code) => {
    fs.closeSync(log); fails = Date.now() - t > 60e3 ? 0 : fails + 1;
    // Code 10: ALAQSYBA already runs from a terminal. Look again later and take over when that one is closed.
    setTimeout(run, code === 10 ? 30e3 : Math.min(60e3, 2000 * 2 ** fails));
  });
}
run();
