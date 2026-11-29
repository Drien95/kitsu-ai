// 5.71 : equipe ideale, parmi TOUTES les cartes du jeu (meme celles que tu n'as pas), pour la Tour de l'infini (--mode tour,
// par defaut) ou la Campagne Cauchemar N/D/E (--mode cauchemar).
// But : savoir quoi viser (banniere, marche, LR a garder ou a eveiller, MR), dans la limite de puissance du palier choisi.
// Toutes les combinaisons ne peuvent pas etre jouees (172,8 M trios autorises au palier 1, 215,9 M au palier 2 sans SSR),
// donc 4 etapes, chacune simulee avec le code du jeu (collectifs, Eveil du palier, LR-X compris), cartes au 99 :
//   1. tri des cartes : chaque carte jouee a la place d'une carte de trios forts (2 passes, la 2e avec les paires de la 1re) ;
//   2. course : tous les trios autorises entre les cartes gardees, elimination par paquets de combats de plus en plus grands ;
//   3. echanges : pour les meilleurs trios, chaque carte du jeu essayee a chaque place, jusqu'a ce que plus rien ne gagne
//      (rattrape une carte faible seule mais forte avec une paire, que le tri par carte peut rater) ;
//   4. verification : les 10 meilleurs (et ton meilleur trio) rejoues sur TOUS les combats Cauchemar N/D/E.
// Vitesse mesuree pendant le calcul : la duree restante est affichee a partir des combats deja joues, jamais estimee a l'avance.
// Reprise : l'etat est garde apres chaque etape (resultats/ideale-pN.etat.json) ; relancer reprend a l'etape suivante.
//   node ideale.mjs [--mode tour|cauchemar] [--transcendance 2] [--raretes MR,LR-X,LR,UR-X,UR] [--fils 10] [--garder 100] [--recommencer]
//   tests : --test (quelques cartes et combats, quelques secondes)
import { existsSync, readFileSync, writeFileSync, mkdirSync, unlinkSync } from 'node:fs';
import { loadEngine } from './lib/charger.mjs';
import { makePool } from './lib/pool.mjs';
import { dir as D } from './lib/chemins.mjs';
import { arg, log, SAVE, WA, stOf, topTeams, shuffle, ecrire, readJ } from './lib/commun.mjs';
import { makeTour, statsEtages, cleCarteTour } from './lib/tour.mjs';
import { makeSim } from './lib/sim.mjs';
import { h53, signatureCombat, makeSigCarte, ouvrirJournal, nettoyerAnciens } from './lib/journal.mjs';
import { garderEveille } from './lib/eveil.mjs';
import { limitePuissance, decrireLimite, eveilDe, classeRarete, raretesChoisies } from './lib/puissance.mjs';

const TEST = arg('test') !== undefined;
const { G, B, version } = await loadEngine();
const MODE = String(arg('mode', 'tour')) === 'cauchemar' ? 'cauchemar' : 'tour'; const CH = G.CHAR_BY_ID;
const palier = Number.isInteger(+arg('transcendance')) ? +arg('transcendance') : 2;
const LIM = limitePuissance(G, SAVE, { transcendance: palier }), EV = eveilDe(SAVE, G, LIM);
const RAR = raretesChoisies(arg('raretes', 'MR,LR-X,LR,UR-X,UR'));
const GARDER = Math.max(10, +arg('garder') || (TEST ? 12 : 100));
const pool = await makePool(arg('fils') ? +arg('fils') : undefined);
const FICHIER = `ideale-${MODE}-p${palier}.json`, ETAT = D('resultats', `ideale-${MODE}-p${palier}.etat.json`);
const W = WA;

// ---------- cartes, cout, trios autorises ----------
const nom = id => CH[id]?.n || String(id), noms = t => t.map(nom).join(' / ');
const base = id => { try { const b = typeof G.baseCardId === 'function' ? G.baseCardId(id) : null; return b != null ? +b : +(CH[id]?.lrxBase ?? id); } catch { return +id; } };
const cout = id => G.cardPower(id);
let CARTES = Object.keys(CH).map(Number).filter(id => RAR.includes(classeRarete(CH[id])));
if (TEST) CARTES = shuffle(CARTES, 5).slice(0, 24);
const own = id => !!SAVE.owned?.[id];
// Trio valide pour le jeu : 3 cartes differentes, pas une carte avec sa propre version X (meme carte de base), limite de puissance.
const valide = t => t[0] !== t[1] && t[0] !== t[2] && t[1] !== t[2] && new Set(t.map(base)).size === 3 && LIM.ok(t);
const cle = t => t.slice().sort((a, b) => a - b).join(',');
// Cartes au 99 (une carte X que tu as eveillee monte a 100), etoiles : les tiennes si tu l'as, sinon 0. Collectifs : les tiens.
const mk = t => t.map(id => ({ id, lv: EV.niveauMax(id), stars: own(id) ? stOf(id) : 0, ...(own(id) && SAVE.lk?.[id] ? { lk: SAVE.lk[id] } : {}), ...EV.champs(id) }));

