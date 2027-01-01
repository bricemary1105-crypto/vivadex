'use strict';
/* Tests de VivaDex, sans outil à installer : ouvrir tests/ avec le serveur local.
   tests/?seul=mot  ne lance que les tests dont le nom contient « mot ». */
const T = [], test = (nom, fn) => T.push([nom, fn]);
const W = ms => new Promise(r => setTimeout(r, ms));
const ok = (v, m) => { if (!v) throw new Error(m || 'attendu vrai'); };
const eq = (a, b, m) => { const x = JSON.stringify(a), y = JSON.stringify(b); if (x !== y) throw new Error(`${m || 'égalité'} : ${x.slice(0, 300)} au lieu de ${y.slice(0, 300)}`); };
const until = async (f, m, ms = 9000) => { const t = Date.now(); for (;;) { const v = await f(); if (v) return v; if (Date.now() - t > ms) throw new Error('trop long : ' + m); await W(20); } };

/* ----- l'appli dans un cadre, avec fausse IA et faux GPS ----- */
let F, D, V; // fenêtre, document, accès interne
const IA = { rep: null, appels: [], status: 200, mode: 'ok', delay: 0 };
const GPS = { pos: { latitude: 48.8566, longitude: 2.3522, accuracy: 8 } };
const q = s => D.querySelector(s);
const txt = s => (q(s) ? q(s).textContent : '').replace(/\s+/g, ' ').trim();
const tap = s => { const e = typeof s === 'string' ? q(s) : s; if (!e) throw new Error('bouton absent : ' + s); e.click(); };
const toasts = () => txt('#toasts');
const fiche = (o = {}) => ({ trouve: true, etat: 'ok', nom: 'Renard roux', scientifique: 'Vulpes vulpes', race: '', categorie: 'mammifere', domestique: false, confiance: 92, rarete: 'peu-commune',
  possibilites: [{ nom: 'Renard roux', scientifique: 'Vulpes vulpes' }, { nom: 'Chacal doré', scientifique: 'Canis aureus' }, { nom: 'Loup gris', scientifique: 'Canis lupus' }],
  autres: [], stats: [{ nom: 'Force', valeur: 30 }], danger: { niveau: 'aucun', message: '' }, description: 'Un renard.', ...o });
async function ouvrir() {
  if (F) { try { F.__vd && (await F.__vd.db()).close(); } catch {} }
  document.getElementById('stage').innerHTML = '';
  const f = document.createElement('iframe'); f.src = '../index.html?espace=test';
  document.getElementById('stage').append(f);
  await new Promise(r => f.onload = r);
  F = f.contentWindow; D = F.document; V = F.__vd;
  await V.ready;
  F.navigator.geolocation.getCurrentPosition = (g, b) => setTimeout(() => GPS.pos ? g({ coords: GPS.pos }) : b({ code: 1 }), 5);
  const vrai = F.fetch.bind(F);
  F.fetch = async (u, o) => {
    u = String(u);
    if (u.includes('wikipedia')) return new F.Response('{}', { status: 404 });
    if (!u.includes('generativelanguage')) return vrai(u, o);
    IA.appels.push({ url: u, headers: o.headers, body: JSON.parse(o.body) });
    if (IA.lents && IA.lents.test(u)) await new Promise((r, j) => o.signal.addEventListener('abort', () => j(new F.DOMException('x', 'AbortError'))));
    if (IA.sature && IA.sature.test(u)) return new F.Response('{}', { status: IA.code || 503 });
    if (IA.delay) await new Promise((r, j) => { const t = setTimeout(r, IA.delay); o.signal && o.signal.addEventListener('abort', () => { clearTimeout(t); j(new F.DOMException('x', 'AbortError')); }); });
    if (IA.mode === 'coupure') throw new F.TypeError('Failed to fetch');
    if (IA.status !== 200) return new F.Response(JSON.stringify({ error: { message: IA.msg || 'erreur' } }), { status: IA.status });
    if (IA.mode === 'brut') return new F.Response(IA.brut, { status: 200 });
    const rep = typeof IA.rep === 'function' ? IA.rep(IA.appels.length) : IA.rep;
    return new F.Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: typeof rep === 'string' ? rep : JSON.stringify(rep) }] } }] }), { status: 200 });
  };
}
async function vider() {
  await V.both((a, b) => { a.clear(); return b.clear(); });
  for (const k of Object.keys(localStorage)) if (k.startsWith('vdtest_')) localStorage.removeItem(k);
}
async function neuf() { // appli vide et réglages par défaut
  if (!V) await ouvrir();
  await vider(); await ouvrir();
  Object.assign(IA, { rep: fiche(), appels: [], status: 200, mode: 'ok', delay: 0, msg: '', lents: null, sature: null, code: 0 });
  GPS.pos = { latitude: 48.8566, longitude: 2.3522, accuracy: 8 };
  V.LS.set('key', 'CLE-DE-TEST');
  F.Math.random = () => 0.5;
  V.CONF.carte = V.CONF.fete = 20;
}
const reseau = on => Object.defineProperty(F.navigator, 'onLine', { get: () => on, configurable: true });
async function image(w = 320, h = 240, c = '#a63') {
  const k = document.createElement('canvas'); k.width = w; k.height = h; const g = k.getContext('2d'); g.fillStyle = c; g.fillRect(0, 0, w, h); g.fillStyle = '#fff'; g.fillRect(w / 4, h / 4, w / 5, h / 5);
  return new Promise(r => k.toBlob(r, 'image/jpeg', .9));
}
async function photo(id = 'cam', blob, date = Date.now()) {
  blob ||= await image();
  const dt = new F.DataTransfer(); dt.items.add(new F.File([blob], 'p.jpg', { type: 'image/jpeg', lastModified: date }));
  const i = D.getElementById(id); i.files = dt.files; i.dispatchEvent(new F.Event('change'));
}
const base = async () => ({ sp: await V.all('species'), si: await V.all('sightings') });
// Prend une photo et l'ajoute jusqu'au bout.
async function trouver(rep, id, blob, date) { const n = V.SI.length; if (rep) IA.rep = rep; await photo(id, blob, date); await until(() => q('#ok'), 'résultat'); tap('#ok'); await until(() => V.SI.length > n && !V.pend, 'enregistrement'); }

