// Assembles the downloadable ASHFALL PC HD edition: built client, local server, runtime dependency, launchers, README and zip.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const RELEASE = path.join(ROOT, 'release');
const OUT = path.join(RELEASE, 'ashfall-pc');
const ZIP = path.join(RELEASE, 'ashfall-pc-hd.zip');

if (!fs.existsSync(path.join(ROOT, 'dist', 'index.html'))) {
  console.error('dist/index.html is missing. Run "npm run build" first.');
  process.exit(1);
}

fs.rmSync(OUT, { recursive: true, force: true });
fs.rmSync(ZIP, { force: true });
fs.mkdirSync(OUT, { recursive: true });

function copy(from, to) {
  fs.cpSync(path.join(ROOT, from), path.join(OUT, to), { recursive: true, dereference: true });
}
copy('dist', 'dist');
copy('server', 'server');
copy('shared', 'shared');
copy('node_modules/ws', 'node_modules/ws');

const LAUNCHER = `// ASHFALL PC HD launcher: starts the local game server, then opens the game in a fullscreen window.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const portFree = (p) => new Promise((resolve) => {
  const probe = net.createServer();
  probe.once('error', () => resolve(false));
  probe.listen(p, '0.0.0.0', () => probe.close(() => resolve(true)));
});
const asked = Number(process.env.PORT || 0);
let port = asked || 3000;
if (asked) {
  if (!(await portFree(asked))) {
    console.error('Port ' + asked + ' is already in use. Close the other program or start again with another PORT.');
    process.exit(1);
  }
} else {
  while (port < 3050 && !(await portFree(port))) port++;
  if (port >= 3050) { console.error('No free port found between 3000 and 3049.'); process.exit(1); }
}
process.env.PORT = String(port);
const url = 'http://localhost:' + port + '/?touch=0';

await import(pathToFileURL(path.join(here, 'server', 'match.js')).href);
console.log('ASHFALL PC HD is running at ' + url);
console.log('Press Ctrl+C to stop the game server.');

if (!process.argv.includes('--no-open')) {
  const pf = process.env.ProgramFiles || 'C:\\\\Program Files';
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\\\Program Files (x86)';
  const local = process.env.LOCALAPPDATA || '';
  const candidates = process.platform === 'win32'
    ? [
        path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        local ? path.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe') : '',
        local ? path.join(local, 'Microsoft', 'Edge', 'Application', 'msedge.exe') : '',
      ]
    : process.platform === 'darwin'
      ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Chromium.app/Contents/MacOS/Chromium']
      : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge'];
  const browser = candidates.filter(Boolean).find((p) => { try { return fs.existsSync(p); } catch { return false; } });
  const launch = (cmd, args) => {
    try {
      const child = spawn(cmd, args, { detached: true, stdio: 'ignore' });
      child.on('error', () => { console.log('Open this address in your browser: ' + url); });
      child.unref();
    } catch {
      console.log('Open this address in your browser: ' + url);
    }
  };
  if (browser) launch(browser, ['--app=' + url, '--start-fullscreen', '--window-size=1920,1080']);
  else if (process.platform === 'win32') launch('cmd', ['/c', 'start', '', url]);
  else if (process.platform === 'darwin') launch('open', [url]);
  else launch('xdg-open', [url]);
}
`;

const BAT = `@echo off
title ASHFALL PC HD
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 18 or newer is required to run ASHFALL PC HD.
  echo Get it from https://nodejs.org and run this file again.
  pause
  exit /b 1
)
node launch-pc.mjs
echo.
pause
`;

const SH = `#!/bin/sh
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 18 or newer is required to run ASHFALL PC HD."
  echo "Get it from https://nodejs.org and run this script again."
  exit 1
fi
exec node launch-pc.mjs
`;

const README = `ASHFALL PC HD
=============

Run the game on a PC with keyboard and mouse, in a fullscreen window with HIGH graphics by default.

REQUIREMENTS
- Windows, macOS or Linux with a modern browser (Edge, Chrome, Firefox, Safari).
- Node.js 18 or newer (https://nodejs.org). The game server runs locally, no internet is needed.

START
- Windows: double-click ASHFALL-PC.bat
- macOS / Linux: run ./ashfall-pc.sh in a terminal
- Or run: node launch-pc.mjs
- Or run: node server/match.js and open http://localhost:3000/?touch=0

The launcher starts the local server on port 3000 (or the next free port if 3000 is busy) and prints the address.
It opens the game in a fullscreen Edge/Chrome app window when one is found. If no window opens, type the address into your browser.
The server includes 12 bots. Other players on your network can join at http://YOUR-PC-IP:PORT/ (use the port shown in the launcher window; allow it in your firewall if asked).
Press Ctrl+C in the launcher window (or close it) to stop the server.
To choose the port yourself: set PORT=8080 before starting.

HD GRAPHICS
- Default quality is HIGH.
- Render resolution follows the window and display scaling, up to 2x (Full HD, QHD, 4K).
- 4096 shadow map, 4x edge smoothing (MSAA) and bloom.
- Change quality in the pause menu (ESC) if the frame rate is low.
- Press the FULLSCREEN button in the menu or pause screen (or F11) for fullscreen.

CONTROLS
WASD move - Mouse look - LMB fire - RMB aim - R reload - 1/2/3 weapons
Shift sprint - Space jump - Ctrl crouch - Enter chat - Tab scores - Esc pause
`;

fs.writeFileSync(path.join(OUT, 'launch-pc.mjs'), LAUNCHER);
fs.writeFileSync(path.join(OUT, 'ASHFALL-PC.bat'), BAT.replace(/\n/g, '\r\n'));
fs.writeFileSync(path.join(OUT, 'ashfall-pc.sh'), SH);
fs.chmodSync(path.join(OUT, 'ashfall-pc.sh'), 0o755);
fs.writeFileSync(path.join(OUT, 'package.json'), JSON.stringify({
  name: 'ashfall-pc-hd', version: '1.0.0', private: true, type: 'module', scripts: { start: 'node launch-pc.mjs' },
}, null, 2) + '\n');
fs.writeFileSync(path.join(OUT, 'README.txt'), README);

const zipped = spawnSync('zip', ['-r', '-q', 'ashfall-pc-hd.zip', 'ashfall-pc'], { cwd: RELEASE, stdio: 'inherit' });
const size = (p) => (fs.statSync(p).size / (1024 * 1024)).toFixed(2) + ' MB';
console.log('PC HD package: ' + OUT);
if (zipped.status === 0) console.log('PC HD zip: ' + ZIP + ' (' + size(ZIP) + ')');
else console.warn('zip command failed; the unzipped folder is ready in ' + OUT);
