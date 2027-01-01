/* Dane o płytach: MusicBrainz (wydanie, strony, utwory), Cover Art Archive (zdjęcia), Deezer (okładka, fragmenty, BPM). */
/* Deezer idzie przez odizolowaną ramkę (sandbox), żeby obcy skrypt nie widział danych ani tokenu aplikacji. */
const sleep = ms => new Promise(r => setTimeout(r, ms));
const dz = (() => {
  let frame = null, ready = null, seq = 0, chain = Promise.resolve();
  const wait = {};
  function init() {
    if (ready) return ready;
    frame = document.createElement('iframe'); frame.setAttribute('sandbox', 'allow-scripts'); frame.hidden = true;
    frame.srcdoc = '<body><script>onmessage=function(e){var id=e.data.id,cb="c"+id,s=document.createElement("script");' +
      'function done(d){parent.postMessage({id:id,d:d},"*");s.remove();delete window[cb]}window[cb]=done;s.onerror=function(){done(null)};' +
      's.src=e.data.url+"&output=jsonp&callback="+cb;document.body.appendChild(s)}<\/script>';
    addEventListener('message', e => { if (e.source === frame.contentWindow && wait[e.data.id]) { wait[e.data.id](e.data.d); delete wait[e.data.id]; } });
    ready = new Promise(r => frame.onload = r);
    document.body.appendChild(frame);
    return ready;
  }
  async function once(path) {
    await init();
    return new Promise(res => {
      const id = ++seq;
      wait[id] = res; setTimeout(() => { if (wait[id]) { delete wait[id]; res(null); } }, 12000);
      frame.contentWindow.postMessage({ id, url: 'https://api.deezer.com/' + path }, '*');
    });
  }
  return path => {
    const p = chain.then(async () => {
      for (let i = 0; i < 3; i++) {
        const d = await once(path);
        await sleep(120);
        if (d && d.error && d.error.code === 4) { await sleep(5000); continue; }
        if (!d || d.error) throw new Error('Deezer nie odpowiada');
        return d;
      }
      throw new Error('Deezer: za dużo zapytań');
    });
    chain = p.catch(() => {});
    return p;
  };
})();

/* MusicBrainz pozwala na 1 zapytanie na sekundę. */
const mb = (() => {
  let chain = Promise.resolve();
  return path => {
    const p = chain.then(async () => {
      for (let i = 0; i < 4; i++) {
        const r = await fetch('https://musicbrainz.org/ws/2/' + path + '&fmt=json').catch(() => null);
        await sleep(1100);
        if (r && r.ok) return r.json();
        if (r && r.status === 404) return null;
        await sleep(2000 * (i + 1));
      }
      throw new Error('MusicBrainz jest zajęty');
    });
    chain = p.catch(() => {});
    return p;
  };
})();

const norm = s => String(s || '').toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/^\[(.*)\]$/, '$1').replace(/\(.*?\)|\[.*?\]/g, ' ').replace(/&/g, ' and ').replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').replace(/\bthe\b/g, ' ').replace(/\s+/g, ' ').trim();
const cardKey = r => [norm(r.wykonawca), norm(r.album), r.mb_id || '', r.deezer_id || '', ...(r['numer katalogowy'] ? [r['numer katalogowy']] : []), ...(r['lista utworów'] ? [r['lista utworów']] : [])].join('|');
const firstArtist = r => String(r.wykonawca || '').split(/[+,&]| and | i | feat\. /)[0].trim();
/* „Miles Davis Quintet” pasuje do „Miles Davis”, ale „Perfect Disaster” nie pasuje do „Perfect”. */
const artistOk = (r, name) => { const n = norm(name); return !!n && [r.wykonawca, ...String(r.wykonawca || '').split(/[+,&]| and /)].map(norm).filter(Boolean)
  .some(x => n === x || (' ' + x + ' ').includes(' ' + n + ' ') || new RegExp('^' + x + ' (and|quintet|quartet|trio|sextet|band|orchestra)\\b').test(n) || (' ' + n + ' ').includes(' and ' + x + ' ')); };
const titleScore = (r, t) => { const a = norm(t), b = norm(r.album); return a === b ? 3 : a.startsWith(b + ' ') ? 2 : a.includes(b) ? 1 : 0; };

async function dzSearch(r) {
  const seen = new Map(), artist = firstArtist(r);
  for (const q of [`${artist} ${r.album}`, `artist:"${artist}" album:"${r.album}"`]) {
    const j = await dz('search/album?limit=25&q=' + enc(q));
    (j.data || []).forEach(a => seen.set(a.id, a));
  }
  return [...seen.values()].map(a => {
    const artOk = artistOk(r, a.artist && a.artist.name), ts = titleScore(r, a.title);
    const bad = /demo|single|karaoke|tribute/i.test(a.title) || a.nb_tracks <= 2;
    return { a, artOk, ts, score: (artOk ? 20 : 0) + ts * 4 + (low(a.title) === low(r.album) ? 2 : 0) - (bad ? 3 : 0) };
  }).sort((x, y) => y.score - x.score);
}