/* ===== Étape 1 : bugs et pertes de données ===== */
test('bugs : la base de test est séparée de la vraie', async () => { await neuf(); eq(V.DB_NAME, 'vivadex-test'); });
test('bugs : une trouvaille normale est enregistrée avec position', async () => {
  await neuf(); await trouver();
  const b = await base(); eq([b.sp.length, b.si.length, b.si[0].pending || false, b.si[0].lat], [1, 1, false, 48.8566]); eq(V.xpTotal(), 120);
});
test('bugs : fermer pendant l\'analyse garde la photo en mystère', async () => {
  await neuf(); IA.delay = 1500; await photo(); await until(() => IA.appels.length, 'envoi'); tap('#sheetbg');
  await until(() => V.mysteries().length === 1, 'mystère'); eq((await base()).si.length, 1);
});
test('bugs : appli fermée en pleine analyse, la photo est retrouvée', async () => {
  await neuf(); IA.delay = 5000; await photo(); await until(() => IA.appels.length, 'envoi'); await ouvrir(); eq(V.mysteries().length, 1);
});
test('bugs : « Ne pas garder » efface vraiment la photo', async () => {
  await neuf(); await photo(); await until(() => q('#cx'), 'résultat'); tap('#cx'); await W(200); const b = await base(); eq([b.sp.length, b.si.length, V.SI.length], [0, 0, 0]);
});
test('bugs : stockage plein, photo et espèce restent cohérentes', async () => {
  await neuf(); await photo(); await until(() => q('#ok'), 'résultat');
  const P = F.IDBObjectStore.prototype, vrai = P.put;
  P.put = function () { throw new F.DOMException('plein', 'QuotaExceededError'); };
  tap('#ok'); await until(() => q('#dlphoto'), 'message téléphone plein');
  let b = await base(); eq([b.sp.length, b.si.length, b.si[0].pending], [0, 1, true]);
  P.put = vrai; tap('#retry'); await until(() => V.SP.length === 1, 'réessai');
  b = await base(); eq([b.sp.length, b.si.length, !!b.si[0].pending, V.SI.length], [1, 1, false, 1]);
});
test('bugs : nom écrit à la main puis reconnu, une seule espèce', async () => {
  await neuf(); V.LS.set('key', ''); await photo(); await until(() => q('#manual'), 'sans clé'); tap('#manual'); q('#mn').value = 'Renard roux'; tap('#mok');
  await until(() => V.SP.length === 1 && !V.pend, 'ajout manuel'); V.LS.set('key', 'X'); await trouver(); eq([V.SP.length, V.SI.length], [1, 2]);
});
test('bugs : une espèce supprimée ne revient pas toute seule', async () => {
  await neuf(); await trouver(); const s = V.SP[0]; V.openSpecies(s.id); tap('[data-del]'); tap('#yes'); await until(() => !V.SP.length, 'suppression'); const b = await base(); eq([b.sp.length, b.si.length], [0, 0]);
});
test('bugs : un même mystère ne peut pas être compté deux fois', async () => {
  await neuf(); reseau(false); await photo(); await until(() => V.mysteries().length === 1, 'mystère');
  const s = V.SI[0], a = V.mysteryPend(s), b = V.mysteryPend(s);
  ok(await V.commit(fiche(), a)); eq(await V.commit(fiche({ nom: 'Loup gris', scientifique: 'Canis lupus' }), b), null); eq([V.SP.length, V.SI.length], [1, 1]);
});

