'use strict';
/* Tests de VivaDex, sans outil à installer : ouvrir tests/ avec le serveur local.
   tests/?seul=mot  ne lance que les tests dont le nom contient « mot ». */
const T = [], test = (nom, fn) => T.push([nom, fn]);
const W = ms => new Promise(r => setTimeout(r, ms));
const ok = (v, m) => { if (!v) throw new Error(m || 'attendu vrai'); };
const eq = (a, b, m) => { const x = JSON.stringify(a), y = JSON.stringify(b); if (x !== y) throw new Error(`${m || 'égalité'} : ${x} au lieu de ${y}`); };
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
  Object.assign(IA, { rep: fiche(), appels: [], status: 200, mode: 'ok', delay: 0, msg: '' });
  GPS.pos = { latitude: 48.8566, longitude: 2.3522, accuracy: 8 };
  V.LS.set('key', 'CLE-DE-TEST');
  F.Math.random = () => 0.5;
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
  res.erreurs = err; res.fini = true; window.__resultat = res;
  document.getElementById('sum').textContent = `${res.ok} réussis, ${res.ko.length} ratés`;
})();
