// 5.69 : cartes a garder a la Transcendance (regles lues dans le moteur V2 le 28/11/2026) : gardees d'office (MR, LR-X,
// editions, exclusives de raid), puis 5 cartes au choix et 1 UR ou SSR en bonus ; tout le reste est supprime.
// Une carte seule ne sert a rien : on garde des trios entiers. Source : le calcul Campagne du palier suivant (plafond de
// puissance de ce palier), colonne `autres` de etages (jusqu'a 7 trios surs a 3 etoiles par combat), et le calcul Tour du
// meme palier (trios classes par etage moyen). Choix glouton par trio : a chaque pas, le trio sur dont les cartes manquantes
// couvrent le plus de combats nouveaux par carte ajoutee, tant que les cartes tiennent dans 5 + 1 (UR ou SSR).
// Aucune simulation ici : un combat est garde s'il a un trio sur (>= seuil du calcul) dont les 3 cartes restent.

// Gardees d'office (lu dans le moteur W-nys6m9, G.rebirthKeeps) : editions, exclusives de raid ou de Souvenirs, LR de base des
// LR-X (lrxBase) et les cartes deja devenues LR-X (S.lrx). Toutes les MR sont des editions ou des exclusives.
export const estOffice = (G, S, c) => { if (!c) return false; if (typeof G?.rebirthKeeps === 'function') { try { return !!G.rebirthKeeps(S, c); } catch {} }
  return !!(c.edition || c.raidExclusive || c.memoryExclusive || (c.lrxBase && c.r === 'M')) || (Array.isArray(S?.lrx) && S.lrx.includes(c.id)); };
// LR simple qui peut devenir LR-X si on la garde (une seule au hasard parmi celles choisies).
export const peutLRX = c => !!c && c.r === 'M' && !c.appearanceRarity && !c.edition && !c.raidExclusive && !c.memoryExclusive && !c.prototype;

const BONUS = new Set(['UR', 'SSR', 'UR-X', 'SSR-X']); // place bonus : une UR ou SSR, versions X comprises (rebirthBonusX)

// Les cartes choisies tiennent-elles dans 5 places + 1 place UR/SSR ?
export const tient = (choix, classeDe, places = 5) => choix.length <= places || (choix.length === places + 1 && choix.some(id => BONUS.has(classeDe(id))));