/* ===== Étape 2 : reconnaissance ===== */
const attendFeuille = s => until(() => q(s), s);
test('IA : la demande contient le format strict, et pas la clé dans l\'adresse', async () => {
  await neuf(); await photo(); await attendFeuille('#ok'); const a = IA.appels[0], g = a.body.generationConfig;
  eq(g.responseMimeType, 'application/json'); for (const k of ['nom', 'scientifique', 'race', 'confiance', 'possibilites']) ok(g.responseSchema.required.includes(k), k);
  ok(!a.url.includes('CLE-DE-TEST')); eq(a.headers['x-goog-api-key'], 'CLE-DE-TEST');
});
test('IA : la photo est réduite à 1024 px avant l\'envoi', async () => {
  await neuf(); await photo('cam', await image(3000, 2000)); await attendFeuille('#ok');
  const d = IA.appels[0].body.contents[0].parts[0].inline_data.data, b = await createImageBitmap(await (await fetch('data:image/jpeg;base64,' + d)).blob()); eq([b.width, b.height], [1024, 682]);
});
test('IA : sous 75 %, trois choix, et le 1er est accepté sans nouvel appel', async () => {
  await neuf(); IA.rep = fiche({ confiance: 74 }); await photo(); await attendFeuille('.choice'); eq(D.querySelectorAll('.choice').length, 3); ok(!q('#ok'));
  tap('[data-choix="0"]'); await attendFeuille('#ok'); eq(IA.appels.length, 1);
});
test('IA : choisir une autre espèce demande sa fiche puis l\'ajoute', async () => {
  await neuf(); IA.rep = n => n === 1 ? fiche({ confiance: 50 }) : fiche({ nom: 'Loup gris', scientifique: 'Canis lupus', confiance: 60 });
  await photo(); await attendFeuille('.choice'); tap('[data-choix="2"]'); await attendFeuille('#ok'); tap('#ok'); await until(() => V.SP.length === 1, 'ajout'); eq(V.SP[0].nom, 'Loup gris');
});
test('IA : à 75 %, réponse acceptée directement', async () => { await neuf(); IA.rep = fiche({ confiance: 75 }); await photo(); await attendFeuille('#ok'); ok(!q('.choice')); });
for (const [etat, mot] of [['floue', 'floue'], ['aucun', "Pas d'être vivant"]]) test(`IA : photo « ${etat} », reprise proposée et aucune carte`, async () => {
  await neuf(); IA.rep = { etat, raison: 'Test.', nom: '', scientifique: '' }; await photo(); await attendFeuille('#again'); ok(txt('#sheetbody').includes(mot));
  IA.rep = fiche(); await photo(); await attendFeuille('#ok'); await W(200); const b = await base(); eq([b.sp.length, b.si.length], [0, 1], 'la photo ratée est remplacée');
});
const erreurs = [
  ['clé invalide (400)', { status: 400, msg: 'API key not valid' }, 'clé Gemini ne marche pas'], ['clé refusée (401)', { status: 401 }, 'clé Gemini ne marche pas'], ['clé refusée (403)', { status: 403 }, 'clé Gemini ne marche pas'],
  ['quota dépassé (429)', { status: 429 }, 'limite gratuite'], ['serveur surchargé (503)', { status: 503 }, 'surchargé'], ['modèle inconnu (404)', { status: 404 }, 'modèle'],
  ['délai dépassé', { delay: 3000 }, 'trop longtemps'], ['réponse illisible', { rep: 'pas du json {' }, 'illisible'], ['réponse vide', { mode: 'brut', brut: '' }, 'illisible'],
  ['réponse sans nom', { rep: { etat: 'ok', nom: '', scientifique: '' } }, 'illisible'], ['photo refusée', { mode: 'brut', brut: '{"promptFeedback":{"blockReason":"SAFETY"}}' }, 'refusé']
];
for (const [nom, conf, mot] of erreurs) test('erreur : ' + nom + ', message clair et photo gardée', async () => {
  await neuf(); V.CONF.timeout = 400; Object.assign(IA, conf); await photo(); await attendFeuille('#later');
  ok(txt('#sheetbody').includes(mot), 'message : ' + txt('#sheetbody')); tap('#later'); await until(() => V.mysteries().length === 1, 'photo gardée'); const b = await base(); eq([b.sp.length, b.si.length, b.si[0].photo.size > 0], [0, 1, true]);
});
test('erreur : coupure réseau, photo gardée en mystère', async () => { await neuf(); IA.mode = 'coupure'; await photo(); await until(() => V.mysteries().length === 1, 'mystère'); ok(toasts().includes('Pas de réseau')); });
test('erreur : clé avec un caractère interdit', async () => { await neuf(); V.LS.set('key', 'abc…'); await photo(); await attendFeuille('#gokey'); eq(IA.appels.length, 0); ok(txt('#sheetbody').includes('clé')); });
test('erreur : format strict refusé, deuxième essai sans lui', async () => {
  await neuf(); IA.status = 400; IA.msg = 'schema'; const vrai = F.fetch; F.fetch = async (u, o) => { const r = await vrai(u, o); IA.status = 200; return r; };
  await photo(); await attendFeuille('#ok'); eq([IA.appels.length, 'responseSchema' in IA.appels[1].body.generationConfig], [2, false]);
});
for (const c of ['champignon', 'plante']) test(`sécurité : avertissement « ne jamais consommer » pour ${c}`, async () => {
  const phrase = "Ne jamais consommer sur base de l'appli"; await neuf(); IA.rep = fiche({ nom: 'Test ' + c, scientifique: 'Testus ' + c, categorie: c, confiance: 60 });
  await photo(); await attendFeuille('.choice'); ok(txt('#sheetbody').includes(phrase), 'choix'); tap('[data-choix="0"]'); await attendFeuille('#ok'); ok(txt('#sheetbody').includes(phrase), 'résultat');
  tap('#ok'); await until(() => V.SP.length === 1 && !V.pend, 'ajout'); await W(600); V.openSpecies(V.SP[0].id); ok(txt('#sheetbody').includes(phrase), 'fiche');
});
test('mystères : l\'IA hésite, le mystère garde les 3 choix et n\'est pas renvoyé en boucle', async () => {
  await neuf(); reseau(false); await photo(); await until(() => V.mysteries().length === 1, 'mystère'); reseau(true); IA.rep = fiche({ confiance: 40 });
  await V.autoResolve(false); await V.autoResolve(false); eq(IA.appels.length, 1); V.openMystery(V.SI[0].id); eq(D.querySelectorAll('.choice').length, 3);
  tap('[data-choix="0"]'); await attendFeuille('#ok'); tap('#ok'); await until(() => V.SP.length === 1, 'ajout'); eq(V.mysteries().length, 0);
});

