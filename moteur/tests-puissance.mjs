// Tests sans le moteur du jeu (lances par la verification GitHub) : limite de puissance et Eveil (lib/puissance.mjs, 5.62), plan d'invocation (5.70).
// Faux moteur qui suit la regle lue dans le jeu le 28/11/2026 : SSR 5, UR 8, LR 12, MR 16, X : SSR 7, UR 11, LR 15 ;
// +4 par LR des la 3e, +12 par MR en plus ; plafond 28, puis +8, +8, +4, +4, +4, puis +2, max 64.
import { limitePuissance, eveilDe, transcendancesDe, classeRarete, raretesChoisies, RARETES_V2 } from './lib/puissance.mjs';
let ok = 0, ko = 0; const t = (nom, c, info = '') => { if (c) { ok++; console.log('  OK   ' + nom); } else { ko++; console.log('  ECHEC ' + nom + (info ? ' : ' + info : '')); } };
const CH = {}; let id = 1; const ajoute = (r, o = {}, n = 6) => Array.from({ length: n }, () => { CH[id] = { id, r, ...o }; return id++; });
const SSR = ajoute('E'), UR = ajoute('L'), LR = ajoute('M'), MR = ajoute('M', { appearanceRarity: 'MR' }), LRX = ajoute('M', { appearanceRarity: 'LR-X' }), URX = ajoute('L', { awakenX: true }), SSRX = ajoute('E', { awakenX: true });
const base = { E: 5, L: 8, M: 12 }, X = { E: 7, L: 11, M: 15 };
const cardPower = i => { const c = CH[i]; return !c ? 0 : c.appearanceRarity === 'MR' ? 16 : c.appearanceRarity === 'LR-X' || c.awakenX ? X[c.r] : base[c.r]; };
let appels = 0;
const teamPowerSum = ids => { appels++; const u = [...new Set(ids)], lr = u.filter(i => CH[i].r === 'M' && CH[i].appearanceRarity !== 'MR').length, mr = u.filter(i => CH[i].appearanceRarity === 'MR').length; return u.reduce((a, i) => a + cardPower(i), 0) + 4 * Math.max(0, lr - 2) + 12 * Math.max(0, mr - 1); };
const gains = [8, 8, 4, 4, 4], cap = n => { let c = 28; for (let k = 1; k <= n; k++) c += gains[k - 1] ?? 2; return Math.min(64, c); };
const G = { CHAR_BY_ID: CH, cardPower, teamPowerSum, powerCap: S => cap(transcendancesDe(S)), POWER_LIMIT: { on: true } };

const L0 = limitePuissance(G, {}, { sansLimite: false, transcendance: null });
t('plafond 28 sans Transcendance', L0.actif && L0.plafond === 28 && L0.rb === 0);
t('plafonds 36, 44, 48, 52, 56, 58, 64 max', [1, 2, 3, 4, 5, 6, 30].map(n => limitePuissance(G, { rb: { n } }, { sansLimite: false, transcendance: null }).plafond).join() === '36,44,48,52,56,58,64');
t('palier choisi (--transcendance) remplace la sauvegarde', limitePuissance(G, { rb: { n: 0 } }, { sansLimite: false, transcendance: 3 }).plafond === 48);
t('LR + UR + UR = 28 accepte', L0.cout([LR[0], UR[0], UR[1]]) === 28 && L0.ok([LR[0], UR[0], UR[1]]));
t('LR + LR + SSR = 29 refuse', L0.cout([LR[0], LR[1], SSR[0]]) === 29 && !L0.ok([LR[0], LR[1], SSR[0]]));
t('3 LR = 40 (+4 des la 3e LR)', L0.cout(LR.slice(0, 3)) === 40);
t('2 MR = 44 (+12 par MR en plus)', L0.cout([MR[0], MR[1]]) === 44);
t('LR-X compte comme LR (3e LR : +4)', L0.cout([LR[0], LR[1], LRX[0]]) === 12 + 12 + 15 + 4);
// Raccourci par classes : meme resultat que le calcul direct sur toutes les combinaisons, en peu d'appels au jeu.
const P = Object.keys(CH).map(Number); let ecarts = 0, n = 0; appels = 0;
for (let a = 0; a < P.length; a++) for (let b = a + 1; b < P.length; b++) for (let c = b + 1; c < P.length; c++) { n++; const tr = [P[a], P[b], P[c]]; const v = L0.cout(tr); const d = (() => { const k = appels; const r = teamPowerSum(tr); appels = k; return r; })(); if (v !== d) ecarts++; }
t(`meme cout que le jeu sur les ${n} trios`, ecarts === 0, `${ecarts} ecarts`);
t('raccourci : peu d appels au calcul du jeu', appels < 100, `${appels} appels`);
{ const okP = L0.okPositions(P); let e2 = 0; for (let a = 0; a < P.length; a++) for (let b = a + 1; b < P.length; b++) for (let c = b + 1; c < P.length; c++) if (okP(a, b, c) !== (teamPowerSum([P[a], P[b], P[c]]) <= 28)) e2++;
  t('verdict par positions (grosses enumerations) = verdict du jeu', e2 === 0, `${e2} ecarts`);}