// ---------- combats : Campagne Cauchemar Normal / Difficile / Extreme ----------
const DIFF = [['normal', '@n'], ['difficile', '@hn'], ['extreme', '@xn']];
const IDS = []; for (const w of G.ALL_WORLDS) for (const f of w.fights) IDS.push(f.id);
const TOUS = DIFF.flatMap(([d, s], k) => (TEST ? shuffle(IDS, 7 + k).slice(0, 12) : IDS).map(f => ({ f: f + s, d })));
const melange = shuffle(TOUS, 17); // ordre fixe : paquets successifs de la course, toujours les memes N/D/E melanges
const paquet = (a, b) => melange.slice(a, b).map(x => x.f);
const QUICK = shuffle(TOUS, 23).slice(0, TEST ? 9 : 60).map(x => x.f); // tri et echanges : 60 combats fixes

// ---------- vitesse mesuree et duree restante ----------
let joues = 0, prevus = 0; const t0 = Date.now(); let dernierLog = 0;
const prevoir = n => { prevus += n; };
function vitesse(force = false) {
  const s = (Date.now() - t0) / 1000; if (!force && (s < 120 || Date.now() - dernierLog < 60000)) return; dernierLog = Date.now();
  const v = joues / Math.max(1, s), reste = Math.max(0, prevus - joues) / Math.max(1, v);
  log(`vitesse mesuree ${Math.round(v)} combats/s (${pool.n} fils) : ${joues} combats joues sur ${prevus} prevus pour l'etape en cours, reste environ ${Math.ceil(reste / 60)} min pour cette etape`);
}
// Note d'un trio : 3 etoiles + 2 etoiles / 4 (comme les autres conseils). Un tirage par combat.
async function noter(trios, fights, seeds = [1]) {
  const r = []; const LOT = 4000;
  for (let i = 0; i < trios.length; i += LOT) {
    const lot = trios.slice(i, i + LOT);
    const x = await pool.runAll(lot.flatMap(t => [{ team: mk(t), fights, seeds }]), W, { stop2: true }, 4);
    for (let k = 0; k < lot.length; k++) { const y = x[k], n = Math.max(1, y.n); r.push({ t: lot[k], n: y.n, s3: y.s3 / n, s2: y.s2 / n, v: (y.s3 + 0.25 * y.s2) / n, S3: y.s3, S2: y.s2 }); }
    joues += lot.length * fights.length * seeds.length; vitesse();
  }
  return r;
}
const ajouter = (a, b) => ({ t: a.t, n: a.n + b.n, S3: a.S3 + b.S3, S2: a.S2 + b.S2, s3: (a.S3 + b.S3) / (a.n + b.n), s2: (a.S2 + b.S2) / (a.n + b.n), v: (a.S3 + b.S3 + 0.25 * (a.S2 + b.S2)) / (a.n + b.n) });

// ---------- reprise ----------
const sig = JSON.stringify({ MODE, version, palier, RAR, GARDER, TEST, n: CARTES.length });
let E = null; try { E = JSON.parse(readFileSync(ETAT, 'utf8')); } catch {}
if (arg('recommencer') !== undefined || !E || E.sig !== sig) E = { sig, etape: 0 };
const garderEtat = () => { mkdirSync(D('resultats'), { recursive: true }); writeFileSync(ETAT, JSON.stringify(E)); };

log(`equipe ideale ${MODE === 'tour' ? 'Tour' : 'Campagne Cauchemar'} : moteur ${version}, ${decrireLimite(LIM)}, raretes ${RAR.join(', ')}, ${CARTES.length} cartes, ${pool.n} fils${MODE === 'cauchemar' ? `, ${TOUS.length} combats Cauchemar N/D/E` : ''}${TEST ? ' (TEST)' : ''}`);
if (E.etape) log(`reprise apres l'etape ${E.etape}`);

// Ou trouver une carte qui te manque (lu dans le jeu : bannieres, Souvenirs, ticket LR, Eveil).
const SOURCES = (() => {
  const ban = [...(G.BANNERS || [])].map(b => ({ nom: b.series, pool: b.pool || {}, souv: false })), mem = (G.MEMORY_BANNERS || []).map(b => ({ nom: b.series, pool: b.pool || {}, souv: true }));
  let lr = []; try { const p = typeof G.lrPool === 'function' ? G.lrPool() : G.lrPool; lr = (Array.isArray(p) ? p : []).map(x => +(x?.id ?? x)); } catch {}
  const ac = G.AWAKEN_COST || {};
  return id => {
    const c = CH[id] || {}, k = classeRarete(c), n = c.n, l = [];
    if (k === 'MR') { const m = mem.find(b => JSON.stringify(b.pool).includes(JSON.stringify(n)) || JSON.stringify(b).includes(JSON.stringify(n))); l.push(`${m ? 'Souvenirs ' + m.nom : 'Souvenirs'} (0,01 % par carte)`, 'marché (8 000 gemmes minimum)'); return l; }
    if (k === 'LR-X' || k === 'UR-X') { const b = base(id); l.push(`${nom(b)} ${k === 'LR-X' ? 'LR' : 'UR'} à éveiller (niveau 99, 7 étoiles, ${(k === 'LR-X' ? ac.M ?? ac.LR : ac.L ?? ac.UR) ?? '?'} essences)`); if (k === 'LR-X') l.push('LR gardée à la Transcendance (version X au hasard parmi tes LR gardées)'); return l; }
    for (const b of [...ban, ...mem]) if ([...(b.pool.M || []), ...(b.pool.L || [])].includes(n)) l.push(`${b.souv ? 'Souvenirs' : 'bannière'} ${b.nom}`);
    if (k === 'LR') { if (!lr.length || lr.includes(+id)) l.push('ticket LR'); if (c.edition) l.push('édition (souvent plus en bannière)'); l.push('marché (1 500 gemmes minimum)'); }
    if (k === 'UR') l.push('invocation Shonen');
    return [...new Set(l)];
  };
})();
const eveil = garderEveille();