/* ===== Vitesse de l'IA ===== */
const modele = i => IA.appels[i].url.match(/models\/([^:]+)/)[1];
test('vitesse : réflexion courte, et seulement l\'essentiel dans la première demande', async () => {
  await neuf(); await photo(); await attendFeuille('#ok'); const g = IA.appels[0].body.generationConfig, t = JSON.stringify(IA.appels[0].body);
  eq(g.thinkingConfig, { thinkingLevel: 'low' }); ok(!('stats' in g.responseSchema.properties) && !t.includes('longevite') && !t.includes('anecdote'), 'infos en trop'); ok(t.includes('danger'));
});
test('vitesse : le modèle traîne, le rapide prend le relais et reste premier ensuite', async () => {
  await neuf(); V.CONF.timeout = 300; IA.lents = /flash-latest/; await photo(); await attendFeuille('#ok'); eq([modele(0), modele(1)], ['gemini-flash-latest', 'gemini-flash-lite-latest']); tap('#cx'); await W(100);
  await photo(); await attendFeuille('#ok'); eq([IA.appels.length, modele(2)], [3, 'gemini-flash-lite-latest']);
});
for (const code of [503, 429, 404]) test(`vitesse : erreur ${code} du modèle normal, le rapide répond`, async () => { await neuf(); IA.sature = /flash-latest/; IA.code = code; await photo(); await attendFeuille('#ok'); eq(IA.appels.length, 2); });
test('vitesse : les infos arrivent après, toutes seules, dans la fiche', async () => {
  await neuf(); const court = fiche(); delete court.stats; delete court.description; IA.rep = n => n === 1 ? court : { stats: [{ nom: 'Force', valeur: 44 }], description: 'Arrivé après.', taille: '60 cm' };
  await photo(); await attendFeuille('#ok'); tap('#ok'); await until(() => q('.tc-stat') && txt('#sheetbody').includes('Arrivé après.'), 'infos'); eq(IA.appels.length, 2); ok(!('inline_data' in IA.appels[1].body.contents[0].parts[0]), 'photo renvoyée pour rien');
  const s = (await base()).sp[0]; eq([s.taille, s.stats[0].valeur, V.xpTotal()], ['60 cm', 44, 120]);
});
test('vitesse : si les infos ratent, la carte reste et un bouton permet de réessayer', async () => {
  await neuf(); const court = fiche(); delete court.stats; IA.rep = n => n === 1 ? court : 'cassé {'; await photo(); await attendFeuille('#ok'); tap('#ok'); await until(() => q('#mkstats') && !q('#mkstats').disabled && IA.appels.length === 2, 'bouton');
  IA.rep = { stats: [{ nom: 'Force', valeur: 5 }] }; tap('#mkstats'); await until(() => q('.tc-stat'), 'infos'); eq(V.SP.length, 1);
});