t('moteur sans limite (avant la V2) : tout accepte', !limitePuissance({ CHAR_BY_ID: CH }, {}).actif && limitePuissance({ CHAR_BY_ID: CH }, {}).ok(LR.slice(0, 3)));
t('POWER_LIMIT.on = false : tout accepte', !limitePuissance({ ...G, POWER_LIMIT: { on: false } }, {}, { sansLimite: false, transcendance: null }).actif);
t('--sans-limite : tout accepte', !limitePuissance(G, {}, { sansLimite: true }).actif);
const E = eveilDe({ eveil: { aw: 2, cartes: [LR[0]] } }), E0 = eveilDe({});
t('Eveil : aw et awakened sur une carte eveillee, niveau 100', JSON.stringify(E.champs(LR[0])) === '{"aw":2,"awakened":true}' && E.niveauMax(LR[0]) === 100 && E.niveauMax(LR[1]) === 99);
t('Eveil : rien sans Eveil (cles de journal inchangees)', JSON.stringify(E0.champs(LR[0])) === '{}' && E0.cle(LR[0]) === '' && E0.niveauMax(LR[0]) === 99);
{ const Gw = { ...G, withAwOf: (S, t) => t.map(x => ({ ...x, aw: Math.min(5, S.rb?.n || 0) })) }, S = { rb: { n: 0 }, owned: { [LR[0]]: 1 }, eveil: { aw: 0, cartes: [] } };
  t('palier choisi : Eveil du compte du palier (5.64)', eveilDe(S, Gw, { force: true, rb: 2 }).aw === 2 && eveilDe(S, Gw, { force: false, rb: 0 }).aw === 0 && eveilDe(S, null, { force: true, rb: 2 }).aw === 0); }
{ const c = L0.compter(P); let k = 0; for (let a = 0; a < P.length; a++) for (let b = a + 1; b < P.length; b++) for (let d = b + 1; d < P.length; d++) if (teamPowerSum([P[a], P[b], P[d]]) <= 28) k++;
  t('compteur : trios acceptes et total exacts sans enumeration', c.total === n && c.ok === k, `${c.ok}/${c.total} attendu ${k}/${n}`); }