const mbQuote = s => '"' + String(s).replace(/[\\"]/g, ' ') + '"';
/* Szukamy po tytule wydania i albumu; format (winyl/CD) sprawdzamy sami, bo filtr serwisu gubi wydania. */
async function mbSearch(r, table) {
  const t = mbQuote(r.album), who = mbQuote(firstArtist(r));
  const want = parseInt(r['liczba płyt'], 10) || 0, fmt = table === 'Moje CD' ? /CD/ : /Vinyl/;
  const cat = r['numer katalogowy'];
  const run = async (query, score) => { const j = await mb('release/?limit=100&query=' + enc(query));
    return ((j && j.releases) || []).map(x => {
      const media = x.media || [], name = (x['artist-credit'] || []).map(a => a.name + (a.joinphrase || '')).join('');
      return { x, discs: media.length, fmt: media.some(m => fmt.test(m.format || '')), ts: score(x), artOk: artistOk(r, name) };
    }).filter(c => c.fmt && c.artOk && c.ts >= 2); };
  let L = await run(`(release:${t} OR releasegroup:${t}) AND artist:${who}`, x => Math.max(titleScore(r, x.title), titleScore(r, ((x['release-group'] || {}).title) || '')));
  /* Nic po dokładnym tytule: numer katalogowy, potem tytuł z literówką lub w innej pisowni (Portrait – Porträt). */
  const close = x => similar(r.album, x.title) === 1 && similar(x.title, r.album) === 1 ? 2 : 0;
  if (!L.length && cat) L = await run(`catno:${mbQuote(cat)} AND artist:${who}`, () => 2);
  if (!L.length && fuzzy(r.album)) L = await run(`release:(${fuzzy(r.album)}) AND artist:${who}`, close);
  const sameCat = x => !!cat && ((x['label-info'] || []).some(l => norm(l['catalog-number']) === norm(cat)));
  return L.sort((a, b) => sameCat(b.x) - sameCat(a.x) || b.ts - a.ts || (want ? (b.discs === want) - (a.discs === want) : 0) || (b.x.score - a.x.score) || txt(a.x.date || '9999', b.x.date || '9999'));
}

const sidePos = n => { const m = String(n || '').match(/^([A-Z]{1,2})[\s\-.]?(\d*)/); return m ? m[1] : ''; };
function mbCard(d) {
  const tracks = [];
  (d.media || []).forEach((m, mi) => (m.tracks || []).forEach(t => tracks.push({
    t: t.title, d: t.length ? Math.round(t.length / 1000) : 0, pos: String(t.number || ''), disc: m.position || mi + 1, side: sidePos(t.number), dz: null, bpm: null })));
  const rg = d['release-group'] || {};
  const genres = [...(d.genres || []), ...(rg.genres || [])].sort((a, b) => b.count - a.count).map(g => g.name);
  const credits = {};
  const add = rel => { if (!rel.artist) return; const role = [rel.type, ...(rel.attributes || [])].join(', '); (credits[rel.artist.name] = credits[rel.artist.name] || new Set()).add(role); };
  (d.relations || []).forEach(add);
  (d.media || []).forEach(m => (m.tracks || []).forEach(t => ((t.recording && t.recording.relations) || []).forEach(add)));
  const li = (d['label-info'] || [])[0] || {};
  return {
    mb: { id: d.id, title: d.title, date: d.date || '', first: rg['first-release-date'] || '', country: d.country || '', barcode: d.barcode || '',
      label: (li.label && li.label.name) || '', catno: li['catalog-number'] || '', format: uniq((d.media || []).map(m => m.format)).join(', '),
      discs: (d.media || []).length, artists: (d['artist-credit'] || []).map(a => a.name + (a.joinphrase || '')).join(''),
      genres: uniq(genres.slice(0, 5)), credits: Object.entries(credits).slice(0, 40).map(([n, s]) => [n, [...s].join('; ')]) },
    tracks
  };
}
const mbDetail = id => mb('release/' + enc(id) + '?inc=recordings+labels+artist-credits+release-groups+genres+artist-rels+recording-level-rels').then(d => d && mbCard(d));

const IMG_NAMES = { Front: 'okładka – przód', Back: 'okładka – tył', Medium: 'płyta', Booklet: 'książeczka', Inlay: 'wkładka', Sleeve: 'koperta', Gatefold: 'rozkładówka', Obi: 'banderola', Poster: 'plakat' };
async function caaImages(mbid) {
  const r = await fetch('https://coverartarchive.org/release/' + enc(mbid)).catch(() => null);
  if (!r || !r.ok) return [];
  const j = await r.json(), s = u => String(u || '').replace(/^http:/, 'https:');
  return (j.images || []).slice(0, 16).map(i => ({ url: s((i.thumbnails && (i.thumbnails['500'] || i.thumbnails.large)) || i.image), big: s(i.image),
    front: !!i.front, label: (i.types || []).map(t => IMG_NAMES[t] || t).join(', ') || 'zdjęcie' }));
}

/* quick = tylko szybka okładka i utwory z Deezera; szczegóły (MusicBrainz) doczytujemy w drugim przebiegu. */
async function fetchCard(r, table, quick) {
  const key = cardKey(r), c = { key, at: Date.now(), images: [], tracks: [], notes: [] };
  const prev = CARDS.map[r.id], reuse = prev && prev.partial && prev.key === key && prev.dz;
  /* Deezer: okładka i fragmenty */
  let dzTracks = [];
  if (reuse) { c.dz = prev.dz; c.dzSure = prev.dzSure; dzTracks = prev.tracks; }
  else try {
    let id = r.deezer_id;
    if (!id) { const b = (await dzSearch(r)).find(x => !(/remix|karaoke|tribute|\bdemo\b/i.test(x.a.title) && !/remix|demo/i.test(r.album))); if (b && b.artOk && b.ts >= 2) { id = b.a.id; c.dzSure = b.ts === 3 && b.a.nb_tracks > 2 && !/demo|single|karaoke|tribute/i.test(b.a.title); } } else c.dzSure = true;
    if (id) {
      const a = await dz('album/' + enc(id) + '?x=1'), t = await dz('album/' + enc(id) + '/tracks?limit=200');
      c.dz = { id: a.id, title: a.title, artist: a.artist && a.artist.name, date: a.release_date, label: a.label, link: https(a.link), small: https(a.cover_medium), big: https(a.cover_big) };
      dzTracks = (t.data || []).map(x => ({ t: x.title, d: x.duration, disc: x.disk_number || 1, pos: '', side: '', dz: x.id, bpm: null }));
    }
  } catch (e) { c.notes.push(e.message); }
  /* Lista wpisana przez Ciebie (albo wybrana z innego źródła) ma pierwszeństwo. */
  const own = parseTracks(r['lista utworów']);
  if (quick) { c.tracks = own.length ? own : dzTracks; keepPreviews(r.id, c.tracks); c.partial = true; if (c.notes.length) c.retry = true; return c; }
  /* MusicBrainz: wydanie ze stronami */
  try {
    let got = null;
    if (r.mb_id) { got = await mbDetail(r.mb_id); c.mbSure = true; }
    else {
      const L = await mbSearch(r, table);
      for (const cand of L.slice(0, 3)) {
        const g = await mbDetail(cand.x.id);
        if (!g) continue;
        if (!got) { got = g; c.mbSure = cand.ts === 3; }
        if (table === 'Moje CD' || g.tracks.some(t => t.side)) { got = g; c.mbSure = cand.ts === 3; break; }
      }
    }
    if (got) {
      c.mb = got.mb; c.tracks = got.tracks;
      c.images = await caaImages(got.mb.id);
    }
  } catch (e) { c.notes.push(e.message); }
  if (c.tracks.length) { /* dopasowanie fragmentów z Deezera po tytule */
    const map = new Map(dzTracks.map(t => [norm(t.t), t]));
    c.tracks.forEach(t => { const m = map.get(norm(t.t)); if (m) { t.dz = m.dz; if (!t.d) t.d = m.d; } });
  } else c.tracks = dzTracks;
  if (own.length) {
    const known = new Map(c.tracks.map(t => [norm(t.t), t]));
    own.forEach(t => { const m = known.get(norm(t.t)); if (m) { t.dz = m.dz; if (!t.d) t.d = m.d; } });
    try { await enrichTracks(r, own.filter(t => !t.dz)); } catch (e) { c.notes.push(e.message); }
    c.tracks = own;
  }
  keepPreviews(r.id, c.tracks);
  if (!c.mb && !c.dz && !own.length) c.none = true;
  if (c.notes.length) c.retry = true;
  return c;
}

/* Nowo pobrana karta nie może gubić znalezionych wcześniej fragmentów do odsłuchu. */
function keepPreviews(id, tracks) {
  const old = new Map((((CARDS.map[id] || {}).tracks) || []).filter(t => t.dz || t.pv).map(t => [norm(t.t), t]));
  tracks.forEach(t => { const o = old.get(norm(t.t)); if (o && !t.dz && !t.pv) Object.assign(t, { dz: o.dz, pv: o.pv, alt: o.alt }); });
}
const CARDS = { map: {}, busy: false, err: '' };
/* Pobieranie trwa długo. Jeśli w tym czasie płyta się zmieniła (np. wybrałeś inne wydanie), stary wynik odrzucamy. */
async function loadCard(r, table, quick) {
  const c = await fetchCard(r, table, quick), now = rowAt(table, r.id);
  if (now && cardKey(now) === c.key) CARDS.map[r.id] = c;
}
const cardOf = r => { const c = CARDS.map[r.id]; return c && c.key === cardKey(r) ? c : null; };
const saveCards = () => kvSet('cards2', CARDS.map);
const stale = c => !c || c.partial || (c.retry && Date.now() - c.at > 3e5) || (c.none && Date.now() - c.at > 7 * 864e5);
function coverOf(r, big) {
  if (https(r.okladka_url)) return r.okladka_url;
  const c = cardOf(r) || {}, f = (c.images || []).find(i => i.front);
  if (c.dz && c.dz.small) return big ? c.dz.big : c.dz.small;
  if (f) return big ? f.big : f.url;
  return PHOTOS.first[r.id] || '';
}
const genreOf = r => r.gatunek || ((cardOf(r) || {}).mb || { genres: [] }).genres[0] || '';
const yearOf = r => { const c = cardOf(r) || {}; return String((c.mb && c.mb.first) || r['rok wydania egzemplarza'] || (c.mb && c.mb.date) || '').slice(0, 4); };
const labelOf = r => r['wytwórnia'] || ((cardOf(r) || {}).mb || {}).label || '';

/* Okładki i utwory pobieramy dla kolekcji i dla płyt do kupienia. */
const cardRecords = () => [...allKol(), ...live('Albumy').map(r => ({ ...r, _t: 'Albumy' }))];
async function fillCards() {
  if (CARDS.busy || !navigator.onLine) return;
  CARDS.busy = true; CARDS.err = '';
  const tried = new Set(), quickTried = new Set();
  try {
    /* 1. przebieg: okładki wszystkich płyt (szybko) */
    for (;;) {
      const r = cardRecords().find(x => !quickTried.has(x.id) && !cardOf(x));
      if (!r) break;
      quickTried.add(r.id);
      await loadCard(r, r._t, true);
      await saveCards(); renderAll();
    }
    /* 2. przebieg: szczegóły wydań */
    for (;;) {
      const r = cardRecords().find(x => !tried.has(x.id) && stale(cardOf(x)));
      if (!r) break;
      tried.add(r.id);
      await loadCard(r, r._t);
      await saveCards(); renderAll();
    }
  } catch (e) { CARDS.err = e.message; }
  finally { CARDS.busy = false; renderAll(); }
}

/* ---------- Własne zdjęcia (w telefonie i w arkuszu na Dysku Google) ---------- */
const PHOTOS = { first: {} };
async function loadPhotoIndex() { PHOTOS.first = (await kvGet('photoIndex')) || {}; }
const getPhotos = async id => (await kvGet('photos:' + id)) || [];
function shrink(file, max, q = 0.85) {
  return new Promise((res, rej) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height)), c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url); res(c.toDataURL('image/jpeg', q));
    };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('Nie umiem odczytać tego zdjęcia')); };
    img.src = url;
  });
}
async function savePhotos(id, list) {
  await kvSet('photos:' + id, list);
  if (list.length) {
    const blob = await (await fetch(list[0].data)).blob();
    PHOTOS.first[id] = await shrink(blob, 250, 0.7);
  } else delete PHOTOS.first[id];
  await kvSet('photoIndex', PHOTOS.first);
}
/* Kolejka zmian czeka, aż będzie internet i połączenie z arkuszem. */
let photoQ = Promise.resolve();
const editQueue = fn => (photoQ = photoQ.then(async () => kvSet('photoQueue', fn((await kvGet('photoQueue')) || []))));
async function addPhoto(rec, data) {
  const id = 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  await savePhotos(rec, (await getPhotos(rec)).concat({ id, data }));
  await editQueue(q => q.concat({ op: 'put', id, rec }));
  syncSoon();
  return id;
}
/* Poprawione zdjęcie zastępuje stare na tym samym miejscu. */
async function replacePhoto(rec, oldId, data) {
  const id = 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  await savePhotos(rec, (await getPhotos(rec)).map(p => p.id === oldId ? { id, data } : p));
  await editQueue(q => q.filter(x => x.id !== oldId).concat({ op: 'put', id, rec }, { op: 'del', id: oldId, rec }));
  syncSoon();
}
async function removePhoto(rec, id) {
  await savePhotos(rec, (await getPhotos(rec)).filter(p => p.id !== id));
  await editQueue(q => q.filter(x => x.id !== id).concat({ op: 'del', id, rec }));
  syncSoon();
}
async function syncPhotos() {
  let changed = false;
  for (const x of (await kvGet('photoQueue')) || []) {
    if (x.op === 'del') await api('POST', null, { action: 'photo_del', id: x.id });
    else {
      const p = (await getPhotos(x.rec)).find(y => y.id === x.id);
      if (p) await api('POST', null, { action: 'photo_put', id: x.id, rec: x.rec, data: p.data });
    }
    await editQueue(q => q.filter(y => !(y.id === x.id && y.op === x.op)));
  }
  const { list } = await api('GET', { action: 'photos' });
  const pending = new Set(((await kvGet('photoQueue')) || []).map(x => x.id));
  for (const rec of new Set(list.map(p => p.rec).concat(Object.keys(PHOTOS.first)))) {
    const remote = list.filter(p => p.rec === rec).map(p => p.id), have = await getPhotos(rec);
    const next = have.filter(p => remote.includes(p.id) || pending.has(p.id));
    for (const id of remote) if (!pending.has(id) && !have.some(p => p.id === id)) {
      const { data } = await api('GET', { action: 'photo', id });
      if (data) next.push({ id, data });
    }
    if (next.length !== have.length || next.some((p, i) => p.id !== have[i].id)) { await savePhotos(rec, next); changed = true; }
  }
  if (changed) { renderAll(); if ($('card').open) renderCard(); }
}