/* ===== Étape 3 : collection ===== */
// Collection fictive écrite directement dans la base de test.
async function fictive(nbSp, parSp, opt = {}) {
  const cats = ['mammifere', 'oiseau', 'insecte', 'plante', 'poisson', 'champignon', 'reptile', 'arachnide'], rar = ['commune', 'peu-commune', 'rare', 'legendaire'];
  const pics = []; for (const c of ['#a63', '#36a', '#3a6', '#a3a', '#aa3']) pics.push(await image(200 + pics.length * 8, 150, c));
  const sp = [], si = []; let k = 0;
  for (let i = 0; i < nbSp; i++) {
    const nom = (opt.nom || 'Espèce') + ' ' + i;
    sp.push({ id: nom.toLowerCase().replace(/[^a-z0-9]+/g, '-'), num: i + 1, nom, sci: 'Fictus ' + nom, race: '', cat: cats[i % cats.length], domestique: false, rarete: rar[i % 4], stats: [{ nom: 'Force', valeur: i % 100 }], danger: null, doree: i % 9 === 0, description: 'Accents é à ç « ok »', firstSeen: 1.7e12 + i });
    for (let j = 0; j < parSp; j++) { k++; si.push({ speciesId: sp[i].id, date: (opt.t0 || 1.75e12) + k * (opt.pas || 61000), lat: (opt.lat || 48.85) + Math.sin(k * 7.3) * (opt.ecart || .2), lng: (opt.lng || 2.35) + Math.cos(k * 3.1) * (opt.ecart || .2), acc: 9, photo: pics[k % 5], thumb: pics[(k + 1) % 5] }); }
  }
  if (opt.mystere) si.push({ speciesId: null, pending: true, date: 1.76e12, lat: null, lng: null, acc: null, photo: pics[0], thumb: pics[1] });
  await V.both((a, b) => { sp.forEach(x => a.put(x)); si.forEach(x => b.put(x)); });
  await V.load();
  const s0 = V.SP[0]; s0.cover = V.spSightings(s0.id).at(-1).id; await V.put('species', s0); await V.load(); V.refresh();
}
const hash = async b => b ? [...new Uint8Array(await crypto.subtle.digest('SHA-1', await b.arrayBuffer()))].map(x => x.toString(16)).join('') : null;
// Empreinte complète de la collection (sans les numéros internes, qui peuvent changer).
async function empreinte() {
  const b = await base(), par = new Map(b.si.map(s => [s.id, s]));
  return { xp: V.xpTotal(), badges: V.BADGES.filter(x => x.ok()).map(x => x.id),
    sp: b.sp.sort((x, y) => x.num - y.num).map(s => [s.id, s.num, s.nom, s.sci, s.cat, s.rarete, s.doree, s.description, s.stats, s.firstSeen, s.cover ? par.get(s.cover).date : null]),
    si: await Promise.all(b.si.sort((x, y) => x.date - y.date).map(async s => [s.speciesId, !!s.pending, s.date, s.lat, s.lng, s.acc, await hash(s.photo), await hash(s.thumb)])) };
}
const fichier = b => new F.File([b], 's.json', { type: 'application/json' });
test('sauvegarde : export, effacement, import : tout est identique', async () => {
  await neuf(); await fictive(12, 3, { mystere: true }); V.LS.set('reg', true); const avant = await empreinte(), blob = await V.buildBackup(), t = await blob.text();
  ok(!t.includes('CLE-DE-TEST'), 'la clé est dans le fichier !'); const j = JSON.parse(t); eq([j.xp, j.badges, j.sightings.length], [avant.xp, avant.badges, 37]); ok(j.sightings[0].photo.startsWith('data:image/jpeg')); eq(j.sightings[0].lat != null, true);
  await vider(); await V.load(); V.refresh(); eq(V.SP.length, 0); await V.applyImport(await V.planImport(fichier(blob)), false); eq(await empreinte(), avant);
  await V.applyImport(await V.planImport(fichier(blob)), false); eq(await empreinte(), avant, 'réimport sans doublon');
});
test('sauvegarde : l\'ancien format est toujours lisible', async () => {
  await neuf(); await fictive(3, 2); const avant = await empreinte(), j = JSON.parse(await (await V.buildBackup()).text()); await vider(); await V.load();
  await V.applyImport(await V.planImport(fichier(JSON.stringify({ app: 'vivadex', v: 1, species: j.species, sightings: j.sightings }))), false); eq(await empreinte(), avant);
});
test('sauvegarde : fusionner garde tout et n\'écrase rien', async () => {
  await neuf(); await fictive(4, 2, { nom: 'Ancien' }); const blob = await V.buildBackup(); await vider(); await V.load(); await fictive(3, 2, { nom: 'Nouveau', t0: 1.78e12 }); const moi = await empreinte();
  await V.applyImport(await V.planImport(fichier(blob)), false); const f = await empreinte(); eq([f.sp.length, f.si.length], [7, 14]); eq(f.sp.slice(0, 3), moi.sp); for (const s of moi.si) ok(f.si.some(x => JSON.stringify(x) === JSON.stringify(s)), 'photo perdue');
  eq(new Set(f.sp.map(s => s[1])).size, 7, 'numéros uniques');
});
test('sauvegarde : le résumé s\'affiche, remplacer demande confirmation', async () => {
  await neuf(); await fictive(4, 2, { nom: 'Ancien' }); const but = await empreinte(), blob = await V.buildBackup(); await vider(); await V.load(); await fictive(3, 2, { nom: 'Nouveau', t0: 1.78e12 });
  const dt = new F.DataTransfer(); dt.items.add(fichier(blob)); const i = q('#importfile'); i.files = dt.files; i.dispatchEvent(new F.Event('change'));
  await attendFeuille('#ireplace'); ok(txt('#sheetbody').includes('4 espèces')); tap('#ireplace'); ok(q('#iexp') && V.SP.length === 3); tap('#iyes'); await until(() => V.SP.length === 4, 'remplacement'); await W(100); eq(await empreinte(), but);
});
test('sauvegarde : import interrompu, la collection d\'avant est intacte', async () => {
  await neuf(); await fictive(4, 2, { nom: 'Ancien' }); const blob = await V.buildBackup(); await vider(); await V.load(); await fictive(3, 2, { nom: 'Nouveau', t0: 1.78e12 }); const moi = await empreinte(), plan = await V.planImport(fichier(blob));
  const P = F.IDBObjectStore.prototype, vrai = P.put; let n = 0; P.put = function (v) { if (++n > 5) throw new F.DOMException('plein', 'QuotaExceededError'); return vrai.call(this, v); };
  await V.applyImport(plan, true); P.put = vrai; eq(await empreinte(), moi);
  await V.put('species', { id: '__import', lot: 'x' }); await V.put('sightings', { speciesId: null, date: 1, lot: 'x' }); await ouvrir(); eq(await empreinte(), moi, 'coupure brutale');
});
test('sauvegarde : mauvais fichiers refusés sans rien changer', async () => {
  await neuf(); await fictive(2, 2); const moi = await empreinte(), t = await (await V.buildBackup()).text();
  for (const x of ['', 'bonjour', '{}', '[]', '{"app":"autre","species":[],"sightings":[]}', t.slice(0, t.length * .6), t.slice(0, -3), '{"app":"vivadex","v":9,"species":[],"sightings":[\n]}']) { let err = null; try { await V.planImport(fichier(x)); } catch (e) { err = e; } ok(err && err.fichier, 'accepté à tort : ' + x.slice(0, 30)); }
  const j = JSON.parse(t); j.sightings[0].thumb = 'data:text/html,<b>'; j.sightings[0].photo = null; j.sightings[1].lat = 999; j.species[0].nom = '<img src=x onerror=1>'; const p = await V.planImport(fichier(JSON.stringify(j))); eq(p.bad, 1); eq(await empreinte(), moi);
});
test('rappel : après 10 trouvailles, après 14 jours, et « plus tard »', async () => {
  await neuf(); await fictive(3, 3); eq(V.exportDue().due, false); await fictive(1, 1, { nom: 'Dix', t0: 1.79e12 }); eq(V.exportDue().due, true); ok(q('.notice [data-pause]')); tap('.notice [data-pause]'); eq(V.exportDue().due, false);
  V.LS.set('pause', 0); const max = Math.max(...V.SI.map(s => s.id)); V.LS.set('exp', { date: Date.now() - 15 * 864e5, max }); eq(V.exportDue().due, false, 'rien de neuf'); V.LS.set('exp', { date: Date.now() - 15 * 864e5, max: max - 1 }); eq(V.exportDue().due, true); V.LS.set('exp', { date: Date.now() - 13 * 864e5, max: max - 1 }); eq(V.exportDue().due, false);
});
test('stockage : demande de protection et alerte presque plein', async () => {
  await neuf(); let demande = 0; const s = F.navigator.storage; Object.defineProperty(s, 'persisted', { value: async () => false }); Object.defineProperty(s, 'persist', { value: async () => { demande++; return true; } }); Object.defineProperty(s, 'estimate', { value: async () => ({ usage: 900e6, quota: 1000e6 }), configurable: true });
  await trouver(); await until(() => q('.notice.bad'), 'alerte'); eq(demande, 1); Object.defineProperty(s, 'estimate', { value: async () => ({ usage: 50e6, quota: 20e9 }), configurable: true }); await V.checkSpace(); ok(!q('.notice.bad'));
});