// 5.63 : guide d'un palier (sans simulation) : compositions, trios autorises, resultats du bon palier seulement.
{ const { guidePalier } = await import('./lib/guide.mjs');
  const S = { owned: Object.fromEntries(P.map(i => [i, 1])), rb: { n: 0 }, kiSpent: 4000 };
  const fic = { 'cauchemar3.json': { puissance: { transcendances: 0, triosTotal: 7140 }, trios: 10, etages: { resume: [{ difficulte: 'normal', combats: 10, troisEtoilesSur: 4 }], plan: [], trios: [] } },
    'cauchemar3-p1.json': { puissance: { transcendances: 1, triosTotal: 7140 }, trios: 20, etages: { resume: [{ difficulte: 'normal', combats: 10, troisEtoilesSur: 7 }], plan: [], trios: [] } },
    'tour.json': { trios: [{ ids: [1, 2, 3], etageMoyen: 50 }] } };
  const g0 = guidePalier({ G, S, n: 0, R: f => fic[f] || null }), g1 = guidePalier({ G, S, n: 1, R: f => fic[f] || null });
  t('guide : plafond et compositions du palier', g0.plafond === 28 && g0.compositions.filter(c => c.ok).length === 29 && g0.compositions.length === 84, `${g0.compositions.filter(c => c.ok).length}/${g0.compositions.length}`);
  t('guide : trios autorises = compteur', g0.trios.autorises === L0.compter(P).ok && g0.trios.total === n);
  t('guide : Tour d avant la V2 ignoree, Campagne du palier lue', g0.tour === null && g0.campagne?.difficultes[0].surs === 4 && g0.manque.includes('tour'));
  t('guide : palier suivant compare (+3 combats surs)', g0.suivant?.palier === 1 && g0.suivant.campagne?.plus === 3 && g1.campagne?.difficultes[0].surs === 7);
  t('guide : remboursement 25 % des Ki depenses', g0.transcendance.gemmesRendues === 1000);
  // 5.65 : rush niveau 100 (acctNeed) et boost (Eveil : 7 etoiles, niveau 99).
  { const S2 = { ...S, acct: { lv: 99, xp: 0 }, tower: { best: 60 }, stars: { [P[0]]: 7 }, lv: { [P[0]]: { l: 99 } } }, fic2 = { ...fic, 'cauchemar3-p1.json': { ...fic['cauchemar3-p1.json'], etages: { ...fic['cauchemar3-p1.json'].etages, plan: [{ trio: 0, combats: 3 }], trios: [[P[0], P[1], P[2]]] } } };
    const r = guidePalier({ G, S: S2, n: 1, R: f => fic2[f] || null });
    t('guide : rush 100 (XP du dernier niveau, Tour meilleure par energie, total apres Transcendance)', r.rush.restant === 2000 && r.rush.sources[0].source.startsWith('Montée de Tour') && r.rush.sources[0].parEnergie === 126 && r.rush.apresTranscendance === 261381, JSON.stringify(r.rush.sources[0]));
    t('guide : boost (carte 7 etoiles niveau 99 prete, essences de la classe)', r.boost.cartes[0]?.id === P[0] && r.boost.cartes[0].pret && Number.isFinite(r.boost.cartes[0].essences) && r.boost.debloque); }
  // 5.66 : doublons au marche pour 7 etoiles (moins chers d'abord, echanges ignores).
  { const { doublonsMarche } = await import('./lib/guide.mjs');
    const S3 = { market: { lots: [{ card: 5, mode: 'fixed', price: 900 }, { card: 5, mode: 'auction', price: 400 }, { card: 5, mode: 'exchange' }, { card: 6, mode: 'fixed', price: 10 }, { card: 5, mode: 'fixed', price: 700 }] } };
    const d = doublonsMarche(S3, 5, 5);
    t('marche : doublons pour 7 etoiles (2 copies les moins cheres, 1 100 Ki)', d.besoin === 2 && d.achetables === 2 && d.cout === 1100 && d.complet && d.enVente === 3, JSON.stringify(d));
    t('marche : carte deja a 7 etoiles, rien a acheter', doublonsMarche(S3, 5, 7).besoin === 0 && doublonsMarche(S3, 5, 7).cout === null); }
}
// 5.63 : base commune, cartes eveillees (6e champ de la carte d'un lot).
{ const { verifierLot, cleCarteDe, eveilDeCarte, avecEveil } = await import('./lib/partage-format.mjs');
  const lot = c => ({ f: 1, sigG: 'abc', wKey: 'def', moteur: 'Cd_T-y95', paq: 16, t: [c], p: [[0, 0, 'k1']], l: [[0, 0, 1, 16, 9]] });
  const c5 = [[1, 99, 0, [], 's1'], [2, 99, 0, [], 's2'], [3, 99, 0, [], 's3']], c6 = [[1, 100, 0, [], 's1', 'a2e'], [2, 99, 0, [], 's2', 'a2'], [3, 99, 0, [], 's3']];
  t('lot sans Eveil toujours accepte', verifierLot(lot(c5)) === null);
  t('lot avec cartes eveillees (niveau 100) accepte', verifierLot(lot(c6)) === null, verifierLot(lot(c6)));
  t('Eveil mal forme refuse', verifierLot(lot([[1, 99, 0, [], 's1', 'x'], ...c5.slice(1)])) === 'eveil' && verifierLot(lot([[1, 100, 0, [], 's1'], ...c5.slice(1)])) === 'carte');
  const E2 = eveilDe({ eveil: { aw: 2, cartes: [1] } });
  t('cle de carte du lot = cle du calcul (Eveil compris)', cleCarteDe([1, 100, 0, [], 's1', E2.cle(1)]) === '1:100:0::s1:a2e' && cleCarteDe(c5[0]) === '1:99:0::s1');
  t('Eveil du lot rendu a l equipe', JSON.stringify(eveilDeCarte('a2e')) === '{"aw":2,"awakened":true}' && JSON.stringify(eveilDeCarte(undefined)) === '{}' && avecEveil(c6) && !avecEveil(c5));
}
// 5.64 : raretes du choix des calculs (7 classes de cout).
t('classes MR, LR-X, LR, UR-X, UR, SSR-X, SSR', [{ r: 'M', appearanceRarity: 'MR' }, { r: 'M', appearanceRarity: 'LR-X' }, { r: 'M' }, { r: 'L', awakenX: 1 }, { r: 'L' }, { r: 'E', awakenX: 1 }, { r: 'E' }, { r: 'R' }].map(classeRarete).join() === 'MR,LR-X,LR,UR-X,UR,SSR-X,SSR,');
t('--raretes : noms V2, ancien LR,UR,SSR et vide', raretesChoisies('SSR,MR').join() === 'MR,SSR' && raretesChoisies('LR').join() === 'MR,LR-X,LR' && raretesChoisies('').length === RARETES_V2.length && raretesChoisies('UR,SSR').join() === 'UR-X,UR,SSR-X,SSR');
// 5.68 : albums 2.0 et mini-collections (lib/albums.mjs) avec un faux moteur qui suit les regles lues le 28/11.
{
  const { albums } = await import('./lib/albums.mjs');
  const mk = (sid, r, n, d) => Array.from({ length: n }, (_, i) => ({ id: d + i, s: sid, r }));
  const A1 = [...mk(1, 'C', 10, 1000), ...mk(1, 'E', 10, 1100), ...mk(1, 'M', 4, 1200)], A2 = [...mk(2, 'C', 4, 2000), ...mk(2, 'L', 6, 2100)];
  const G = { SERIES: [{ id: 1, name: 'Monde' }, { id: 2, name: 'SansMonde' }], ALL_WORLDS: [{ name: 'Monde' }], COLLECTION_STEPS: [25, 50, 75, 100],
    collectionAlbum: sid => [...A1, ...A2].filter(c => c.s === sid),
    collectionProgress: (S, ids) => { const o = ids.filter(i => S.owned[i] > 0).length; return { owned: o, total: ids.length, percent: Math.floor(o * 100 / ids.length), missing: ids.filter(i => !(S.owned[i] > 0)) }; },
    albumGemReward: (n, st) => Math.floor(({ 25: 10, 50: 20, 75: 30, 100: 50 })[st] * (n < 20 ? .5 : 1)), albumClaimKey: (s, st) => `album:${s}:${st}`, miniClaimKey: i => `mini:${i}`,
    MINI_COLLECTIONS: [{ id: '1:a', sid: 1, name: 'a', ids: [1100, 1101] }, { id: '2:b', sid: 2, name: 'b', ids: [2000, 2100] }], cardBannerInfo: () => null };
  const owned = {}; for (const c of [...A1.slice(0, 17), ...A2.slice(4, 9)]) owned[c.id] = 1; // album 1 : 17/24 = 70 %, album 2 : 5/10 = 50 %
  const R = albums(G, { owned, market: { lots: [{ card: 1200, price: 1500, mode: 'fixed' }, { card: 1200, price: 1700, mode: 'auction' }] } });
  const a1 = R.albums[0], a2 = R.albums[1];
  t('albums : pourcentage et paliers atteints', a1.pc === 70 && a1.paliers.filter(p => p.atteint).length === 2 && a2.pc === 50);
  t('albums : gemmes du palier (album de 24 cartes : plein ; de 10 : moitie)', a1.paliers[2].gemmes === 30 && a2.paliers[0].gemmes === 5 && a2.paliers[3].gemmes === 25);
  t('albums : cartes manquantes pour le prochain palier', a1.paliers[2].manque === 1 && a2.paliers[2].manque === 3);
  t('albums : N d un anime sans monde introuvables, plafond', a2.bloquees === 4 && a2.plafond === 60 && a2.manquantes.filter(m => m.bloquee).length === 4 && !a1.manquantes.some(m => m.bloquee));
  t('albums : prix le plus bas du marche, ticket LR, Aventure (N/R/SR du monde)', a1.manquantes.find(m => m.id === 1200).marche === 1500 && a1.manquantes.find(m => m.id === 1200).ticket && !a1.manquantes.find(m => m.id === 1200).aventure);
  t('albums : sans reclamations exportees, tous les paliers atteints sont a reclamer', !R.reclamationsConnues && R.totaux.aReclamer === 4 && R.totaux.gemmes === 10 + 20 + 5 + 10 && R.totaux.invocations === 6);
  const R2 = albums(G, { owned, collection: { claims: ['album:1:25', 'mini:1:a'], wishlist: [1200] }, albumsV1: ['1'] });
  t('albums : reclamations exportees deduites, envie marquee', R2.reclamationsConnues && R2.totaux.aReclamer === 3 && R2.totaux.gemmes === 35 && R2.albums[0].manquantes.find(m => m.id === 1200).envie);
  t('albums : -10 gemmes au 100 % si l ancien album est deja recompense', R2.albums[0].paliers[3].gemmes === 40 && R.albums[0].paliers[3].gemmes === 50);
  t('albums : carte qui fait passer un palier seule (album 1 a 75 %)', R.parCarte[1200]?.[0]?.palier === 75 && R.parCarte[1200][0].gemmes === 30 && !R.parCarte[2000]);
  t('mini-collections : finie, bloquee par une N sans monde', R.minis[0].pc === 100 && R.minis[1].bloquee && R2.minis[0].reclame === true);
  t('albums : moteur d avant la V2', albums({}, { owned }).indisponible === true);
}
// 5.68.1 : collectif mixte V2 (+5 si 2 raretes ou plus parmi les cartes du lien dans le trio), compte dans le crible.
{ const { profilsLiens, pctLien } = await import('./lib/liens.mjs');
  const LI = [{ series: 's', name: 'a', stat: 'atk', pct: 15, ids: [1, 2], i: 0 }, { series: 's', name: 'b', stat: 'def', pct: 15, ids: [1, 3], i: 1 }];
  const Gf = { LINK_CAP: 1, activeLinks: () => LI, linkOrder: (a, b) => b.pct - a.pct || a.i - b.i, linkKey: l => l.series + '|' + l.name, linkPct: (l, t) => l.ids.includes(2) ? l.pct + 5 : l.pct };
  const P = profilsLiens(Gf, [1, 2, 3], 1);
  t('collectifs : % mixte du jeu (linkPct) dans le crible, % brut garde', P.liens[0].pct === 20 && P.liens[0].pctBrut === 15 && P.liens[1].pct === 15 && P.gardes.length === 2, JSON.stringify(P.liens.map(l => l.pct)));
  t('collectifs : moteur sans linkPct, % brut', pctLien({}, LI[0], [1, 2]) === 15); }
