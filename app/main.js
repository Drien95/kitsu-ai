// KitsuAI, application Windows.
// - Demarre le serveur local (moteur/serveur.mjs) avec le Node integre a Electron.
// - Affiche le panneau dans une fenetre, garde une icone pres de l'horloge (le conseil en combat continue fenetre fermee).
// - Donnees (moteur du jeu, sauvegarde, cache, resultats) : %APPDATA%\KitsuAI, jamais effacees par une mise a jour.
// - Mises a jour automatiques depuis les releases GitHub (electron-updater).
const { app, BrowserWindow, Tray, Menu, shell, dialog, nativeImage, Notification, ipcMain } = require('electron');
const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const http = require('node:http');
const { autoUpdater } = require('electron-updater');
const { randomBytes } = require('node:crypto');
const SECRET = randomBytes(16).toString('hex');

const PORT = 47123;
const ROOT = app.isPackaged ? path.join(process.resourcesPath, 'moteur') : path.join(__dirname, '..', 'moteur');
const DATA = app.getPath('userData');
const ICON = path.join(__dirname, 'build', 'icon.png');
let win = null, tray = null, srv = null, quitting = false, srvLog = [], pret = false;

// Pas d'acceleration graphique (5.18) : le panneau n'a besoin que de texte, de SVG et d'un canvas. Mesure du 17/11 : le processus
// graphique du launcher prenait ~205 Mo de memoire video et ~360 Mo de RAM, au repos. KITSU_GPU=1 pour la remettre.
if (process.env.KITSU_GPU !== '1') app.disableHardwareAcceleration();
if (!app.requestSingleInstanceLock()) { app.quit(); }
app.on('second-instance', () => show());

const node = (script, args = []) => spawn(process.execPath, [path.join(ROOT, script), ...args], {
  cwd: ROOT, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', KITSU_DATA: DATA, KITSU_APP_VERSION: app.getVersion(), KITSU_APP_SECRET: SECRET }, windowsHide: true,
});
const ping = () => new Promise(res => { const r = http.get({ host: '127.0.0.1', port: PORT, path: '/ping', timeout: 800 }, x => { let b = ''; x.on('data', d => b += d); x.on('end', () => { try { res(JSON.parse(b)); } catch { res(null); } }); }); r.on('error', () => res(null)); r.on('timeout', () => { r.destroy(); res(null); }); });
const loading = html => win && win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(`<!doctype html><html><body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#0a0b10;color:#f4ede3;font-family:Segoe UI,system-ui,sans-serif"><div style="text-align:center"><div style="font:italic 900 46px Impact,'Arial Narrow Bold',sans-serif;letter-spacing:1px"><span style="color:#ff4b3e">/</span> KITSU<span style="color:#ff4b3e">AI</span></div><div style="margin-top:14px;color:#9aa0ad">${html}</div></div></body></html>`));

async function startServer() {
  if (await ping()) return true; // deja lance (ancienne fenetre ou KitsuAI.bat)
  fs.mkdirSync(DATA, { recursive: true });
  const hasEngine = fs.existsSync(path.join(DATA, 'engine', 'current.txt'));
  loading(hasEngine ? 'Verification du moteur du jeu...' : 'Premier lancement : telechargement du moteur du jeu (environ 20 Mo)...');
  // 5.65.1 : la verification du moteur ne bloque plus le demarrage (maj du jeu du 28/11 : un moteur qui garde un minuteur actif
  // laissait telecharger.mjs ouvert, l'ecran restait sur « Verification du moteur du jeu... » et la mise a jour de KitsuAI,
  // cherchee seulement apres, n'arrivait jamais). Au bout de 3 min, on arrete et on garde le moteur deja present.
  await new Promise(res => {
    const p = node('telecharger.mjs'), t0 = Date.now(), base = hasEngine ? 'Verification du moteur du jeu' : 'Premier lancement : telechargement du moteur du jeu (environ 20 Mo)';
    const ligne = d => { const l = String(d).trim().split('\n').pop(); srvLog.push(String(d)); if (l) loading(`${base}...<br><small style="color:#6b7280">${l.replace(/</g, '&lt;').slice(0, 120)}</small>`); };
    const stop = setTimeout(() => { srvLog.push('verification du moteur arretee apres 3 min\n'); try { p.kill(); } catch {} }, 180000);
    p.stdout.on('data', ligne); p.stderr.on('data', ligne); p.on('close', () => { clearTimeout(stop); res(); });
  });
  if (!fs.existsSync(path.join(DATA, 'engine', 'current.txt'))) { loading('Impossible de telecharger le moteur du jeu. Verifie ta connexion puis relance KitsuAI.'); return false; }
  loading('Demarrage du serveur local...');
  srv = node('serveur.mjs');
  srv.stdout.on('data', d => { srvLog.push(String(d)); if (srvLog.length > 200) srvLog.shift(); });
  srv.stderr.on('data', d => { srvLog.push(String(d)); if (srvLog.length > 200) srvLog.shift(); });
  srv.on('close', code => { srv = null; if (!quitting) { loading(`Le serveur s'est arrete (code ${code}).<br><br><pre style="text-align:left;max-width:80vw;white-space:pre-wrap;font-size:11px;color:#9aa0ad">${srvLog.slice(-15).join('').replace(/</g, '&lt;')}</pre>`); } });
  for (let i = 0; i < 80; i++) { if (await ping()) return true; await new Promise(r => setTimeout(r, 250)); }
  loading('Le serveur ne repond pas. Le port 47123 est peut-etre utilise par un autre programme.');
  return false;
}