/* ===== Étape 4 : captures ===== */
const fxOn = () => q('#fx').classList.contains('on');
test('capture : la carte se retourne, puis le résultat, en 3 secondes au plus', async () => {
  await neuf(); V.CONF.carte = 1700; V.CONF.fete = 1300; IA.rep = fiche({ rarete: 'rare' }); await photo(); await until(() => fxOn(), 'animation'); const t = performance.now(); ok(q('#fx .flip') && q('#fx .r-rare') && !q('#ok'));
  await attendFeuille('#ok'); ok(!fxOn()); tap('#ok'); await until(() => fxOn(), 'fête'); ok(txt('#fx').includes('Niveau') && txt('#fx').includes('Première trouvaille')); await until(() => !fxOn(), 'fin'); const d = performance.now() - t; ok(d < 3600, 'durée ' + d); eq(V.CONF.carte + V.CONF.fete <= 3000, true);
});
test('capture : un appui passe l\'animation', async () => { await neuf(); V.CONF.carte = 60000; await photo(); await until(() => fxOn(), 'animation'); tap('#fx'); await attendFeuille('#ok'); ok(!fxOn()); });
test('capture : fermer pendant l\'animation garde la photo', async () => { await neuf(); V.CONF.carte = 60000; await photo(); await until(() => fxOn(), 'animation'); V.closeSheet(); await until(() => V.mysteries().length === 1, 'mystère'); await W(100); ok(!q('#ok') && !fxOn()); });
test('capture : carte dorée annoncée = carte dorée gagnée, XP doublés', async () => {
  await neuf(); F.Math.random = () => 0.01; V.CONF.carte = 400; await photo(); await until(() => q('#fx .gold'), 'effet doré'); F.Math.random = () => 0.9; await attendFeuille('#ok'); ok(txt('#ok').includes('240')); tap('#ok'); await until(() => V.SP.length === 1, 'ajout'); eq([V.SP[0].doree, V.xpTotal()], [true, 240]);
});
test('capture : « réduire les animations » : aucune animation', async () => {
  await neuf(); F.matchMedia = () => ({ matches: true }); V.CONF.carte = V.CONF.fete = 5000; await photo(); await attendFeuille('#ok'); ok(!fxOn()); tap('#ok'); await until(() => V.SP.length === 1, 'ajout'); await W(100); ok(!fxOn()); ok(toasts().includes('Nouvelle espèce'));
});
test('capture : passage Bronze à la 5e observation', async () => {
  await neuf(); await fictive(1, 4, { nom: 'Renard' }); const s = V.SP[0]; IA.rep = fiche({ nom: s.nom, scientifique: '' }); V.CONF.fete = 800; await photo(); await attendFeuille('#ok'); tap('#ok'); await until(() => q('#fx .m-bronze'), 'bronze'); ok(txt('#fx').includes('Carte Bronze')); eq(V.SP.length, 1);
});
test('capture : vibration, et sons désactivables', async () => {
  await neuf(); let v = 0; Object.defineProperty(F.navigator, 'vibrate', { value: () => { v++; return true; }, configurable: true }); await photo(); await attendFeuille('#ok'); ok(v > 0);
  F.location.hash = 'profil'; await W(50); ok(q('#son').checked); tap('#son'); eq(V.LS.get('son', true), false);
});