// c3 : resultat cauchemar3 (avec etages) ; tw : resultat tour (ou null) ; owned : ids possedes ; office(id) : garde d'office ;
// classeDe(id) : 'LR', 'UR', 'SSR', 'MR', 'LR-X'... ; places : 5 (REBIRTH.KEEP).
export function cartesAGarder({ c3, tw = null, owned, office, classeDe, places = 5, nom = String, lrx = () => false }) {
  const E = c3?.etages; if (!E?.combats?.length || !E.trios) return { err: 'calcul Campagne par combat absent' };
  const own = new Set(owned.map(Number)), off = new Set([...own].filter(office));
  const T = E.trios, seuil = E.seuil ?? 60, noms = (E.resume || []).map(r => r.difficulte);
  // Combats et leurs trios surs (index dans T), trios dont toutes les cartes sont possedees.
  const combats = E.combats.map(c => ({ d: c[1], surs: [...new Set([...(c[9] || []).filter(x => x[1] >= seuil).map(x => x[0]), ...(c[3] >= seuil && c[2] >= 0 ? [c[2]] : [])])].filter(t => t >= 0 && T[t].every(id => own.has(+id))) }));
  const garde = set => combats.map(c => c.surs.some(t => T[t].every(id => set.has(+id))));
  const compte = set => garde(set).filter(Boolean).length;
  const tours = (tw?.trios || []).filter(x => x.ids?.every(id => own.has(+id))).sort((a, b) => (b.etageMoyen || 0) - (a.etageMoyen || 0));
  const etage = set => { const t = tours.find(x => x.ids.every(id => set.has(+id))); return t ? t.etageMoyen : null; };
  const avec = choix => new Set([...off, ...choix]);
  // Glouton par trio (Campagne puis Tour pour departager).
  let choix = [];
  const tTous = [...new Set(combats.flatMap(c => c.surs))];
  for (;;) {
    const base = garde(avec(choix)), b0 = base.filter(Boolean).length; let best = null;
    const essai = ids => { const manq = ids.map(Number).filter(id => !off.has(id) && !choix.includes(id)); if (!manq.length) return; const nv = [...choix, ...manq]; if (!tient(nv, classeDe, places)) return;
      const s = avec(nv), gain = compte(s) - b0, et = etage(s) || 0, v = gain / manq.length + et / 1e4; if (gain <= 0 && !(et > (etage(avec(choix)) || 0))) return; if (!best || v > best.v) best = { v, nv }; };
    for (const t of tTous) essai(T[t]);
    for (const x of tours.slice(0, 50)) essai(x.ids);
    if (!best) break; choix = best.nv;
  }
  // Echanges d'une carte contre une autre tant que ca garde plus de combats (le glouton par trio peut se tromper d'une carte).
  const candA = [...new Set(tTous.flatMap(t => T[t]).concat(tours.slice(0, 50).flatMap(x => x.ids)).map(Number))].filter(id => !off.has(id));
  for (let tour = 0; tour < 20; tour++) {
    const s0 = compte(avec(choix)), e0 = etage(avec(choix)) || 0; let mieux = null;
    for (let i = 0; i < choix.length; i++) for (const c of candA) { if (choix.includes(c)) continue; const nv = choix.map((x, j) => j === i ? c : x); if (!tient(nv, classeDe, places)) continue;
      const g = compte(avec(nv)), e = etage(avec(nv)) || 0; if (g > s0 || (g === s0 && e > e0)) { if (!mieux || g > mieux.g || (g === mieux.g && e > mieux.e)) mieux = { g, e, nv }; } }
    if (!mieux) break; choix = mieux.nv;
  }
  // Places restantes : rien a gagner en combats ; on le dit (le joueur garde ce qu'il veut).
  const final = avec(choix), total = combats.length, gardes = compte(final), tous = compte(own);
  const parDiff = {}; garde(final).forEach((g, i) => { const d = combats[i].d; parDiff[d] ||= { combats: 0, gardes: 0, avecTout: 0 }; parDiff[d].combats++; if (g) parDiff[d].gardes++; });
  garde(own).forEach((g, i) => { if (g) parDiff[combats[i].d].avecTout++; });
  // Apport de chaque carte : combats perdus si on la retire ; meilleure carte de remplacement (un echange).
  const cand = candA;
  const cartes = choix.map(id => {
    const sans = choix.filter(x => x !== id), perte = gardes - compte(avec(sans));
    const tour = tours.some(x => x.ids.map(Number).includes(id) && x.ids.every(y => final.has(+y)));
    let alt = null; for (const c of cand) { if (final.has(c)) continue; const nv = [...sans, c]; if (!tient(nv, classeDe, places)) continue; const g = compte(avec(nv)); if (!alt || g > alt.combats) alt = { id: c, nom: nom(c), combats: g, etage: etage(avec(nv)) }; }
    return { id, nom: nom(id), classe: classeDe(id), combats: perte, campagne: perte > 0, tour, devientLRX: !!lrx(id), alternative: alt };
  }).sort((a, b) => b.combats - a.combats);
  const bonus = choix.length > places ? ([...cartes].reverse().find(c => BONUS.has(c.classe)) || null) : null;
  return { seuil, places, office: [...off].map(id => ({ id, nom: nom(id), classe: classeDe(id) })), cartes, bonus: bonus?.id ?? null, libres: Math.max(0, places + 1 - choix.length),
    campagne: { combats: total, gardes, avecTout: tous, parDiff, difficultes: noms }, tour: { avecTout: tours[0]?.etageMoyen ?? null, apres: etage(final) } };
}