// Fenetre fermee = fenetre detruite (5.18) : le panneau ne garde aucun processus d'affichage en memoire quand on ne le regarde pas
// (~100 a 150 Mo rendus). Elle est recreee au clic sur l'icone ; le serveur et le conseil en combat continuent.
function show(page = '') { const url = `http://127.0.0.1:${PORT}/${page}`; if (!win) { createWindow(); if (pret) win.loadURL(url); } else if (page) win.loadURL(url); win.show(); win.focus(); }
function createWindow() {
  win = new BrowserWindow({ width: 1360, height: 900, minWidth: 900, minHeight: 600, backgroundColor: '#0a0b10', title: 'KitsuAI', icon: ICON, autoHideMenuBar: true, show: false, webPreferences: { contextIsolation: true, sandbox: true, spellcheck: false, preload: path.join(__dirname, 'preload.js') } });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.once('ready-to-show', () => win?.show());
  win.on('closed', () => { win = null; });
  win.on('close', () => { if (!quitting) { if (Notification.isSupported() && !app.__trayHint) { app.__trayHint = 1; new Notification({ title: 'KitsuAI continue en arriere-plan', body: "Le conseil en combat reste actif. Clic droit sur l'icone pres de l'horloge pour quitter.", icon: ICON }).show(); } } });
}
function createTray() {
  tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 16, height: 16 }));
  tray.setToolTip('KitsuAI : serveur local actif');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Ouvrir le panneau', click: () => show() },
    { label: 'Ouvrir kitsu.games', click: () => shell.openExternal('https://kitsu.games/') },
    { type: 'separator' },
    { label: 'Installer le script Tampermonkey', click: () => shell.openExternal('https://github.com/Drien95/kitsu-ai/releases/latest/download/kitsu_ai.user.js') },
    { label: 'Dossier des donnees', click: () => shell.openPath(DATA) },
    { label: 'Wiki et aide', click: () => shell.openExternal('https://github.com/Drien95/kitsu-ai/wiki') },
    { label: 'Rechercher une mise a jour', click: () => { checkUpdates(true); show('#nouveautes'); } },
    { label: `Version ${app.getVersion()}`, enabled: false },
    { type: 'separator' },
    { label: 'Quitter KitsuAI', click: () => { quitting = true; app.quit(); } },
  ]));
  tray.on('double-click', () => show());
}