/* ---------- Okno płyty ---------- */
let openCard = null; // { table, id }
const mmss = s => s ? (s >= 3600 ? Math.floor(s / 3600) + ':' + String(Math.floor(s / 60) % 60).padStart(2, '0') : Math.floor(s / 60)) + ':' + String(s % 60).padStart(2, '0') : '–';
/* Podgląd płyty z zakładki „Szukaj”: wiersz żyje tylko w pamięci i nie trafia do arkusza. */
const PV = {};
const rowAt = (table, id) => live(table).find(x => x.id === id) || PV[id];
const rowOf = o => o && (S.data[o.table].find(r => r.id === o.id && String(r._deleted) !== '1') || PV[o.id]);
/* suma czasów; „≥” gdy części utworów brakuje czasu */
const total = list => { const s = list.reduce((a, t) => a + (t.d || 0), 0); return (list.some(t => !t.d) && s ? '≥ ' : '') + mmss(s); };

function shopLinks(r, table) {
  const q = enc([r.wykonawca, r.album].filter(Boolean).join(' ')), v = table === 'Moje winyle';
  return ext('https://www.empik.com/muzyka,32,s?q=' + q + '&qtype=basicForm', 'Empik (muzyka)') +
    ext(v ? 'https://allegro.pl/kategoria/plyty-winylowe-261040?string=' + q : 'https://allegro.pl/listing?string=' + q + '+CD', 'Allegro') +
    (v ? ext('https://winylownia.pl/pl/search.html?text=' + q, 'Winylownia') + ext('https://pyrawinyl.pl/pl/search.html?text=' + q, 'Pyra Winyl') : '') +
    ext('https://www.google.com/maps/search/?api=1&query=' + enc('Longplay Vinyl Shop Polna 22 Poznań'), 'Longplay (mapa)') +
    ext('https://www.google.com/maps/search/?api=1&query=' + enc('Perola Records Szamarzewskiego 11 Poznań'), 'Perola (mapa)') +
    customShopLinks(q);
}

