'use strict';
{
const $ = (s, r = document) => r.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Espace de test (?espace=test) : autre base, autres réglages. Ne touche jamais à la vraie collection.
const TEST = new URLSearchParams(location.search).get('espace') === 'test';
const DB_NAME = TEST ? 'vivadex-test' : 'vivadex', LS_PRE = TEST ? 'vdtest_' : 'vd_';
const LS = {
  get(k, d) { try { const v = localStorage.getItem(LS_PRE + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(LS_PRE + k, JSON.stringify(v)); return true; } catch { return false; } }
};
const DEFAULT_MODEL = 'gemini-flash-latest';
const FAST_MODEL = 'gemini-flash-lite-latest'; // plus rapide : prend le relais si le modèle normal traîne ou sature
// timeout : délai max de l'IA (ms), pour chaque modèle essayé. sur : sous ce % de confiance, c'est le joueur qui choisit.
// carte + fete : durées des animations de capture, 3 secondes au plus à elles deux.
const CONF = { timeout: 20000, sur: 75, carte: 1700, fete: 1300 };

const CATS = [
  ['mammifere', 'Mammifères'], ['oiseau', 'Oiseaux'], ['reptile', 'Reptiles'], ['amphibien', 'Amphibiens'],
  ['poisson', 'Poissons'], ['insecte', 'Insectes'], ['arachnide', 'Araignées & co'], ['invertebre', 'Autres invertébrés'],
  ['plante', 'Plantes'], ['champignon', 'Champignons']
];
const CATN = Object.fromEntries(CATS);
const RAR = {
  'commune': { n: 'Commune', xp: 50, o: 0 },
  'peu-commune': { n: 'Peu commune', xp: 120, o: 1 },
  'rare': { n: 'Rare', xp: 300, o: 2 },
  'legendaire': { n: 'Légendaire', xp: 800, o: 3 }
};
const INFO_FIELDS = `"taille": "taille moyenne adulte", "poids": "poids moyen adulte (chaîne vide si pas pertinent)", "longevite": "espérance de vie",
"origine": "région d'origine et répartition", "habitat": "habitat", "alimentation": "régime alimentaire (ou mode de nutrition)",
"uicn": "statut UICN en français (ou « Non évalué », ou « Domestique »)", "description": "2 phrases de description", "anecdote": "un fait surprenant, 1 à 2 phrases",
"stats": [exactement 5 objets {"nom": "...", "valeur": entier de 0 à 100}. Pour un animal : Force, Vitesse, Intelligence, Défense, Discrétion, notées en comparaison avec l'ensemble des animaux (ex : Crocodile du Nil Force 92, Coccinelle Force 3 mais Défense 45). Pour une plante ou un champignon : Taille, Résistance, Longévité, Toxicité, Croissance, notées en comparaison avec l'ensemble des plantes et champignons. Sois réaliste et cohérent.]`;
const DANGER_FIELD = `"danger": {"niveau": "exactement une valeur parmi : aucun, attention, danger", "message": "si attention ou danger : conseil très court pour un enfant ou un promeneur (ex : « Venimeux : ne t'approche pas », « Toxique : ne le touche pas et ne le mange surtout pas », « Peut mordre »). Chaîne vide si aucun."}`;
const INFO_KEYS = ['taille', 'poids', 'longevite', 'origine', 'habitat', 'alimentation', 'uicn', 'description', 'anecdote'];
// Forme exacte de la réponse demandée à Gemini (JSON strict).
const TXT = { type: 'STRING' }, oneOf = l => ({ type: 'STRING', enum: l }), obj = (p, r = Object.keys(p)) => ({ type: 'OBJECT', properties: p, required: r });
const ID_SCHEMA = obj({
  etat: oneOf(['ok', 'floue', 'aucun']), raison: TXT, nom: TXT, scientifique: TXT, race: TXT,
  categorie: oneOf(CATS.map(c => c[0])), domestique: { type: 'BOOLEAN' }, confiance: { type: 'INTEGER' },
  possibilites: { type: 'ARRAY', items: obj({ nom: TXT, scientifique: TXT, categorie: oneOf(CATS.map(c => c[0])), confiance: { type: 'INTEGER' } }) },
  rarete: oneOf(Object.keys(RAR)),
  danger: obj({ niveau: oneOf(['aucun', 'attention', 'danger']), message: TXT })
}, ['etat', 'nom', 'scientifique', 'race', 'categorie', 'confiance', 'possibilites', 'rarete', 'danger']);
const NOEAT = '<div class="danger d-attention noeat" role="note"><div><b>Ne jamais consommer sur base de l\'appli</b></div></div>';
const noEat = cat => cat === 'plante' || cat === 'champignon' ? NOEAT : '';
const cleanDanger = d => d && (d.niveau === 'attention' || d.niveau === 'danger') && d.message ? { niveau: d.niveau, message: String(d.message).slice(0, 220) } : null;
// Niveaux de carte selon le nombre d'observations.
const TIERS = [[25, 'or', 'Or'], [10, 'argent', 'Argent'], [5, 'bronze', 'Bronze']];
const tierOf = n => TIERS.find(t => n >= t[0]) || null;
const nextTier = n => [...TIERS].reverse().find(t => n < t[0]) || null;
const GOLD_CHANCE = 1 / 20;
const cleanStats = a => Array.isArray(a) ? a.slice(0, 6).map(x => ({ nom: String(x && x.nom || '').slice(0, 18), valeur: Math.max(0, Math.min(100, Math.round(+(x && x.valeur) || 0))) })).filter(x => x.nom) : [];
const TITLES = ['Promeneur', 'Curieux', 'Explorateur', 'Pisteur', 'Observateur', 'Naturaliste', 'Ranger', 'Biologiste', 'Grand naturaliste', 'Légende de la nature'];

/* ---------- Stockage (IndexedDB) ---------- */
let dbp;
const db = () => dbp ??= new Promise((res, rej) => {
  const r = indexedDB.open(DB_NAME, 1);
  r.onupgradeneeded = () => {
    const d = r.result;
    d.createObjectStore('species', { keyPath: 'id' });
    d.createObjectStore('sightings', { keyPath: 'id', autoIncrement: true });
  };
  r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); dbp = null; }; res(r.result); };
  r.onerror = () => { dbp = null; rej(r.error); };
});
// Un enregistrement réussit en entier ou pas du tout (téléphone plein = onabort, pas onerror).
async function st(names, mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(names, mode);
    let req;
    t.oncomplete = () => res(req ? req.result : undefined);
    t.onabort = t.onerror = () => rej(t.error || new Error('stockage'));
    try { req = Array.isArray(names) ? fn(...names.map(n => t.objectStore(n))) : fn(t.objectStore(names)); }
    catch (e) { try { t.abort(); } catch {} rej(e); }
  });
}
const both = fn => st(['species', 'sightings'], 'readwrite', fn);
const all = n => st(n, 'readonly', s => s.getAll());
const put = (n, v) => st(n, 'readwrite', s => s.put(v));
const del = (n, k) => st(n, 'readwrite', s => s.delete(k));

let SP = [], SI = [], dbOk = false;
// Enregistre une espèce, sauf si elle a été supprimée entre-temps (sinon elle reviendrait toute seule).
const saveSp = s => SP.includes(s) ? put('species', s) : Promise.resolve();
const urls = new Map();
const thumbUrl = s => {
  if (!s || !s.thumb) return '';
  if (!urls.has(s.id)) urls.set(s.id, URL.createObjectURL(s.thumb));
  return urls.get(s.id);
};
// Index des observations par espèce, recalculé seulement quand les données changent (touch()).
let IDX = null, FKEYS = null;
const touch = () => { IDX = null; FKEYS = null; };
const index = () => {
  if (!IDX) {
    IDX = new Map();
    for (const s of SI) { if (s.pending) continue; let a = IDX.get(s.speciesId); if (!a) IDX.set(s.speciesId, a = []); a.push(s); }
    for (const a of IDX.values()) a.sort((x, y) => y.date - x.date);
  }
  return IDX;
};
const spSightings = id => index().get(id) || [];
// Photo de la carte : la préférée choisie avec l'étoile, sinon la plus récente.
const coverOf = id => { const l = spSightings(id), s = SP.find(x => x.id === id); return (s && l.find(x => x.id === s.cover)) || l[0]; };
const spThumb = id => thumbUrl(coverOf(id));

async function load() {
  try { [SP, SI] = await Promise.all([all('species'), all('sightings')]); dbOk = true; }
  catch (e) { toast("Impossible d'ouvrir ta collection. Ferme VivaDex puis rouvre-le."); SP = []; SI = []; dbOk = false; }
  if (pend && pend.fresh && pend.rec) SI = SI.filter(s => s.id !== pend.rec.id);
  // Import interrompu : on retire ce qui avait été copié, la collection d'avant est intacte.
  const mk = SP.find(s => s.id === '__import');
  if (mk) {
    const trop = SI.filter(s => s.lot === mk.lot).map(s => s.id);
    SP = SP.filter(s => s !== mk); SI = SI.filter(s => s.lot !== mk.lot);
    await both((a, b) => { trop.forEach(i => b.delete(i)); return a.delete('__import'); }).catch(() => {});
  }
  // Photo dont l'espèce a disparu : elle redevient un mystère au lieu d'être invisible.
  const ids = new Set(SP.map(s => s.id));
  for (const s of SI) if (!s.pending && !ids.has(s.speciesId)) s.pending = true;
  for (const u of urls.values()) URL.revokeObjectURL(u);
  urls.clear();
  touch();
}

/* ---------- Points, niveaux, badges ---------- */
const realSI = () => SI.filter(s => !s.pending);
const mysteries = () => SI.filter(s => s.pending).sort((a, b) => b.date - a.date);
// XP : la rareté de chaque espèce (doublée pour une carte dorée) + 10 par observation en plus.
function xpTotal() {
  return SP.reduce((t, s) => t + (RAR[s.rarete] || RAR.commune).xp * (s.doree ? 2 : 1), 0) + 10 * Math.max(0, realSI().length - SP.length);
}
const needFor = L => 50 * L * (L - 1);
function levelOf(xp) { let L = 1; while (needFor(L + 1) <= xp) L++; return L; }
const catCount = c => SP.filter(s => s.cat === c).length;
const dist = (a, b) => {
  const R = 6371, r = Math.PI / 180, dLa = (b.lat - a.lat) * r, dLo = (b.lng - a.lng) * r;
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};
// Deux trouvailles à plus de 100 km l'une de l'autre ? (rapide même avec beaucoup de points)
function farApart() {
  const p = SI.filter(s => s.lat != null);
  if (p.length < 2) return false;
  if (p.length <= 300) { for (let i = 0; i < p.length; i++) for (let j = i + 1; j < p.length; j++) if (dist(p[i], p[j]) > 100) return true; return false; }
  let far = p[0], best = 0;
  for (const x of p) { const d = dist(p[0], x); if (d > 100) return true; if (d > best) { best = d; far = x; } }
  return p.some(x => dist(far, x) > 100);
}
const ICON = {
  leaf: '<path d="M6 30C6 14 16 6 32 6c0 16-8 26-24 26M6 30 22 14" />',
  star: '<path d="m18 4 4 9 10 1-7 7 2 10-9-5-9 5 2-10-7-7 10-1z"/>',
  bird: '<path d="M4 20c6 0 8-10 16-10 5 0 8 3 12 3-3 2-5 3-6 6-2 7-8 11-16 11 2-3 3-5 3-7-3 0-6-1-9-3z"/>',
  bug: '<ellipse cx="18" cy="20" rx="8" ry="11"/><path d="M18 9v22M10 14l-5-4M26 14l5-4M10 22H4M26 22h6M11 28l-5 4M25 28l5 4"/>',
  moon: '<path d="M26 24A12 12 0 0 1 14 6a12 12 0 1 0 12 18z"/>',
  globe: '<circle cx="18" cy="18" r="13"/><path d="M5 18h26M18 5c5 5 5 21 0 26M18 5c-5 5-5 21 0 26"/>',
  heart: '<path d="M18 31S4 22 4 13a7 7 0 0 1 14-2 7 7 0 0 1 14 2c0 9-14 18-14 18z"/>',
  paw: '<circle cx="11" cy="12" r="3"/><circle cx="18" cy="9" r="3"/><circle cx="25" cy="12" r="3"/><path d="M10 26c0-6 4-10 8-10s8 4 8 10c0 4-5 3-8 3s-8 1-8-3z"/>',
  fish: '<path d="M4 18c6-8 16-10 24 0-8 10-18 8-24 0zM28 18l5-5v10z"/>',
  web: '<path d="M18 4v28M4 18h28M8 8l20 20M28 8 8 28"/><circle cx="18" cy="18" r="6"/><circle cx="18" cy="18" r="11"/>',
  crown: '<path d="M5 26 3 10l9 7 6-11 6 11 9-7-2 16z"/>',
  grid: '<rect x="5" y="5" width="11" height="11" rx="2"/><rect x="20" y="5" width="11" height="11" rx="2"/><rect x="5" y="20" width="11" height="11" rx="2"/><rect x="20" y="20" width="11" height="11" rx="2"/>',
  mush: '<path d="M4 19a14 11 0 0 1 28 0z"/><path d="M13 19v9a5 4 0 0 0 10 0v-9"/><circle cx="13" cy="12" r="1.5"/><circle cx="22" cy="10" r="1.5"/>',
  lizard: '<path d="M6 24c4-6 10-8 16-6s8-2 10-6M14 20l-3-6M22 18l4 5M10 25l-4 4M26 12l3-4"/><circle cx="31" cy="11" r="2"/>'
};
const CAT_ICON = { mammifere: 'paw', oiseau: 'bird', reptile: 'lizard', amphibien: 'lizard', poisson: 'fish', insecte: 'bug', arachnide: 'web', invertebre: 'bug', plante: 'leaf', champignon: 'mush' };
const catSvg = (c, cls = '') => `<svg class="${cls}" viewBox="0 0 36 36" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round">${ICON[CAT_ICON[c] || 'leaf']}</svg>`;
const WARN_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"><path d="M12 3 2 21h20z"/><path d="M12 10v5M12 18v.5"/></svg>';
const BADGES = [
  { id: 'b1', n: 'Première trouvaille', d: '1 espèce', i: 'leaf', ok: () => SP.length >= 1 },
  { id: 'b10', n: 'Collectionneur', d: '10 espèces', i: 'star', ok: () => SP.length >= 10 },
  { id: 'b50', n: 'Expert', d: '50 espèces', i: 'star', ok: () => SP.length >= 50 },
  { id: 'b100', n: 'Encyclopédie', d: '100 espèces', i: 'crown', ok: () => SP.length >= 100 },
  { id: 'ois', n: 'Ornithologue', d: '10 oiseaux', i: 'bird', ok: () => catCount('oiseau') >= 10 },
  { id: 'ins', n: 'Entomologiste', d: '10 insectes', i: 'bug', ok: () => catCount('insecte') >= 10 },
  { id: 'pla', n: 'Botaniste', d: '10 plantes', i: 'leaf', ok: () => catCount('plante') >= 10 },
  { id: 'rep', n: 'Herpétologue', d: '3 reptiles ou amphibiens', i: 'paw', ok: () => catCount('reptile') + catCount('amphibien') >= 3 },
  { id: 'poi', n: 'Aquanaute', d: '5 poissons', i: 'fish', ok: () => catCount('poisson') >= 5 },
  { id: 'ara', n: 'Ami des araignées', d: '3 araignées & co', i: 'web', ok: () => catCount('arachnide') >= 3 },
  { id: 'dom', n: 'Copain des bêtes', d: '5 races domestiques', i: 'paw', ok: () => SP.filter(s => s.domestique).length >= 5 },
  { id: 'rar', n: 'Œil de lynx', d: '1 espèce rare', i: 'star', ok: () => SP.some(s => s.rarete === 'rare' || s.rarete === 'legendaire') },
  { id: 'leg', n: 'Légendaire !', d: '1 espèce légendaire', i: 'crown', ok: () => SP.some(s => s.rarete === 'legendaire') },
  { id: 'nuit', n: 'Noctambule', d: 'Une trouvaille entre 22 h et 5 h', i: 'moon', ok: () => SI.some(s => { const h = new Date(s.date).getHours(); return h >= 22 || h < 5; }) },
  { id: 'voy', n: 'Voyageur', d: 'Trouvailles à plus de 100 km', i: 'globe', ok: farApart },
  { id: 'fid', n: 'Fidèle', d: 'Même espèce vue 10 fois', i: 'heart', ok: () => SP.some(s => spSightings(s.id).length >= 10) },
  { id: 'cat', n: 'Touche-à-tout', d: '6 catégories', i: 'grid', ok: () => new Set(SP.map(s => s.cat)).size >= 6 },
  { id: 'gold', n: 'Chanceux', d: '1 carte dorée', i: 'star', ok: () => SP.some(s => s.doree) },
  { id: 'bronze', n: 'Habitué', d: '1 carte Bronze', i: 'heart', ok: () => SP.some(s => spSightings(s.id).length >= 5) },
  { id: 'orcard', n: 'Carte en or', d: '1 carte Or (25 observations)', i: 'crown', ok: () => SP.some(s => spSightings(s.id).length >= 25) },
  { id: 'reg', n: 'Expert du coin', d: '10 espèces de ta région', i: 'globe', ok: () => { if (LS.get('reg', false)) return true; const ok = localFound().length >= 10; if (ok) LS.set('reg', true); return ok; } }
];
const badgeSvg = i => `<svg viewBox="0 0 36 36" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round" style="color:var(--leaf)">${ICON[i]}</svg>`;

