// 5.68 : Albums 2.0 et mini-collections (V2 du jeu, regles lues dans le moteur le 28/11).
// Rien n'est simule : progression lue dans la sauvegarde exportee, regles et listes lues dans le moteur du jeu.
// - Album d'un anime : G.collectionAlbum(sid) (cartes obtenables, sans editions). Paliers G.COLLECTION_STEPS (25/50/75/100 %).
//   Gemmes G.albumGemReward(n, palier) = 10/20/30/50, moitie si l'album a moins de 20 cartes, -10 au 100 % si l'ancien album (V1)
//   a deja ete recompense. 25 % : +3 invocations Shonen (refuse si la reserve depasse 96). 50 % : 200 pieces + 3 parchemins.
//   75 % : 1 SSR ou UR au hasard de l'album. 100 % : cadre d'avatar + 1 ticket d'echange. Recompenses uniques.
// - Mini-collection : G.MINI_COLLECTIONS, recompense a 100 % seulement : un titre de profil.
// - Sources : combats d'Aventure = N, R ou SR de l'anime du monde (12 mondes), invocations = R a LR (jamais de N),
//   ticket LR = une LR au hasard parmi les LR des albums, marche = SSR, UR, LR. Les N des animes sans monde sont introuvables.
const RL = { C: 'N', U: 'R', R: 'SR', E: 'SSR', L: 'UR', M: 'LR' };
export const RECOMPENSES = { 25: '3 invocations Shonen', 50: '200 pièces et 3 parchemins', 75: '1 SSR ou UR au hasard de l’album', 100: 'cadre d’avatar et 1 ticket d’échange' };

export function albumsDisponibles(G) {
  return !!G && typeof G.collectionAlbum === 'function' && typeof G.collectionProgress === 'function' && Array.isArray(G.SERIES) && Array.isArray(G.MINI_COLLECTIONS);
}

// S : sauvegarde exportee par le script (owned, market, et depuis 5.68 collection { claims, wishlist, tracked } et albumsV1).
export function albums(G, S, now = Date.now()) {
  if (!albumsDisponibles(G)) return { indisponible: true };
  const owned = S?.owned || {}, SS = { owned }, steps = G.COLLECTION_STEPS || [25, 50, 75, 100];
  const col = S?.collection || null, claims = col ? new Set(col.claims || []) : null, envies = new Set((col?.wishlist || []).map(Number));
  const v1 = new Set((S?.albumsV1 || []).map(String));
  const mondes = new Set((G.ALL_WORLDS || []).map(w => w.name));
  const cleAlbum = (sid, st) => typeof G.albumClaimKey === 'function' ? G.albumClaimKey(sid, st) : `album:${sid}:${st}`;
  const cleMini = id => typeof G.miniClaimKey === 'function' ? G.miniClaimKey(id) : `mini:${id}`;
  // Marche : prix le plus bas par carte (vente ou enchere), lu dans l'export.
  const prix = {}; for (const l of S?.market?.lots || []) { const p = +l.price; if (l.mode === 'exchange' || !Number.isFinite(p) || p <= 0) continue; if (prix[l.card] == null || p < prix[l.card]) prix[l.card] = p; }
  const banniereDe = id => { try { const b = G.cardBannerInfo?.(id, now); return b?.open ? b.name : null; } catch { return null; } };
  const tous = {}, out = [], parCarte = {};
  for (const se of G.SERIES) {
    const L = G.collectionAlbum(se.id, now) || []; if (!L.length) continue;
    for (const c of L) tous[c.id] = c;
    const p = G.collectionProgress(SS, L.map(c => c.id)), monde = mondes.has(se.name), n = L.length;
    const manq = p.missing.map(id => { const c = L.find(x => x.id === id), r = RL[c.r] || c.r, bloquee = c.r === 'C' && !monde;
      return { id, r, bloquee, aventure: monde && ['C', 'U', 'R'].includes(c.r), marche: prix[id] ?? null, banniere: c.r !== 'C' ? banniereDe(id) : null, ticket: c.r === 'M', envie: envies.has(id) }; });
    const bloquees = manq.filter(m => m.bloquee).length;
    const paliers = steps.map(st => { const g = G.albumGemReward(n, st), gemmes = Math.max(0, g - (st === 100 && v1.has(String(se.id)) ? 10 : 0));
      return { st, gemmes, atteint: p.percent >= st, reclame: claims ? claims.has(cleAlbum(se.id, st)) : null, manque: Math.max(0, Math.ceil(st * n / 100) - p.owned), recompense: RECOMPENSES[st] }; });
    const prochain = paliers.find(x => !x.atteint) || null;
    // Carte qui fait passer le prochain palier a elle seule : utile pour departager deux achats ou deux bannieres.
    if (prochain?.manque === 1) for (const m of manq) if (!m.bloquee) (parCarte[m.id] ||= []).push({ type: 'album', serie: se.name, palier: prochain.st, gemmes: prochain.gemmes, recompense: prochain.recompense });
    out.push({ sid: se.id, nom: se.name, monde, total: n, possedees: p.owned, pc: p.percent, plafond: Math.floor((n - bloquees) * 100 / n), bloquees, paliers, prochain: prochain?.st ?? null, manquantes: manq });
  }
  const minis = G.MINI_COLLECTIONS.map(m => { const p = G.collectionProgress(SS, m.ids), serie = G.SERIES.find(s => s.id === m.sid)?.name || '', monde = mondes.has(serie);
    const bloquee = !monde && p.missing.some(id => tous[id]?.r === 'C');
    if (p.missing.length === 1 && !bloquee) (parCarte[p.missing[0]] ||= []).push({ type: 'mini', serie, nom: m.name, recompense: 'titre de profil' });
    return { id: m.id, nom: m.name, serie, possedees: p.owned, total: p.total, pc: p.percent, manquantes: p.missing, bloquee, reclame: claims ? claims.has(cleMini(m.id)) : null, suivie: col?.tracked === m.id }; });
  // A reclamer : paliers atteints pas encore reclames (tous les paliers atteints si l'export ne dit pas ce qui l'est).
  const aRec = out.flatMap(a => a.paliers.filter(x => x.atteint && x.reclame !== true).map(x => ({ ...x, serie: a.nom })));
  const lrAlbums = Object.values(tous).filter(c => c.r === 'M'), lrManq = lrAlbums.filter(c => !(owned[c.id] > 0)).length;
  return {
    t: S?.t || null, reclamationsConnues: !!claims,
    totaux: {
      albums: out.length, paliers: out.length * steps.length, atteints: out.reduce((a, x) => a + x.paliers.filter(p => p.atteint).length, 0),
      aReclamer: aRec.length, gemmes: aRec.reduce((a, x) => a + x.gemmes, 0), invocations: 3 * aRec.filter(x => x.st === 25).length, cartes: aRec.filter(x => x.st === 75).length,
      minisFinies: minis.filter(m => m.pc === 100).length, minis: minis.length, minisAReclamer: minis.filter(m => m.pc === 100 && m.reclame !== true).length,
      nIntrouvables: out.reduce((a, x) => a + x.bloquees, 0), lrAlbums: lrAlbums.length, lrManquantes: lrManq,
      ticketUtile: lrAlbums.length ? Math.round(100 * lrManq / lrAlbums.length) : null,
    },
    albums: out, minis, parCarte, envies: [...envies],
  };
}