function tracksHtml(r, c) {
  if (!c || !c.tracks.length) return '';
  const groups = [];
  c.tracks.forEach((t, i) => {
    const k = t.disc + '|' + t.side;
    if (!groups.length || groups[groups.length - 1].k !== k) groups.push({ k, disc: t.disc, side: t.side, list: [] });
    groups[groups.length - 1].list.push({ t, i });
  });
  const discs = uniq(c.tracks.map(t => t.disc)), sides = c.tracks.some(t => t.side);
  const heard = c.tracks.filter(t => t.dz || t.pv).length;
  let out = `<h3>Utwory · całość ${total(c.tracks)}</h3><p class="muted">Fragmenty do odsłuchu (▶): ${heard} z ${c.tracks.length}${filling.has(openCard.id) ? ' · szukam kolejnych…' : ''}${c.dzErr ? ' · Deezer nie odpowiada w tej przeglądarce' : ''}${c.partial ? ' · dociągam szczegóły wydania…' : ''}</p>`;
  if (!sides && kolOf(openCard.table)?.prefix === 'w') out += '<p class="muted">Źródło nie podaje podziału na strony A i B dla tego wydania. Spróbuj „Szukaj dalej”.</p>';
  let lastDisc = null;
  for (const g of groups) {
    if (discs.length > 1 && g.disc !== lastDisc) { out += `<h4 class="disc">Płyta ${esc(g.disc)} · ${total(c.tracks.filter(t => t.disc === g.disc))}</h4>`; lastDisc = g.disc; }
    if (g.side) out += `<h4>Strona ${esc(g.side)} · ${total(g.list.map(x => x.t))}</h4>`;
    out += '<ul class="trk">' + g.list.map(({ t, i }) => trackLi(trackOf(r, openCard.table, t), i, t.pos || String(i + 1))).join('') + '</ul>';
  }
  return out;
}