/* ---------- Toasts & feuille ---------- */
function toast(msg, gold) {
  const t = document.createElement('div');
  t.className = 'toast' + (gold ? ' gold' : '');
  t.textContent = msg;
  const box = $('#toasts');
  while (box.children.length >= 4) box.firstChild.remove();
  box.append(t);
  setTimeout(() => t.remove(), 3800);
}
/* Feuille du bas. "own" = images temporaires à libérer quand la feuille change ou se ferme.
   Le bouton retour d'Android ferme la feuille au lieu de quitter l'appli. */
let onClose = null, sheetOwn = [], sheetHist = false, backWait = null;
const revokeOwn = () => { sheetOwn.forEach(u => URL.revokeObjectURL(u)); sheetOwn = []; };
function sheet(html, close, own = []) {
  revokeOwn();
  sheetOwn = own;
  $('#sheetbody').onclick = null;
  $('#sheetbody').innerHTML = html;
  $('#sheet').scrollTop = 0;
  $('#sheetbg').style.display = 'block';
  requestAnimationFrame(() => { if ($('#sheetbg').style.display === 'block') $('#sheet').classList.add('on'); });
  onClose = close || null;
  if (!sheetHist) { try { history.pushState({ vdSheet: 1 }, ''); sheetHist = true; } catch {} }
}
function closeSheet(fromPop) {
  if (fxStop) fxStop();
  $('#sheet').classList.remove('on');
  $('#sheetbg').style.display = 'none';
  revokeOwn();
  const f = onClose; onClose = null; if (f) f();
  if (sheetHist && fromPop !== true) {
    sheetHist = false;
    backWait = new Promise(r => {
      let tm;
      const done = () => { removeEventListener('popstate', done); clearTimeout(tm); backWait = null; r(); };
      addEventListener('popstate', done);
      tm = setTimeout(done, 400);
    });
    history.back();
  }
}
addEventListener('popstate', () => { if (sheetHist) { sheetHist = false; closeSheet(true); } });
// Change d'écran une fois la feuille bien fermée (sinon le retour arrière annulerait le changement).
const nav = async h => { if (backWait) await backWait; location.hash = h; };
$('#sheetbg').onclick = closeSheet;
document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('#sheet').classList.contains('on')) closeSheet(); });

/* ---------- Animations, sons et vibrations ---------- */
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const buzz = p => { try { navigator.vibrate && navigator.vibrate(p); } catch {} };
let AC = null;
const soundOn = () => LS.get('son', true);
// Les navigateurs n'autorisent le son qu'après un premier appui.
addEventListener('pointerdown', () => { if (!soundOn()) return; try { AC ||= new AudioContext(); if (AC.state === 'suspended') AC.resume(); } catch {} });
function play(notes, pas = .09) {
  if (!soundOn() || !AC || AC.state !== 'running') return;
  notes.forEach((f, i) => {
    const t = AC.currentTime + i * pas, o = AC.createOscillator(), g = AC.createGain();
    o.type = 'triangle'; o.frequency.value = f;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(.16, t + .01); g.gain.exponentialRampToValueAtTime(.001, t + .28);
    o.connect(g).connect(AC.destination); o.start(t); o.stop(t + .3);
  });
}
const TUNES = [[523, 659], [523, 659, 784], [523, 659, 784, 1047], [523, 659, 784, 1047, 1319, 1568]];
// Affiche une animation par-dessus l'appli. Un appui n'importe où la passe.
let fxStop = null;
function fx(html, ms) {
  if (fxStop) fxStop();
  const box = $('#fx');
  box.innerHTML = html; box.classList.add('on');
  return new Promise(res => {
    const end = () => { clearTimeout(tm); box.classList.remove('on'); box.innerHTML = ''; box.onclick = null; fxStop = null; res(); };
    const tm = setTimeout(end, ms);
    box.onclick = end; fxStop = end;
  });
}
const sparks = n => `<div class="sparks">${Array.from({ length: n }, (_, i) => `<i style="--a:${Math.round(360 / n * i)}deg;--d:${110 + i * 37 % 90}px;--t:${i * 13 % 20 / 100}s"></i>`).join('')}</div>`;
// La carte se retourne : effet selon la rareté, spécial si elle est dorée.
async function reveal(r, img, gold) {
  const o = RAR[r.rarete].o;
  buzz(gold ? [40, 60, 40, 60, 120] : o >= 2 ? [30, 50, 80] : 35);
  play(gold ? [784, 988, 1175, 1568, 1976, 2349] : TUNES[o]);
  if (calm()) return;
  await fx(`<div class="fxr r-${r.rarete} o${o}${gold ? ' gold' : ''}"><div class="rays"></div>${sparks(gold ? 28 : [6, 10, 16, 24][o])}
    <div class="flip"><div class="flip-b">${catSvg('mammifere')}<b>VivaDex</b></div>
    <div class="flip-f"><div><img src="${img}" alt=""><strong>${esc(r.nom)}</strong><span>${'★'.repeat(o + 1)}${'☆'.repeat(3 - o)}</span><em>${gold ? 'Carte dorée !' : RAR[r.rarete].n}</em></div></div></div>
    <p class="skip">Touche pour passer</p></div>`, CONF.carte);
}
// Niveau, badge ou carte Bronze/Argent/Or gagné.
function party(ev) {
  if (!ev.length) return;
  buzz([40, 40, 40]); play([659, 784, 988, 1319]);
  if (calm()) return;
  return fx(`<div class="fxp"><div class="rays"></div>${sparks(18)}<div class="wins">${ev.slice(0, 4).map((e, i) => `<div class="win ${e.cls || ''}" style="--i:${i}">${e.pic}<b>${esc(e.t)}</b><span>${esc(e.s)}</span></div>`).join('')}</div><p class="skip">Touche pour passer</p></div>`, CONF.fete);
}

/* ---------- Navigation ---------- */
const VIEWS = ['carte', 'dex', 'profil'];
function route() {
  const v = VIEWS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'carte';
  if ($('#sheet').classList.contains('on') && !pend) { sheetHist = false; closeSheet(true); }
  for (const x of VIEWS) $('#v-' + x).classList.toggle('on', x === v);
  document.querySelectorAll('nav a[data-v]').forEach(a => a.classList.toggle('on', a.dataset.v === v));
  if (v !== 'carte' && placing) stopPlace();
  if (v === 'carte' && map) setTimeout(() => map.invalidateSize(), 50);
  if (v === 'dex') renderDex();
  if (v === 'profil') { renderProfile(); $('#son').checked = soundOn(); $('#key').value = LS.get('key', ''); $('#model').value = LS.get('model', DEFAULT_MODEL); }
}
addEventListener('hashchange', route);

