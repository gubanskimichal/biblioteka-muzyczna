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

/* ---------- Okno „Szukaj w innych źródłach” ---------- */
let hits = new Map();
const hitBtn = h => { hits.set(h.key + h.id, h); return `<button type="button" class="ed" data-hit="${esc(h.key + h.id)}">${h.img ? `<img src="${esc(h.img)}" alt="">` : ''}<span><b>${esc(h.title)}</b><br>${esc(h.artist)} · ${esc(h.info)}</span></button>`; };
async function changeEdition(over) {
  const o = openCard, row = rowOf(o); if (!row) return;
  const mbd = (cardOf(row) || {}).mb || {};
  const q = over || { wykonawca: row.wykonawca || '', album: row.album || '', katalog: row['numer katalogowy'] || '', kod: '' };
  const hasKey = !!(await kvGet('dgKey'));
  const web = enc([q.wykonawca, q.album, q.katalog].filter(Boolean).join(' '));
  const sources = [['mb', 'MusicBrainz (wydania: strony, wytwórnia, numer)', () => srcMb(q, o.table)], ...(hasKey ? [['dg', 'Discogs (baza winyli i CD)', () => srcDg(q, o.table)]] : []),
    ['it', 'Apple Music / iTunes (okładka i utwory)', () => srcIt(q)], ['dz', 'Deezer (okładka i fragmenty)', () => srcDz(q)]];
  hits = new Map(); o.search = true;
  $('card-body').innerHTML = `<h2>Szukaj w internecie</h2><div class="grid">
      <label>Wykonawca<input id="ch-a" value="${esc(q.wykonawca)}"></label><label>Tytuł albumu<input id="ch-q" value="${esc(q.album)}"></label>
      <label>Numer katalogowy<input id="ch-c" value="${esc(q.katalog)}"></label><label>Kod kreskowy<input id="ch-b" inputmode="numeric" value="${esc(q.kod)}"></label></div>
    <div class="acts"><button type="button" data-find="1">Szukaj</button>${ext('https://www.discogs.com/search/?type=release&q=' + web, 'Discogs w przeglądarce')}${ext('https://www.google.com/search?q=' + web + '+vinyl', 'Google')}<button type="button" data-own="1">Wpisz utwory sam</button><button type="button" data-back="1">Wróć</button></div>
    ${hasKey ? '' : '<p class="muted">Discogs (najwięcej winyli) włączysz w „Więcej” → „Dodatkowe źródło: Discogs”.</p>'}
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
    const list = (d.tracklist || []).filter(t => t.type_ !== 'heading').map(t => ({ pos: t.position, title: t.title, dur: t.duration }));
    if (list.length) r['lista utworów'] = fmtTracks(list);
    const img = (d.images || []).find(i => i.type === 'primary') || (d.images || [])[0];
    if (img && https(img.uri)) r.okladka_url = img.uri;
    fill('wytwórnia', lab.name); fill('numer katalogowy', lab.catno); fill('kraj wydania', d.country); fill('rok wydania egzemplarza', d.year || ''); fill('gatunek', (d.styles || [])[0] || (d.genres || [])[0]);
  }
  delete CARDS.map[r.id]; saveRow(o.table, r); showCard(o.table, r.id);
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
    if (hit) { t.dz = hit.id; if (!t.d) t.d = hit.duration; }
  }
  return tracks;
}
const LIST_PROMPT = 'Na zdjęciu jest spis utworów płyty (tył okładki albo etykieta). Przepisz tylko to, co widać, niczego nie dodawaj. Każdy utwór w osobnym wierszu w formacie „A1 Tytuł 3:20” (stronę i czas tylko jeśli są na zdjęciu). Odpowiedz tylko JSON: {"lista":""}';
async function tracksFromPhoto(file, target, msg) {
  try {
    const key = await kvGet('aiKey');
    if (!key) { msg.textContent = 'Automatyczne czytanie zdjęcia wymaga klucza Gemini („Więcej”). Bez klucza: otwórz zdjęcie w Obiektywie Google, skopiuj tekst i wklej go tutaj.'; return; }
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
  tools.innerHTML = '<div class="acts"><label class="btn">Spisz utwory ze zdjęcia<input type="file" accept="image/*" hidden></label></div><p class="muted" role="status"></p>';
  area.closest('label').after(tools);
  tools.querySelector('input').onchange = e => { if (e.target.files[0]) tracksFromPhoto(e.target.files[0], area, tools.querySelector('p')); e.target.value = ''; };
  const top = document.createElement('div'); top.className = 'wide';
  top.innerHTML = '<div class="acts"><button type="button">Zapisz i szukaj w internecie</button></div>';
  $('dlg-body').prepend(top);
  top.querySelector('button').onclick = () => {
    $('dlg-form').requestSubmit();
    if (!$('dlg').open) showCard(table, row.id).then(() => changeEdition());
  };
}
function initSearch() {
  $('card-body').addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.find) changeEdition(readQuery());
    if (b.dataset.own) $('card-edit').click();
    if (b.dataset.hit) {
      b.disabled = true;
      try { await applyHit(hits.get(b.dataset.hit)); } catch (err) { b.disabled = false; toast(err.message); }
    }
  });
  $('s-dg-save').onclick = async () => { await kvSet('dgKey', $('s-dg').value.trim()); toast('Zapisano klucz w tym urządzeniu'); };
  kvGet('dgKey').then(k => $('s-dg').value = k || '');
}