/* Historia odsłuchów: daty w polu „odsłuchy”, rozdzielone średnikami. */
const playList = r => String(r['odsłuchy'] || '').split(';').filter(Boolean);
const rmPlayBtn = (table, id, day) => `<button type="button" data-rmplay="${esc(day)}" data-t="${esc(table)}" data-id="${esc(id)}">Usuń</button>`;
/* Pierwsze stuknięcie pyta, drugie usuwa jeden wpis (także gdy ta data jest dwa razy). */
function removePlay(b) {
  if (b.textContent !== 'Na pewno?') { b.textContent = 'Na pewno?'; return false; }
  const { t, id, rmplay } = b.dataset, r = live(t).find(x => x.id === id); if (!r) return false;
  const list = playList(r), i = list.indexOf(rmplay); if (i < 0) return false;
  list.splice(i, 1);
  saveRow(t, { ...r, 'odsłuchy': list.join(';') });
  toast('Usunięto odsłuch: ' + rmplay);
  return true;
}

async function renderCard() {
  const o = openCard, r = rowOf(o); if (!r || o.search) return; /* nie nadpisuj okna szukania */
  const c = cardOf(r), m = c && c.mb, img = coverOf(r, true);
  const pv = !!PV[r.id]; /* podgląd z wyszukiwarki: bez zdjęć i edycji */
  const own = pv ? [] : await getPhotos(r.id);
  if (openCard !== o) return;
  $('card-change').hidden = $('card-edit').hidden = pv;
  const open = [...$('card-body').querySelectorAll('details[open]')].map(d => d.dataset.k);
  const det = (k, title, body) => `<details data-k="${k}" ${open.includes(k) ? 'open' : ''}><summary>${title}</summary>${body}</details>`;
  const rows = list => '<table class="kv">' + list.filter(x => x[1]).map(([n, v]) => `<tr><td>${esc(n)}</td><td>${esc(v)}</td></tr>`).join('') + '</table>';
  const wish = !kolOf(o.table); /* płyta do kupienia: bez danych egzemplarza, odsłuchów i zakupu */
  const mine = fieldsKol(o.table).filter(([k]) => !['wykonawca', 'album', 'okladka_url', 'lista utworów', ...BUY_FIELDS].includes(k)).map(([k, n]) => [n.replace(' (puste = w domu)', ''), k === 'tatowa kolekcja' ? (r[k] ? 'tak' : 'nie') : r[k] || '—']);
  const info = m ? [['Tytuł w bazie', m.title], ['Artyści', m.artists], ['Pierwsze wydanie albumu', m.first], ['Data tego wydania', m.date], ['Kraj', m.country],
      ['Wytwórnia', m.label], ['Numer katalogowy', m.catno], ['Kod kreskowy', m.barcode], ['Nośnik', m.format + (m.discs > 1 ? ' × ' + m.discs : '')], ['Gatunek', m.genres.join(', ')]]
    : c && c.dz ? [['Tytuł w serwisie', c.dz.title], ['Artysta', c.dz.artist], ['Data w serwisie', c.dz.date], ['Wytwórnia', c.dz.label]] : [];
  const gal = (c ? c.images : []).map(i => `<figure><a href="${esc(https(i.big))}" target="_blank" rel="noopener"><img src="${esc(https(i.url))}" alt="${esc(i.label)}" loading="lazy"></a><figcaption>${esc(i.label)}</figcaption></figure>`).join('') +
    own.map(p => `<figure><img src="${esc(p.data)}" alt="Twoje zdjęcie"><figcaption><button type="button" data-crop="${esc(p.id)}">Kadruj / obróć</button> <button type="button" data-rmph="${esc(p.id)}" aria-label="Usuń zdjęcie">✕</button></figcaption></figure>`).join('');
  const plays = String(r['odsłuchy'] || '').split(';').filter(Boolean);
  const warn = c && !c.none && ((m && !c.mbSure) || (!m && c.dz && !c.dzSure));
  $('card-body').innerHTML = `<div class="card-top">
    <div class="card-cov">${img ? `<img src="${esc(img)}" alt="Okładka">` : '<div class="nocov">♪</div>'}</div>
    <div class="card-info"><h2>${esc(r.wykonawca)} – <i>${esc(r.album)}</i></h2>
      <div class="tags">${pv ? '<span class="tag">Podgląd</span>' : wish ? '<span class="tag b">Do kupienia</span>' : `<span class="tag b">${kolOf(o.table).label}${r['liczba płyt'] > 1 ? ' × ' + esc(r['liczba płyt']) : ''}</span><span class="tag">nr ${esc(r.id)}</span>`}${r['tatowa kolekcja'] ? '<span class="tag">Tatowa kolekcja</span>' : ''}${r['mono/stereo'] ? '<span class="tag">' + esc(r['mono/stereo']) + '</span>' : ''}${genreOf(r) ? `<span class="tag">${esc(genreOf(r))}</span>` : ''}${yearOf(r) ? `<span class="tag">${esc(yearOf(r))}</span>` : ''}</div>
      ${!c ? '<p class="muted">Pobieram dane… (potrzebny internet)</p>' : c.none && pv ? '<p class="warn">Nie udało się pobrać utworów tej płyty. Zamknij kartę i spróbuj za chwilę.</p>' : c.none ? '<p class="warn">Nie znalazłem tej płyty. Użyj „Szukaj dalej” albo w „Edytuj” wpisz utwory lub spisz je ze zdjęcia.</p>' : ''}
      ${warn ? '<p class="warn">Dopasowanie niepewne – sprawdź okładkę i utwory.</p>' : ''}
      ${c && c.notes.length ? `<p class="warn">Część danych nie doszła: ${esc(c.notes.join(', '))}. Spróbuję ponownie.</p>` : ''}
      <div class="acts">${tidalLink(r.wykonawca + ' ' + r.album)}${ext(c && c.dz ? c.dz.link : '', 'Deezer')}${ext('https://www.youtube.com/results?search_query=' + enc(r.wykonawca + ' ' + r.album), 'YouTube')}</div>
      ${pv ? '<div class="acts"><button type="button" class="pri" data-addwish="1">+ Do kupienia</button></div>' : ''}
    </div></div>
    ${det('info', 'Informacje o wydaniu', rows(info) + `<p class="muted">Dane ${m ? 'z bazy MusicBrainz' : 'z serwisu Deezer'} dla wybranego wydania. Twój egzemplarz może się różnić.</p>` + (m ? ext('https://musicbrainz.org/release/' + m.id, 'Otwórz w MusicBrainz') : ''))}
    ${m && m.credits.length ? det('who', 'Kto grał i tworzył', rows(m.credits) + '<p class="muted">Role po angielsku, tak jak w bazie.</p>') : ''}
    ${wish ? '' : `${det('mine', 'Mój egzemplarz', rows(mine) + '<div class="acts"><button type="button" data-editmine="1">Uzupełnij</button></div>' + gradeHelp())}
    <div class="acts"><label>Data odsłuchu <input type="date" id="play-date" value="${new Date().toLocaleDateString('sv-SE')}" max="${new Date().toLocaleDateString('sv-SE')}"></label><button type="button" data-play="1">Zapisz odsłuch</button><span class="muted">${plays.length ? 'Odsłuchów: ' + plays.length + ', ostatni ' + esc(plays[plays.length - 1]) : 'Brak zapisanych odsłuchów'}${r['pożyczona komu'] ? ' · pożyczona: ' + esc(r['pożyczona komu']) : ''}</span></div>
    ${plays.length ? det('plays', 'Historia odsłuchów', '<table class="kv">' + [...plays].sort().reverse().map(d => `<tr><td>${esc(d)}</td><td>${rmPlayBtn(openCard.table, r.id, d)}</td></tr>`).join('') + '</table>') : ''}
    ${det('buy', '+ Informacje o zakupie', (r['tatowa kolekcja'] ? '<p class="muted">Tatowa kolekcja – bez ceny i daty zakupu.</p>' : '') + rows(BUY_FIELDS.filter(k => !r['tatowa kolekcja'] || k === 'miejsce zakupu').map(k => [fieldsKol(o.table).find(f => f[0] === k)[1], r[k]])))}`}
    ${det('shop', 'Szukaj w sklepach', `<div class="acts">${shopLinks(r, wish ? 'Moje winyle' : o.table)}</div>`)}
    ${pv ? (gal ? '<h3>Zdjęcia</h3><div class="gal">' + gal + '</div>' : '') : `<h3>Zdjęcia</h3><div class="gal">${gal || '<p class="muted">Brak zdjęć w bazie. Możesz dodać własne.</p>'}</div>
    <div class="acts"><label class="btn">Z aparatu<input type="file" accept="image/*" capture="environment" data-ph hidden></label><label class="btn">Z galerii<input type="file" accept="image/*" multiple data-ph hidden></label></div>
    <p class="muted">Twoje zdjęcia są zapisywane w Twoim arkuszu na Dysku Google (zakładka „Zdjęcia”), więc widać je na każdym urządzeniu.</p>`}
    ${tracksHtml(r, c)}`;
}

