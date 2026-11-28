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
const loading = html => win && (win.__ecran = false, win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(`<!doctype html><html><body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#0a0b10;color:#f4ede3;font-family:Segoe UI,system-ui,sans-serif"><div style="text-align:center"><div style="font:italic 900 46px Impact,'Arial Narrow Bold',sans-serif;letter-spacing:1px"><span style="color:#ff4b3e">/</span> KITSU<span style="color:#ff4b3e">AI</span></div><div style="margin-top:14px;color:#9aa0ad">${html}</div></div></body></html>`)));

// 5.65.1 : ecran de demarrage en 3 etapes avec barres (maquette validee par Adrien le 28/11) : mise a jour de KitsuAI, moteur du jeu,
// serveur local. La page est chargee une fois, puis mise a jour sans rechargement (executeJavaScript).
const ETAPES = { maj: { st: 'attente', titre: 'Mise à jour KitsuAI' }, moteur: { st: 'attente', titre: 'Moteur du jeu' }, serveur: { st: 'attente', titre: 'Serveur local' } };
const PAGE_ECRAN = `<!doctype html><html><head><meta charset="utf-8"><style>
body{margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#0a0b10;color:#f4ede3;font:14px/1.5 "Segoe UI",system-ui,sans-serif}
.box{width:360px;text-align:center}.logo{font:italic 900 46px Impact,'Arial Narrow Bold',sans-serif;letter-spacing:1px}.logo span{color:#ff4b3e}
#et{margin-top:22px;text-align:left}.e{display:grid;grid-template-columns:18px 1fr auto;gap:8px;align-items:center;padding:5px 0;color:#5b6170;font-size:13px}
.e i{font-style:normal;text-align:center}.e.ok{color:#9aa0ad}.e.ok i{color:#2fd27a}.e.on{color:#f4ede3;font-weight:600}.e.on i{color:#ff7a3d}.e small{color:#9aa0ad;font-weight:400}
.bar{height:6px;background:#1d2029;border-radius:3px;overflow:hidden;margin:4px 0 2px 26px}.bar b{display:block;height:100%;background:linear-gradient(90deg,#ff4b3e,#ff7a3d);transition:width .3s}
.bar.ind b{width:30%;animation:x 1.2s ease-in-out infinite}@keyframes x{0%{margin-left:-30%}100%{margin-left:100%}}
.det{margin-left:26px;font-size:11px;color:#6b7280;min-height:16px}</style></head><body><div class="box"><div class="logo"><span>/</span> KITSU<span>AI</span></div><div id="et"></div></div>
<script>const h=s=>String(s==null?'':s).replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'})[c]);
window.maj=E=>{document.getElementById('et').innerHTML=Object.values(E).map(x=>'<div class="e '+(x.st==='ok'?'ok':x.st==='on'?'on':'')+'"><i>'+(x.st==='ok'?'✓':x.st==='on'?'●':'○')+'</i><span>'+h(x.titre)+'</span><small>'+h(x.info)+'</small></div>'+(x.st==='on'?'<div class="bar'+(x.pct==null?' ind':'')+'"><b style="width:'+(x.pct==null?30:Math.max(2,x.pct))+'%"></b></div><div class="det">'+h(x.det)+'</div>':'')).join('')};</script></body></html>`;
function ecran(cle, patch) {
  if (cle) ETAPES[cle] = { ...ETAPES[cle], ...patch };
  if (!win) return;
  if (!win.__ecran) { win.__ecran = true; win.webContents.once('did-finish-load', () => ecran()); win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(PAGE_ECRAN)); return; }
  win.webContents.executeJavaScript(`window.maj&&window.maj(${JSON.stringify(ETAPES)})`).catch(() => {});
}
// Mise a jour de KitsuAI avant tout : si elle existe, elle se telecharge (barre en %), puis KitsuAI s'installe et se rouvre tout seul.
// Pas de reponse en 10 s (pas de reseau) : on continue, la recherche reste active en fond.
function majAuDemarrage() {
  if (!app.isPackaged) { ecran('maj', { st: 'ok', titre: 'KitsuAI (version de dev)', info: app.getVersion() }); return Promise.resolve(); }
  ecran('maj', { st: 'on', titre: 'Recherche de mise à jour', info: '', pct: null, det: '' });
  return new Promise(res => {
    let fini = false; const suite = patch => { if (fini) return; fini = true; ecran('maj', patch); res(); };
    const t = setTimeout(() => suite({ st: 'ok', titre: 'KitsuAI', info: app.getVersion(), det: '' }), 10000);
    autoUpdater.once('update-not-available', () => { clearTimeout(t); suite({ st: 'ok', titre: 'KitsuAI à jour', info: app.getVersion() }); });
    autoUpdater.once('error', () => { clearTimeout(t); suite({ st: 'ok', titre: 'KitsuAI', info: app.getVersion() + ' (mise à jour non vérifiée)' }); });
    autoUpdater.once('update-available', i => { clearTimeout(t); if (fini) return;
      ecran('maj', { st: 'on', titre: `Mise à jour KitsuAI ${i.version}`, info: '0 %', pct: 0, det: '' });
      const prog = p => ecran('maj', { info: Math.round(p.percent || 0) + ' %', pct: Math.round(p.percent || 0), det: p.total ? `${(p.transferred / 1048576).toFixed(0)} Mo sur ${(p.total / 1048576).toFixed(0)} Mo` : '' });
      autoUpdater.on('download-progress', prog);
      autoUpdater.once('update-downloaded', () => { autoUpdater.removeListener('download-progress', prog); fini = true;
        let n = 3; const tic = () => { ecran('maj', { titre: `Installation de la ${i.version}`, info: `redémarrage dans ${n} s`, pct: 100, det: 'Rien à faire : KitsuAI se rouvre tout seul.' }); if (n-- <= 0) { quitting = true; autoUpdater.quitAndInstall(true, true); } else setTimeout(tic, 1000); }; tic(); });
      maj({ etat: 'telechargement', pct: 0, version: i.version });
      autoUpdater.downloadUpdate().catch(() => suite({ st: 'ok', titre: 'KitsuAI', info: app.getVersion() + ' (mise à jour impossible)' }));
    });
    checkUpdates();
  });
}