/* ===== Étape 5 : carte du monde ===== */
const somme = () => V.groups.list.reduce((t, g) => t + g.l.length, 0);
async function bouge(p, z) { V.map.setView(p, z, { animate: false }); await W(60); }
test('carte : 500 trouvailles, regroupées, rapides, et séparées de la vraie collection', async () => {
  const vraies = (await indexedDB.databases()).some(d => d.name === 'vivadex') ? await new Promise(r => { const o = indexedDB.open('vivadex'); o.onsuccess = () => { const d = o.result; if (!d.objectStoreNames.contains('sightings')) { d.close(); return r(0); } const c = d.transaction('sightings').objectStore('sightings').count(); c.onsuccess = () => { d.close(); r(c.result); }; }; }) : null;
  await neuf(); await fictive(50, 10, { ecart: 3 }); eq(V.SI.length, 500);
  await bouge([48.85, 2.35], 5); eq(somme(), 500); ok(V.marks.size < 60, 'épingles affichées : ' + V.marks.size); ok(D.querySelectorAll('.group').length > 0);
  let t = performance.now(); for (const z of [6, 8, 10, 13, 9, 5]) V.map.setView([48.85, 2.35], z, { animate: false }); t = performance.now() - t; window.__vitesse = Math.round(t / 6); ok(t / 6 < 120, 'lent : ' + t / 6 + ' ms par zoom');
  const un = V.SI[0]; await bouge([un.lat, un.lng], 18); ok(V.groups.list.length > 400, 'dégroupées en zoomant'); ok(V.marks.size < 20);
  await vider(); await V.load(); V.refresh(); eq([V.SI.length, V.marks.size, (await base()).si.length], [0, 0, 0], '500 fictives supprimées');
  if (vraies !== null) await new Promise(r => { const o = indexedDB.open('vivadex'); o.onsuccess = () => { const d = o.result; if (!d.objectStoreNames.contains('sightings')) { d.close(); return r(); } const c = d.transaction('sightings').objectStore('sightings').count(); c.onsuccess = () => { d.close(); window.__vraies = [vraies, c.result]; r(); }; }; });
  if (window.__vraies) eq(window.__vraies[0], window.__vraies[1], 'vraie collection');
});
test('carte : filtres par type, rareté et date', async () => {
  await neuf(); await fictive(16, 2, { mystere: true, t0: Date.now() - 32 * 864e5, pas: 864e5 }); F.location.hash = 'carte'; await W(80);
  const n = f => V.SI.filter(s => !s.pending && f(V.SP.find(x => x.id === s.speciesId), s)).length;
  tap('#filter'); tap('[data-f="cat"][data-v="oiseau"]'); eq(V.mapSI.length, n(x => x.cat === 'oiseau')); ok(txt('#mapcount').includes('/33')); ok(q('#filter').classList.contains('actif'));
  tap('[data-f="rar"][data-v="peu-commune"]'); eq(V.mapSI.length, n(x => x.cat === 'oiseau' && x.rarete === 'peu-commune')); tap('[data-f="cat"][data-v=""]'); tap('[data-f="rar"][data-v=""]');
  tap('[data-f="jours"][data-v="7"]'); eq(V.mapSI.length, V.SI.filter(s => s.date > Date.now() - 7 * 864e5).length); ok(V.mapSI.length > 3 && V.mapSI.length < 10);
  const j = new Date(Date.now() - 20 * 864e5).toLocaleDateString('sv'); q('#fdu').value = j; q('#fau').value = j; q('#fau').dispatchEvent(new F.Event('change')); q('#fdu') && eq(V.mapSI.length, 1, 'un seul jour');
  tap('#fzero'); eq(V.mapSI.length, 33); ok(!q('#filter').classList.contains('actif'));
});
test('carte : toucher une épingle ouvre l\'aperçu, puis la fiche', async () => {
  await neuf(); await fictive(1, 1); const s = V.SI[0]; await bouge([s.lat, s.lng], 16); tap('#map .leaflet-marker-icon'); ok(q('.tc.mini') && txt('.tc.mini').includes('Espèce 0')); tap('#full'); ok(q('.tc.shine'));
});
test('carte : groupe au même endroit, la liste s\'ouvre', async () => { await neuf(); await fictive(3, 2, { ecart: 1e-9 }); const s = V.SI[0]; await bouge([s.lat, s.lng], 17); eq(V.marks.size, 1); tap('#map .leaflet-marker-icon'); eq(D.querySelectorAll('.pil').length, 6); tap('.pil'); ok(q('.tc.mini')); });
test('carte : GPS refusé, l\'épingle se place à la main', async () => {
  await neuf(); GPS.pos = null; await trouver(); await attendFeuille('#pl'); tap('#pl'); await until(() => q('.placing'), 'mode placement'); await W(200); await bouge([45.5, 6.25], 16); tap('#pyes'); await until(() => !q('.placing'), 'placé');
  const s = (await base()).si[0]; ok(Math.abs(s.lat - 45.5) < .001 && Math.abs(s.lng - 6.25) < .001, s.lat + ',' + s.lng); eq(s.manuel, true); eq(V.marks.size, 1);
});
test('carte : GPS imprécis, correction proposée ; GPS précis, rien', async () => {
  await neuf(); GPS.pos = { latitude: 48, longitude: 2, accuracy: 900 }; await trouver(); await attendFeuille('#pl'); ok(txt('#sheetbody').includes('900 m')); tap('#pnon'); await until(() => q('.tc.shine'), 'fiche');
  await neuf(); await trouver(); await until(() => q('.tc.shine'), 'fiche'); ok(!q('#pl'));
});
test('carte : « me recentrer »', async () => { await neuf(); await bouge([0, 0], 4); tap('#locate'); await until(() => Math.abs(V.map.getCenter().lat - 48.8566) < .01, 'recentrage'); GPS.pos = null; tap('#locate'); await until(() => toasts().includes('localisation est bloquée'), 'message refus'); });