/* noFetch: od razu przechodzimy do szukania, bez czekania na pobieranie karty.
   Najpierw pokazujemy to, co już mamy (Twoja lista, Deezer), potem dociągamy szczegóły wydania. */
async function showCard(table, id, noFetch) {
  openCard = { table, id };
  $('card-body').innerHTML = '';
  const o = openCard, r = rowOf(o);
  if (r && !cardOf(r)) {
    const own = parseTracks(r['lista utworów']);
    if (own.length) CARDS.map[id] = { key: cardKey(r), at: Date.now(), images: [], tracks: own, notes: [], partial: true };
  }
  await renderCard(); if (!$('card').open) $('card').showModal();
  $('card').scrollTop = 0;
  if (noFetch || !r) return;
  if (stale(cardOf(r)) && navigator.onLine) {
    try {
      if (!cardOf(r)) { await loadCard(r, table, true); if (openCard === o) await renderCard(); }
      if (openCard === o) fillPreviews(table, id);
      await loadCard(r, table); await saveCards(); renderAll();
    } catch (e) { toast(e.message); }
    if (openCard === o) await renderCard();
  }
  if (openCard === o) fillPreviews(table, id);
}

/* Wszystkie odsłuchy ze wszystkich płyt, od najnowszych (zakładka „Więcej”). */
function renderPlays() {
  const all = KOL.flatMap(k => live(k.table).flatMap(r => playList(r).map(day => ({ day, r, table: k.table }))))
    .sort((a, b) => b.day.localeCompare(a.day));
  $('s-plays').innerHTML = all.length ? '<table class="kv">' + all.map(p => `<tr><td>${esc(p.day)}</td><td>${esc(p.r.wykonawca + ' – ' + p.r.album)}</td><td>${rmPlayBtn(p.table, p.r.id, p.day)}</td></tr>`).join('') + '</table>'
    : '<p class="muted">Brak zapisanych odsłuchów.</p>';
}