/* ---------- Carte ---------- */
let map = null, layer = null, meDot = null;
function initMap() {
  if (!window.L) { $('#map').innerHTML = '<div class="empty"><h2>Carte indisponible</h2>Vérifie ta connexion internet.</div>'; return; }
  map = L.map('map', { zoomControl: false, attributionControl: true }).setView([46.6, 2.4], 5);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, className: 'toon', attribution: '© OpenStreetMap' }).addTo(map);
  layer = L.layerGroup().addTo(map);
  map.on('moveend', showPins);
  map.on('click', e => { if (placing) map.panTo(e.latlng); });
}
/* Filtres de la carte (type, rareté, date). */
const noFil = () => ({ cat: '', rar: '', jours: 0, du: '', au: '' });
let FIL = noFil(), mapSI = [], byId = new Map(), groups = { zoom: null, list: [] };
const marks = new Map();
const filOn = () => !!(FIL.cat || FIL.rar || FIL.jours || FIL.du || FIL.au);
function passes(s) {
  const sp = byId.get(s.speciesId);
  if (FIL.cat === '__mys' ? !s.pending : FIL.cat && (s.pending || !sp || sp.cat !== FIL.cat)) return false;
  if (FIL.rar && (s.pending || !sp || sp.rarete !== FIL.rar)) return false;
  if (FIL.jours && s.date < Date.now() - FIL.jours * DAY) return false;
  if (FIL.du && s.date < new Date(FIL.du + 'T00:00').getTime()) return false;
  if (FIL.au && s.date > new Date(FIL.au + 'T23:59:59.999').getTime()) return false;
  return true;
}
function drawPins() {
  byId = new Map(SP.map(s => [s.id, s]));
  mapSI = SI.filter(passes);
  $('#mapcount').textContent = filOn() ? `${mapSI.length}/${SI.length}` : SI.length;
  $('#filter').classList.toggle('actif', filOn());
  groups.zoom = null;
  showPins();
}
/* Regroupe les épingles à moins de 58 px l'une de l'autre, au zoom actuel. */
function makeGroups(z) {
  const R = 58, grid = new Map(), list = [];
  for (const s of mapSI) {
    if (s.lat == null) continue;
    const p = map.project([s.lat, s.lng], z), gx = Math.floor(p.x / R), gy = Math.floor(p.y / R);
    let best = null, bd = R;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const g of grid.get((gx + i) + ',' + (gy + j)) || []) { const d = Math.hypot(g.x - p.x, g.y - p.y); if (d < bd) { bd = d; best = g; } }
    if (best) best.l.push(s);
    else { const g = { x: p.x, y: p.y, l: [s] }, k = gx + ',' + gy; if (!grid.has(k)) grid.set(k, []); grid.get(k).push(g); list.push(g); }
  }
  groups = { zoom: z, list };
}
// Ne dessine que ce qui est à l'écran, et garde les épingles déjà posées (rapide même avec des milliers de trouvailles).
function showPins() {
  if (!map) return;
  const z = map.getZoom();
  if (groups.zoom !== z) makeGroups(z);
  const b = map.getPixelBounds(), keep = new Set();
  for (const g of groups.list) {
    if (g.x < b.min.x - 90 || g.x > b.max.x + 90 || g.y < b.min.y - 90 || g.y > b.max.y + 120) continue;
    const s = g.l[0], sp = byId.get(s.speciesId), n = g.l.length;
    const key = n > 1 ? `g${z}|${s.id}|${n}|${g.l[n - 1].id}` : `s${s.id}|${s.lat}|${s.lng}|${s.pending ? '?' : sp ? sp.rarete + !!sp.doree : ''}`;
    keep.add(key);
    if (marks.has(key)) continue;
    let m;
    if (n > 1) {
      const d = n < 10 ? 52 : n < 100 ? 60 : 70;
      m = L.marker(map.unproject([g.x, g.y], z), { title: `${n} trouvailles`, icon: L.divIcon({ className: '', html: `<div class="group">${n}</div>`, iconSize: [d, d] }) }).on('click', () => openGroup(g.l));
    } else {
      const cls = s.pending ? 'pin mys' : `pin r-${esc(sp ? sp.rarete : 'commune')}${sp && sp.doree ? ' doree' : ''}`;
      m = L.marker([s.lat, s.lng], { title: s.pending ? 'Mystère à identifier' : sp ? sp.nom : '', icon: L.divIcon({ className: '', html: `<div class="${cls}"><img src="${thumbUrl(s)}" alt="">${s.pending ? '<b>?</b>' : ''}</div>`, iconSize: [54, 54], iconAnchor: [27, 69] }) })
        .on('click', () => openPin(s));
    }
    marks.set(key, m.addTo(layer));
  }
  for (const [k, m] of marks) if (!keep.has(k)) { m.remove(); marks.delete(k); }
}
function openGroup(l) {
  if (placing) return;
  const b = L.latLngBounds(l.map(s => [s.lat, s.lng]));
  // Encore de la place pour zoomer et des endroits différents : on zoome. Sinon, la liste.
  if (map.getZoom() < 18 && map.distance(b.getSouthWest(), b.getNorthEast()) > 15) return map.fitBounds(b, { padding: [60, 60], maxZoom: Math.max(map.getZoom() + 1, 18) });
  sheet(`<h2>${l.length} trouvailles ici</h2><div class="pile">${l.map(s => { const sp = byId.get(s.speciesId); return `<button class="choice pil" data-s="${s.id}"><img src="${thumbUrl(s)}" alt=""><b>${s.pending ? 'Mystère' : esc(sp ? sp.nom : '')}</b><span class="sub">${esc(new Date(s.date).toLocaleDateString('fr-FR'))}</span></button>`; }).join('')}</div>`);
  $('#sheetbody').onclick = e => { const c = e.target.closest('[data-s]'), s = c && SI.find(x => x.id === +c.dataset.s); if (s) openPin(s); };
}
// Aperçu de la carte à collectionner quand on touche une épingle.
function openPin(s) {
  if (placing) return;
  if (s.pending) return openMystery(s.id);
  const sp = SP.find(x => x.id === s.speciesId);
  if (!sp) return;
  const o = RAR[sp.rarete]?.o ?? 0, n = spSightings(sp.id).length, t = tierOf(n);
  sheet(`<div class="tc mini r-${esc(sp.rarete)}${t ? ' tier-' + t[1] : ''}${sp.doree ? ' doree' : ''}"><div class="tc-in"><img src="${thumbUrl(s)}" alt="">
      <div><span class="tc-name">${esc(sp.nom)}</span><div class="tc-stars" aria-label="${esc(RAR[sp.rarete]?.n || '')}">${'★'.repeat(o + 1)}${'☆'.repeat(3 - o)}</div>
      <span class="sub">${esc(CATN[sp.cat] || '')} · vu ${n} fois</span><div class="mtags">${t ? `<span class="medal m-${t[1]}">${t[2]}</span>` : ''}${sp.doree ? '<span class="goldtag">Dorée</span>' : ''}</div></div></div></div>
    <p class="sub" style="text-align:center;margin:10px 0 0">${esc(fmtDate(s.date))}${s.manuel ? ' · placée à la main' : s.acc ? ` · ± ${s.acc} m` : ''}</p>
    <div class="row"><button class="btn sun wide" id="full">Voir la carte complète</button></div>
    <div class="row"><button class="btn alt" id="mv">Déplacer l'épingle</button><button class="btn alt" id="closeS">Fermer</button></div>`);
  $('#full').onclick = () => openSpecies(sp.id);
  $('#mv').onclick = () => startPlace(s);
  $('#closeS').onclick = closeSheet;
}
$('#filter').onclick = openFilters;
function openFilters() {
  const cats = new Set(SP.map(s => s.cat));
  const chip = (k, v, n) => `<button class="chip ${String(FIL[k]) === String(v) ? 'on' : ''}" data-f="${k}" data-v="${v}">${n}</button>`;
  const draw = () => {
    sheet(`<h2>Filtrer la carte</h2>
      <h3 class="fh">Type</h3><div class="chips wraps">${chip('cat', '', 'Tous')}${CATS.filter(([c]) => cats.has(c)).map(([c, n]) => chip('cat', c, n)).join('')}${mysteries().length ? chip('cat', '__mys', 'Mystères') : ''}</div>
      <h3 class="fh">Rareté</h3><div class="chips wraps">${chip('rar', '', 'Toutes')}${Object.entries(RAR).map(([k, v]) => chip('rar', k, v.n)).join('')}</div>
      <h3 class="fh">Date</h3><div class="chips wraps">${[[0, 'Toutes'], [7, '7 jours'], [30, '30 jours'], [365, '12 mois']].map(([v, n]) => chip('jours', v, n)).join('')}</div>
      <div class="dates"><label class="f">Du<input class="i" type="date" id="fdu" value="${esc(FIL.du)}"></label><label class="f">Au<input class="i" type="date" id="fau" value="${esc(FIL.au)}"></label></div>
      <div class="row"><button class="btn alt" id="fzero">Tout afficher</button><button class="btn sun" id="fok">Voir ${plur(mapSI.length, 'trouvaille')}</button></div>`);
    $('#sheetbody').onclick = e => { const c = e.target.closest('[data-f]'); if (!c) return; const k = c.dataset.f; FIL[k] = k === 'jours' ? +c.dataset.v : c.dataset.v; if (k === 'jours') FIL.du = FIL.au = ''; upd(); };
    $('#fdu').onchange = $('#fau').onchange = () => { FIL.du = $('#fdu').value; FIL.au = $('#fau').value; FIL.jours = 0; upd(); };
    $('#fzero').onclick = () => { FIL = noFil(); drawPins(); closeSheet(); fitAll(); };
    $('#fok').onclick = () => { closeSheet(); fitAll(); };
  };
  const upd = () => { const y = $('#sheet').scrollTop; drawPins(); draw(); $('#sheet').scrollTop = y; };
  draw();
}
// Montre une trouvaille sur la carte (et enlève le filtre s'il la cache).
function showOnMap(s, zoom) {
  if (!map || s.lat == null) return;
  if (!passes(s)) { FIL = noFil(); drawPins(); }
  nav('carte').then(() => setTimeout(() => map.setView([s.lat, s.lng], zoom), 150));
}
/* Placer une épingle à la main : on bouge la carte sous le viseur. */
let placing = null;
function startPlace(s) {
  closeSheet();
  if (!map) return toast("La carte n'est pas chargée. Réessaie avec du réseau.");
  nav('carte').then(() => {
    placing = s;
    $('#v-carte').classList.add('placing');
    setTimeout(() => {
      if (s.lat != null) map.setView([s.lat, s.lng], Math.max(16, map.getZoom()));
      else if (meDot) map.setView(meDot.getLatLng(), 16);
    }, 120);
  });
}
function stopPlace() { placing = null; $('#v-carte').classList.remove('placing'); }
$('#pno').onclick = stopPlace;
$('#pyes').onclick = async () => {
  const s = placing, c = map.getCenter().wrap(), old = { lat: s.lat, lng: s.lng, acc: s.acc, manuel: s.manuel };
  if (!SI.includes(s)) return stopPlace();
  Object.assign(s, { lat: c.lat, lng: c.lng, acc: null, manuel: true });
  try { await put('sightings', s); } catch { Object.assign(s, old); return toast("Impossible d'enregistrer. Le téléphone est peut-être plein."); }
  stopPlace();
  if (!passes(s)) FIL = noFil();
  refresh(); buzz(25); toast('Épingle placée.', true);
};
// Après une capture sans GPS, ou avec une position trop vague.
function askPlace(s, next) {
  sheet(`<h2>Où l'as-tu trouvé ?</h2><p>${s.lat == null ? "Je n'ai pas de position GPS pour cette photo. Elle n'apparaît pas encore sur la carte." : `Le GPS est imprécis (± ${s.acc} m). Tu peux corriger l'endroit.`}</p>
    <div class="row"><button class="btn sun wide" id="pl">Placer à la main</button></div><div class="row"><button class="btn alt wide" id="pnon">${s.lat == null ? 'Plus tard' : 'Garder comme ça'}</button></div>`);
  $('#pl').onclick = () => startPlace(s);
  $('#pnon').onclick = () => { closeSheet(); next(); };
}
function fitAll() {
  const p = mapSI.filter(s => s.lat != null).map(s => [s.lat, s.lng]);
  if (!map) return;
  if (p.length === 1) map.setView(p[0], 15);
  else if (p.length) map.fitBounds(p, { padding: [50, 50], maxZoom: 16 });
}
let geoNo = false; // localisation refusée par le joueur
function getPos(timeout = 15000) {
  return new Promise(res => {
    if (!navigator.geolocation) return res(null);
    navigator.geolocation.getCurrentPosition(
      p => { geoNo = false; res({ lat: p.coords.latitude, lng: p.coords.longitude, acc: Math.round(p.coords.accuracy) }); },
      e => { geoNo = e && e.code === 1; res(null); }, { enableHighAccuracy: true, timeout, maximumAge: 30000 });
  });
}
$('#locate').onclick = async () => {
  if (!map) return toast("La carte n'est pas chargée. Réessaie avec du réseau.");
  if (meDot) map.setView(meDot.getLatLng(), Math.max(15, map.getZoom())); // tout de suite, puis on affine
  $('#locate').classList.add('busy');
  const p = await getPos();
  $('#locate').classList.remove('busy');
  if (!p) return toast(geoNo ? "La localisation est bloquée. Autorise-la dans les réglages du site, ou place tes épingles à la main." : "Position introuvable. Va dans un endroit dégagé puis réessaie.");
  if (p.acc > 100) toast(`Position approximative (± ${p.acc} m).`);
  map.setView([p.lat, p.lng], 16);
  if (meDot) meDot.remove();
  meDot = L.circleMarker([p.lat, p.lng], { radius: 10, color: '#1d1b16', weight: 4, fillColor: '#2b6fd6', fillOpacity: 1 }).addTo(map);
};
$('#fitall').onclick = () => SI.length ? fitAll() : toast('Pas encore de trouvaille sur la carte.');

/* ---------- Dex ---------- */
let catFilter = '';
/* Cases à découvrir : liste d'espèces de la région, gardée dans le téléphone. */
const localData = () => LS.get('local', null);
const foundKeys = () => FKEYS ??= { sci: new Set(SP.map(s => slug(s.sci)).filter(Boolean)), nom: new Set(SP.map(s => slug(s.nom)).filter(Boolean)) };
const isFound = it => {
  const f = foundKeys(), k = slug(it.scientifique), n = slug(it.nom);
  return !!((k && f.sci.has(k)) || (n && f.nom.has(n)));
};
const localList = () => { const d = localData(); return d && Array.isArray(d.especes) ? d.especes : []; };
const localFound = () => localList().filter(isFound);
const localTodo = () => localList().filter(it => !isFound(it));

function renderDex() {
  const cats = new Set(SP.map(s => s.cat));
  if (catFilter && catFilter !== '__todo' && !cats.has(catFilter)) catFilter = '';
  $('#dexsub').textContent = `${SP.length} espèce${SP.length > 1 ? 's' : ''} · ${cats.size} catégorie${cats.size > 1 ? 's' : ''}`;
  // Mystères en attente
  const mys = mysteries();
  $('#mysbox').innerHTML = mys.length ? `<div class="mysbox"><div class="mys-top"><b>${mys.length} mystère${mys.length > 1 ? 's' : ''} à identifier</b>
      ${LS.get('key', '') ? `<button class="btn sun" id="solveall">Tout identifier</button>` : ''}</div>
      <div class="mys-list">${mys.map(s => `<button class="mys-th" data-mys="${s.id}" aria-label="Mystère du ${esc(fmtDate(s.date))}"><img src="${thumbUrl(s)}" alt=""><b>?</b></button>`).join('')}</div></div>` : '';
  // Région
  const ld = localData(), todo = localTodo(), lfound = localFound(), lcount = localList().length;
  $('#localbox').innerHTML = ld && lcount
    ? `<div class="localbox"><div><b>${esc(ld.region || 'Ta région')}</b> : ${lfound.length}/${lcount} trouvées</div>
        <div class="bar"><i style="width:${lfound.length / lcount * 100}%"></i></div>
        <button class="x" id="mklocal">Mettre à jour pour ma position</button></div>`
    : `<div class="localbox"><b>Quelles espèces vivent près de chez toi ?</b>
        <p class="note" style="margin:4px 0 8px">VivaDex prépare la liste des animaux et plantes de ta région. Ils apparaissent en cases grises à découvrir.</p>
        <button class="btn" id="mklocal">Voir les espèces de ma région</button></div>`;
  $('#cats').innerHTML = `<button class="chip ${catFilter ? '' : 'on'}" data-c="">Tout (${SP.length})</button>` +
    (todo.length ? `<button class="chip ${catFilter === '__todo' ? 'on' : ''}" data-c="__todo">À découvrir (${todo.length})</button>` : '') +
    CATS.filter(([c]) => cats.has(c)).map(([c, n]) => `<button class="chip ${catFilter === c ? 'on' : ''}" data-c="${c}">${n} (${catCount(c)})</button>`).join('');
  const q = $('#q').value.trim().toLowerCase();
  const sort = $('#sort').value;
  const match = (...t) => !q || t.join(' ').toLowerCase().includes(q);
  if (catFilter === '__todo' && !todo.length) catFilter = '';
  const ghosts = (catFilter === '' || catFilter === '__todo') ? localList().map((it, i) => [it, i]).filter(([it]) => !isFound(it) && match(it.nom, it.scientifique)) : [];
  let list = catFilter === '__todo' ? [] : SP.filter(s => (!catFilter || s.cat === catFilter) && match(s.nom, s.sci, s.race));
  const cnt = s => spSightings(s.id).length;
  list.sort(sort === 'nom' ? (a, b) => a.nom.localeCompare(b.nom, 'fr')
    : sort === 'rar' ? (a, b) => (RAR[b.rarete]?.o ?? 0) - (RAR[a.rarete]?.o ?? 0) || a.num - b.num
    : sort === 'vu' ? (a, b) => cnt(b) - cnt(a) : (a, b) => a.num - b.num);
  const cards = list.map(s => {
    const t = tierOf(cnt(s));
    return `<button class="card r-${esc(s.rarete)}${s.doree ? ' doree' : ''}" data-id="${esc(s.id)}">
        <img src="${spThumb(s.id)}" alt="" loading="lazy"><span class="rc rb r-${esc(s.rarete)}">${esc(RAR[s.rarete]?.n || '')}</span>
        <span class="tags">${t ? `<span class="medal m-${t[1]}">${t[2]}</span>` : ''}${s.doree ? '<span class="goldtag">Dorée</span>' : ''}${s.danger ? `<span class="warn-dot w-${esc(s.danger.niveau)}" aria-label="Attention">${WARN_SVG}</span>` : ''}</span>
        <div class="t"><span class="n">#${String(s.num).padStart(3, '0')}</span><span class="nm">${esc(s.nom)}</span>
        ${s.race && s.race !== s.nom ? `<span class="sub">${esc(s.race)}</span>` : ''}</div></button>`;
  }).join('');
  const ghostCards = ghosts.map(([it, i]) => `<button class="card ghost" data-todo="${i}">
      <div class="gpic">${catSvg(it.categorie)}<b>?</b></div>
      <div class="t"><span class="n">À découvrir</span><span class="nm">${esc(it.nom)}</span></div></button>`).join('');
  $('#dexgrid').innerHTML = !SP.length && !ghosts.length
    ? `<div class="empty" style="grid-column:1/-1"><h2>Ton VivaDex est vide</h2>Appuie sur le bouton jaune pour photographier ton premier animal ou ta première plante.</div>`
    : !cards && !ghostCards ? `<div class="empty" style="grid-column:1/-1">Aucun résultat.</div>`
    : cards + ghostCards;
}
$('#cats').onclick = e => { const b = e.target.closest('.chip'); if (b) { catFilter = b.dataset.c; renderDex(); } };
$('#dexgrid').onclick = e => {
  const g = e.target.closest('[data-todo]');
  if (g) return openTodo(localList()[+g.dataset.todo]);
  const b = e.target.closest('.card'); if (b) openSpecies(b.dataset.id);
};
$('#mysbox').onclick = e => {
  if (e.target.closest('#solveall')) return autoResolve(true);
  const m = e.target.closest('[data-mys]'); if (m) openMystery(+m.dataset.mys);
};
$('#localbox').onclick = e => { if (e.target.closest('#mklocal')) makeLocal(); };

function openTodo(it) {
  if (!it) return;
  const r = RAR[it.rarete] ? it.rarete : 'commune';
  sheet(`<div class="todo-hero">${catSvg(it.categorie)}<b>?</b></div>
    <div class="big">À découvrir près de chez toi</div>
    <h2 class="dname" style="margin-top:4px">${esc(it.nom)}</h2><div class="sci">${esc(it.scientifique)}</div>
    <div class="row" style="align-items:center"><span class="rb r-${r}">${RAR[r].n}</span><span class="sub">${esc(CATN[it.categorie] || '')}</span></div>
    ${noEat(it.categorie)}
    ${it.indice ? `<div class="panel" style="background:var(--bg);box-shadow:none;margin-top:14px"><b>Où le chercher ?</b><br>${esc(it.indice)}</div>` : ''}
    <div class="row"><button class="btn wide alt" id="closeS">Fermer</button></div>`);
  $('#closeS').onclick = closeSheet;
}
const cleanLocal = l => l.filter(x => x && x.nom).slice(0, 60).map(x => ({
  nom: String(x.nom).slice(0, 60), scientifique: String(x.scientifique || '').slice(0, 80),
  categorie: CATN[x.categorie] ? x.categorie : 'invertebre', rarete: RAR[x.rarete] ? x.rarete : 'commune', indice: String(x.indice || '').slice(0, 200)
}));
let localBusy = false;
async function makeLocal() {
  if (localBusy) return;
  if (!LS.get('key', '')) { toast('Ajoute ta clé Gemini dans Profil.'); location.hash = 'profil'; return; }
  if (!navigator.onLine) return toast('Il faut du réseau pour préparer la liste.');
  localBusy = true;
  const b = $('#mklocal'); if (b) { b.disabled = true; b.textContent = 'Je cherche ta position…'; }
  const pos = await getPos();
  if (!pos) { localBusy = false; renderDex(); return toast('Position introuvable. Autorise la localisation pour VivaDex.'); }
  if ($('#mklocal')) $('#mklocal').textContent = 'Je prépare la liste… (20 secondes environ)';
  try {
    const r = await gemini([{ text: `Tu es un naturaliste expert. Liste 40 êtres vivants sauvages qu'un promeneur peut réellement croiser autour de la latitude ${pos.lat.toFixed(2)}, longitude ${pos.lng.toFixed(2)} (dans un rayon d'environ 20 km), en tenant compte des milieux du coin (ville, campagne, forêt, mer, montagne…). Environ 12 oiseaux, 8 mammifères, 8 insectes ou araignées, 3 reptiles ou amphibiens, 7 plantes et 2 champignons. Mélange surtout des espèces communes avec quelques plus rares. Pas d'animaux domestiques.
Réponds UNIQUEMENT avec un objet JSON, en français : {"region": "nom court de la région ou de la ville", "especes": [{"nom": "nom commun français", "scientifique": "nom latin", "categorie": "exactement une valeur parmi : mammifere, oiseau, reptile, amphibien, poisson, insecte, arachnide, invertebre, plante, champignon", "rarete": "exactement une valeur parmi : commune, peu-commune, rare, legendaire", "indice": "où et quand le chercher, 1 phrase"}]}` }], null, CONF.timeout * 3);
    const especes = cleanLocal(Array.isArray(r.especes) ? r.especes : []);
    if (!especes.length) throw new Error("La liste est vide. Réessaie.");
    LS.set('local', { region: String(r.region || '').slice(0, 60), lat: pos.lat, lng: pos.lng, date: Date.now(), especes });
    catFilter = '__todo';
    toast(`${especes.length} espèces vivent près de chez toi. À toi de les trouver !`, true);
  } catch (e) { toast(e.message); }
  localBusy = false;
  renderDex();
}
$('#q').oninput = renderDex;
$('#sort').onchange = renderDex;

/* ---------- Fiche espèce ---------- */
const fmtDate = t => new Date(t).toLocaleString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
function openSpecies(id) {
  const s = SP.find(x => x.id === id);
  if (!s) return;
  const sights = spSightings(id);
  const cov = coverOf(id);
  const hero = cov && cov.photo ? URL.createObjectURL(cov.photo) : spThumb(id);
  const fact = (k, v, w) => v ? `<div class="fact${w ? ' w' : ''}"><span>${k}</span>${esc(v)}</div>` : '';
  const o = RAR[s.rarete]?.o ?? 0;
  const stats = s.stats || [];
  const score = stats.reduce((t, x) => t + x.valeur, 0);
  const mini = (k, v) => v ? `<div><span>${k}</span>${esc(v)}</div>` : '';
  const t = tierOf(sights.length), nt = nextTier(sights.length);
  const dg = s.danger;
  sheet(`<div class="tc shine r-${esc(s.rarete)}${t ? ' tier-' + t[1] : ''}${s.doree ? ' doree' : ''}"><div class="tc-in">
      <div class="tc-head"><span class="tc-name">${esc(s.nom)}</span><span class="tc-stars" aria-label="${esc(RAR[s.rarete]?.n || '')}">${'★'.repeat(o + 1)}${'☆'.repeat(3 - o)}</span></div>
      <div class="tc-pic"><img src="${hero}" alt=""><span class="tc-type">${esc(CATN[s.cat] || 'Autre')}${s.domestique ? ' · domestique' : ''}</span><span class="tc-num">#${String(s.num).padStart(3, '0')}</span>
        ${s.doree ? '<span class="tc-gold">Carte dorée</span>' : ''}${t ? `<span class="medal m-${t[1]} tc-medal">${t[2]}</span>` : ''}
        ${dg ? `<span class="tc-warn w-${esc(dg.niveau)}" aria-label="Attention">${WARN_SVG}</span>` : ''}</div>
      <div class="tc-sci">${esc(s.sci)}${s.race && s.race !== s.nom ? ' — ' + esc(s.race) : ''}</div>
      ${stats.length ? stats.map(x => `<div class="tc-stat"><span>${esc(x.nom)}</span><div class="tc-bar"><i style="width:${x.valeur}%"></i></div><b>${x.valeur}</b></div>`).join('')
        : `<div class="tc-empty">${LS.get('key', '') ? '<button class="btn sun wide" id="mkstats">Créer les statistiques</button>' : 'Ajoute ta clé Gemini dans Profil pour créer les statistiques de cette carte.'}</div>`}
      <div class="tc-foot">${mini('Taille', s.taille)}${mini('Poids', s.poids)}${mini('Vie', s.longevite)}</div>
      <div class="tc-date"><span>Trouvé le ${esc(new Date(s.firstSeen || (sights.at(-1) || {}).date || Date.now()).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' }))}</span>${score ? `<b>Score ${score}</b>` : ''}</div>
    </div></div>
    <div class="row" style="justify-content:center;margin-top:14px"><span class="rb r-${esc(s.rarete)}">${esc(RAR[s.rarete]?.n || '')}</span></div>
    <p class="note" style="text-align:center;margin:6px 0 0">${nt ? `Encore ${nt[0] - sights.length} observation${nt[0] - sights.length > 1 ? 's' : ''} pour la carte ${nt[2]}.` : 'Carte au niveau maximum : Or !'}</p>
    ${noEat(s.cat)}${dg ? dangerBox(dg) : ''}
    ${s.description ? `<p>${esc(s.description)}</p>` : ''}
    <div class="facts">${fact('Statut UICN', s.uicn, 1)}
      ${fact("Origine / répartition", s.origine, 1)}${fact('Habitat', s.habitat, 1)}${fact('Alimentation', s.alimentation, 1)}</div>
    ${s.anecdote ? `<div class="panel" style="background:var(--bg);box-shadow:none"><b>Le savais-tu ?</b><br>${esc(s.anecdote)}</div>` : ''}
    <div id="wiki" class="note"></div>
    <h3 style="margin:16px 0 2px">Vu ${sights.length} fois</h3>
    ${sights.length > 1 ? `<p class="note" style="margin:0 0 6px">Touche l'étoile pour choisir la photo de la carte.</p>` : ''}
    ${sights.map(x => `<div class="sight">${sights.length > 1 ? `<button class="star${x === cov ? ' on' : ''}" data-cover="${x.id}" aria-pressed="${x === cov}" aria-label="${x === cov ? 'Photo de la carte' : 'Mettre cette photo sur la carte'}">${x === cov ? '★' : '☆'}</button>` : ''}<img src="${thumbUrl(x)}" alt=""><div><b>${esc(fmtDate(x.date))}</b><br>
      <span class="sub">${x.lat != null ? `${x.lat.toFixed(4)}, ${x.lng.toFixed(4)}${x.acc ? ` (±${x.acc} m)` : ''}` : 'Sans position GPS'}</span></div>
      ${x.lat != null ? `<button class="x" data-go="${x.id}">Carte</button>` : `<button class="x" data-place="${x.id}">Placer</button>`}<button class="x" data-del="${x.id}">Suppr.</button></div>`).join('')}
    <div class="row stick"><button class="btn wide alt" id="closeS">Fermer</button></div>`,
    null, cov && cov.photo ? [hero] : []);
  $('#closeS').onclick = closeSheet;
  if ($('#mkstats')) {
    $('#mkstats').onclick = () => completeSpecies(s);
    // Les infos se remplissent toutes seules à la première ouverture (un seul essai, sinon le bouton reste).
    if (navigator.onLine && !tried.has(s.id)) { tried.add(s.id); completeSpecies(s, true); }
  }
  $('#sheetbody').onclick = e => {
    const go = e.target.closest('[data-go]'), dl = e.target.closest('[data-del]');
    if (go) {
      const x = SI.find(y => y.id === +go.dataset.go);
      closeSheet();
      if (x) showOnMap(x, 17);
    }
    const pl = e.target.closest('[data-place]');
    if (pl) { const x = SI.find(y => y.id === +pl.dataset.place); if (x) startPlace(x); }
    if (dl) askDelete(+dl.dataset.del, s);
    const cv = e.target.closest('[data-cover]');
    if (cv && +cv.dataset.cover !== (cov && cov.id)) {
      s.cover = +cv.dataset.cover;
      saveSp(s).then(() => { openSpecies(s.id); refresh(); toast('Photo de la carte changée.'); })
        .catch(() => toast("Impossible d'enregistrer ce choix."));
    }
  };
  loadWiki(s);
}
const dangerBox = d => `<div class="danger d-${esc(d.niveau)}" role="alert">${WARN_SVG}<div><b>${d.niveau === 'danger' ? 'Danger !' : 'Attention !'}</b> ${esc(d.message)}</div></div>`;
const tried = new Set();
async function completeSpecies(s, auto) {
  const b = $('#mkstats');
  if (b) { b.disabled = true; b.textContent = 'Je prépare les infos…'; }
  try {
    const r = await gemini([{ text: `Tu es un naturaliste expert. Donne les informations sur cet être vivant : ${s.nom}${s.sci && s.sci !== s.nom ? ` (${s.sci})` : ''}${s.race ? `, race ${s.race}` : ''}, catégorie ${CATN[s.cat] || 'inconnue'}.
Réponds UNIQUEMENT avec un objet JSON, en français : {${INFO_FIELDS},
${DANGER_FIELD}}` }], null, CONF.timeout * 1.5);
    s.stats = cleanStats(r.stats);
    if (!s.danger) s.danger = cleanDanger(r.danger);
    for (const k of INFO_KEYS) if (!s[k] && r[k]) s[k] = String(r[k]);
    await saveSp(s);
    if (b && b.isConnected) { const y = $('#sheet').scrollTop; openSpecies(s.id); $('#sheet').scrollTop = y; }
    refresh();
    if (!auto) toast('Carte créée !', true);
  } catch (e) {
    if (!auto) toast(e.message);
    if (b && b.isConnected) { b.disabled = false; b.textContent = 'Créer les statistiques'; }
  }
}
async function loadWiki(s) {
  const box = $('#wiki');
  const show = w => { if (w && w.extract && box) box.innerHTML = `<p style="font-size:15px;color:var(--ink)">${esc(w.extract)}</p><a href="${esc(w.url)}" target="_blank" rel="noopener">Lire plus sur Wikipédia</a>`; };
  if (s.wiki) return show(s.wiki);
  for (const t of [s.race || '', s.sci, s.nom].filter(Boolean)) {
    try {
      const r = await fetch('https://fr.wikipedia.org/api/rest_v1/page/summary/' + encodeURIComponent(t.replace(/ /g, '_')));
      if (!r.ok) continue;
      const j = await r.json();
      if (j.type === 'disambiguation' || !j.extract) continue;
      const url = j.content_urls?.mobile?.page || j.content_urls?.desktop?.page || '';
      if (!/^https:\/\//.test(url)) continue;
      s.wiki = { extract: j.extract, url };
      saveSp(s).catch(() => {});
      return show(s.wiki);
    } catch { return; }
  }
}
function askDelete(sid, s) {
  const last = spSightings(s.id).length === 1;
  sheet(`<h2 style="margin-bottom:8px">Supprimer cette observation ?</h2>
    <p>${last ? `C'est la seule observation de <b>${esc(s.nom)}</b> : l'espèce sera retirée de ton VivaDex.` : 'La photo et la position de cette observation seront effacées.'}</p>
    <div class="row"><button class="btn alt" id="no">Annuler</button><button class="btn" style="background:#b3261e" id="yes">Supprimer</button></div>`);
  $('#no').onclick = () => openSpecies(s.id);
  $('#yes').onclick = async () => {
    try {
      await both((sp, si) => { si.delete(sid); if (last) sp.delete(s.id); });
    } catch { return toast("Impossible de supprimer pour le moment."); }
    if (urls.has(sid)) { URL.revokeObjectURL(urls.get(sid)); urls.delete(sid); }
    SI = SI.filter(x => x.id !== sid);
    if (last) SP = SP.filter(x => x.id !== s.id);
    else if (s.cover === sid) { delete s.cover; saveSp(s).catch(() => {}); }
    touch(); refresh(); closeSheet(); toast('Observation supprimée.');
  };
}

/* ---------- Profil ---------- */
function renderProfile() {
  const xp = xpTotal(), L = levelOf(xp), a = needFor(L), b = needFor(L + 1);
  const p = Math.round((xp - a) / (b - a) * 100);
  $('#lvlnum').textContent = L;
  $('#ring').style.setProperty('--p', p);
  $('#title').textContent = TITLES[Math.min(L - 1, TITLES.length - 1)];
  $('#xpbar').style.width = p + '%';
  $('#xptxt').textContent = `${xp} XP · encore ${b - xp} XP pour le niveau ${L + 1}`;
  $('#st-sp').textContent = SP.length;
  $('#st-ob').textContent = realSI().length;
  $('#st-ca').textContent = new Set(SP.map(s => s.cat)).size;
  const max = Math.max(1, ...CATS.map(([c]) => catCount(c)));
  $('#catbars').innerHTML = CATS.map(([c, n]) => `<div class="catrow"><span>${n}</span><div class="bar"><i style="width:${catCount(c) / max * 100}%"></i></div><em>${catCount(c)}</em></div>`).join('');
  $('#badges').innerHTML = BADGES.map(g => `<div class="badge ${g.ok() ? '' : 'off'}">${badgeSvg(g.i)}<b>${g.n}</b>${g.d}</div>`).join('');
}
$('#son').onchange = e => { LS.set('son', e.target.checked); if (e.target.checked) play([659, 880]); };
$('#savekey').onclick = () => {
  const ok = LS.set('key', $('#key').value.trim());
  LS.set('model', $('#model').value.trim() || DEFAULT_MODEL);
  toast(ok ? 'Clé enregistrée.' : "Impossible d'enregistrer la clé (stockage plein ou navigation privée).");
};
$('#testkey').onclick = async () => {
  LS.set('key', $('#key').value.trim());
  LS.set('model', $('#model').value.trim() || DEFAULT_MODEL);
  if (!LS.get('key', '')) return toast("Colle d'abord ta clé.");
  toast('Test en cours…');
  const t = Date.now();
  try { await gemini([{ text: 'Réponds en JSON : {"ok":true}' }]); toast(`La clé fonctionne ! Réponse en ${((Date.now() - t) / 1000).toFixed(1).replace('.', ',')} s.`, true); }
  catch (e) { toast(e.message); }
};

/* ---------- Sauvegarde ---------- */
const DAY = 86400000;
const plur = (n, mot) => `${n} ${mot}${n > 1 ? 's' : ''}`;
const blobToData = b => new Promise((r, j) => { const f = new FileReader(); f.onload = () => r(f.result); f.onerror = () => j(f.error); f.readAsDataURL(b); });
// Le fichier est un JSON normal, avec une trouvaille par ligne : on peut le lire petit à petit, même s'il est énorme.
// La clé Gemini n'y est jamais : seuls les champs listés ici sont écrits.
async function buildBackup() {
  const si = SI.slice();
  const head = { app: 'vivadex', v: 2, date: Date.now(), xp: xpTotal(), niveau: levelOf(xpTotal()), badges: BADGES.filter(b => b.ok()).map(b => b.id), reg: LS.get('reg', false), local: localData(), species: SP };
  const parts = [JSON.stringify(head).slice(0, -1) + ',"sightings":[\n'];
  for (let i = 0; i < si.length; i++) {
    const { lot, ...s } = si[i];
    parts.push(new Blob([JSON.stringify({ ...s, photo: s.photo ? await blobToData(s.photo) : null, thumb: s.thumb ? await blobToData(s.thumb) : null }) + (i < si.length - 1 ? ',\n' : '\n')]));
  }
  parts.push(']}');
  return new Blob(parts, { type: 'application/json' });
}
const maxId = () => SI.reduce((m, s) => Math.max(m, s.id), 0);
let exporting = false;
async function doExport() {
  if (!SI.length) return toast('Rien à sauvegarder pour le moment.');
  if (exporting) return;
  exporting = true;
  toast('Préparation de la sauvegarde…');
  const top = maxId();
  try {
    const blob = await buildBackup();
    const d = new Date(), name = `vivadex-sauvegarde-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.json`;
    const file = new File([blob], name, { type: 'application/json' });
    let done = false;
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: 'Sauvegarde VivaDex' }); done = true; } catch (e) { if (e.name === 'AbortError') return; }
    }
    if (!done) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = name; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    }
    LS.set('exp', { date: Date.now(), max: top });
    toast(`Sauvegarde créée : ${name}`, true);
    refresh();
  } catch { toast("La sauvegarde a raté. Libère de la place puis réessaie."); }
  finally { exporting = false; }
}
$('#export').onclick = doExport;

/* Rappel : 10 nouvelles trouvailles, ou 14 jours avec au moins une nouvelle. */
function exportDue() {
  const e = LS.get('exp', null) || { date: LS.get('debut', Date.now()), max: 0 };
  const neuves = SI.filter(s => s.id > e.max).length, jours = Math.floor((Date.now() - e.date) / DAY);
  return { neuves, jours, due: (neuves >= 10 || (neuves > 0 && jours >= 14)) && Date.now() > LS.get('pause', 0) };
}
/* Place restante et protection du stockage par le navigateur. */
let space = { used: 0, quota: 0, low: false, safe: false };
async function checkSpace(ask) {
  const st = navigator.storage;
  if (!st) return;
  try {
    if (st.persisted) space.safe = await st.persisted();
    if (ask && !space.safe && st.persist) space.safe = await st.persist();
    const e = await st.estimate();
    space.used = e.usage || 0; space.quota = e.quota || 0;
    space.low = space.quota > 0 && (space.used / space.quota > .85 || space.quota - space.used < 100 * 1048576);
  } catch {}
  renderNotices();
}
function renderNotices() {
  const x = exportDue();
  const html = (space.low ? `<div class="notice bad"><b>Ton téléphone est presque plein</b><p>De nouvelles photos risquent de ne plus pouvoir s'enregistrer. Exporte ta collection, puis libère de la place.</p><div class="row"><button class="btn" data-exp>Exporter</button></div></div>` : '') +
    (x.due ? `<div class="notice"><b>Pense à sauvegarder ta collection</b><p>${plur(x.neuves, 'trouvaille')} depuis ta dernière sauvegarde${x.jours >= 1 ? `, il y a ${plur(x.jours, 'jour')}` : ''}.</p><div class="row"><button class="btn" data-exp>Exporter</button><button class="btn alt" data-pause>Plus tard</button></div></div>` : '');
  for (const b of document.querySelectorAll('.notices')) b.innerHTML = html;
  const e = LS.get('exp', null), mo = n => n >= 1e9 ? (n / 1e9).toFixed(1).replace('.', ',') + ' Go' : Math.max(1, Math.round(n / 1e6)) + ' Mo';
  $('#saveinfo').textContent = `${e ? 'Dernière sauvegarde : ' + new Date(e.date).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }) + '.' : 'Aucune sauvegarde pour le moment.'}${space.quota ? ` Place utilisée : ${mo(space.used)}.` : ''} ${space.safe ? 'Stockage protégé par le téléphone.' : "Stockage pas encore protégé : installe VivaDex sur l'écran d'accueil pour aider."}`;
}
for (const b of document.querySelectorAll('.notices')) b.onclick = e => {
  if (e.target.closest('[data-exp]')) doExport();
  if (e.target.closest('[data-pause]')) { LS.set('pause', Date.now() + 2 * DAY); renderNotices(); }
};

/* ----- Import ----- */
const badFile = m => Object.assign(new Error(m), { fichier: true });
async function* fileLines(file) {
  const rd = file.stream().getReader(), dec = new TextDecoder();
  let buf = [];
  for (;;) {
    const { done, value } = await rd.read();
    const t = done ? dec.decode() : dec.decode(value, { stream: true });
    const l = t.split('\n');
    buf.push(l[0]);
    for (let i = 1; i < l.length; i++) { yield buf.join(''); buf = [l[i]]; }
    if (done) { const r = buf.join(''); if (r) yield r; return; }
  }
}
// Lit la sauvegarde et appelle each() pour chaque trouvaille. Renvoie l'en-tête.
async function readBackup(file, each) {
  let head = null, end = false;
  const parse = t => { try { return JSON.parse(t); } catch { throw badFile('Ce fichier est abîmé ou incomplet.'); } };
  const check = h => {
    if (!h || h.app !== 'vivadex' || !Array.isArray(h.species)) throw badFile("Ce fichier n'est pas une sauvegarde VivaDex.");
    if (+h.v > 2) throw badFile("Cette sauvegarde vient d'une version plus récente. Mets VivaDex à jour.");
    return h;
  };
  for await (const line of fileLines(file)) {
    if (!head) {
      if (!line.trimEnd().endsWith('"sightings":[')) break; // ancien format
      head = check(parse(line + ']}'));
    } else if (line.trim() === ']}') end = true;
    else if (line.trim()) await each(parse(line.trim().replace(/,$/, '')));
  }
  if (head) { if (!end) throw badFile('Ce fichier est incomplet : il a sûrement été coupé pendant la copie.'); return head; }
  let d; try { d = JSON.parse(await file.text()); } catch { throw badFile("Ce fichier n'est pas une sauvegarde VivaDex."); }
  check(d);
  if (!Array.isArray(d.sightings)) throw badFile("Ce fichier n'est pas une sauvegarde VivaDex.");
  for (const s of d.sightings) await each(s);
  return d;
}
const IMG = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/;
const dataSize = u => { const n = u.length - u.indexOf(',') - 1; return n / 4 * 3 - (u.endsWith('==') ? 2 : u.endsWith('=') ? 1 : 0); };
const str = (v, n = 120) => typeof v === 'string' || typeof v === 'number' ? String(v).trim().slice(0, n) : '';
// Trouvaille lue dans un fichier : vérifiée champ par champ (null si inutilisable).
function cleanSighting(s) {
  if (!s || typeof s !== 'object' || !Number.isFinite(s.date)) return null;
  const photo = typeof s.photo === 'string' && IMG.test(s.photo) ? s.photo : null, thumb = typeof s.thumb === 'string' && IMG.test(s.thumb) ? s.thumb : photo;
  if (!thumb) return null;
  const geo = Number.isFinite(s.lat) && Number.isFinite(s.lng) && Math.abs(s.lat) <= 90 && Math.abs(s.lng) <= 180;
  const o = { speciesId: str(s.speciesId, 200) || null, date: s.date, lat: geo ? s.lat : null, lng: geo ? s.lng : null, acc: geo && Number.isFinite(s.acc) ? s.acc : null, photo, thumb };
  if (geo && s.manuel) o.manuel = true;
  if (s.pending || !o.speciesId) {
    o.pending = true; o.speciesId = null;
    if (s.note) o.note = str(s.note, 200);
    if (Array.isArray(s.choix)) o.choix = s.choix.slice(0, 3).map(c => ({ nom: str(c && c.nom, 80), scientifique: str(c && c.scientifique, 80), categorie: CATN[c && c.categorie] ? c.categorie : 'invertebre', confiance: Math.max(0, Math.min(100, +(c && c.confiance) || 0)) })).filter(c => c.nom);
  }
  return o;
}
function cleanSpecies(s) {
  if (!s || typeof s.id !== 'string' || !s.id || s.id.startsWith('__') || !str(s.nom)) return null;
  const o = { id: s.id.slice(0, 200), num: Math.max(1, Math.round(+s.num) || 1), nom: str(s.nom), sci: str(s.sci), race: str(s.race), cat: CATN[s.cat] ? s.cat : 'invertebre', domestique: !!s.domestique, rarete: RAR[s.rarete] ? s.rarete : 'commune' };
  for (const k of INFO_KEYS) o[k] = str(s[k], 2000);
  o.stats = cleanStats(s.stats); o.danger = cleanDanger(s.danger); o.doree = !!s.doree;
  if (Number.isFinite(s.firstSeen)) o.firstSeen = s.firstSeen;
  if (Number.isFinite(s.cover)) o.cover = s.cover;
  if (s.wiki && /^https:\/\//.test(s.wiki.url || '') && s.wiki.extract) o.wiki = { extract: str(s.wiki.extract, 5000), url: str(s.wiki.url, 500) };
  return o;
}
// Deux trouvailles sont la même si elles ont la même date (à la milliseconde) et la même miniature.
const keyOf = (date, size) => date + '|' + size;
async function planImport(file) {
  const plan = { file, items: [], bad: 0, seen: new Set() };
  const head = await readBackup(file, raw => {
    const s = cleanSighting(raw);
    if (!s) { plan.bad++; return; }
    const key = keyOf(s.date, dataSize(s.thumb));
    if (plan.seen.has(key)) return;
    plan.seen.add(key);
    plan.items.push({ key, speciesId: s.speciesId, pending: !!s.pending });
  });
  plan.head = head;
  plan.species = new Map(head.species.map(cleanSpecies).filter(Boolean).map(s => [s.id, s]));
  for (const i of plan.items) if (!i.pending && !plan.species.has(i.speciesId)) i.pending = true;
  if (!plan.items.length) throw badFile('Cette sauvegarde est vide.');
  const mine = new Map(SI.map(s => [keyOf(s.date, s.thumb ? s.thumb.size : 0), s]));
  plan.dup = plan.items.filter(i => mine.has(i.key)).length;
  plan.mine = mine;
  return plan;
}
let importing = false;
$('#importbtn').onclick = () => $('#importfile').click();
$('#importfile').onchange = async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f || importing) return;
  sheet(`<div class="spin"></div><p style="text-align:center">Je vérifie le fichier…</p>`);
  try { await ready; showImport(await planImport(f)); }
  catch (er) { closeSheet(); toast(er.fichier ? er.message + " Rien n'a été changé." : "Impossible de lire ce fichier. Rien n'a été changé."); }
};
function showImport(plan) {
  const real = plan.items.filter(i => !i.pending).length, mys = plan.items.length - real, or = [...plan.species.values()].filter(s => s.doree).length, n = plan.items.length - plan.dup;
  const xp = [...plan.species.values()].reduce((t, s) => t + RAR[s.rarete].xp * (s.doree ? 2 : 1), 0) + 10 * Math.max(0, real - plan.species.size);
  sheet(`<h2>Importer une sauvegarde</h2>
    <div class="facts"><div class="fact w"><span>Date de la sauvegarde</span>${plan.head.date ? esc(fmtDate(+plan.head.date)) : 'Ancienne version, date inconnue'}</div>
      <div class="fact"><span>Dans le fichier</span>${plur(plan.species.size, 'espèce')}<br>${plur(real, 'trouvaille')}${mys ? '<br>' + plur(mys, 'mystère') : ''}${or ? '<br>' + plur(or, 'carte dorée').replace('carte dorées', 'cartes dorées') : ''}<br>${xp} XP · niveau ${levelOf(xp)}${Array.isArray(plan.head.badges) ? '<br>' + plur(plan.head.badges.length, 'badge') : ''}</div>
      <div class="fact"><span>Sur ce téléphone</span>${plur(SP.length, 'espèce')}<br>${plur(realSI().length, 'trouvaille')}${mysteries().length ? '<br>' + plur(mysteries().length, 'mystère') : ''}<br>${xpTotal()} XP · niveau ${levelOf(xpTotal())}</div></div>
    ${plan.bad ? `<p class="danger d-attention">${plur(plan.bad, 'trouvaille')} du fichier ${plan.bad > 1 ? 'sont abîmées et seront ignorées' : 'est abîmée et sera ignorée'}.</p>` : ''}
    ${SI.length ? `<p><b>Fusionner</b> ajoute ${plur(n, 'trouvaille')}${plan.dup ? ` (${plan.dup} déjà là, pas de doublon)` : ''} et garde tout ce que tu as.<br><b>Remplacer</b> efface ta collection actuelle et met celle du fichier.</p>` : ''}
    <div class="row"><button class="btn sun wide" id="imerge">${SI.length ? 'Fusionner' : 'Importer'}</button></div>
    <div class="row">${SI.length ? '<button class="btn alt" id="ireplace">Remplacer…</button>' : ''}<button class="btn alt" id="icancel">Annuler</button></div>`);
  $('#icancel').onclick = closeSheet;
  $('#imerge').onclick = () => applyImport(plan, false);
  if ($('#ireplace')) $('#ireplace').onclick = () => {
    sheet(`<h2>Remplacer ta collection ?</h2><p>${plur(SP.length, 'espèce')} et ${plur(SI.length, 'photo')} de ce téléphone seront effacées définitivement, puis remplacées par celles du fichier.</p>
      <div class="row"><button class="btn sun wide" id="iexp">Exporter d'abord ma collection</button></div>
      <div class="row"><button class="btn alt" id="iback">Retour</button><button class="btn" style="background:#b3261e" id="iyes">Tout remplacer</button></div>`);
    $('#iexp').onclick = doExport; $('#iback').onclick = () => showImport(plan); $('#iyes').onclick = () => applyImport(plan, true);
  };
}
/* Import sans risque : les nouvelles photos sont d'abord copiées à côté (marquées « lot »), puis tout bascule
   en une seule opération. Si ça coupe avant, load() retire la copie et ta collection n'a pas bougé. */
async function applyImport(plan, replace) {
  if (importing) return;
  importing = true;
  const lot = Date.now() + '-' + Math.random().toString(36).slice(2), total = plan.items.length;
  sheet(`<div class="spin"></div><p style="text-align:center" id="iprog">Import en cours…</p><p class="note" style="text-align:center">Garde VivaDex ouvert.</p>`);
  try {
    const oldIds = SI.map(s => s.id), newId = new Map(), spMap = new Map(), ups = [], used = new Set(), seen = new Set();
    for (const [id, s] of plan.species) { const e = replace ? null : SP.find(x => x.id === id) || findSp({ nom: s.nom, scientifique: s.sci, race: s.race }); spMap.set(id, e ? e.id : id); }
    await put('species', { id: '__import', lot });
    let n = 0;
    await readBackup(plan.file, async raw => {
      const s = cleanSighting(raw);
      if (!s) return;
      const key = keyOf(s.date, dataSize(s.thumb));
      if (seen.has(key)) return;
      seen.add(key);
      if (s.speciesId && !plan.species.has(s.speciesId)) { s.pending = true; s.speciesId = null; }
      const src = s.speciesId;
      if (src) s.speciesId = spMap.get(src);
      const mine = replace ? null : plan.mine.get(key);
      if (mine) {
        newId.set(raw.id, mine.id);
        if (mine.pending && !s.pending) { ups.push({ ...mine, speciesId: s.speciesId, pending: undefined, choix: undefined, note: undefined }); used.add(src); }
        return;
      }
      if (src) used.add(src);
      const same = s.photo === s.thumb;
      s.thumb = await (await fetch(s.thumb)).blob();
      s.photo = same ? s.thumb : s.photo ? await (await fetch(s.photo)).blob() : null;
      newId.set(raw.id, await put('sightings', { ...s, lot }));
      if ($('#iprog')) $('#iprog').textContent = `Import en cours… ${++n} sur ${total}`;
    });
    let num = replace ? 0 : SP.reduce((m, s) => Math.max(m, s.num), 0);
    const puts = [];
    const vide = !SP.length; // téléphone vide : on garde les numéros d'origine
    for (const [id, s] of [...plan.species].sort((x, y) => x[1].num - y[1].num)) {
      if (s.cover != null) { if (newId.has(s.cover)) s.cover = newId.get(s.cover); else delete s.cover; }
      const e = replace ? null : SP.find(x => x.id === spMap.get(id));
      if (e) { // déjà là : la tienne est gardée, on complète seulement ce qui manque
        const c = { ...e, doree: !!(e.doree || s.doree) };
        for (const k of [...INFO_KEYS, 'danger', 'wiki']) if (!c[k] && s[k]) c[k] = s[k];
        if (!(c.stats || []).length && s.stats.length) c.stats = s.stats;
        if (s.firstSeen && (!c.firstSeen || s.firstSeen < c.firstSeen)) c.firstSeen = s.firstSeen;
        puts.push(c);
      } else if (replace) puts.push(s);
      else if (used.has(id)) puts.push(vide ? s : { ...s, num: ++num });
    }
    await both((a, b) => {
      const m = a.get('__import');
      m.onsuccess = () => {
        if (!m.result || m.result.lot !== lot) return a.transaction.abort();
        if (replace) { a.clear(); oldIds.forEach(i => b.delete(i)); } else a.delete('__import');
        puts.forEach(s => a.put(s)); ups.forEach(s => b.put(s));
      };
    });
    const h = plan.head;
    if (h.local && Array.isArray(h.local.especes) && (replace || !localData())) LS.set('local', { region: str(h.local.region, 60), lat: +h.local.lat || 0, lng: +h.local.lng || 0, date: +h.local.date || 0, especes: cleanLocal(h.local.especes) });
    if (h.reg) LS.set('reg', true);
    await load();
    if (replace || !oldIds.length) LS.set('exp', { date: +h.date || Date.now(), max: maxId() });
    closeSheet(); refresh(); fitAll();
    toast(replace ? 'Collection remplacée.' : plan.dup === total ? 'Tout était déjà là : rien à ajouter.' : `Import terminé : ${plur(total - plan.dup, 'trouvaille')} en plus.`, true);
  } catch {
    await load(); // retire la copie inachevée
    closeSheet(); refresh(); toast("L'import a raté (téléphone plein ?). Ta collection n'a pas été changée.");
  } finally { importing = false; }
}

/* ---------- Photo ---------- */
// Décode la photo une seule fois (avec des solutions de secours pour les vieux téléphones).
async function decodeImage(file) {
  try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch {}
  try { return await createImageBitmap(file); } catch {}
  const url = URL.createObjectURL(file);
  try { const img = new Image(); img.src = url; await img.decode(); return img; } finally { URL.revokeObjectURL(url); }
}
async function makeImages(file) {
  const src = await decodeImage(file);
  const W = src.naturalWidth || src.width, H = src.naturalHeight || src.height;
  const out = async (max, q) => {
    const k = Math.min(1, max / Math.max(W, H));
    const c = document.createElement('canvas');
    c.width = Math.round(W * k); c.height = Math.round(H * k);
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    const b = await new Promise(r => c.toBlob(r, 'image/jpeg', q));
    c.width = c.height = 0;
    if (!b) throw new Error('image');
    return b;
  };
  try { return { big: await out(1280, .82), thumb: await out(360, .75) }; }
  finally { if (src.close) src.close(); }
}
// Version réduite pour l'envoi à l'IA (1024 px au plus) : plus rapide et moins de données mobiles.
async function forUpload(blob) {
  try {
    const b = await createImageBitmap(blob), k = Math.min(1, 1024 / Math.max(b.width, b.height));
    const c = document.createElement('canvas'); c.width = Math.round(b.width * k); c.height = Math.round(b.height * k);
    c.getContext('2d').drawImage(b, 0, 0, c.width, c.height); b.close();
    const out = await new Promise(r => c.toBlob(r, 'image/jpeg', .8));
    return out && out.size < blob.size ? out : blob;
  } catch { return blob; }
}
// Lit la date et la position GPS cachées dans une photo JPEG (données EXIF), si elles y sont.
async function readExif(file) {
  try {
    const v = new DataView(await file.slice(0, 256 * 1024).arrayBuffer());
    if (v.getUint16(0) !== 0xFFD8) return null;
    let o = 2;
    while (o + 10 < v.byteLength) {
      const m = v.getUint16(o), len = v.getUint16(o + 2);
      if (m === 0xFFE1 && v.getUint32(o + 4) === 0x45786966) return parseTiff(v, o + 10);
      if ((m & 0xFF00) !== 0xFF00 || m === 0xFFDA) break;
      o += 2 + len;
    }
  } catch {}
  return null;
}
function parseTiff(v, t) {
  const le = v.getUint16(t) === 0x4949;
  const u16 = p => v.getUint16(p, le), u32 = p => v.getUint32(p, le);
  const ifd = off => { const out = {}, n = u16(t + off); for (let i = 0; i < n; i++) { const e = t + off + 2 + i * 12; out[u16(e)] = e; } return out; };
  const rat = p => u32(p) / (u32(p + 4) || 1);
  const ascii = e => { const n = u32(e + 4), p = n > 4 ? t + u32(e + 8) : e + 8; let s = ''; for (let i = 0; i < n - 1; i++) s += String.fromCharCode(v.getUint8(p + i)); return s; };
  const res = {}, i0 = ifd(u32(t + 4));
  if (i0[0x8769]) {
    const e = ifd(u32(i0[0x8769] + 8))[0x9003];
    const m = e && ascii(e).match(/(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/);
    if (m) res.date = new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime();
  }
  if (i0[0x8825]) {
    const g = ifd(u32(i0[0x8825] + 8));
    const dms = e => { const p = t + u32(e + 8); return rat(p) + rat(p + 8) / 60 + rat(p + 16) / 3600; };
    if (g[2] && g[4]) {
      let lat = dms(g[2]), lng = dms(g[4]);
      if (g[1] && ascii(g[1]) === 'S') lat = -lat;
      if (g[3] && ascii(g[3]) === 'W') lng = -lng;
      if (isFinite(lat) && isFinite(lng) && (lat || lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) res.pos = { lat, lng, acc: null };
    }
  }
  return res;
}
$('#shoot').onclick = () => $('#cam').click();
$('#gallery').onclick = e => { e.preventDefault(); $('#gal').click(); };
for (const id of ['#cam', '#gal']) $(id).onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) capture(f, id === '#gal'); };

let pend = null, capToken = null;
/* Une photo prise est enregistrée tout de suite (p.rec), avant même l'analyse : si l'appli se ferme
   ou si l'analyse rate, elle reste en mystère. Seul un « Ne pas garder » l'efface. */
function saveDraft(p) {
  return (async () => {
    await ready;
    const s = { speciesId: null, pending: true, date: p.date, lat: null, lng: null, acc: null, photo: p.big, thumb: p.thumb };
    s.id = await put('sightings', s);
    p.rec = s;
    p.posP.then(pos => {
      if (!pos || p.gone || s.lat != null) return;
      Object.assign(s, { lat: pos.lat, lng: pos.lng, acc: pos.acc });
      put('sightings', s).then(() => { if (SI.includes(s)) refresh(); }).catch(() => {});
    });
  })().catch(() => {});
}
const endPend = p => { if (pend === p) pend = null; URL.revokeObjectURL(p.preview); };
// Feuille fermée sans choisir : la photo est gardée en mystère.
function dropPend(p) { if (p && pend === p) { endPend(p); if (p.fresh) adopt(p, 'Photo gardée en mystère dans ton VivaDex.'); } }
async function adopt(p, msg) {
  await p.saved;
  if (!p.rec) await (p.saved = saveDraft(p));
  if (!p.rec) return storageFail(p, () => adopt(p, msg));
  p.fresh = false;
  if (!SI.includes(p.rec)) SI.push(p.rec);
  touch(); refresh(); toast(msg);
}
// « Ne pas garder » : efface vraiment la photo (sauf si c'était déjà un mystère).
async function discard(p) {
  if (!p) return;
  endPend(p);
  if (!p.fresh) return;
  p.gone = true;
  await p.saved;
  if (p.rec) await del('sightings', p.rec.id).catch(() => {});
}
// Téléphone plein : on garde la photo à l'écran et on propose de la mettre dans les fichiers.
function storageFail(p, retry) {
  const url = URL.createObjectURL(p.big || p.thumb);
  sheet(`<img class="hero" src="${url}" alt=""><h2 style="margin:14px 0 6px">Impossible d'enregistrer</h2>
    <p>Le téléphone est sûrement plein. Libère de la place puis réessaie, ou garde la photo dans tes fichiers.</p>
    <div class="row"><button class="btn" id="retry">Réessayer</button><a class="btn alt" id="dlphoto" href="${url}" download="vivadex-photo.jpg">Garder dans mes fichiers</a></div>`, () => {
    if (pend === p) endPend(p);
    if (p.rec && p.rec.pending && !SI.includes(p.rec)) { p.fresh = false; SI.push(p.rec); touch(); refresh(); }
  }, [url]);
  $('#retry').onclick = () => { closeSheet(); retry(); };
}
async function capture(file, fromGallery) {
  if (importing) return toast("Attends la fin de l'import.");
  stopPlace();
  const tok = {}, old = pend; // old : photo ratée qu'on est en train de reprendre
  capToken = tok;
  sheet(`<div class="spin"></div><p style="text-align:center">Préparation de la photo…</p>`, () => { if (capToken === tok) capToken = null; dropPend(old); });
  let imgs, exif = null;
  try { [imgs, exif] = await Promise.all([makeImages(file), fromGallery ? readExif(file) : null]); }
  catch { if (capToken === tok) { capToken = null; closeSheet(); toast("Impossible de lire cette photo. Essaie avec une autre."); } return; }
  if (capToken !== tok) return; // annulé pendant la préparation
  capToken = null;
  if (old) discard(old); // la nouvelle photo est lisible : elle remplace la ratée
  let date = Date.now(), posP;
  if (fromGallery) {
    date = (exif && exif.date) || file.lastModified || Date.now();
    // Vieille photo sans GPS : on ne met pas la position actuelle, elle serait fausse.
    posP = exif && exif.pos ? Promise.resolve(exif.pos) : Date.now() - date < 30 * 60 * 1000 ? getPos() : Promise.resolve(null);
  } else posP = getPos();
  pend = { big: imgs.big, thumb: imgs.thumb, date, posP, preview: URL.createObjectURL(imgs.thumb), fresh: true, rec: null, fromGallery };
  pend.saved = saveDraft(pend);
  if (!LS.get('key', '')) return noKey();
  if (!navigator.onLine) return keepMystery();
  identify();
}

/* ---------- Mode sans réseau : les mystères ---------- */
async function keepMystery() {
  const p = pend;
  if (!p) return;
  endPend(p);
  closeSheet();
  if (!p.fresh) return toast("Toujours pas de réseau. Le mystère t'attend dans le VivaDex.");
  await adopt(p, "Pas de réseau : photo gardée en mystère. Je l'identifierai dès que le réseau revient.");
}
function mysteryPend(s) {
  return { big: s.photo, thumb: s.thumb, date: s.date, posP: Promise.resolve(s.lat != null ? { lat: s.lat, lng: s.lng, acc: s.acc } : null), preview: URL.createObjectURL(s.thumb), fresh: false, rec: s, saved: Promise.resolve() };
}
function openMystery(sid) {
  const s = SI.find(x => x.id === sid && x.pending);
  if (!s) return;
  const img = URL.createObjectURL(s.photo || s.thumb);
  sheet(`<img class="hero" src="${img}" alt="">
    <div class="big">Mystère à identifier</div>
    <p style="margin:4px 0">Photo du ${esc(fmtDate(s.date))}${s.lat != null ? '' : ' (sans position GPS)'}.</p>
    ${s.note ? `<p>${esc(s.note)}</p>` : ''}
    ${s.choix && s.choix.length ? `${s.choix.some(c => noEat(c.categorie)) ? NOEAT : ''}<p style="margin:10px 0 0"><b>VivaDex hésite. C'est lequel ?</b></p>${choiceBtns(s.choix)}` : ''}
    <div class="row">${LS.get('key', '') ? `<button class="btn sun" id="mid">${s.choix || s.note ? "Relancer l'analyse" : 'Identifier maintenant'}</button>` : ''}<button class="btn alt" id="mname">Écrire le nom moi-même</button></div>
    <div class="row"><button class="btn alt wide" id="mpl">${s.lat == null ? 'Placer sur la carte' : "Déplacer l'épingle"}</button></div>
    <div class="row"><button class="btn alt" id="mx">Fermer</button><button class="btn" style="background:#b3261e" id="mdel">Supprimer</button></div>`, null, [img]);
  const go = fn => { pend = mysteryPend(s); fn(); };
  if ($('#mid')) $('#mid').onclick = () => go(() => navigator.onLine ? identify() : keepMystery());
  onChoice(s.choix, c => LS.get('key', '') ? go(() => navigator.onLine ? identify(c) : keepMystery()) : toast('Ajoute ta clé Gemini dans Profil.'));
  $('#mname').onclick = () => go(manualForm);
  $('#mpl').onclick = () => startPlace(s);
  $('#mx').onclick = closeSheet;
  $('#mdel').onclick = async () => {
    try { await del('sightings', s.id); } catch { return toast("Impossible de supprimer pour le moment."); }
    if (urls.has(s.id)) { URL.revokeObjectURL(urls.get(s.id)); urls.delete(s.id); }
    SI = SI.filter(x => x.id !== s.id);
    touch(); closeSheet(); refresh(); toast('Mystère supprimé.');
  };
}
// Dès qu'il y a du réseau, identifie les mystères tout seul (si l'IA est assez sûre d'elle).
let resolving = false;
async function autoResolve(manual) {
  if (resolving || importing || !LS.get('key', '') || !navigator.onLine) { if (manual && !navigator.onLine) toast('Pas de réseau pour le moment.'); return; }
  // Ceux où l'IA a déjà hésité attendent le choix du joueur (inutile de gâcher le quota gratuit).
  const list = mysteries().filter(s => !s.choix && !s.note);
  if (!list.length) { if (manual) toast("VivaDex hésite sur ces photos : ouvre-les pour choisir."); return; }
  resolving = true;
  if (manual) toast(`J'identifie ${list.length} mystère${list.length > 1 ? 's' : ''}…`);
  let solved = 0, left = 0;
  for (const s of list) {
    // Supprimé, déjà identifié, ou ouvert à l'écran en ce moment : on n'y touche pas.
    if (!SI.includes(s) || !s.pending || (pend && pend.rec === s)) continue;
    const p = mysteryPend(s);
    try {
      const r = await askGemini(p);
      URL.revokeObjectURL(p.preview);
      if (r.etat === 'ok' && r.confiance >= CONF.sur) {
        if (pend && pend.rec === s) continue;
        const info = await commit(r, p);
        if (info) { solved++; celebrate(info, false, 'Mystère résolu : '); }
      } else { left++; await remember(p, r); }
    } catch (e) {
      URL.revokeObjectURL(p.preview);
      if (manual) toast(e.code ? e.message : "Impossible d'enregistrer. Le téléphone est peut-être plein.");
      if (e.code === 'json') { left++; continue; } // une réponse ratée ne bloque pas les autres mystères
      break;
    }
  }
  resolving = false;
  refresh();
  if (left && (manual || solved)) toast(`${left} mystère${left > 1 ? 's' : ''} trop difficile${left > 1 ? 's' : ''} : ouvre-le${left > 1 ? 's' : ''} dans le VivaDex pour l'identifier toi-même.`);
}
addEventListener('online', () => setTimeout(() => autoResolve(false), 1500));
// Retour sur l'appli (téléphone rallumé, réseau retrouvé entre-temps).
document.addEventListener('visibilitychange', () => { if (!document.hidden && SI.some(s => s.pending)) setTimeout(() => autoResolve(false), 1000); });
function noKey() {
  const p = pend;
  sheet(`<img class="hero" src="${p.preview}" alt="">
    <h2 style="margin:14px 0 6px">Ajoute ta clé Gemini</h2>
    <p>Pour que VivaDex devine tout seul ce que tu as photographié, il faut une clé gratuite. Ça prend 2 minutes, c'est expliqué dans Profil.</p>
    <div class="row"><button class="btn sun" id="gokey">Ajouter ma clé</button><button class="btn alt" id="manual">Écrire le nom moi-même</button></div>`, () => dropPend(p));
  $('#gokey').onclick = goKey;
  $('#manual').onclick = manualForm;
}
function manualForm() {
  const p = pend;
  sheet(`<h2 style="margin-bottom:6px">C'est quoi ?</h2>
    <label class="f" for="mn">Nom (ex : Renard roux, Berger allemand)</label><input class="i" id="mn">
    <label class="f" for="mc">Catégorie</label><select class="i" id="mc">${CATS.map(([c, n]) => `<option value="${c}">${n}</option>`).join('')}</select>
    <label class="f" for="mr">Rareté</label><select class="i" id="mr">${Object.entries(RAR).map(([k, v]) => `<option value="${k}">${v.n}</option>`).join('')}</select>
    <div class="row"><button class="btn alt" id="mx">${noLabel(p)}</button><button class="btn" id="mok">Ajouter</button></div>`, () => dropPend(p));
  pend = p;
  $('#mx').onclick = () => refuse(p);
  $('#mok').onclick = () => {
    const nom = $('#mn').value.trim();
    if (!nom) return toast('Écris un nom.');
    save({ trouve: true, nom, scientifique: nom, race: '', categorie: $('#mc').value, rarete: $('#mr').value });
  };
}

const noLabel = p => p.fresh ? 'Ne pas garder' : 'Annuler';
const refuse = p => { discard(p); closeSheet(); };
async function identify(hint) {
  const p = pend;
  hint = typeof hint === 'string' ? hint : '';
  sheet(`<div class="scan"><img class="hero" src="${p.preview}" alt=""><i></i></div><div class="wait"><div class="flip-b mini">${catSvg('mammifere')}<b>?</b></div></div><p style="text-align:center"><b>VivaDex analyse ta photo…</b><br><span class="sub" id="astate">Qui se cache derrière cette carte ?</span></p>`, () => dropPend(p));
  pend = p;
  let res;
  try { res = await askGemini(p, hint); }
  catch (e) {
    if (pend !== p) return;
    if (e.code === 'offline') return keepMystery();
    sheet(`<img class="hero" src="${p.preview}" alt=""><h2 style="margin:14px 0 6px">Oups</h2><p>${esc(e.message)}</p><p class="note">Ta photo est gardée, tu ne perds rien.</p>
      <div class="row">${e.code === 'cle' ? '<button class="btn sun" id="gokey">Vérifier ma clé</button>' : '<button class="btn sun" id="retry">Réessayer</button>'}<button class="btn alt" id="manual">Écrire le nom moi-même</button></div>
      <div class="row"><button class="btn alt" id="later">Garder pour plus tard</button></div>`, () => dropPend(p));
    pend = p;
    if ($('#retry')) $('#retry').onclick = () => identify(hint);
    if ($('#gokey')) $('#gokey').onclick = goKey;
    $('#manual').onclick = manualForm;
    $('#later').onclick = closeSheet;
    return;
  }
  if (!hint) await remember(p, res);
  if (pend !== p) return;
  if (res.etat !== 'ok') showBad(res);
  else if (!hint && res.confiance < CONF.sur) showChoices(res);
  else showResult(res);
}
const goKey = () => { closeSheet(); nav('profil').then(() => setTimeout(() => $('#key').focus(), 200)); };
// Note sur la photo ce que l'IA a hésité à dire, pour le retrouver si on ferme.
async function remember(p, r) {
  await p.saved;
  const s = p.rec;
  if (!s || p.gone || !s.pending) return;
  delete s.choix; delete s.note;
  if (r.etat !== 'ok') s.note = badText(r);
  else if (r.confiance < CONF.sur) s.choix = r.possibilites;
  await put('sightings', s).catch(() => {});
}
const badText = r => r.etat === 'floue' ? 'La photo est trop floue pour reconnaître quelque chose.' : "Je ne vois pas d'être vivant sur cette photo.";
// Photo floue ou sans être vivant : on propose de la reprendre, aucune carte n'est créée.
function showBad(r) {
  const p = pend;
  sheet(`<img class="hero" src="${p.preview}" alt=""><h2 style="margin:14px 0 6px">${r.etat === 'floue' ? 'Photo trop floue' : "Pas d'être vivant"}</h2>
    <p>${esc(badText(r))}${r.raison ? ' ' + esc(r.raison) : ''}</p><p class="note">Astuce : approche-toi doucement, place l'animal ou la plante au centre et tiens le téléphone bien stable.</p>
    <div class="row"><button class="btn sun wide" id="again">Reprendre la photo</button></div>
    <div class="row"><button class="btn alt" id="cx">${noLabel(p)}</button><button class="btn alt" id="fix">Je sais ce que c'est</button></div>`, () => dropPend(p));
  pend = p;
  $('#again').onclick = () => $(p.fromGallery ? '#gal' : '#cam').click();
  $('#cx').onclick = () => refuse(p);
  $('#fix').onclick = () => correct(r);
}
const choiceBtns = l => `<div class="choices">${l.map((c, i) => `<button class="choice" data-choix="${i}"><b>${esc(c.nom)}</b><span class="sci">${esc(c.scientifique)}</span>${c.confiance ? `<em>${c.confiance} %</em>` : ''}</button>`).join('')}</div>`;
const onChoice = (l, fn) => document.querySelectorAll('#sheetbody [data-choix]').forEach(b => b.onclick = () => { const c = l[+b.dataset.choix]; fn(c.nom + (c.scientifique ? ` (${c.scientifique})` : ''), c); });
// Confiance trop basse : le joueur choisit parmi 3 espèces.
function showChoices(r) {
  const p = pend;
  sheet(`${r.possibilites.some(c => noEat(c.categorie)) ? NOEAT : ''}<img class="hero" src="${p.preview}" alt="">
    <h2 style="margin:14px 0 4px">J'hésite… c'est lequel ?</h2><p class="note" style="margin:0">Je ne suis sûr qu'à ${r.confiance} %. Regarde bien et choisis.</p>
    ${choiceBtns(r.possibilites)}
    <div class="row"><button class="btn alt" id="fix">Aucun des trois</button><button class="btn alt" id="cx">${noLabel(p)}</button></div>`, () => dropPend(p));
  pend = p;
  onChoice(r.possibilites, (txt, c) => slug(c.nom) === slug(r.nom) ? showResult(r) : identify(txt));
  $('#fix').onclick = () => correct({ possibilites: [] });
  $('#cx').onclick = () => refuse(p);
}

async function askGemini(p, hint) {
  const pos = await Promise.race([p.posP, new Promise(r => setTimeout(() => r(null), 4000))]);
  const ctx = [];
  if (pos) ctx.push(`Photo prise vers la latitude ${pos.lat.toFixed(1)}, longitude ${pos.lng.toFixed(1)}.`);
  ctx.push(`Mois : ${new Date(p.date).toLocaleString('fr-FR', { month: 'long' })}.`);
  if (hint) ctx.push(`L'utilisateur indique qu'il s'agit de : « ${hint} ». Fais-lui confiance si c'est plausible et donne les infos pour cet être vivant.`);
  const prompt = `Tu es un naturaliste expert. Identifie l'être vivant principal de cette photo (animal, plante ou champignon) le plus précisément possible : l'espèce exacte, et pour un animal domestique ou d'élevage la race précise (ex : Berger allemand, Maine coon, Frisonne). ${ctx.join(' ')}
Sois honnête sur ta confiance : si plusieurs espèces se ressemblent, baisse-la. Ne devine pas sur une photo floue. Un dessin, une peluche, une statue ou un écran n'est pas un être vivant.
Réponds UNIQUEMENT avec un objet JSON, en français :
{"etat": "ok, floue (photo trop floue, trop sombre ou sujet trop loin pour être reconnu) ou aucun (pas d'être vivant)", "raison": "si etat n'est pas ok : explication courte",
"nom": "nom commun en français (pour un animal domestique : le nom de la race)", "scientifique": "nom latin binomial de l'espèce",
"race": "race ou variété si domestique, sinon chaîne vide",
"categorie": "exactement une valeur parmi : mammifere, oiseau, reptile, amphibien, poisson, insecte, arachnide, invertebre, plante, champignon",
"domestique": true ou false, "confiance": entier de 0 à 100,
"possibilites": [exactement 3 espèces possibles, de la plus à la moins probable, la première étant ta réponse : {"nom": "nom commun français", "scientifique": "nom latin", "categorie": "même liste", "confiance": entier de 0 à 100}],
"rarete": "exactement une valeur parmi : commune, peu-commune, rare, legendaire — à quel point c'est rare de le croiser pour un promeneur à cet endroit (legendaire = exceptionnel, très menacé ou presque introuvable)",
${DANGER_FIELD}}`;
  const data = (await blobToData(await forUpload(p.big || p.thumb))).split(',')[1];
  return readAnswer(await gemini([{ inline_data: { mime_type: 'image/jpeg', data } }, { text: prompt }], ID_SCHEMA, CONF.timeout, () => { const a = $('#astate'); if (a && pend === p) a.textContent = "C'est un peu long… j'essaie une IA plus rapide."; }));
}
// Vérifie et nettoie la réponse : rien de bizarre n'entre dans la collection.
function readAnswer(r) {
  if (!r || typeof r !== 'object' || Array.isArray(r)) throw fail('json');
  const pct = v => Math.max(0, Math.min(100, Math.round(+v || 0)));
  const a = { etat: ['ok', 'floue', 'aucun'].includes(r.etat) ? r.etat : 'ok', raison: str(r.raison, 200) };
  if (a.etat !== 'ok') return a;
  a.nom = str(r.nom, 80); a.scientifique = str(r.scientifique, 80); a.race = str(r.race, 80);
  if (!a.nom) a.nom = a.race || a.scientifique;
  if (!a.nom) throw fail('json');
  a.categorie = CATN[r.categorie] ? r.categorie : 'invertebre';
  a.rarete = RAR[r.rarete] ? r.rarete : 'commune';
  a.domestique = r.domestique === true; a.confiance = pct(r.confiance);
  for (const k of INFO_KEYS) a[k] = str(r[k], 600);
  a.stats = cleanStats(r.stats); a.danger = cleanDanger(r.danger);
  const vus = new Set();
  a.possibilites = [{ nom: a.nom, scientifique: a.scientifique, categorie: a.categorie, confiance: a.confiance }, ...(Array.isArray(r.possibilites) ? r.possibilites : [])]
    .map(x => ({ nom: str(x && x.nom, 80), scientifique: str(x && x.scientifique, 80), categorie: CATN[x && x.categorie] ? x.categorie : a.categorie, confiance: pct(x && x.confiance) }))
    .filter(x => x.nom && !vus.has(slug(x.nom)) && vus.add(slug(x.nom))).slice(0, 3);
  return a;
}

async function showResult(r) {
  const p = pend;
  const known = findSp(r);
  const dg = cleanDanger(r.danger);
  // Carte dorée : un seul tirage par photo, fait ici pour que l'animation dise vrai.
  if (p.gold == null) p.gold = Math.random() < GOLD_CHANCE;
  const gold = known ? !!known.doree : p.gold, gain = RAR[r.rarete].xp * (gold ? 2 : 1);
  await reveal(known ? { nom: known.nom, rarete: RAR[known.rarete] ? known.rarete : 'commune' } : r, p.preview, gold);
  if (pend !== p) return;
  sheet(`${noEat(r.categorie)}${dg ? dangerBox(dg) : ''}<img class="hero" src="${p.preview}" alt="">
    <div class="big">${known ? `Déjà dans ton VivaDex (vu ${spSightings(known.id).length} fois)` : 'Nouvelle espèce !'}</div>
    <h2 class="dname" style="margin-top:4px">${esc(r.nom)}</h2>${gold && !known ? '<span class="goldtag big1">Carte dorée : XP doublés !</span>' : ''}
    <div class="sci">${esc(r.scientifique)}${r.race && r.race !== r.nom ? ' · ' + esc(r.race) : ''}</div>
    <div class="row" style="align-items:center"><span class="rb r-${esc(r.rarete)}">${esc(RAR[r.rarete].n)}</span>
      <span class="sub">${esc(CATN[r.categorie])} · sûr à ${Math.round(+r.confiance || 0)} %</span></div>
    ${r.description ? `<p>${esc(r.description)}</p>` : ''}
    <div class="row"><button class="btn sun" id="ok">${known ? 'Ajouter cette observation (+10 XP)' : `Ajouter (+${gain} XP)`}</button></div>
    <div class="row"><button class="btn alt" id="fix">Ce n'est pas ça</button><button class="btn alt" id="cx">${noLabel(p)}</button></div>`, () => dropPend(p));
  pend = p;
  $('#ok').onclick = () => save(r);
  $('#fix').onclick = () => correct(r);
  $('#cx').onclick = () => refuse(p);
}
function correct(r) {
  const p = pend;
  const alts = (r && r.possibilites || []).map(x => x.nom).filter(n => slug(n) !== slug(r.nom));
  sheet(`<h2 style="margin-bottom:6px">C'est quoi alors ?</h2>
    ${alts.length ? `<p class="note">Peut-être :</p><div class="chips" id="alts">${alts.map(a => `<button class="chip" data-a="${esc(a)}">${esc(a)}</button>`).join('')}</div>` : ''}
    <label class="f" for="hn">Ou écris le nom</label><input class="i" id="hn" placeholder="ex : Crocodile du Nil">
    <div class="row"><button class="btn alt" id="cx">${noLabel(p)}</button><button class="btn" id="go">Valider</button></div>`, () => dropPend(p));
  pend = p;
  const al = $('#alts');
  if (al) al.onclick = e => { const b = e.target.closest('[data-a]'); if (b) identify(b.dataset.a); };
  $('#go').onclick = () => { const v = $('#hn').value.trim(); if (v) identify(v); else toast('Écris un nom.'); };
  $('#cx').onclick = () => refuse(p);
}

const slug = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const spId = r => (slug(r.scientifique) || slug(r.nom) || 'sp-' + [...String(r.nom)].map(c => c.codePointAt(0)).join('-')) + (r.race ? '--' + slug(r.race) : '');
// Espèce déjà dans le dex ? Même identifiant, ou même nom quand l'une des deux a été écrite à la main (sans nom latin).
function findSp(r) {
  const id = spId(r), n = slug(r.nom), sc = slug(r.scientifique);
  return SP.find(s => s.id === id) || (n && SP.find(s => slug(s.nom) === n && (!sc || sc === n || !slug(s.sci) || slug(s.sci) === n))) || null;
}

// Enregistre une trouvaille (nouvelle photo, ou mystère qu'on vient d'identifier).
// Renvoie null si elle n'existe plus ou est déjà identifiée ; lève une erreur si le stockage refuse.
async function commit(r, p) {
  await ready;
  if (!dbOk) { await load(); if (!dbOk) throw new Error('stockage'); }
  await p.saved;
  // Position : on attend 5 s au plus. Si elle arrive après, saveDraft complète la fiche.
  const gps = await Promise.race([p.posP, new Promise(x => setTimeout(() => x(null), 5000))]);
  let s = p.rec;
  if (p.gone || (s && (!s.pending || (!p.fresh && !SI.includes(s))))) return null;
  const beforeL = levelOf(xpTotal());
  const beforeB = new Set(BADGES.filter(b => b.ok()).map(b => b.id));
  const beforeLocal = new Set(localFound().map(it => it.nom));
  let sp = findSp(r);
  const isNew = !sp, id = sp ? sp.id : spId(r);
  if (isNew) {
    sp = {
      id, num: SP.reduce((m, s) => Math.max(m, s.num), 0) + 1, nom: r.nom, sci: r.scientifique || '', race: r.race || '',
      cat: CATN[r.categorie] ? r.categorie : 'invertebre', domestique: !!r.domestique, rarete: RAR[r.rarete] ? r.rarete : 'commune',
      taille: r.taille || '', poids: r.poids || '', longevite: r.longevite || '', origine: r.origine || '', habitat: r.habitat || '',
      alimentation: r.alimentation || '', uicn: r.uicn || '', description: r.description || '', anecdote: r.anecdote || '',
      stats: cleanStats(r.stats), danger: cleanDanger(r.danger), doree: p.gold ?? Math.random() < GOLD_CHANCE, firstSeen: p.date
    };
  }
  const neuf = !s;
  if (neuf) s = { date: p.date, lat: null, lng: null, acc: null, photo: p.big, thumb: p.thumb };
  if (gps && s.lat == null) Object.assign(s, { lat: gps.lat, lng: gps.lng, acc: gps.acc });
  s.speciesId = id; delete s.pending; delete s.choix; delete s.note;
  try {
    // L'espèce et la photo sont écrites ensemble : jamais l'une sans l'autre.
    const key = await both((a, b) => { if (isNew) a.put(sp); return b.put(s); });
    if (neuf) s.id = key;
  } catch (e) { s.speciesId = null; s.pending = true; throw e; }
  if (neuf) p.rec = s;
  p.fresh = false;
  if (!SI.includes(s)) SI.push(s);
  if (isNew) SP.push(sp);
  touch();
  const pos = s.lat != null ? { lat: s.lat, lng: s.lng, acc: s.acc } : null;
  return { sp, isNew, pos, s, beforeL, beforeB, beforeLocal, count: spSightings(id).length };
}
function celebrate(info, navigate, prefix) {
  const { sp, isNew, pos, s, beforeL, beforeB, beforeLocal, count } = info;
  const xp = RAR[sp.rarete].xp * (sp.doree ? 2 : 1);
  const msgs = [], later = (msg, gold) => msgs.push([msg, gold]);
  later(prefix ? `${prefix}${sp.nom} !` : isNew ? `Nouvelle espèce : ${sp.nom} ! +${xp} XP` : `Observation ajoutée : ${sp.nom}. +10 XP`, isNew);
  if (isNew && sp.doree) later(`CARTE DORÉE ! Une chance sur 20. XP doublés : +${xp} XP`, true);
  if (isNew && sp.danger) later(`${sp.danger.niveau === 'danger' ? 'Danger' : 'Attention'} : ${sp.danger.message}`);
  const ev = [], t = isNew ? null : TIERS.find(x => x[0] === count);
  if (t) { later(`Ta carte ${sp.nom} passe au niveau ${t[2]} !`, true); ev.push({ cls: 'w-' + t[1], pic: `<div class="medalbig m-${t[1]}">★</div>`, t: `Carte ${t[2]}`, s: sp.nom }); }
  if (localFound().some(it => !beforeLocal.has(it.nom))) later('Une case de ta région est découverte !', true);

  const L = levelOf(xpTotal());
  const titre = TITLES[Math.min(L - 1, TITLES.length - 1)];
  if (L > beforeL) { later(`Niveau ${L} ! Tu es maintenant ${titre}.`, true); ev.unshift({ pic: `<div class="medalbig lv">${L}</div>`, t: `Niveau ${L}`, s: titre }); }
  BADGES.filter(b => b.ok() && !beforeB.has(b.id)).forEach(b => { later(`Badge débloqué : ${b.n}`, true); ev.push({ pic: `<div class="medalbig bd">${badgeSvg(b.i)}</div>`, t: b.n, s: 'Nouveau badge' }); });
  // Jamais par-dessus une photo en cours d'analyse.
  let show = null;
  if (navigate || (!pend && !$('#sheet').classList.contains('on'))) { if (ev.length) show = party(ev); else if (navigate) { buzz(25); play([659, 880]); } }
  // Les messages arrivent après l'animation, l'un après l'autre.
  Promise.resolve(show).then(() => msgs.forEach(([m, g], i) => i ? setTimeout(() => toast(m, g), i * 700) : toast(m, g)));
  if (!navigate) return;
  const suite = () => isNew || !map || s.lat == null ? nav('dex').then(() => setTimeout(() => openSpecies(sp.id), 200)) : showOnMap(s, 16);
  if (!pos || (pos.acc > 100 && !s.manuel)) askPlace(s, suite); else suite();
}
async function save(r) {
  const p = pend;
  if (!p) return;
  if (p.saving) return;
  p.saving = true;
  sheet(`<div class="spin"></div><p style="text-align:center">Enregistrement…</p>`);
  let info, err = false;
  try { info = await commit(r, p); } catch { err = true; }
  p.saving = false;
  if (err) return storageFail(p, () => { pend = p; save(r); });
  endPend(p);
  closeSheet();
  refresh();
  checkSpace(true);
  if (info) celebrate(info, true); else toast('Cette photo est déjà rangée.');
}

/* ---------- Gemini ---------- */
const ERR = {
  offline: 'Pas de connexion internet. Réessaie quand tu as du réseau.',
  delai: "L'IA met trop longtemps à répondre. Le réseau est sûrement trop lent ici.",
  cle: 'Ta clé Gemini ne marche pas. Vérifie-la dans Profil.',
  quota: "Tu as atteint la limite gratuite de Gemini. Attends une minute, ou réessaie demain si ça continue.",
  serveur: 'Gemini est surchargé. Réessaie dans quelques secondes.',
  json: "La réponse de l'IA est illisible. Réessaie.",
  refus: "L'IA a refusé d'analyser cette photo. Essaie avec une autre.",
  modele: `Le modèle indiqué n'existe pas. Remets « ${DEFAULT_MODEL} » dans Profil.`,
  autre: "Gemini a renvoyé une erreur. Réessaie plus tard."
};
const fail = code => Object.assign(new Error(ERR[code]), { code });
// Essaie le modèle choisi, puis le modèle rapide s'il traîne, sature ou n'existe plus.
let slowUntil = 0; // après un raté, on commence par le rapide pendant 10 minutes
async function gemini(parts, schema, ms = CONF.timeout, onSwitch) {
  if (!/^[\x21-\x7e]+$/.test(LS.get('key', ''))) throw fail('cle'); // espace ou « … » copié avec la clé
  const model = LS.get('model', DEFAULT_MODEL) || DEFAULT_MODEL;
  let list = [...new Set([model, FAST_MODEL])], first = null;
  if (Date.now() < slowUntil) list = list.reverse();
  for (const m of list) {
    try { return await askModel(m, parts, schema, ms); }
    catch (e) {
      if (!['delai', 'serveur', 'quota', 'modele'].includes(e.code)) throw first && e.code !== 'offline' ? first : e;
      first ||= e;
      if (m === model && model !== FAST_MODEL) slowUntil = Date.now() + 600000;
      if (onSwitch) onSwitch();
    }
  }
  throw first;
}
async function askModel(model, parts, schema, ms, simple) {
  const key = LS.get('key', ''), ctl = new AbortController(), tm = setTimeout(() => ctl.abort(), ms);
  const generationConfig = { responseMimeType: 'application/json', temperature: 0.2 };
  if (!simple) generationConfig.thinkingConfig = { thinkingLevel: 'low' }; // réflexion courte : bien plus rapide
  if (schema && !simple) generationConfig.responseSchema = schema;
  let r, body;
  try {
    r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST', signal: ctl.signal,
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({ contents: [{ role: 'user', parts }], generationConfig })
    });
    body = await r.text();
  } catch { throw fail(ctl.signal.aborted ? 'delai' : 'offline'); }
  finally { clearTimeout(tm); }
  let j = null;
  try { j = JSON.parse(body); } catch {}
  if (!r.ok) {
    if (r.status === 401 || r.status === 403 || (r.status === 400 && /api.?key/i.test(body))) throw fail('cle');
    if (r.status === 400 && !simple) return askModel(model, parts, schema, ms, true); // réglage refusé par ce modèle : on redemande sans
    throw fail(r.status === 429 ? 'quota' : r.status === 404 ? 'modele' : r.status >= 500 ? 'serveur' : 'autre');
  }
  if (!j) throw fail('json');
  if (j.promptFeedback?.blockReason || /SAFETY|PROHIBITED|BLOCKLIST/.test(j.candidates?.[0]?.finishReason || '')) throw fail('refus');
  const txt = (j.candidates?.[0]?.content?.parts || []).filter(x => !x.thought).map(x => x.text || '').join('').replace(/^```(json)?|```$/g, '').trim();
  try { return JSON.parse(txt); } catch { throw fail('json'); }
}

