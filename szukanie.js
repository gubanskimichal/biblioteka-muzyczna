/* Biblioteka muzyczna – szukanie w kilku źródłach (odporne na literówki) i lista utworów wpisana lub spisana ze zdjęcia. */

/* ---------- Porównywanie nazw z literówkami ---------- */
function lev(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
/* Jaka część słów szukanych ma odpowiednik (z dokładnością do literówki) w znalezionych. */
function similar(want, got) {
  const w = norm(want).split(' ').filter(Boolean), g = norm(got).split(' ').filter(Boolean);
  if (!w.length || !g.length) return 0;
  return w.filter(x => g.some(y => x === y || (x.length > 3 && lev(x, y) <= (x.length > 7 ? 2 : 1)))).length / w.length;
}
const rate = (q, artist, title) => similar(q.wykonawca, artist) + similar(q.album, title) * 1.2 + similar(title, q.album) * .5;
/* „Back to Back & Side by Side” → cały tytuł oraz obie części osobno. */
const titleVariants = t => uniq([t, ...String(t).split(/\s*[&\/+:;]\s*|\s+[-–]\s+/)].map(x => x.trim()).filter(x => x.length > 2)).sort((a, b) => b.length - a.length).slice(0, 3);
const fuzzy = s => norm(s).split(' ').filter(x => x.length > 2).map(x => x + '~').join(' ');

/* ---------- Źródła ---------- */
async function srcMb(q, table) {
  const artist = firstArtist(q), out = new Map();
  const run = async query => { const j = await mb('release/?limit=40&query=' + enc(query)); ((j && j.releases) || []).forEach(x => out.set(x.id, x)); };
  if (q.kod) await run('barcode:' + q.kod);
  if (q.katalog) await run('catno:' + mbQuote(q.katalog));
  if (q.album) {
    await run(`(release:${mbQuote(q.album)} OR releasegroup:${mbQuote(q.album)}) AND artist:${mbQuote(artist)}`);
    if (out.size < 5 && fuzzy(q.album)) await run(`release:(${fuzzy(q.album)})` + (fuzzy(q.wykonawca) ? ` AND artist:(${fuzzy(q.wykonawca)})` : ''));
  }
  const fmt = table === 'Moje CD' ? /CD/ : /Vinyl/;
  return [...out.values()].map(x => {
    const name = (x['artist-credit'] || []).map(a => a.name + (a.joinphrase || '')).join(''), li = (x['label-info'] || [])[0] || {}, media = x.media || [];
    return { key: 'mb', id: x.id, title: x.title, artist: name,
      info: [x.date, x.country, li.label && li.label.name, li['catalog-number'], media.length + ' × ' + ((media[0] || {}).format || '?')].filter(Boolean).join(' · '),
      score: rate(q, name, x.title) + (media.some(m => fmt.test(m.format || '')) ? .3 : 0) + (q.katalog && norm(li['catalog-number']) === norm(q.katalog) ? 2 : 0) + (q.kod && x.barcode === q.kod ? 3 : 0) };
  }).filter(h => h.score > .8).sort((a, b) => b.score - a.score).slice(0, 15);
}
async function srcDz(q) {
  const out = new Map();
  for (const t of titleVariants(q.album)) {
    const j = await dz('search/album?limit=15&q=' + enc(firstArtist(q) + ' ' + t));
    (j.data || []).forEach(a => out.set(a.id, { key: 'dz', id: String(a.id), title: a.title, artist: (a.artist && a.artist.name) || '', info: a.nb_tracks + ' utw.', img: https(a.cover_medium), score: rate({ ...q, album: t }, a.artist && a.artist.name, a.title) }));
  }
  return [...out.values()].filter(h => h.score > 1.2).sort((a, b) => b.score - a.score).slice(0, 8);
}
async function srcIt(q) {
  const out = new Map();
  for (const t of titleVariants(q.album)) {
    const r = await fetch('https://itunes.apple.com/search?entity=album&limit=15&country=pl&term=' + enc(firstArtist(q) + ' ' + t));
    if (!r.ok) throw new Error('iTunes nie odpowiada');
    ((await r.json()).results || []).forEach(a => out.set(a.collectionId, { key: 'it', id: String(a.collectionId), title: a.collectionName, artist: a.artistName,
      info: [String(a.releaseDate || '').slice(0, 4), a.trackCount + ' utw.', a.primaryGenreName].filter(Boolean).join(' · '), img: https(a.artworkUrl100),
      year: String(a.releaseDate || '').slice(0, 4), genre: a.primaryGenreName, score: rate({ ...q, album: t }, a.artistName, a.collectionName) }));
  }
  return [...out.values()].filter(h => h.score > 1.2).sort((a, b) => b.score - a.score).slice(0, 8);
}
/* Discogs: największa baza winyli. Wymaga darmowego osobistego klucza (token) wpisanego w „Więcej”. */
async function discogs(path) {
  const key = await kvGet('dgKey');
  const r = await fetch('https://api.discogs.com/' + path, { headers: { Authorization: 'Discogs token=' + key } });
  if (!r.ok) throw new Error(r.status === 401 ? 'Discogs nie przyjął klucza' : 'Discogs nie odpowiada (' + r.status + ')');
  return r.json();
}
async function srcDg(q, table) {
  const out = new Map(), fmt = table === 'Moje CD' ? 'CD' : 'Vinyl';
  const run = async p => ((await discogs('database/search?type=release&per_page=20&' + new URLSearchParams(p))).results || []).forEach(x => {
    const [artist, ...rest] = String(x.title).split(' - '), title = rest.join(' - ');
    out.set(x.id, { key: 'dg', id: String(x.id), title, artist, info: [x.year, x.country, (x.label || [])[0], x.catno, (x.format || []).join(', ')].filter(Boolean).join(' · '),
      img: https(x.thumb), score: rate(q, artist, title) + (q.katalog && norm(x.catno) === norm(q.katalog) ? 2 : 0) + (p.barcode ? 3 : 0) });
  });
  if (q.kod) await run({ barcode: q.kod });
  if (q.katalog) await run({ catno: q.katalog });
  for (const t of titleVariants(q.album)) { if (out.size >= 10) break; await run({ q: firstArtist(q) + ' ' + t, format: fmt }); }
  return [...out.values()].sort((a, b) => b.score - a.score).slice(0, 12);
}

/* ---------- Biblioteki narodowe i Internet Archive ---------- */
const squash = s => String(s || '').replace(/[^0-9a-z]/gi, '').toUpperCase();
/* „SX1796” → „SX 1796” (tak zapisuje Biblioteka Narodowa) */
const spaceCat = s => String(s).replace(/([a-z])(\d)/gi, '$1 $2').trim();
const clean = s => String(s || '').replace(/[\u0098\u009c]/g, '').replace(/\s*[\/:;,=]+\s*$/, '').trim();

/* Biblioteka Narodowa (polskie płyty). Jej serwer nie wpuszcza stron www, więc pytamy przez Twój skrypt Google. */
const marcAll = (b, tag, code) => ((b.marc && b.marc.fields) || []).filter(f => f[tag]).flatMap(f => (f[tag].subfields || []).filter(s => s[code]).map(s => s[code]));
/* „Utwór / Kompozytor. Drugi ; Trzeci / Kompozytor.” → same tytuły (inicjały „J. Kern” nie dzielą wiersza) */
const bnTracks = txt => String(txt || '').split(/(?<=[^\s.]{2})\.\s+|\s+;\s+|\s+--\s+/).map(x => x.split(' / ')[0].replace(/\.$/, '').trim()).filter(Boolean);
async function bnAsk(params) {
  if (!S.cfg.url || !S.cfg.token) throw new Error('Bibliotekę Narodową włączy połączenie z arkuszem („Więcej”).');
  try { return (await api('GET', { action: 'bn', ...params })).bibs || []; }
  catch (e) { throw new Error(/Nieznana akcja/.test(e.message) ? 'Biblioteka Narodowa zadziała po jednorazowej zgodzie w Google.' : 'Biblioteka Narodowa nie odpowiada: ' + e.message); }
}
async function srcBn(q, table) {
  const out = new Map(), author = firstArtist(q);
  const run = async p => (await bnAsk(p)).filter(b => /nagrani/i.test(b.kind || '')).forEach(b => out.set(b.id, b));
  if (q.katalog) await run({ isbnIssn: spaceCat(q.katalog) });
  if (q.album) await run({ title: q.album, author });
  if (!out.size && author) await run({ author });
  return [...out.values()].map(b => {
    const title = clean(marcAll(b, '245', 'a')[0] || b.title), by = clean(marcAll(b, '245', 'c')[0]) || q.wykonawca;
    const catno = clean(marcAll(b, '028', 'a')[0]), label = clean(marcAll(b, '028', 'b')[0]), year = (String(b.publicationYear || '').match(/^\d{4}$/) || [''])[0];
    const form = clean(marcAll(b, '338', 'a')[0]), list = bnTracks(marcAll(b, '505', 'a')[0]), people = marcAll(b, '511', 'a')[0] || '';
    const same = q.katalog && squash(catno) === squash(q.katalog), right = table === 'Moje CD' ? /kompakt|optycz|CD/i.test(form + marcAll(b, '300', 'a')[0]) : /p[łl]yta audio/i.test(form);
    return { key: 'bn', id: String(b.id), title, artist: by, info: [b.publicationYear, label, catno, form, list.length ? list.length + ' utw.' : ''].filter(Boolean).join(' · '),
      year, label, catno, list, people, genre: b.subject || b.genre || '', score: rate(q, author + ' ' + by + ' ' + (b.author || ''), title) + (same ? 2 : 0) + (right ? .3 : 0) };
  }).filter(h => h.score > 1.2).sort((a, b) => b.score - a.score).slice(0, 8);
}

/* Niemiecka Biblioteka Narodowa (DNB) – m.in. płyty AMIGA z NRD. */
async function dnbAsk(query) {
  const r = await fetch('https://services.dnb.de/sru/dnb?version=1.1&operation=searchRetrieve&recordSchema=MARC21-xml&maximumRecords=50&query=' + enc(query));
  if (!r.ok) throw new Error('DNB nie odpowiada');
  return [...new DOMParser().parseFromString(await r.text(), 'text/xml').getElementsByTagNameNS('http://www.loc.gov/MARC21/slim', 'record')];
}
const xAll = (rec, tag, code) => [...rec.children].filter(d => d.getAttribute('tag') === tag).flatMap(d => [...d.children].filter(s => s.getAttribute('code') === code).map(s => s.textContent));
async function srcDnb(q) {
  const out = new Map(), word = s => norm(s).split(' ').filter(x => x.length > 2);
  const artist = word(firstArtist(q)), title = word(q.album).slice(0, 5);
  const run = async (words, cut) => (await dnbAsk(words.map(w => cut && w.length > 4 ? 'woe=' + w.slice(0, 5) + '*' : 'woe="' + w + '"').join(' and ') + ' and mat=music')).forEach(x => out.set((x.querySelector('[tag="001"]') || {}).textContent, x));
  if (q.katalog) await run([q.katalog.replace(/\s/g, '')]);
  if (artist.length + title.length) {
    if (!out.size) await run([...artist, ...title]);
    /* literówka lub inna pisownia: początki słów (Portr* = Portrait, Porträt), potem pomijamy po jednym słowie tytułu */
    if (!out.size) await run([...artist, ...title], true);
    for (let i = 0; !out.size && title.length > 1 && i < title.length; i++) await run([...artist, ...title.filter((_, j) => j !== i)], true);
  }
  return [...out.entries()].map(([id, x]) => {
    const t = clean(xAll(x, '245', 'a')[0]), sub = clean(xAll(x, '245', 'b')[0]);
    const by = clean(xAll(x, '100', 'a')[0] || xAll(x, '700', 'a')[0]).split(', ').reverse().join(' ');
    const full = sub ? t + ' – ' + sub : t, catno = clean(xAll(x, '028', 'a')[0]), label = clean(xAll(x, '264', 'b')[0] || xAll(x, '260', 'b')[0]);
    const year = ((xAll(x, '264', 'c')[0] || xAll(x, '260', 'c')[0] || '').match(/\d{4}/) || [''])[0];
    const list = xAll(x, '505', 't').map(clean).filter(Boolean);
    return { key: 'dnb', id, title: full, artist: by, info: [year, label, catno, list.length ? list.length + ' utw.' : ''].filter(Boolean).join(' · '), year, label, catno, list,
      score: rate(q, by + ' ' + full, full) + (q.katalog && squash(catno).endsWith(squash(q.katalog)) ? 2 : 0) };
  }).filter(h => h.score > 1.2).sort((a, b) => b.score - a.score).slice(0, 8);
}

/* Internet Archive: zdigitalizowane nagrania, przydaje się głównie dla okładek. */
async function srcIa(q) {
  const words = s => norm(s).split(' ').filter(x => x.length > 2).join(' ');
  const t = words(q.album), a = words(firstArtist(q)); if (!t) return [];
  const r = await fetch('https://archive.org/advancedsearch.php?output=json&rows=25&fl[]=identifier&fl[]=title&fl[]=creator&fl[]=year&q=' + enc(`title:(${t}) AND mediatype:audio` + (a ? ` AND (creator:(${a}) OR title:(${a}))` : '')));
  if (!r.ok) throw new Error('Internet Archive nie odpowiada');
  return (((await r.json()).response || {}).docs || []).map(d => {
    const by = [].concat(d.creator || '').join(', '), title = String([].concat(d.title)[0]);
    return { key: 'ia', id: d.identifier, title, artist: by, info: String(d.year || ''), img: 'https://archive.org/services/img/' + enc(d.identifier), score: rate(q, by + ' ' + title, title) };
  }).filter(h => h.score > 1.2).sort((a, b) => b.score - a.score).slice(0, 6);
}

/* Strony, których aplikacja nie może czytać sama: otwieramy w przeglądarce. */
function webLinks(q) {
  const s = [q.wykonawca, q.album].filter(Boolean).join(' '), g = site => 'https://www.google.com/search?q=' + enc('site:' + site + ' ' + s);
  return [['https://www.discogs.com/search/?type=release&q=' + enc(s), 'Discogs'], [g('jazzmusicarchives.com'), 'Jazz Music Archives'], [g('rateyourmusic.com'), 'Rate Your Music'],
    [g('allmusic.com'), 'AllMusic'], [g('45cat.com'), '45cat (single)'], [g('polona.pl'), 'Polona'],
    ['https://www.google.com/search?q=' + enc(s + ' ' + (q.katalog || '') + ' vinyl'), 'Google'], ['https://www.google.com/search?tbm=isch&q=' + enc(s + ' vinyl cover'), 'Google: okładki']]
    .map(([u, n]) => ext(u, n)).join('');
}

/* ---------- Fragmenty do odsłuchu dla brakujących utworów ---------- */
/* Ten sam tytuł mimo literówek i pisowni („founda” = „found a”), ten sam wykonawca. */
function sameSong(artist, title, gotArtist, gotTitle) {
  const a = norm(title).replace(/ /g, ''), b = norm(gotTitle).replace(/ /g, '');
  const titleOk = !!a && (a === b || (a.length > 5 && lev(a, b) <= (a.length > 11 ? 2 : 1)) || (similar(title, gotTitle) >= .75 && similar(gotTitle, title) >= .5));
  return titleOk && similar(artist, gotArtist) >= .5;
}
/* „Z innego wydania” = fragment nie pochodzi z albumu o tym tytule, więc może to być inne wykonanie. */
const otherAlbum = (r, album) => similar(r.album, album) < .6 || similar(album, r.album) < .4 ? String(album || 'inny album') : '';
let itunesAt = 0;
async function itPreview(r, title) {
  const wait = itunesAt + 3100 - Date.now(); itunesAt = Date.now() + Math.max(wait, 0); /* iTunes pozwala na ok. 20 pytań na minutę */
  if (wait > 0) await sleep(wait);
  const artist = firstArtist(r), res = await fetch('https://itunes.apple.com/search?entity=song&limit=25&country=pl&term=' + enc(artist + ' ' + title));
  if (!res.ok) throw new Error('iTunes nie odpowiada');
  const ok = ((await res.json()).results || []).filter(x => https(x.previewUrl) && sameSong(artist, title, x.artistName, x.trackName));
  const x = ok.find(y => !otherAlbum(r, y.collectionName)) || ok[0];
  return x ? { pv: x.previewUrl, alt: otherAlbum(r, x.collectionName) } : null;
}
async function dzPreview(r, title) {
  const artist = firstArtist(r), j = await dz('search/track?limit=25&q=' + enc(artist + ' ' + title));
  const ok = (j.data || []).filter(x => x.preview && sameSong(artist, title, x.artist && x.artist.name, x.title));
  const x = ok.find(y => !otherAlbum(r, y.album && y.album.title)) || ok[0];
  return x ? { dz: x.id, alt: otherAlbum(r, x.album && x.album.title) } : null;
}
/* Po otwarciu karty: najpierw Deezer dla wszystkich braków, potem iTunes. „seek” = już sprawdzone. */
const filling = new Set();
async function fillPreviews(table, id, go = () => openCard && openCard.id === id) {
  const row = () => rowAt(table, id);
  /* Karta może się w trakcie zmienić (dociągane szczegóły), więc za każdym razem bierzemy aktualną. */
  const card = () => { const r = row(); return r && cardOf(r); };
  const todo = () => ((card() || {}).tracks || []).filter(t => !t.dz && !t.pv && !t.seek).slice(0, 60);
  const put = (title, data) => ((card() || {}).tracks || []).filter(t => norm(t.t) === norm(title)).forEach(t => Object.assign(t, data));
  if (!row() || !navigator.onLine || filling.has(id) || !todo().length) return;
  filling.add(id);
  let problem = '';
  const show = async () => { await saveCards(); if (openCard && openCard.id === id && !playing) await renderCard(); };
  try {
    await show();
    const asked = new Set(); let fails = 0;
    for (;;) {
      const t = todo().find(x => !asked.has(norm(x.t)));
      if (!t || fails >= 2) break;
      asked.add(norm(t.t));
      try { const p = await dzPreview(row(), t.t); if (p) { put(t.t, p); await show(); } }
      catch (e) { if (++fails >= 2 && card()) card().dzErr = true; }
    }
    if (fails >= 2) problem = 'Deezer nie odpowiada';
    while (todo().length && go()) { /* po zamknięciu karty nie pytamy dalej */
      const t = todo()[0];
      put(t.t, { ...await itPreview(row(), t.t), seek: 1 }); await show();
    }
  } catch (e) { problem = 'iTunes nie odpowiada'; /* brak sieci lub limit: spróbujemy przy następnym otwarciu */ }
  filling.delete(id);
  await show();
  return problem;
}

/* ---------- „Więcej” → Sprawdź odsłuchy: cała kolekcja po kolei ---------- */
let checking = false;
function checkRow(r, problem) {
  const c = cardOf(r), tracks = (c && c.tracks) || [], missing = tracks.filter(t => !t.dz && !t.pv);
  const head = `${esc(r.id)} · ${esc(r.wykonawca)} – ${esc(r.album)}: <b>${tracks.length ? (tracks.length - missing.length) + ' z ' + tracks.length + ' ▶' : 'brak listy utworów'}</b>`;
  let why = '';
  if (!tracks.length && c && c.notes.length) why = 'Nie udało się pobrać listy (' + c.notes.join(', ') + '). Uruchom sprawdzanie jeszcze raz za kilka minut.';
  else if (!tracks.length) why = 'Nie mam listy utworów. Otwórz płytę i użyj „Szukaj dalej” albo spisz utwory ze zdjęcia.';
  else if (missing.length) why = problem || missing.some(t => !t.seek) ? 'Nie sprawdzone do końca' + (problem ? ' (' + problem + ')' : '') + '. Uruchom sprawdzanie jeszcze raz za kilka minut.'
    : 'Deezer i iTunes nie mają fragmentu tego wykonawcy pod tym tytułem. Zostają przyciski YT i TIDAL.';
  return `<details><summary>${head}</summary>${why ? `<p class="muted">${esc(why)}</p>` : '<p class="muted">Wszystkie utwory mają fragment.</p>'}${missing.length ? '<ul>' + missing.map(t => `<li>${esc([t.pos, t.t].filter(Boolean).join(' '))}</li>`).join('') + '</ul>' : ''}</details>`;
}
async function checkPreviews() {
  const btn = $('chk-go'), msg = $('chk-msg'), out = $('chk-out');
  if (checking) { checking = false; msg.textContent = 'Przerywam po tej płycie…'; return; }
  if (!navigator.onLine) { msg.textContent = 'Potrzebny internet.'; return; }
  checking = true; btn.textContent = 'Przerwij'; out.innerHTML = '';
  const list = allKol(); let done = 0, all = 0, have = 0;
  for (const r of list) {
    if (!checking) break;
    msg.textContent = `Sprawdzam ${done + 1} z ${list.length}: ${r.wykonawca} – ${r.album}… Zostaw aplikację otwartą.`;
    let problem = '';
    try {
      const c = cardOf(r);
      if (!c || stale(c) || c.none) await loadCard(r, r._t);
      ((cardOf(r) || {}).tracks || []).forEach(t => { delete t.seek; });
      problem = await fillPreviews(r._t, r.id, () => checking);
      if (/iTunes/.test(problem || '') && checking) { /* limit zapytań: czekamy minutę i próbujemy raz jeszcze */
        msg.textContent = 'iTunes ogranicza liczbę pytań. Czekam minutę…'; await sleep(61000);
        problem = await fillPreviews(r._t, r.id, () => checking);
      }
    } catch (e) { problem = e.message; }
    const tracks = (cardOf(r) || {}).tracks || [];
    all += tracks.length; have += tracks.filter(t => t.dz || t.pv).length; done++;
    out.insertAdjacentHTML('beforeend', checkRow(r, problem));
  }
  await saveCards(); renderAll();
  msg.textContent = `${checking ? 'Gotowe' : 'Przerwano'}. Sprawdzone płyty: ${done} z ${list.length}. Fragmenty ma ${have} z ${all} utworów.`;
  checking = false; btn.textContent = 'Sprawdź odsłuchy';
}

/* ---------- Okno „Szukaj w innych źródłach” ---------- */
let hits = new Map();
const hitBtn = h => { hits.set(h.key + h.id, h); return `<button type="button" class="ed" data-hit="${esc(h.key + h.id)}">${h.img ? `<img src="${esc(h.img)}" alt="">` : ''}<span><b>${esc(h.title)}</b><br>${esc(h.artist)} · ${esc(h.info)}</span></button>`; };
async function changeEdition(over) {
  const o = openCard, row = rowOf(o); if (!row) return;
  const mbd = (cardOf(row) || {}).mb || {};
  const q = over || { wykonawca: row.wykonawca || '', album: row.album || '', katalog: row['numer katalogowy'] || '', kod: '' };
  const hasKey = !!(await kvGet('dgKey'));
  const sources = [['mb', 'MusicBrainz (wydania: strony, wytwórnia, numer)', () => srcMb(q, o.table)], ...(hasKey ? [['dg', 'Discogs (baza winyli i CD)', () => srcDg(q, o.table)]] : []),
    ['it', 'Apple Music / iTunes (okładka i utwory)', () => srcIt(q)], ['dz', 'Deezer (okładka i fragmenty)', () => srcDz(q)],
    ['bn', 'Biblioteka Narodowa (polskie płyty, utwory, muzycy)', () => srcBn(q, o.table)], ['dnb', 'Niemiecka Biblioteka Narodowa (m.in. AMIGA)', () => srcDnb(q)], ['ia', 'Internet Archive (okładki starszych nagrań)', () => srcIa(q)]];
  hits = new Map(); o.search = true;
  $('card-body').innerHTML = `<h2>Szukaj w internecie</h2><div class="grid">
      <label>Wykonawca<input id="ch-a" value="${esc(q.wykonawca)}"></label><label>Tytuł albumu<input id="ch-q" value="${esc(q.album)}"></label>
      <label>Numer katalogowy<input id="ch-c" value="${esc(q.katalog)}"></label><label>Kod kreskowy<input id="ch-b" inputmode="numeric" value="${esc(q.kod)}"></label></div>
    <video id="ch-video" playsinline muted hidden></video><p id="ch-msg" class="muted" role="status"></p>
    <div class="acts"><button type="button" data-find="1">Szukaj</button><button type="button" id="ch-scan" data-scan="1">Skanuj kod kreskowy</button><button type="button" data-own="1">Wpisz utwory sam</button><button type="button" data-back="1">Wróć</button></div>
    ${hasKey ? '' : '<p class="muted">Discogs (najwięcej winyli) włączysz w „Więcej” → „Dodatkowe źródło: Discogs”.</p>'}
    <h3>Otwórz w przeglądarce</h3><div class="acts">${webLinks(q)}</div>
    <p class="muted">Z tych stron aplikacja nie czyta sama. Okładkę możesz dodać zdjęciem („Z aparatu” / „Z galerii”) albo adresem obrazka w „Edytuj” → „Własna okładka”.</p>
    ${sources.map(([k, n]) => `<h3>${n}</h3><div id="src-${k}"><p class="muted">Szukam…</p></div>`).join('')}`;
  const box = $('ch-q');
  sources.forEach(async ([k, , run]) => {
    let html;
    try { html = (await run()).map(hitBtn).join('') || '<p class="muted">Brak wyników.</p>'; }
    catch (e) { html = `<p class="warn">${esc(e.message)}</p>`; }
    if (openCard === o && box.isConnected) $('src-' + k).innerHTML = html;
  });
}
const readQuery = () => ({ wykonawca: $('ch-a').value.trim(), album: $('ch-q').value.trim(), katalog: $('ch-c').value.trim(), kod: $('ch-b').value.replace(/\D/g, '') });
const fmtTracks = list => list.map(t => [t.pos, t.title, t.dur].filter(Boolean).join(' ')).join('\n');
/* ---------- Dane nośnika: liczba płyt, obroty, mono/stereo ---------- */
/* Bierzemy tylko to, co źródło podaje wprost. „LP” bez podanych obrotów to płyta długogrająca, czyli 33. */
function mediaFromDiscogs(d) {
  const f = (d.formats || []).filter(x => /vinyl|shellac|lathe|^cdr?$|sacd/i.test(x.name || ''));
  const words = f.flatMap(x => [...(x.descriptions || []), x.text || '']).join(' | ');
  const rpm = ['33', '45', '78'].filter(v => new RegExp('(^|\\D)' + v + '( ⅓)? ?RPM', 'i').test(words));
  const mono = /\bmono\b/i.test(words), stereo = /\bstereo\b/i.test(words);
  return { 'liczba płyt': String(f.reduce((n, x) => n + (parseInt(x.qty, 10) || 0), 0) || ''),
    'obroty (33/45/78)': rpm.length === 1 ? rpm[0] : !rpm.length && /(^|\| )LP( \||$)/.test(words) ? '33' : '',
    'mono/stereo': mono !== stereo ? (mono ? 'mono' : 'stereo') : '' };
}
/* Adres okładki z Discogs zawiera zakodowany numer wydania (R-123…). */
function dgRelease(url) {
  const m = String(url || '').match(/^https:\/\/i\.discogs\.com\/.*?\/w:\d+\/(.+)\.\w+$/); if (!m) return '';
  try { return (atob(m[1].replace(/\//g, '').replace(/-/g, '+').replace(/_/g, '/')).match(/R-(\d+)/) || [])[1] || ''; } catch (e) { return ''; }
}
const mediaKeys = table => ['liczba płyt', ...(table === 'Moje winyle' ? ['obroty (33/45/78)'] : []), 'mono/stereo'];
const squashCat = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
/* Dopisuje do aktualnego wiersza same puste pola. */
function putMedia(table, id, got) {
  const r = live(table).find(x => x.id === id); if (!r) return 0;
  const add = mediaKeys(table).filter(k => !r[k] && got[k]);
  if (add.length) saveRow(table, { ...r, ...Object.fromEntries(add.map(k => [k, got[k]])) });
  return add.length;
}
let mediaBusy = false;
async function fillMedia(manual) {
  if (mediaBusy) return; mediaBusy = true;
  let added = 0, err = '';
  try {
    const key = await kvGet('dgKey'), done = (await kvGet('mediaDone')) || {};
    for (const K of KOL) for (const row of live(K.table)) {
      /* Bez nowych kolumn w arkuszu (starszy skrypt) wpisy by przepadły. */
      if (row['mono/stereo'] === undefined || mediaKeys(K.table).every(k => row[k])) continue;
      const rid = dgRelease(row.okladka_url), src = rid && key ? 'dg' + rid : row.mb_id ? 'mb' + row.mb_id : '';
      if (!src || (!manual && done[row.id] === src)) continue;
      try {
        if (rid && key) {
          const d = await discogs('releases/' + rid), cat = squashCat(row['numer katalogowy']);
          /* Inny numer katalogowy niż Twój = okładka z innego wydania, więc nie przepisujemy z niego danych. */
          if (!cat || (d.labels || []).some(l => squashCat(l.catno) === cat)) added += putMedia(K.table, row.id, mediaFromDiscogs(d));
          await new Promise(z => setTimeout(z, 1200));
        } else {
          const d = await mbDetail(row.mb_id);
          added += putMedia(K.table, row.id, { 'liczba płyt': String((d && d.mb && d.mb.discs) || '') });
        }
        done[row.id] = src; await kvSet('mediaDone', done);
      } catch (e) { err = e.message; }
    }
  } finally {
    mediaBusy = false;
    if (manual) $('md-msg').textContent = 'Uzupełnione pola: ' + added + (err ? '. Błąd: ' + err : '.');
    else if (added) toast('Uzupełniono dane nośnika: ' + added);
    if (view() === 'ustawienia') renderMedia();
  }
}
function renderMedia() {
  const names = { 'liczba płyt': 'liczba płyt', 'obroty (33/45/78)': 'obroty', 'mono/stereo': 'mono/stereo' };
  const L = KOL.flatMap(k => live(k.table).map(r => ({ r, miss: mediaKeys(k.table).filter(x => !r[x]) }))).filter(x => x.miss.length);
  $('md-out').innerHTML = L.length ? '<p class="muted">Do uzupełnienia ręcznie (etykieta płyty, „Edytuj”):</p><table class="kv">' + L.map(x => `<tr><td>${esc(x.r.id)}</td><td>${esc(x.r.wykonawca + ' – ' + x.r.album)}: ${x.miss.map(m => names[m]).join(', ')}</td></tr>`).join('') + '</table>'
    : '<p class="muted">Wszystkie płyty mają komplet.</p>';
}

/* Zastosowanie wyniku: uzupełniamy tylko puste pola; listę utworów i okładkę bierzemy z wybranego wydania. */
async function applyHit(h) {
  const o = openCard, r = { ...rowOf(o) }, fill = (k, v) => { if (!r[k] && v) r[k] = String(v); };
  if (h.key === 'mb') { r.mb_id = h.id; r['lista utworów'] = ''; }
  if (h.key === 'dz') { r.deezer_id = h.id; r['lista utworów'] = ''; }
  if (h.key === 'it') {
    const j = await (await fetch('https://itunes.apple.com/lookup?entity=song&country=pl&limit=200&id=' + enc(h.id))).json();
    const songs = (j.results || []).filter(x => x.wrapperType === 'track');
    r['lista utworów'] = fmtTracks(songs.map(s => ({ pos: (s.discCount > 1 ? s.discNumber + '-' : '') + s.trackNumber + '.', title: s.trackName, dur: s.trackTimeMillis ? mmss(Math.round(s.trackTimeMillis / 1000)) : '' })));
    if (h.img) r.okladka_url = h.img.replace('100x100bb', '600x600bb');
    fill('rok wydania egzemplarza', ''); fill('gatunek', h.genre);
  }
  if (h.key === 'dg') {
    const d = await discogs('releases/' + enc(h.id)), lab = (d.labels || [])[0] || {};
    Object.entries(mediaFromDiscogs(d)).forEach(([k, v]) => { if (mediaKeys(o.table).includes(k)) fill(k, v); });
    const list = (d.tracklist || []).filter(t => t.type_ !== 'heading').map(t => ({ pos: t.position, title: t.title, dur: t.duration }));
    if (list.length) r['lista utworów'] = fmtTracks(list);
    const img = (d.images || []).find(i => i.type === 'primary') || (d.images || [])[0];
    if (img && https(img.uri)) r.okladka_url = img.uri;
    fill('wytwórnia', lab.name); fill('numer katalogowy', lab.catno); fill('kraj wydania', d.country); fill('rok wydania egzemplarza', d.year || ''); fill('gatunek', (d.styles || [])[0] || (d.genres || [])[0]);
  }
  if (h.key === 'bn' || h.key === 'dnb') {
    if (h.list.length) r['lista utworów'] = fmtTracks(h.list.map((title, i) => ({ pos: (i + 1) + '.', title })));
    fill('wytwórnia', h.label); fill('numer katalogowy', h.catno); fill('rok wydania egzemplarza', h.year); fill('gatunek', h.genre);
    fill('kraj wydania', h.key === 'bn' ? 'Polska' : ''); fill('uwagi', h.people ? 'Muzycy: ' + h.people : '');
    if (!h.list.length) toast('Uzupełniono dane. To źródło nie ma listy utworów.');
  }
  if (h.key === 'ia') r.okladka_url = h.img;
  delete CARDS.map[r.id]; saveRow(o.table, r); showCard(o.table, r.id);
}

/* Skaner w oknie „Szukaj w internecie”: odczytany kod trafia do pola i od razu szukamy. */
function cardScan() {
  scanInto($('ch-video'), $('ch-scan'), m => { $('ch-msg').textContent = m; }, async code => { $('ch-b').value = code; await changeEdition(readQuery()); });
}

/* ---------- Lista utworów wpisana, wklejona lub spisana ze zdjęcia ---------- */
/* Wiersz: „A1 Tytuł 3:20”, „1. Tytuł” albo sam tytuł; „Strona B” zaczyna nową stronę. */
function parseTracks(text) {
  const out = []; let side = '', disc = 1;
  String(text || '').split('\n').forEach(line => {
    let s = line.trim(); if (!s) return;
    let m = s.match(/^(?:strona|side)\s+([a-h])\b\s*:?$/i);
    if (m) { side = m[1].toUpperCase(); disc = Math.floor((side.charCodeAt(0) - 65) / 2) + 1; return; }
    m = s.match(/^(?:płyta|plyta|disc|cd|lp)\s*(\d+)\s*:?$/i);
    if (m) { disc = +m[1]; side = ''; return; }
    let d = 0, pos = '', sd = side, dc = disc;
    m = s.match(/[\s(\[–-]+(\d{1,2}):([0-5]\d)[)\]]?$/);
    if (m) { d = +m[1] * 60 + +m[2]; s = s.slice(0, m.index).trim(); }
    m = s.match(/^([A-H])\s?(\d{1,2})[.):\-]?\s+(.*)$/);
    if (m) { sd = m[1]; dc = Math.floor((sd.charCodeAt(0) - 65) / 2) + 1; pos = sd + m[2]; s = m[3]; }
    else {
      m = s.match(/^(?:(\d)-)?(\d{1,2})\s?[.)]\s*(.*)$/);
      if (m) { if (m[1]) dc = +m[1]; pos = m[2]; s = m[3]; }
    }
    if (s) out.push({ t: s, d, pos, disc: dc, side: sd, dz: null, bpm: null });
  });
  return out;
}
/* Uzupełnienie z internetu: czas i 30-sekundowy fragment z Deezera dla każdego utworu. */
async function enrichTracks(r, tracks) {
  const artist = firstArtist(r);
  for (const t of tracks.slice(0, 60)) {
    const j = await dz('search/track?limit=10&q=' + enc(artist + ' ' + t.t));
    const hit = (j.data || []).find(x => similar(t.t, x.title) === 1 && similar(x.title, t.t) >= .5 && similar(artist, x.artist && x.artist.name) >= .5);
    if (hit) { t.dz = hit.id; t.alt = otherAlbum(r, hit.album && hit.album.title); if (!t.d) t.d = hit.duration; }
  }
  return tracks;
}
const LIST_PROMPT = 'Na zdjęciu jest spis utworów płyty (tył okładki albo etykieta). Przepisz tylko to, co widać, niczego nie dodawaj. Każdy utwór w osobnym wierszu w formacie „A1 Tytuł 3:20” (stronę i czas tylko jeśli są na zdjęciu). Odpowiedz tylko JSON: {"lista":""}';
async function tracksFromPhoto(file, target, msg) {
  try {
    const key = await kvGet('aiKey');
    if (!key) { msg.textContent = 'Automatyczne czytanie zdjęcia wymaga klucza Gemini („Więcej”). Bez klucza: zrób zdjęcie spisu w Obiektywie Google, skopiuj tekst i wklej go tutaj.'; return; }
    msg.textContent = 'Czytam zdjęcie…';
    const j = await askAI(await shrink(file, 1600), key, LIST_PROMPT);
    if (!j.lista) { msg.textContent = 'Nie odczytałem listy. Zrób wyraźniejsze zdjęcie.'; return; }
    target.value = (target.value.trim() ? target.value.trim() + '\n' : '') + String(j.lista).trim();
    msg.textContent = 'Sprawdź odczytaną listę i kliknij „Zapisz”.';
  } catch (e) { msg.textContent = e.message; }
}
/* Dodatki w oknie edycji płyty. */
function enhanceEditSearch(table, row) {
  const area = $('e-lista utworów');
  const tools = document.createElement('div'); tools.className = 'wide';
  tools.innerHTML = '<p>Spisz utwory ze zdjęcia</p><div class="acts"><label class="btn">Z aparatu<input type="file" accept="image/*" capture="environment" hidden></label><label class="btn">Z galerii<input type="file" accept="image/*" hidden></label></div><p class="muted" role="status"></p>';
  area.closest('label').after(tools);
  tools.onchange = e => { if (e.target.files[0]) tracksFromPhoto(e.target.files[0], area, tools.querySelector('[role=status]')); e.target.value = ''; };
  const top = document.createElement('div'); top.className = 'wide';
  top.innerHTML = '<div class="acts"><button type="button">Zapisz i szukaj w internecie</button><button type="button">Zapisz i skanuj kod kreskowy</button></div>';
  $('dlg-body').prepend(top);
  top.querySelectorAll('button').forEach((b, i) => b.onclick = () => {
    $('dlg-form').requestSubmit();
    if (!$('dlg').open) showCard(table, row.id, true).then(() => changeEdition()).then(() => { if (i) cardScan(); });
  });
}
function initSearch() {
  $('chk-go').onclick = checkPreviews;
  $('card-body').addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.scan) cardScan();
    if (b.dataset.find) { stopScan(); changeEdition(readQuery()); }
    if (b.dataset.own) $('card-edit').click();
    if (b.dataset.hit) {
      b.disabled = true;
      try { await applyHit(hits.get(b.dataset.hit)); } catch (err) { b.disabled = false; toast(err.message); }
    }
  });
  $('s-dg-save').onclick = async () => { await kvSet('dgKey', $('s-dg').value.trim()); toast('Zapisano klucz w tym urządzeniu'); };
  kvGet('dgKey').then(k => $('s-dg').value = k || '');
  $('md-go').onclick = () => { $('md-msg').textContent = 'Sprawdzam…'; fillMedia(true); };
}