/* ===== Étape 6 : téléphone (cadre de 360 x 800, comme un Galaxy S21) ===== */
// Cherche les boutons trop petits, les textes minuscules et ce qui déborde.
function controle(ou) {
  const pb = [], racine = q(ou), w = F.innerWidth;
  for (const e of racine.querySelectorAll('button,a,input,select,label.switch')) {
    if (e.closest('.leaflet-control-attribution') || !e.offsetParent && F.getComputedStyle(e).position !== 'fixed' || e.type === 'checkbox') continue;
    const r = e.getBoundingClientRect(); if (r.width < 47.5 || r.height < 47.5) pb.push(`petit ${Math.round(r.width)}x${Math.round(r.height)} ${e.id || e.className || e.textContent.slice(0, 20)}`);
    if (r.right > w + 1 && !e.closest('.chips,.mys-list')) pb.push('dépasse à droite ' + (e.id || e.className));
  }
  for (const e of racine.querySelectorAll('*')) if ([...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()) && e.offsetParent && parseFloat(F.getComputedStyle(e).fontSize) < 12) pb.push('texte ' + F.getComputedStyle(e).fontSize + ' ' + e.textContent.slice(0, 20));
  if (racine.scrollWidth > racine.clientWidth + 1) pb.push('défile sur le côté');
  return [...new Set(pb)];
}
test('téléphone : tous les écrans et toutes les feuilles, boutons de 48 px et textes lisibles', async () => {
  await neuf(); eq([F.innerWidth, F.innerHeight], [360, 800]); await fictive(9, 3, { mystere: true, t0: Date.now() - 40 * 864e5 }); const pb = [], voir = async (n, s) => { await W(40); for (const x of controle(s)) pb.push(n + ' : ' + x); };
  V.LS.set('local', { region: 'Test', especes: [{ nom: 'Hérisson', scientifique: 'Erinaceus', categorie: 'mammifere', rarete: 'commune', indice: 'Haies' }] }); V.refresh();
  for (const v of ['carte', 'dex', 'profil']) { F.location.hash = v; await W(60); await voir(v, '#v-' + v); const nav = q('nav').getBoundingClientRect(); ok(q('#v-' + v).getBoundingClientRect().bottom <= nav.top + 1, v + ' passe sous la barre'); }
  await voir('barre', 'nav'); const feuille = async (n, f) => { await f(); await voir(n, '#sheet'); V.closeSheet(); await W(30); };
  await feuille('fiche', () => V.openSpecies(V.SP[0].id)); await feuille('mystère', () => V.openMystery(V.mysteries()[0].id)); await feuille('aperçu', () => V.openPin(V.SI[0])); await feuille('filtres', () => tap('#filter')); await feuille('à découvrir', () => { F.location.hash = 'dex'; return W(60).then(() => tap('[data-todo]')); });
  IA.rep = fiche({ confiance: 50 }); await photo(); await attendFeuille('.choice'); await voir('choix', '#sheet'); tap('[data-choix="0"]'); await attendFeuille('#ok'); await voir('résultat', '#sheet'); tap('#fix'); await voir('correction', '#sheet'); V.closeSheet(); await W(100);
  IA.status = 429; await photo(); await attendFeuille('#later'); await voir('erreur', '#sheet'); tap('#later'); await W(100); eq(pb, []);
});
test('téléphone : les boutons de la carte sont dans la zone du pouce', async () => { await neuf(); F.location.hash = 'carte'; await W(60); for (const b of ['#filter', '#locate', '#fitall', '#shoot']) { const r = q(b).getBoundingClientRect(); ok(r.top > 400 && r.bottom <= 800, b + ' ' + r.top); } });
test('téléphone : fiche installable', async () => {
  const m = await (await fetch('../manifest.webmanifest')).json(); eq(m.display, 'standalone'); ok(m.name && m.start_url && m.icons.some(i => i.sizes === '192x192') && m.icons.some(i => i.sizes === '512x512'));
  for (const i of m.icons) { const b = await createImageBitmap(await (await fetch('../' + i.src)).blob()); eq(b.width + 'x' + b.height, i.sizes); }
});
test('téléphone : mystères identifiés tout seuls au retour du réseau', async () => {
  await neuf(); reseau(false); for (let i = 0; i < 2; i++) { const n = V.SI.length; await photo('cam', await image(300 + i, 200)); await until(() => V.SI.length > n, 'mystère'); } eq([V.mysteries().length, IA.appels.length], [2, 0]);
  IA.rep = n => n === 1 ? 'illisible {' : fiche(); reseau(true); F.dispatchEvent(new F.Event('online')); await until(() => V.SP.length === 1, 'identification', 8000); eq(V.mysteries().length, 1, 'le raté ne bloque pas l\'autre');
  IA.rep = fiche(); D.dispatchEvent(new F.Event('visibilitychange')); await until(() => !V.mysteries().length && V.spSightings(V.SP[0].id).length === 2, 'retour sur l\'appli', 8000); await W(200); eq((await base()).si.filter(s => s.pending).length, 0);
});

/* ----- lancement ----- */
(async () => {
  const seul = new URLSearchParams(location.search).get('seul') || '', out = document.getElementById('out'), res = { ok: 0, ko: [] };
  const err = []; addEventListener('unhandledrejection', e => err.push(String(e.reason)));
  for (const [nom, fn] of T.filter(t => t[0].includes(seul))) {
    const l = document.createElement('div');
    try { await fn(); res.ok++; l.className = 'ok'; l.textContent = '✓ ' + nom; }
    catch (e) { res.ko.push(nom + ' → ' + e.message); l.className = 'ko'; l.textContent = '✗ ' + nom + ' → ' + e.message; }
    out.append(l);
  }
  try { await vider(); F.location.replace('about:blank'); } catch {}
  await W(200); indexedDB.deleteDatabase('vivadex-test');
  res.erreurs = err; res.msParZoom500 = window.__vitesse; res.vraies = window.__vraies; res.fini = true; window.__resultat = res;
  document.getElementById('sum').textContent = `${res.ok} réussis, ${res.ko.length} ratés`;
})();