// 5.69 : cartes a garder a la Transcendance (lib/garder.mjs) : trios entiers, 5 places + 1 UR ou SSR, cartes d'office en plus.
{ const { cartesAGarder, tient, estOffice, peutLRX } = await import('./lib/garder.mjs');
  const cl = { 7: 'UR' }, classeDe = i => cl[i] || 'LR';
  t('garder : 5 cartes tiennent, 6 seulement avec une UR ou SSR', tient([1, 2, 3, 4, 5], classeDe) && !tient([1, 2, 3, 4, 5, 6], classeDe) && tient([1, 2, 3, 4, 5, 7], classeDe));
  const T = [[1, 2, 3], [1, 2, 4], [5, 6, 7], [8, 9, 10], [1, 11, 12]], ligne = (d, b, p, autres = []) => ['c', d, b, p, -1, 0, -1, 0, null, autres];
  const c3 = { etages: { seuil: 60, trios: T, resume: [{ difficulte: 'N' }], combats: [ligne('N', 0, 95), ligne('N', 1, 90), ligne('N', 2, 80), ligne('N', 0, 70, [[1, 65]]), ligne('N', 3, 50), ligne('N', 4, 99)] } };
  const r = cartesAGarder({ c3, owned: Array.from({ length: 12 }, (_, i) => i + 1), office: i => i === 1, classeDe });
  const ids = r.cartes.map(c => c.id).sort((a, b) => a - b).join();
  t('garder : glouton par trio, 4 combats surs sur 5 possibles', ids === '2,3,4,11,12' && r.campagne.gardes === 4 && r.campagne.avecTout === 5 && r.campagne.combats === 6, ids + ' ' + JSON.stringify(r.campagne));
  t('garder : carte d\'office comptee sans prendre de place', r.office.length === 1 && r.office[0].id === 1 && !r.cartes.some(c => c.id === 1) && r.libres === 1);
  t('garder : apport de chaque carte (2 retire perd 3 combats)', r.cartes.find(c => c.id === 2).combats === 3 && r.cartes[0].id === 2);
  t('garder : calcul Campagne absent', !!cartesAGarder({ c3: {}, owned: [], office: () => false, classeDe }).err);
  t('garder : office d\'apres rebirthKeeps du jeu, sinon editions et LR-X', estOffice({ rebirthKeeps: () => true }, {}, { id: 1 }) && estOffice({}, {}, { id: 2, edition: 1 }) && estOffice({}, { lrx: [3] }, { id: 3 }) && !estOffice({}, {}, { id: 4, r: 'M' }));
  t('garder : seule une LR simple peut devenir LR-X', peutLRX({ r: 'M' }) && !peutLRX({ r: 'M', edition: 1 }) && !peutLRX({ r: 'M', appearanceRarity: 'MR' }) && !peutLRX({ r: 'L' })); }