// ---------- mises a jour ----------
// Le panneau affiche l'etat (bouton « Mise a jour », notes de version) ; le telechargement se lance d'un clic.
autoUpdater.autoDownload = false;
autoUpdater.autoInstallOnAppQuit = true;
let MAJ = { etat: 'inconnu', version: null, pct: 0, msg: '' }, manualCheck = false;
const maj = patch => { MAJ = { ...MAJ, ...patch }; win?.webContents.send('maj', MAJ); };
autoUpdater.on('checking-for-update', () => maj({ etat: 'recherche' }));
autoUpdater.on('update-available', i => { maj({ etat: 'disponible', version: i.version, pct: 0 }); if (!win?.isVisible()) new Notification({ title: `KitsuAI ${i.version} disponible`, body: 'Ouvre le panneau pour voir les nouveautes et mettre a jour.', icon: ICON }).show(); });
// 5.65.1 : panneau pas encore ouvert (demarrage en cours ou bloque) : la mise a jour se telecharge seule et s'installe en quittant.
autoUpdater.on('update-available', i => { if (!pret) { maj({ etat: 'telechargement', pct: 0, version: i?.version }); autoUpdater.downloadUpdate().catch(() => {}); } });
autoUpdater.on('update-downloaded', i => { if (!pret) loading(`KitsuAI ${i.version} est telechargee.<br>Clic droit sur l'icone pres de l'horloge, « Quitter KitsuAI », puis relance : elle s'installe.`); });
autoUpdater.on('update-not-available', () => { maj({ etat: 'a-jour', version: null }); if (manualCheck) dialog.showMessageBox({ type: 'info', title: 'KitsuAI', message: `Tu as deja la derniere version (${app.getVersion()}).` }); manualCheck = false; });
autoUpdater.on('download-progress', p => maj({ etat: 'telechargement', pct: Math.round(p.percent || 0) }));
autoUpdater.on('update-downloaded', i => { maj({ etat: 'prete', version: i.version, pct: 100 }); if (!win?.isVisible()) new Notification({ title: 'Mise a jour prete', body: `KitsuAI ${i.version} s'installera au prochain redemarrage.`, icon: ICON }).show(); });
autoUpdater.on('error', e => {
  const m = String(e?.message || e), enCours = /latest\.yml/.test(m) && /404/.test(m), v = (m.match(/download\/v([\d.]+)\//) || [])[1];
  maj({ etat: enCours ? 'preparation' : 'erreur', version: v || MAJ.version, msg: enCours ? `La version ${v || 'suivante'} est en cours de preparation sur GitHub.` : m.split('\n')[0].slice(0, 300) });
  if (manualCheck && !win?.isVisible()) dialog.showMessageBox({ type: 'info', title: 'KitsuAI', message: enCours ? `La version ${v || 'suivante'} est en cours de preparation sur GitHub. Reessaie dans quelques minutes.` : 'Recherche de mise a jour impossible.', detail: enCours ? '' : m.split('\n')[0].slice(0, 300) });
  manualCheck = false;
});
function checkUpdates(manual = false) { if (!app.isPackaged) { maj({ etat: 'dev' }); return; } manualCheck = manual; autoUpdater.checkForUpdates().catch(() => {}); }
ipcMain.handle('app:version', () => app.getVersion());
// Reglages propres a l'application : demarrage avec Windows (lance en arriere-plan, sans ouvrir la fenetre).
ipcMain.handle('app:demarrage', (_e, on) => { if (typeof on === 'boolean') app.setLoginItemSettings({ openAtLogin: on, args: ['--cache'] }); return app.getLoginItemSettings().openAtLogin; });
// ---------- alertes : notifications Windows a partir de la file du serveur ----------
let alerteDepuis = Date.now() - 1000;
function lireAlertes() {
  const r = http.get({ host: '127.0.0.1', port: PORT, path: '/app/alertes?depuis=' + alerteDepuis, headers: { 'X-Kitsu-App': SECRET }, timeout: 3000 }, x => {
    let b = ''; x.on('data', d => b += d); x.on('end', () => { try { for (const a of JSON.parse(b)) { alerteDepuis = Math.max(alerteDepuis, a.id); if (Notification.isSupported()) { const n = new Notification({ title: a.titre, body: a.texte, icon: ICON }); n.on('click', () => show()); n.show(); } } } catch {} });
  }); r.on('error', () => {}); r.on('timeout', () => r.destroy());
}
ipcMain.handle('maj:etat', () => MAJ);
ipcMain.handle('maj:verifier', () => { checkUpdates(false); return true; });
ipcMain.handle('maj:telecharger', () => { if (MAJ.etat === 'disponible' || MAJ.etat === 'erreur') { maj({ etat: 'telechargement', pct: 0 }); autoUpdater.downloadUpdate().catch(e => maj({ etat: 'erreur', msg: String(e?.message || e).split('\n')[0] })); } return true; });
ipcMain.handle('maj:installer', () => { if (MAJ.etat === 'prete') { quitting = true; setImmediate(() => autoUpdater.quitAndInstall(false, true)); } return true; });

app.whenReady().then(async () => {
  app.setAppUserModelId('io.github.drien95.kitsuai');
  // Lance avec Windows (--cache) : aucune fenetre tant qu'on ne clique pas sur l'icone.
  const cache = process.argv.includes('--cache');
  if (!cache) createWindow(); createTray();
  // 5.65.1 : mise a jour cherchee AVANT de demarrer le serveur, pour qu'un correctif arrive meme si le demarrage bloque.
  checkUpdates(); setInterval(checkUpdates, 6 * 3600 * 1000);
  if (await startServer()) { pret = true; win?.loadURL(`http://127.0.0.1:${PORT}/`); setInterval(lireAlertes, 15000); }
});
app.on('window-all-closed', e => e.preventDefault());
app.on('before-quit', () => { quitting = true; if (srv) srv.kill(); });