// =====================================================================================================================
// TOUR DE L'INFINI : un seul trio pour toute la montee, donc un vrai meilleur trio. Reprend ce qui existe pour ta Tour :
// makeTour (lib/tour.mjs) : montees, course avec elimination et journal, murs, collectifs ; seule la liste des cartes change.
// =====================================================================================================================
if (MODE === 'tour') {
  const mkT = (ids, lk = {}) => ids.map(id => { const l = lk[id] || (own(id) ? SAVE.lk?.[id] : null); return { id, lv: EV.niveauMax(id), stars: own(id) ? stOf(id) : 0, ...(l ? { lk: l } : {}), ...EV.champs(id) }; });
  const TT = makeTour({ G, B, pool, W, ids: CARTES, mk: mkT, log, ok: valide });
  const range = (n, from = 1) => Array.from({ length: n }, (_, i) => from + i);
  let montees = 0, prevues = 0, dl = 0;
  const suivi = (force = false) => { const s = (Date.now() - t0) / 1000; if (!force && (s < 120 || Date.now() - dl < 60000)) return; dl = Date.now(); const v = montees / Math.max(1, s);
    log(`vitesse mesuree ${v.toFixed(1)} montees/s (${pool.n} fils) : ${montees} montees sur ${prevues} prevues pour l'etape, reste environ ${Math.ceil(Math.max(0, prevues - montees) / Math.max(0.01, v) / 60)} min pour cette etape`); };
  // Montees par lots (le suivi de la vitesse passe entre deux lots) ; resultat : etages atteints par graine.
  // 5.71.1 : chaque montee passe par le journal (meme cle que la course : trio | graine), deja jouee = reprise sans calcul.
  const monter = async (trios, seeds, size = 16) => { const r = trios.map(() => new Array(seeds.length)), LOT = Math.max(200, pool.n * 40);
    for (let k = 0; k < seeds.length; k++) {
      const manque = []; trios.forEach((t, i) => { const v = J.get(h53(cles(t) + '|' + seeds[k])); if (v != null) r[i][k] = +v; else manque.push(i); });
      montees += trios.length - manque.length;
      for (let a = 0; a < manque.length; a += LOT) { const lot = manque.slice(a, a + LOT), res = await TT.climb(lot.map(i => mkT(trios[i])), [seeds[k]], size);
        lot.forEach((i, j) => { r[i][k] = res[j][0]; J.set(h53(cles(trios[i]) + '|' + seeds[k]), String(res[j][0])); }); montees += lot.length; J.flush(); suivi(); }
    }
    return r; };
  const moy = fl => fl.reduce((a, b) => a + b, 0) / fl.length;
  const depart = (() => { const tw = readJ(D('resultats', `tour-p${palier}.json`)) || readJ(D('resultats', 'tour.json')); return [...(tw?.trios || []).map(x => x.ids), ...(tw?.classement || []).slice(0, 6).map(x => x.ids)].filter(t => t?.length === 3 && t.every(id => CARTES.includes(id))).slice(0, 6); })();
  const reste = () => { montees = 0; prevues = 0; };

  // Journal des montees (5.71.1 : toutes les etapes, pas seulement la course) : une montee deja jouee (meme trio, meme graine,
  // memes cartes, meme code de combat et meme IA) n'est jamais rejouee, meme apres une mise a jour ou un nouveau calcul.
  const SIM = makeSim(G, B), sigG = signatureCombat(G, B, SIM, W), wKey = h53(JSON.stringify(W)), sigCarte = makeSigCarte(G, B);
  const sigT = h53(String(G.setupTower) + '#' + [1, 10, 37, 100, 150, 250, 400].map(fl => { try { return JSON.stringify(B.enemies(G.setupTower(fl, mkT([CARTES[0]]), 7).st).map(e => [e.id, e.lv, e.atk, e.def, e.maxHp, e.spd, e.boss ? 1 : 0])); } catch { return fl; } }).join('|'));
  const FJ = D('cache', `tour-ideale-${sigG}-${sigT}-${wKey}.jsonl`), J = ouvrirJournal(FJ); nettoyerAnciens(D('cache'), 'tour-ideale-', FJ);
  const CLEC = new Map(), cleCarte = id => { let k = CLEC.get(id); if (!k) CLEC.set(id, k = cleCarteTour(mkT([id])[0], sigCarte)); return k; };
  const cles = t => t.map(cleCarte).sort().join(',');
  // ---------- 1. tri des cartes ----------
  if (E.etape < 1) {
    // Chaque carte seule (la Tour accepte 1 carte) : 2 montees.
    reste(); prevues = CARTES.length * 2; log(`tri : ${CARTES.length} cartes seules, 2 montees chacune`);
    const solo = (await monter(CARTES.map(c => [c]), [1, 2])).map((fl, i) => ({ c: CARTES[i], v: moy(fl) })).sort((a, b) => b.v - a.v);
    // Puis chaque carte dans 6 trios : avec les paires de tes meilleurs trios de la Tour et des meilleures cartes seules.
    const haut = solo.slice(0, 10).map(x => x.c), ur = solo.filter(x => ['UR', 'UR-X'].includes(classeRarete(CH[x.c]))).slice(0, 6).map(x => x.c);
    const pairesDe = trios => { const m = new Map(); for (const t of trios) for (const p of [[t[1], t[2]], [t[0], t[2]], [t[0], t[1]]]) m.set(cle(p), p); return [...m.values()]; };
    const passe = async (paires, titre) => {
      const essais = []; for (const c of CARTES) { let k = 0; for (const p of paires) { if (k >= 6) break; const t = [c, ...p]; if (!p.includes(c) && valide(t)) { essais.push(t); k++; } } }
      reste(); prevues = essais.length * 2; log(`tri ${titre} : ${essais.length} trios, 2 montees chacun`);
      const r = await monter(essais, [1, 2]), meil = new Map();
      essais.forEach((t, i) => { const v = moy(r[i]); if (!meil.has(t[0]) || meil.get(t[0]).v < v) meil.set(t[0], { t, v }); });
      return meil;
    };
    const p1 = await passe([...pairesDe(depart), ...haut.flatMap((a, i) => haut.slice(i + 1).map(b => [a, b])), ...haut.flatMap(a => ur.filter(b => b !== a).map(b => [a, b])), ...ur.flatMap((a, i) => ur.slice(i + 1).map(b => [a, b]))], '1re passe');
    const tri1 = [...p1.values()].sort((a, b) => b.v - a.v), urF = tri1.filter(x => ['UR', 'UR-X'].includes(classeRarete(CH[x.t[0]]))).slice(0, 6).map(x => x.t[0]);
    const p2 = await passe([...pairesDe(tri1.slice(0, 15).map(x => x.t)), ...tri1.slice(0, 8).flatMap(x => urF.filter(u => u !== x.t[0]).map(u => [x.t[0], u])), ...urF.flatMap((a, i) => urF.slice(i + 1).map(b => [a, b]))], '2e passe');
    const soloV = new Map(solo.map(x => [x.c, x.v])), note = new Map(CARTES.map(c => [c, Math.max(p1.get(c)?.v ?? 0, p2.get(c)?.v ?? 0)]));
    const tri = CARTES.slice().sort((a, b) => note.get(b) - note.get(a)), gardees = new Set(tri.slice(0, GARDER));
    for (const c of CARTES) if (classeRarete(CH[c]) === 'MR') gardees.add(c);
    for (const x of solo.slice(0, 15)) gardees.add(x.c); // les plus fortes seules restent aussi
    for (const t of depart) for (const c of t) gardees.add(c);
    E.gardees = [...gardees]; E.triCartes = tri.slice(0, 40).map(c => ({ id: c, etage: +note.get(c).toFixed(1), seule: +(soloV.get(c) ?? 0).toFixed(1) })); E.cartesSeules = solo.slice(0, 15).map(x => ({ id: x.c, etage: +x.v.toFixed(1) }));
    E.etape = 1; garderEtat(); log(`tri fini : ${E.gardees.length} cartes gardees (meilleures en trio : ${tri.slice(0, 8).map(nom).join(', ')})`);
  }
  // ---------- 2. course (celle de ta Tour : lib/tour.mjs course, avec son journal) ----------
  if (E.etape < 2) {
    const g = E.gardees, trios = [];
    for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) for (let k = j + 1; k < g.length; k++) { const t = [g[i], g[j], g[k]]; if (valide(t)) trios.push(t); }
    log(`course : ${trios.length} trios autorises entre ${g.length} cartes, ${TEST ? 3 : 10} manches (une montee par manche, abandon des trios nettement derriere)`);
    const t1 = Date.now(); let dl2 = 0;
    const C = await TT.course({ trios, cle: i => cles(trios[i]), J, garder: TEST ? 20 : 200, z: 3, manches: TEST ? 3 : 10, onManche: x => {
      if (x.debut) log(`manche ${x.r} : ${x.aFaire} montees a simuler, ${x.reprises} reprises du journal`);
      else if (x.fin) log(`manche ${x.r} : ${x.avant} -> ${x.apres} trios en course (${Math.round(x.vitesse)} montees/s mesurees)`);
      else if (Date.now() - dl2 > 60000 && Date.now() - t1 > 120000) { dl2 = Date.now(); log(`  manche ${x.r} : ${x.fait} / ${x.total} montees, vitesse mesuree ${Math.round(x.vitesse)} montees/s, reste environ ${Math.ceil((x.total - x.fait) / Math.max(0.01, x.vitesse) / 60)} min pour cette manche`); } } });
    const court = x => ({ t: x.t, moy: +x.moy.toFixed(2), n: x.n });
    E.course = C.classement.slice(0, 200).map(court); E.large = C.ecartes.slice(0, 1500).map(court); E.entonnoir = C.entonnoir; E.etape = 2; garderEtat(); J.flush();
    log(`course finie : meilleur ${noms(E.course[0].t)}`);
  }
  // ---------- 3. echanges d'une carte ----------
  if (E.etape < 3) {
    const S1 = range(TEST ? 2 : 4, 201), S2 = range(TEST ? 3 : 12, 201);
    let top = E.course.slice(0, 20).map(x => Array.isArray(x) ? x : x.t), vus = new Set(top.map(cle)), notes = new Map();
    const noteSur = async (trios, seeds) => (await monter(trios, seeds, 4)).map(moy);
    reste(); prevues = top.length * S2.length; (await noteSur(top, S2)).forEach((v, i) => notes.set(cle(top[i]), v));
    for (let tour = 1; tour <= 4; tour++) {
      const V = new Map(); for (const t0_ of top) for (let s = 0; s < 3; s++) for (const c of CARTES) { const t = t0_.slice(); t[s] = c; const k = cle(t); if (!vus.has(k) && !V.has(k) && valide(t)) V.set(k, t); }
      if (!V.size) break; const L = [...V.values()]; for (const k of V.keys()) vus.add(k);
      reste(); prevues = (L.length + top.length) * S1.length; log(`echanges ${tour} : ${L.length} trios voisins des ${top.length} meilleurs, ${S1.length} montees chacun`);
      const qTop = await noteSur(top, S1), barre = qTop.slice().sort((a, b) => b - a)[Math.min(qTop.length, 20) - 1] ?? 0;
      const qV = await noteSur(L, S1), bons = L.map((t, i) => ({ t, v: qV[i] })).filter(x => x.v >= barre).sort((a, b) => b.v - a.v).slice(0, 150).map(x => x.t);
      if (!bons.length) { log(`echanges ${tour} : aucun voisin au niveau du top 20, fini`); break; }
      prevues += bons.length * S2.length; (await noteSur(bons, S2)).forEach((v, i) => notes.set(cle(bons[i]), v));
      const avant = new Set(top.map(cle)); top = [...top, ...bons].sort((a, b) => notes.get(cle(b)) - notes.get(cle(a))).slice(0, 20);
      const nouveaux = top.filter(t => !avant.has(cle(t))).length;
      log(`echanges ${tour} : ${bons.length} voisins rejoues, ${nouveaux} nouveaux dans le top 20, meilleur ${noms(top[0])} etage moyen ${notes.get(cle(top[0])).toFixed(1)}`);
      if (!nouveaux) break;
    }
    E.echanges = top; E.etape = 3; garderEtat();
  }
  // ---------- 4. finale, murs, collectifs ----------
  const TIR = TEST ? 4 : 30;
  const top = E.echanges.slice(0, 10), tiens = (SAVE.team || []).map(Number);
  const ref = tiens.length === 3 && tiens.every(own) && valide(tiens) ? tiens : (depart.find(t => t.every(own)) || null);
  const liste = ref && !top.some(t => cle(t) === cle(ref)) ? [...top, ref] : top;
  reste(); prevues = liste.length * TIR; log(`finale : ${liste.length} trios, ${TIR} montees chacun`);
  const r = await monter(liste, range(TIR, 101), 1);
  const fin = liste.map((t, i) => ({ t, fl: r[i], ...statsEtages(r[i]) }));
  const meil = fin.filter(x => top.some(t => cle(t) === cle(x.t))).sort((a, b) => b.moy - a.moy), refL = ref ? fin.find(x => cle(x.t) === cle(ref)) : null;
  log(`collectifs du meilleur trio (${noms(meil[0].t)})`);
  const coll = (await TT.collectifs(meil[0].t, { tirages: TIR })).map(l => ({ carte: nom(l.id), ...l }));
  const ligne = x => ({ ids: x.t, equipe: x.t.map(nom), cout: x.t.reduce((a, id) => a + cout(id), 0), etageMoyen: +x.moy.toFixed(1), marge: +(2 * x.se).toFixed(1), min: x.min, p10: x.p10, mediane: x.med, max: x.max,
    cartes: x.t.map(id => ({ id, nom: nom(id), rarete: classeRarete(CH[id]), cout: cout(id), aToi: own(id), sources: own(id) ? [] : SOURCES(id) })), manquantes: x.t.filter(id => !own(id)).length,
    vsToi: refL ? +(x.moy - refL.moy).toFixed(1) : null });
  const meilleurs = meil.map(ligne), compte = new Map(); for (const x of meilleurs) for (const id of x.ids) compte.set(id, (compte.get(id) || 0) + 1);
  const out = { date: new Date().toISOString(), version, mode: 'tour', palier, plafond: LIM.actif ? LIM.plafond : null, eveilCompte: EV.aw || 0, raretes: RAR, cartes: CARTES.length, montees: TIR,
    duree: Math.round((Date.now() - t0) / 1000), cartesGardees: E.gardees.length, entonnoir: E.entonnoir, triCartes: E.triCartes, cartesSeules: E.cartesSeules, meilleurs,
    tonTrio: refL ? { ...ligne(refL), vsToi: 0 } : null, murs: TT.murs(meil[0]), collectifs: coll,
    // 5.71.1 : memes champs que tour.json, pour le departage avec le conseil exact (prive : tour-exact.mjs --depuis ideale).
    methode: 'course', niveaux: '99', trios: meilleurs, equipeActuelle: refL ? ligne(refL) : null,
    classement: (E.course || []).filter(x => !Array.isArray(x)).map(x => ({ ids: x.t, etageMoyen: x.moy, montees: x.n })),
    classementLarge: (E.large || []).map(x => ({ ids: x.t, etageMoyen: x.moy, montees: x.n })),
    cartesFrequentes: [...compte].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([id, n]) => ({ id, nom: nom(id), fois: n, aToi: own(id) })), test: TEST || undefined };
  ecrire(FICHIER, out); try { unlinkSync(ETAT); } catch {}
  log(`== equipe ideale Tour, palier ${palier} (${out.plafond ?? 'sans limite'} points) ==`);
  meilleurs.forEach((x, i) => log(`  ${i + 1}. ${x.equipe.join(' / ')} : etage moyen ${x.etageMoyen} (+/- ${x.marge}), 10 % des montees sous ${x.p10}, max ${x.max}, ${x.manquantes} carte(s) a trouver`));
  if (refL) log(`  ton trio ${noms(refL.t)} : etage moyen ${refL.moy.toFixed(1)}`);
  out.murs.forEach(m => log(`  arret a l'etage ${m.etage} : ${m.part} % des montees (${m.ennemis.join(', ')})`));
  coll.forEach(l => log(`  collectifs ${l.carte} : etage moyen ${l.avant} puis ${l.apres}${l.utile ? '' : ' (pas significatif)'}`));
  log(`resultat : resultats/${FICHIER}`);
} else {
  // ---------- 1. tri des cartes ----------
  // Paires de depart : celles de tes meilleurs trios (dernier calcul), puis les paires des meilleurs trios de la 1re passe.
  // Pour chaque carte : les 6 meilleures paires ou elle rentre (limite de puissance comprise), note = la meilleure des 6.
  async function passe(paires, titre) {
    const essais = [];
    for (const c of CARTES) { let k = 0; for (const p of paires) { if (k >= 6) break; const t = [c, ...p]; if (!p.includes(c) && valide(t)) { essais.push(t); k++; } } }
    joues = 0; prevus = 0; prevoir(essais.length * QUICK.length); log(`tri ${titre} : ${essais.length} trios sur ${QUICK.length} combats`);
    const r = await noter(essais, QUICK), meil = new Map();
    for (const x of r) { const c = x.t[0]; if (!meil.has(c) || meil.get(c).v < x.v) meil.set(c, x); }
    return meil;
  }
  const pairesDe = trios => { const m = new Map(); for (const t of trios) for (const p of [[t[1], t[2]], [t[0], t[2]], [t[0], t[1]]]) m.set(cle(p), p); return [...m.values()]; };
  if (E.etape < 1) {
    let depart = topTeams(['cauchemar_multi', 'cauchemar_boss', 'cauchemar'], 6).filter(t => t.length === 3);
    // Sans calcul precedent : paires des cartes les plus fortes du jeu (stats), avec une UR pour rentrer dans la limite.
    const forts = CARTES.slice().sort((a, b) => (CH[b].atk + CH[b].def) - (CH[a].atk + CH[a].def));
    const ur = forts.filter(id => CH[id].r === 'L').slice(0, 6), haut = forts.slice(0, 8);
    let paires = [...pairesDe(depart), ...haut.flatMap(a => ur.filter(b => b !== a).map(b => [a, b])), ...ur.flatMap((a, i) => ur.slice(i + 1).map(b => [a, b]))];
    const p1 = await passe(paires, '1re passe');
    const tri1 = [...p1.values()].sort((a, b) => b.v - a.v);
    // 2e passe : paires des 15 meilleurs trios de la 1re passe, plus des paires bon marche (2 UR / UR-X fortes) pour les cartes cheres.
    const urF = tri1.filter(x => ['UR', 'UR-X'].includes(classeRarete(CH[x.t[0]]))).slice(0, 6).map(x => x.t[0]);
    paires = [...pairesDe(tri1.slice(0, 15).map(x => x.t)), ...tri1.slice(0, 8).flatMap(x => urF.filter(u => u !== x.t[0]).map(u => [x.t[0], u])), ...urF.flatMap((a, i) => urF.slice(i + 1).map(b => [a, b]))];
    const p2 = await passe(paires, '2e passe');
    const note = new Map(CARTES.map(c => [c, Math.max(p1.get(c)?.v ?? 0, p2.get(c)?.v ?? 0)]));
    const tri = CARTES.slice().sort((a, b) => note.get(b) - note.get(a));
    const gardees = new Set(tri.slice(0, GARDER));
    for (const c of CARTES) if (classeRarete(CH[c]) === 'MR') gardees.add(c); // toutes les MR restent (rares, mais tres fortes avec la bonne paire)
    for (const t of depart) for (const c of t) if (CARTES.includes(c)) gardees.add(c);
    E.gardees = [...gardees]; E.triCartes = tri.slice(0, 40).map(c => ({ id: c, v: +(100 * note.get(c)).toFixed(1) })); E.etape = 1; garderEtat();
    log(`tri fini : ${E.gardees.length} cartes gardees (meilleures : ${tri.slice(0, 8).map(nom).join(', ')})`);
  }

  // ---------- 2. course ----------
  // Tous les trios autorises entre les cartes gardees. Paquets de 12, 36, 120 puis 600 combats N/D/E melanges ; apres chaque
  // paquet, on garde les meilleurs (12 %, puis 12 %, puis 400, puis 60), sur la note cumulee de tous les paquets deja joues.
  if (E.etape < 2) {
    const g = E.gardees; let trios = [];
    for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) for (let k = j + 1; k < g.length; k++) { const t = [g[i], g[j], g[k]]; if (valide(t)) trios.push(t); }
    log(`course : ${trios.length} trios autorises entre ${g.length} cartes`);
    const P = TEST ? [[0, 4, 0.5], [4, 10, 0.5], [10, 20, 12], [20, 36, 6]] : [[0, 12, 0.12], [12, 48, 0.12], [48, 168, 400], [168, 768, 60]];
    joues = 0; prevus = 0; { let n = trios.length; for (const [a, b, k] of P) { prevoir(n * (b - a)); n = k < 1 ? Math.ceil(n * k) : Math.min(n, k); } }
    let notes = null;
    for (const [a, b, k] of P) {
      const fl = paquet(a, b), r = await noter(notes ? notes.map(x => x.t) : trios, fl);
      notes = notes ? notes.map((x, i) => ajouter(x, r[i])) : r;
      notes.sort((x, y) => y.v - x.v);
      const n = k < 1 ? Math.ceil(notes.length * k) : Math.min(notes.length, k), barre = notes[n - 1]?.v ?? 0;
      // Egalite a la barre : on garde aussi les ex aequo (jusqu'a 2 fois la part prevue), pour ne pas trancher au hasard.
      const garde = notes.filter((x, i) => i < n || (x.v >= barre && i < 2 * n));
      log(`course : paquet ${a}-${b} (${fl.length} combats), ${notes.length} trios, ${garde.length} gardes, meilleur ${noms(notes[0].t)} ${(100 * notes[0].s3).toFixed(1)} % 3 etoiles`);
      notes = garde;
    }
    E.course = notes.map(x => ({ t: x.t, n: x.n, S3: x.S3, S2: x.S2 })); E.etape = 2; garderEtat();
  }

  // ---------- 3. echanges d'une carte ----------
  // Les 20 meilleurs trios de la course ; pour chacun, chaque carte du jeu (pas seulement les gardees) a chaque place.
  // Les voisins notes sur les 60 combats fixes ; ceux qui battent le 20e trio sur ces memes combats sont rejoues sur les 768
  // combats de la course, puis classes avec les autres. On recommence tant que le top 20 change (4 fois au plus).
  if (E.etape < 3) {
    const F = paquet(0, TEST ? 36 : 768), vus = new Set();
    let top = E.course.map(x => ({ ...x, s3: x.S3 / x.n, s2: x.S2 / x.n, v: (x.S3 + 0.25 * x.S2) / x.n })).sort((a, b) => b.v - a.v).slice(0, 20);
    for (const x of top) vus.add(cle(x.t));
    for (let tour = 1; tour <= 4; tour++) {
      const voisins = new Map();
      for (const x of top) for (let s = 0; s < 3; s++) for (const c of CARTES) { const t = x.t.slice(); t[s] = c; const k = cle(t); if (!vus.has(k) && !voisins.has(k) && valide(t)) voisins.set(k, t); }
      if (!voisins.size) break;
      const V = [...voisins.values()]; for (const k of voisins.keys()) vus.add(k);
      joues = 0; prevus = 0; prevoir((V.length + top.length) * QUICK.length);
      log(`echanges ${tour} : ${V.length} trios voisins des ${top.length} meilleurs`);
      const qTop = await noter(top.map(x => x.t), QUICK), barre = qTop.map(x => x.v).sort((a, b) => b - a)[Math.min(qTop.length, 20) - 1] ?? 0;
      const qV = await noter(V, QUICK), bons = qV.filter(x => x.v >= barre).sort((a, b) => b.v - a.v).slice(0, 200).map(x => x.t);
      if (!bons.length) { log(`echanges ${tour} : aucun voisin au niveau du top 20, fini`); break; }
      prevoir(bons.length * F.length);
      const r = await noter(bons, F), avant = new Set(top.map(x => cle(x.t)));
      top = [...top, ...r].sort((a, b) => b.v - a.v).slice(0, 20);
      const nouveaux = top.filter(x => !avant.has(cle(x.t))).length;
      log(`echanges ${tour} : ${bons.length} voisins rejoues, ${nouveaux} nouveaux dans le top 20, meilleur ${noms(top[0].t)} ${(100 * top[0].s3).toFixed(1)} %`);
      if (!nouveaux) break;
    }
    E.echanges = top.map(x => ({ t: x.t, n: x.n, S3: x.S3, S2: x.S2 })); E.etape = 3; garderEtat();
  }

  // ---------- 4. verification sur tous les combats ----------
  if (E.etape < 4) {
    const top = E.echanges.map(x => ({ ...x, v: (x.S3 + 0.25 * x.S2) / x.n })).sort((a, b) => b.v - a.v).slice(0, 10).map(x => x.t);
    const tiens = topTeams(['cauchemar_multi', 'cauchemar_boss', 'cauchemar'], 3).filter(t => t.length === 3 && valide(t) && t.every(own))[0] || null;
    const liste = tiens && !top.some(t => cle(t) === cle(tiens)) ? [...top, tiens] : top;
    joues = 0; prevus = 0; prevoir(liste.length * TOUS.length);
    log(`verification : ${liste.length} trios sur les ${TOUS.length} combats Cauchemar N/D/E`);
    const par = {}; for (const [d] of DIFF) par[d] = await noter(liste, TOUS.filter(x => x.d === d).map(x => x.f));
    const pct = x => +(100 * x).toFixed(1), marge = (p, n) => +(196 * Math.sqrt(Math.max(p * (1 - p), 1e-4) / Math.max(1, n))).toFixed(1);
    const ligne = (t, i) => {
      const ds = DIFF.map(([d]) => ({ difficulte: d, troisEtoiles: pct(par[d][i].s3), deuxEtoiles: pct(par[d][i].s2), combats: par[d][i].n }));
      const n = ds.reduce((a, x) => a + x.combats, 0), S3 = DIFF.reduce((a, [d]) => a + par[d][i].S3, 0), S2 = DIFF.reduce((a, [d]) => a + par[d][i].S2, 0);
      return { ids: t, equipe: t.map(nom), cout: t.reduce((a, id) => a + cout(id), 0), troisEtoiles: pct(S3 / n), deuxEtoiles: pct(S2 / n), marge: marge(S3 / n, n), parDifficulte: ds,
        cartes: t.map(id => ({ id, nom: nom(id), rarete: classeRarete(CH[id]), cout: cout(id), aToi: own(id), sources: own(id) ? [] : SOURCES(id) })), manquantes: t.filter(id => !own(id)).length };
    };
    const lignes = liste.map(ligne), ref = tiens ? lignes.find(x => cle(x.ids) === cle(tiens)) : null;
    const meilleurs = lignes.filter(x => top.some(t => cle(t) === cle(x.ids))).sort((a, b) => b.troisEtoiles - a.troisEtoiles || b.deuxEtoiles - a.deuxEtoiles);
    for (const x of meilleurs) x.vsToi = ref ? +(x.troisEtoiles - ref.troisEtoiles).toFixed(1) : null;
    const parDiff = Object.fromEntries(DIFF.map(([d], k) => [d, meilleurs.slice().sort((a, b) => b.parDifficulte[k].troisEtoiles - a.parDifficulte[k].troisEtoiles)[0]?.ids || null]));
    const compte = new Map(); for (const x of meilleurs) for (const id of x.ids) compte.set(id, (compte.get(id) || 0) + 1);
    const out = { date: new Date().toISOString(), version, mode: 'cauchemar', palier, plafond: LIM.actif ? LIM.plafond : null, raretes: RAR, cartes: CARTES.length, combats: TOUS.length,
      duree: Math.round((Date.now() - t0) / 1000), cartesGardees: E.gardees.length, triCartes: E.triCartes, meilleurs, parDifficulte: parDiff, tonTrio: ref,
      cartesFrequentes: [...compte].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([id, n]) => ({ id, nom: nom(id), fois: n, aToi: own(id) })), test: TEST || undefined };
    ecrire(FICHIER, out);
    try { unlinkSync(ETAT); } catch {}
    log(`== equipe ideale, palier ${palier} (${out.plafond ?? 'sans limite'} points) ==`);
    meilleurs.forEach((x, i) => log(`  ${i + 1}. ${x.equipe.join(' / ')} : ${x.troisEtoiles} % 3 etoiles (+/- ${x.marge}), ${x.deuxEtoiles} % 2 etoiles, ${x.manquantes} carte(s) a trouver`));
    if (ref) log(`  ton trio ${ref.equipe.join(' / ')} : ${ref.troisEtoiles} % 3 etoiles`);
    log(`resultat : resultats/${FICHIER}`);
  }

}
eveil.fin(); await pool.close(); process.exit(0);