function initCards() {
  $('s-plays').addEventListener('click', e => { const b = e.target.closest('button'); if (b && removePlay(b)) renderAll(); });
  $('card-body').addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b || b.dataset.act) return;
    const o = openCard;
    if (b.dataset.back) { o.search = false; stopScan(); renderCard(); }
    if (b.dataset.editmine) $('card-edit').click();
    if (b.dataset.addwish) addWish(o.id);
    if (b.dataset.crop) openCrop(o.id, b.dataset.crop);
    if (b.dataset.rmplay && removePlay(b)) { renderCard(); renderAll(); }
    if (b.dataset.play) {
      const r = rowOf(o), today = new Date().toLocaleDateString('sv-SE'), day = $('play-date').value;
      if (!day || day > today) { toast('Wybierz datę – dzisiejszą lub wcześniejszą'); return; }
      /* Po sortowaniu „ostatni” to najpóźniejsza data, także gdy dopisujesz odsłuch wstecz. */
      saveRow(o.table, { ...r, 'odsłuchy': String(r['odsłuchy'] || '').split(';').filter(Boolean).concat(day).sort().slice(-200).join(';') });
      renderCard(); toast('Zapisano odsłuch: ' + day);
    }
    if (b.dataset.rmph) {
      if (b.textContent !== 'Usunąć?') { b.textContent = 'Usunąć?'; return; }
      await removePhoto(o.id, b.dataset.rmph); renderCard(); renderAll();
    }
  });
  $('card-body').addEventListener('change', async e => {
    if (!e.target.matches('[data-ph]')) return;
    const o = openCard;
    let last = null, n = 0;
    try { for (const f of e.target.files) { last = await addPhoto(o.id, await shrink(f, 1400)); n++; } toast('Dodano zdjęcie'); } catch (err) { toast(err.message); }
    renderCard(); renderAll();
    if (n === 1) openCrop(o.id, last);
  });
  $('card-close').onclick = () => $('card').close();
  $('card-change').onclick = () => changeEdition();
  $('card-edit').onclick = () => { const o = openCard; $('card').close(); openEdit(o.table, rowOf(o)); };
  $('card').addEventListener('close', () => { openCard = null; stopPreview(); stopScan(); });
}