async function startServer() {
  if (await ping()) return true; // deja lance (ancienne fenetre ou KitsuAI.bat)
  fs.mkdirSync(DATA, { recursive: true });
  const hasEngine = fs.existsSync(path.join(DATA, 'engine', 'current.txt'));
  ecran('moteur', { st: 'on', titre: hasEngine ? 'Moteur du jeu : vérification' : 'Moteur du jeu : premier téléchargement', info: '', pct: null, det: '' });
  // 5.65.1 : la verification du moteur ne bloque plus le demarrage (maj du jeu du 28/11 : un moteur qui garde un minuteur actif
  // laissait telecharger.mjs ouvert). Au bout de 3 min, on arrete et on garde le moteur deja present. telecharger.mjs ecrit
  // « @@f recus total fichier » pendant un telechargement et « @@ok version » a la fin.
  let arrete = false;
  await new Promise(res => {
    const p = node('telecharger.mjs');
    const ligne = d => { srvLog.push(String(d)); for (const l of String(d).split('\n')) {
      const f = l.match(/^@@f (\d+) (\d+) (.*)$/), o = l.match(/^@@ok (\S+)(?: (\S+))?/);
      if (f) ecran('moteur', { titre: 'Moteur du jeu : téléchargement', info: `${f[1]} / ${f[2]} fichiers`, pct: Math.round(100 * +f[1] / Math.max(1, +f[2])), det: f[3] + ' · arrêt au bout de 3 min, ton moteur actuel est gardé' });
      else if (o) ecran('moteur', { st: 'ok', titre: o[2] === 'nouveau' ? 'Nouveau moteur du jeu' : 'Moteur du jeu à jour', info: o[1] });
      else if (l.trim() && ETAPES.moteur.st === 'on' && ETAPES.moteur.pct == null) ecran('moteur', { det: l.trim().slice(0, 90) }); } };
    const stop = setTimeout(() => { arrete = true; srvLog.push('verification du moteur arretee apres 3 min\n'); try { p.kill(); } catch {} }, 180000);
    p.stdout.on('data', ligne); p.stderr.on('data', ligne); p.on('close', () => { clearTimeout(stop); res(); });
  });
  if (!fs.existsSync(path.join(DATA, 'engine', 'current.txt'))) { loading('Impossible de telecharger le moteur du jeu. Verifie ta connexion puis relance KitsuAI.'); return false; }
  if (ETAPES.moteur.st !== 'ok') { let v = ''; try { v = fs.readFileSync(path.join(DATA, 'engine', 'current.txt'), 'utf8').trim(); } catch {} ecran('moteur', { st: 'ok', titre: arrete ? 'Moteur du jeu actuel gardé' : 'Moteur du jeu', info: v }); }
  ecran('serveur', { st: 'on', info: 'démarrage', pct: null, det: '' });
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
function show(page = '') { const url = `http://127.0.0.1:${PORT}/${page}`; if (!win) { createWindow(); if (pret) win.loadURL(url); else ecran(); } else if (page) win.loadURL(url); win.show(); win.focus(); }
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
  if (!(await ping())) await majAuDemarrage(); else checkUpdates();
  setInterval(checkUpdates, 6 * 3600 * 1000);
  if (await startServer()) { pret = true; if (win) win.__ecran = false; win?.loadURL(`http://127.0.0.1:${PORT}/`); setInterval(lireAlertes, 15000); }
});
app.on('window-all-closed', e => e.preventDefault());
app.on('before-quit', () => { quitting = true; if (srv) srv.kill(); });