// 5.70 : plan d'invocation (lib/plan.mjs planInvocation) : banniere conseillee, ordre de paiement, verdict gemmes.
{ const { planInvocation } = await import('./lib/plan.mjs');
  const lr = (id, gain) => ({ id, carte: 'c' + id, rarete: 'LR', gain, chanceX10: 0.6 });
  const inv = { date: '2026-11-29', palier: 1, plafond: 36, combats: 120, reference: { equipe: 'x', s3: 37.5 }, ticketLR: { lr: 110, moyenne: 0.4, utiles: [{ id: 9, carte: 'T', gain: 13.9 }] },
    bannieres: [{ serie: 'Naruto', index: 3, souvenir: true, garantie: 0, parX10: 0.11, meilleure: { id: 1, carte: 'Kyubi', rarete: 'UR', gain: 8.6 } }, { serie: 'Kingdom', index: 7, souvenir: true, garantie: 1.1, parX10: 0.05, meilleure: lr(2, 3.3) }] };
  const jeu = { invoc: { tickets: 31, cap: 10, multis: 1, ki: 7099, ticketsLR: 1, pity: {}, ouvertes: [{ serie: 'Naruto', souvenir: true }, { serie: 'Kingdom', souvenir: true }] } };
  const P = planInvocation({ S: { rb: { n: 1 } }, conseils: { invocation: inv }, jeu });
  t('invocation : banniere la mieux mesuree, pas la premiere de la liste', P.choix?.serie === 'Naruto' && P.choix.souvenir && P.choix.utile);
  t('invocation : offerte puis tickets x10 (31 -> 3 fois)', P.etapes.map(e => e.quoi).join() === 'offerte,tickets' && P.etapes[1].fois === 3);
  t('invocation : gemmes gardees si la LR garantie ne bat pas le bruit', P.gemmes.verdict === 'garder');
  const inv2 = { ...inv, bannieres: [{ ...inv.bannieres[1], garantie: 6 }] };
  const P2 = planInvocation({ S: { rb: { n: 1 } }, conseils: { invocation: inv2 }, jeu: { invoc: { ...jeu.invoc, multis: 0, tickets: 4, pity: { Kingdom: 10 } } } });
  t('invocation : gemmes jusqu a la pity si la LR garantie vaut le coup', P2.gemmes.verdict === 'tirer' && P2.gemmes.fois === 40 && P2.gemmes.prix === 2000);
  const P3 = planInvocation({ S: { rb: { n: 1 } }, conseils: { invocation: inv2 }, jeu: { invoc: { ...jeu.invoc, multis: 0, tickets: 4, ki: 500 } } });
  t('invocation : pas assez de gemmes pour la pity = garder', P3.gemmes.verdict === 'garder');
  t('invocation : banniere fermee ignoree, mesure d un autre palier signalee', planInvocation({ S: { rb: { n: 2 } }, conseils: { invocation: inv }, jeu: { invoc: { ...jeu.invoc, ouvertes: [{ serie: 'Kingdom', souvenir: true }] } } }).choix.serie === 'Kingdom' && planInvocation({ S: { rb: { n: 2 } }, conseils: { invocation: inv }, jeu }).aRefaire);
  t('invocation : sans mesure', planInvocation({ S: {}, conseils: {}, jeu }).mesure === false); }
console.log(`\n${ok} reussi(s), ${ko} echec(s)`); process.exit(ko ? 1 : 0);