/* ---------- Installation & démarrage ---------- */
let installEvt = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; $('#installpanel').classList.remove('hide'); });
$('#installbtn').onclick = async () => { if (!installEvt) return; installEvt.prompt(); await installEvt.userChoice; installEvt = null; $('#installpanel').classList.add('hide'); };
if (!TEST && 'serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) navigator.serviceWorker.register('sw.js').catch(() => {});

function refresh() {
  drawPins();
  renderNotices();
  if ($('#v-dex').classList.contains('on')) renderDex();
  if ($('#v-profil').classList.contains('on')) renderProfile();
}

initMap();
const ready = load();
route();
if (!LS.get('debut', 0)) LS.set('debut', Date.now());
ready.then(() => { refresh(); fitAll(); checkSpace(SI.length > 0); if (!TEST) setTimeout(() => autoResolve(false), 2000); });
if (TEST) {
  document.title = 'VivaDex (test)';
  window.__vd = {
    get SP() { return SP; }, get SI() { return SI; }, get pend() { return pend; }, get map() { return map; }, get layer() { return layer; },
    get mapSI() { return mapSI; }, get groups() { return groups; }, marks, fitAll, openPin, startPlace,
    db, DB_NAME, LS, CONF, buildBackup, doExport, exportDue, checkSpace, planImport, applyImport, readAnswer, forUpload, BADGES, ready, load, all, put, del, both, refresh, xpTotal, levelOf, mysteries, spSightings, spId, findSp, coverOf,
    capture, autoResolve, openSpecies, openMystery, commit, mysteryPend, gemini, closeSheet, toast
  };
}
}