/* ---------- Zakładka „Szukaj”: winyle zespołu, albumu albo z listą utworów ---------- */
let disc = { run: 0, found: new Map(), mode: 'art', titles: [], offset: 0, total: 0 };
const discKind = g => (g.sec || []).includes('Compilation') ? 'Składanka' : (g.sec || []).includes('Live') ? 'Koncert' : g.type === 'Single' ? 'Singiel' : g.type || '';
const discArtist = a => (a || []).map(x => x.name + (x.joinphrase || '')).join('');
/* Ten sam album z obu baz łączymy po wykonawcy i tytule. */
function discAdd(x) {
  const key = norm(x.artist.replace(/\s*\(\d+\)/g, '')) + '|' + norm(x.title);
  let g = disc.found.get(key);
  if (!g) disc.found.set(key, g = { key, artist: x.artist.replace(/\s*\(\d+\)/g, ''), title: x.title, year: '', type: '', sec: [], mb_id: '', rg: '', img: '', big: '', tracks: new Set(), src: new Set() });
  g.src.add(x.src);
  if (x.year && (!g.year || x.year < g.year)) g.year = x.year;
  ['type', 'mb_id', 'rg', 'img', 'big', 'dg'].forEach(k => { if (!g[k] && x[k]) g[k] = x[k]; });
  if (x.sec && x.sec.length) g.sec = x.sec;
  if (x.track !== undefined) g.tracks.add(x.track);
}
const mbVinyl = rel => (rel.media || []).some(m => /vinyl/i.test(m.format || '')) && rel.status !== 'Bootleg';
function discFromMb(rel, credit, track) {
  const rg = rel['release-group'] || {};
  discAdd({ src: 'MusicBrainz', artist: discArtist(rel['artist-credit'] || credit), title: rg.title || rel.title, year: String(rel.date || '').slice(0, 4), type: rg['primary-type'], sec: rg['secondary-types'], mb_id: rel.id, rg: rg.id, track });
}
const discWanted = (mode, q, artist, title) => mode === 'art' ? artistOk({ wykonawca: q }, artist) : (' ' + norm(title) + ' ').includes(' ' + norm(q) + ' ');
/* Samo „format:vinyl” gubi wydania opisane jako 12", 7" lub 10" Vinyl. */
const MB_VINYL = ' AND format:(vinyl OR "12\\" vinyl" OR "7\\" vinyl" OR "10\\" vinyl")';
/* Trzy strony po 100 wydań na raz; dalsze na żądanie. */
async function discMbList(run, q) {
  const field = disc.mode === 'art' ? 'artist' : 'release';
  for (let i = 0; i < 3; i++) {
    const j = await mb('release/?limit=100&offset=' + disc.offset + '&query=' + enc(field + ':' + mbQuote(q) + MB_VINYL));
    if (run !== disc.run) return;
    (j.releases || []).forEach(rel => { if (mbVinyl(rel) && discWanted(disc.mode, q, discArtist(rel['artist-credit']), rel.title)) discFromMb(rel); });
    disc.total = j.count || 0; disc.offset += 100;
    discRender('Szukam…');
    if (disc.offset >= disc.total) return;
  }
}
async function discMbSongs(run, who) {
  for (let n = 0; n < disc.titles.length; n++) {
    const title = disc.titles[n];
    const j = await mb('recording/?limit=100&query=' + enc('recording:' + mbQuote(title) + (who ? ' AND artist:' + mbQuote(who) : '') + MB_VINYL));
    if (run !== disc.run) return;
    (j.recordings || []).forEach(rec => {
      if (norm(rec.title) !== norm(title) || (who && !artistOk({ wykonawca: who }, discArtist(rec['artist-credit'])))) return;
      (rec.releases || []).forEach(rel => { if (mbVinyl(rel)) discFromMb(rel, rec['artist-credit'], n); });
    });
    discRender(`Sprawdzone utwory: ${n + 1} z ${disc.titles.length}…`);
  }
}
/* Discogs (z Twoim kluczem) zna znacznie więcej winyli i daje miniatury okładek. */
async function discDg(run, q, who) {
  if (!(await kvGet('dgKey'))) return;
  const jobs = disc.mode === 'tr' ? disc.titles.map((t, n) => [{ track: t, ...(who ? { artist: who } : {}) }, n]) : [[disc.mode === 'art' ? { artist: q } : { release_title: q }]];
  for (const [p, n] of jobs) {
    const j = await discogs('database/search?type=release&format=Vinyl&per_page=100&' + new URLSearchParams(p));
    if (run !== disc.run) return;
    (j.results || []).forEach(x => {
      const cut = String(x.title).indexOf(' - '); if (cut < 0) return;
      const artist = x.title.slice(0, cut).replace(/\*/g, ''), title = x.title.slice(cut + 3);
      if (disc.mode !== 'tr' && !discWanted(disc.mode, q, artist.replace(/\s*\(\d+\)/g, ''), title)) return;
      const f = x.format || [];
      discAdd({ src: 'Discogs', artist, title, year: String(x.year || ''), type: f.includes('Album') || f.includes('LP') ? 'Album' : f.includes('Single') || f.includes('7"') ? 'Single' : '',
        sec: f.includes('Compilation') ? ['Compilation'] : [], img: https(x.thumb), big: https(x.cover_image), dg: x.id, track: n });
    });
    discRender('Szukam w Discogs…');
    await sleep(1100);
  }
}
function discRender(progress) {
  const songs = disc.mode === 'tr', main = g => g.type === 'Album' && !g.sec.length ? 0 : 1;
  const L = [...disc.found.values()].sort((a, b) => (songs ? b.tracks.size - a.tracks.size : 0) || main(a) - main(b) || txt(a.year || '9999', b.year || '9999') || txt(a.title, b.title));
  const shown = L.slice(0, 200), A = allKol(), W = live('Albumy');
  $('sz-msg').textContent = (progress ? progress + ' ' : '') + (L.length ? `Znalezione płyty: ${L.length}${L.length > shown.length ? ' (pokazuję 200)' : ''}.` : progress ? '' : 'Nic nie znalazłem. Sprawdź pisownię.');
  $('sz-list').innerHTML = shown.map(g => {
    const mine = A.find(r => norm(r.album) === norm(g.title) && artistOk(r, g.artist)), wish = !mine && W.find(r => norm(r.album) === norm(g.title) && artistOk(r, g.artist));
    const img = g.img || (g.rg ? 'https://coverartarchive.org/release-group/' + g.rg + '/front-250' : '');
    const have = songs ? disc.titles.filter((t, n) => g.tracks.has(n)) : [];
    return `<li class="it" data-key="${esc(g.key)}"><div class="wtop">${img ? `<img class="mini big" src="${esc(img)}" alt="" loading="lazy">` : '<div class="mini big nocov">♪</div>'}<div><div class="t">${esc(g.title)}</div><div class="m">${esc(g.artist)}${g.year ? ' · ' + esc(g.year) : ''}</div>
      <div class="tags">${discKind(g) ? `<span class="tag">${esc(discKind(g))}</span>` : ''}${mine ? `<span class="tag b">masz: ${esc(mine.id)}</span>` : ''}${wish ? '<span class="tag b">na liście do kupienia</span>' : ''}</div></div></div>
      ${songs ? `<div class="m"><b>${have.length} z ${disc.titles.length}:</b> ${esc(have.join(', '))}</div>` : ''}
      <div class="acts"><button type="button" class="pri" data-disc="open">${mine ? 'Otwórz moją płytę' : 'Utwory i odsłuch'}</button>${mine || wish ? '' : '<button type="button" data-disc="wish">+ Do kupienia</button>'}${ext('https://www.discogs.com/search/?type=release&format=Vinyl&q=' + enc(g.artist + ' ' + g.title), 'Discogs')}${ext('https://allegro.pl/kategoria/plyty-winylowe-261040?string=' + enc(g.artist + ' ' + g.title), 'Allegro')}</div></li>`;
  }).join('');
  $('sz-more').hidden = songs || !!progress || disc.offset >= disc.total;
}
async function discSearch(more) {
  const mode = $('sz-mode').value, q = $('sz-q').value.trim(), who = $('sz-who').value.trim();
  const titles = $('sz-titles').value.split('\n').map(t => t.trim()).filter(Boolean).slice(0, 10);
  if (mode === 'tr' ? !titles.length : !q) { toast(mode === 'tr' ? 'Wpisz choć jeden tytuł' : 'Wpisz nazwę'); return; }
  if (!navigator.onLine) { toast('Potrzebny internet'); return; }
  const run = ++disc.run;
  if (!more) { disc = { run, found: new Map(), mode, titles, offset: 0, total: 0 }; $('sz-list').innerHTML = ''; }
  $('sz-msg').textContent = 'Szukam…'; $('sz-more').hidden = true;
  const errors = [], step = f => f().catch(e => errors.push(e.message));
  if (!more) await step(() => discDg(run, q, who));
  await step(() => mode === 'tr' ? discMbSongs(run, who) : discMbList(run, q));
  if (run !== disc.run) return;
  discRender('');
  if (errors.length && !disc.found.size) $('sz-msg').textContent = '';
  if (errors.length) $('sz-msg').textContent += ' Nie wszystko się udało: ' + [...new Set(errors)].join(', ') + '. Spróbuj za chwilę.';
}
const sameDisc = g => r => norm(r.album) === norm(g.title) && artistOk(r, g.artist);
/* Wiersz płyty z wyniku. Discogs zna listę utworów swojego wydania, więc bierzemy ją od razu. */
async function foundRow(g) {
  const id = 'pv_' + slug(g.key);
  if (PV[id]) return PV[id];
  const row = { id, wykonawca: g.artist, album: g.title, mb_id: g.mb_id, okladka_url: g.big, 'lista utworów': '', _deleted: '' };
  if (g.dg) try {
    const d = await discogs('releases/' + g.dg);
    row['lista utworów'] = fmtTracks((d.tracklist || []).filter(t => t.type_ !== 'heading').map(t => ({ pos: t.position, title: t.title, dur: t.duration })));
  } catch (e) { toast(e.message); return row; /* nie zapamiętujemy: przy następnym otwarciu spróbujemy ponownie */ }
  return PV[id] = row;
}
async function openFound(g) {
  const mine = allKol().find(sameDisc(g)) || live('Albumy').find(sameDisc(g));
  if (mine) { showCard(mine._t || 'Albumy', mine.id); return; }
  const row = await foundRow(g);
  PV[row.id] = row;
  if ((CARDS.map[row.id] || {}).retry) delete CARDS.map[row.id]; /* poprzednio coś nie doszło */
  showCard('Albumy', row.id);
}
/* Dodaje do listy „Do kupienia”; pobrana już karta przechodzi razem z płytą. */
async function addWish(pvId, g) {
  const src = PV[pvId] || await foundRow(g);
  let w = live('Albumy').find(r => norm(r.album) === norm(src.album) && artistOk(r, src.wykonawca));
  if (!w) {
    w = { ...src, id: newId('a') };
    const c = CARDS.map[pvId];
    saveRow('Albumy', w);
    if (c && c.key === cardKey(src)) { CARDS.map[w.id] = c; await saveCards(); }
    toast('Dodano do listy „Do kupienia”');
  }
  discRender('');
  if (openCard && openCard.id === pvId) showCard('Albumy', w.id);
}
function initDiscover() {
  const form = () => { const tr = $('sz-mode').value === 'tr'; $('sz-q-box').hidden = tr; $('sz-tr-box').hidden = !tr; };
  $('sz-mode').onchange = form; form();
  $('sz-form').addEventListener('submit', e => { e.preventDefault(); discSearch(); });
  $('sz-more').onclick = () => discSearch(true);
  /* Brak okładki w bazie: zamiast pustej ramki nutka. */
  $('sz-list').addEventListener('error', e => { if (e.target.tagName === 'IMG') e.target.outerHTML = '<div class="mini big nocov">♪</div>'; }, true);
  /* Stuknięcie w okładkę, tytuł albo przycisk otwiera kartę z utworami. */
  $('sz-list').addEventListener('click', e => {
    const b = e.target.closest('[data-disc]'); if (!b && e.target.closest('a, button')) return;
    const li = e.target.closest('[data-key]'); if (!li) return;
    const g = disc.found.get(li.dataset.key);
    if (b && b.dataset.disc === 'wish') addWish('pv_' + slug(g.key), g);
    else openFound(g);
  });
}
