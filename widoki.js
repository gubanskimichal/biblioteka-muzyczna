/* Widoki: płyty, utwory, ulubione, playlisty, dodawanie ze zdjęcia, eksport. */
function fillSelect(id, values, label) {
  const el = $(id), cur = el.value;
  el.innerHTML = `<option value="">${label}</option>` + values.map(v => `<option value="${esc(v)}">${esc(v)}</option>`).join('');
  if (values.map(String).includes(cur)) el.value = cur;
}
const decade = y => +y > 1000 ? Math.floor(y / 10) * 10 : '';
const view = () => (document.querySelector('nav button.on') || {}).dataset?.v;

/* ---------- Utwory: z kart płyt oraz zapisane w arkuszu ---------- */
/* Stały identyfikator utworu: płyta + tytuł (i kolejne wystąpienie), niezależny od wydania. */
const slug = s => norm(s).replace(/ /g, '-').slice(0, 60);
function trackOf(r, table, t) {
  const c = cardOf(r), same = c.tracks.filter(x => slug(x.t) === slug(t.t)), n = same.indexOf(t);
  const id = 't_' + r.id + '_' + slug(t.t) + (n > 0 ? '_' + (n + 1) : '');
  const saved = S.data.Utwory.find(u => u.id === id && String(u._deleted) !== '1') || {};
  return { ...saved, id, tytul: t.t, wykonawca: r.wykonawca, album: r.album, album_id: r.id, rok: yearOf(r), gatunek: genreOf(r),
    czas: t.d ? mmss(t.d) : '', bpm: t.bpm || saved.bpm || '', _side: t.side, _disc: t.disc, _pos: t.pos, _dz: t.dz, _pv: t.pv, _alt: t.alt, _table: table };
}
function allTracks() {
  const out = [], ids = new Set();
  allKol().forEach(r => { const c = cardOf(r); if (c) c.tracks.forEach(t => { const u = trackOf(r, r._t, t); out.push(u); ids.add(u.id); }); });
  live('Utwory').forEach(u => { if (!ids.has(u.id)) out.push({ ...u }); });
  return out;
}
/* Utwory płyt „do kupienia” nie trafiają do zakładki „Utwory”, ale odtwarzacz musi je znaleźć. */
const findTrack = id => allTracks().find(u => u.id === id) ||
  live('Albumy').flatMap(w => ((cardOf(w) || {}).tracks || []).map(t => trackOf(w, 'Albumy', t))).find(u => u.id === id);
/* Do arkusza trafiają tylko utwory dodane do ulubionych lub na playlistę. */
function storeTrack(u, patch) {
  const old = S.data.Utwory.find(x => x.id === u.id) || {};
  const row = { ...old };
  ['id','tytul','wykonawca','album','album_id','rok','gatunek','bpm','czas'].forEach(k => row[k] = String(u[k] ?? ''));
  saveRow('Utwory', { ...row, zrodlo: old.zrodlo || 'karta płyty', _deleted: '', ...patch });
}
const isFav = u => String(u.ulubiony) === '1';

const playBtn = u => u && (u._dz || u._pv) ? `<button type="button" data-act="play" data-dzt="${esc(u._dz || '')}" data-pv="${esc(https(u._pv))}" aria-label="Odtwórz fragment">▶</button>` : '';
function trackLi(u, i, pos) {
  const q = u.wykonawca + ' ' + u.tytul;
  return `<li data-tid="${esc(u.id)}"><span class="pos">${esc(pos ?? i + 1)}</span>
    <span class="x">${esc(u.tytul)}<small>${pos === undefined || !openCard ? esc([u.wykonawca, u.album].filter(Boolean).join(' · ')) : ''}${u.czas ? ' ' + esc(u.czas) : ''}${u.bpm ? ' · ' + Math.round(u.bpm) + ' BPM' : ''}${u._alt ? ' · fragment z innego wydania: ' + esc(u._alt) : ''}</small></span>
    <span class="tb">${playBtn(u)}${u._table === 'Albumy' ? '' : `
    <button type="button" data-act="fav" class="${isFav(u) ? 'fav' : ''}" aria-pressed="${isFav(u)}" aria-label="Ulubiony">${isFav(u) ? '♥' : '♡'}</button>
    <button type="button" data-act="to-pl" aria-label="Dodaj do playlisty">+</button>`}${tidalLink(q, u.tidal_url, 'T')}${ext(https(u.youtube) || 'https://www.youtube.com/results?search_query=' + enc(q), 'YT')}</span></li>`;
}

/* Fragmenty 30 s z Deezera; adres jest ważny krótko, więc pobieramy go przy kliknięciu. */
const player = new Audio();
let playing = null;
function stopPreview() { player.pause(); document.querySelectorAll('[data-act=play]').forEach(b => b.textContent = '▶'); playing = null; }
player.onended = stopPreview;
async function playPreview(btn) {
  const id = btn.dataset.dzt || btn.dataset.pv;
  if (playing === id) { stopPreview(); return; }
  stopPreview(); playing = id; btn.textContent = '…';
  try {
    let url = btn.dataset.pv;
    if (!url) url = https((await dz('track/' + enc(id) + '?x=1')).preview);
    if (!url) { /* Deezer nie ma fragmentu: próbujemy iTunes */
      const u = findTrack((btn.closest('[data-tid]') || {}).dataset?.tid), p = u && await itPreview(u, u.tytul); url = p && p.pv;
    }
    if (playing !== id) return;
    if (!url) throw new Error('Brak fragmentu dla tego utworu – użyj YT lub TIDAL');
    player.src = url; await player.play(); btn.textContent = '■';
  } catch (e) { toast(e.message); stopPreview(); }
}

/* ---------- Moje płyty ---------- */
const KF = ['qk', 'k-typ', 'k-gat', 'k-wyk', 'k-dek', 'k-wyt', 'k-kraj', 'k-fav', 'k-poz', 'k-sort'];
function filteredKol() {
  const A = allKol(), v = id => $(id).value;
  fillSelect('k-gat', uniq(A.map(genreOf)), 'wszystkie');
  fillSelect('k-wyk', uniq(A.map(r => r.wykonawca)), 'wszyscy');
  fillSelect('k-dek', uniq(A.map(r => decade(yearOf(r)))), 'wszystkie');
  fillSelect('k-wyt', uniq(A.map(labelOf)), 'wszystkie');
  fillSelect('k-kraj', uniq(A.map(r => r['kraj wydania'] || ((cardOf(r) || {}).mb || {}).country)), 'wszystkie');
  const q = low(v('qk')).trim(), sort = v('k-sort');
  const favs = new Set(live('Utwory').filter(isFav).map(u => u.album_id));
  return { A, L: A.filter(r => {
    const c = cardOf(r);
    return (!v('k-typ') || r._t === v('k-typ')) && (!v('k-gat') || genreOf(r) === v('k-gat')) && (!v('k-wyk') || r.wykonawca === v('k-wyk')) &&
      (!v('k-dek') || String(decade(yearOf(r))) === v('k-dek')) && (!v('k-wyt') || labelOf(r) === v('k-wyt')) &&
      (!v('k-kraj') || (r['kraj wydania'] || ((c || {}).mb || {}).country) === v('k-kraj')) && (!v('k-fav') || favs.has(r.id)) && (!v('k-poz') || !!r['pożyczona komu']) &&
      (!q || [r.id, r.wykonawca, r.album, r.uwagi, r['numer katalogowy'], genreOf(r), labelOf(r), ...((c || {}).tracks || []).map(t => t.t)].some(x => low(x).includes(q)));
  }).sort((a, b) => sort === 'data' ? txt(b['data zakupu'], a['data zakupu']) : sort === 'album' ? txt(a.album, b.album) : sort === 'id' ? txt(a.id, b.id)
    : sort === 'rok' ? txt(yearOf(a) || '9999', yearOf(b) || '9999') : txt(a.wykonawca, b.wykonawca) || txt(a.album, b.album)) };
}
function renderPlyty() {
  const { A, L } = filteredKol();
  const n = KF.slice(1, -1).filter(id => $(id).value).length;
  $('k-count').textContent = n ? `(aktywne: ${n})` : '';
  $('k-info').textContent = (A.length ? `Płyt: ${L.length} z ${A.length} (${KOL.map(k => k.label + ': ' + live(k.table).length).join(', ')}).` : 'Brak płyt w tym urządzeniu. Połącz aplikację z arkuszem w Ustawieniach.')
    + (CARDS.busy ? ' Pobieram dane o płytach…' : CARDS.err ? ' ' + CARDS.err + '.' : '');
  $('k-list').innerHTML = L.map(r => {
    const cov = coverOf(r);
    return `<li class="it pl" tabindex="0" data-id="${esc(r.id)}" data-t="${esc(r._t)}">${cov ? `<img class="mini" src="${esc(cov)}" alt="" loading="lazy">` : '<div class="mini nocov">♪</div>'}
      <div class="x"><div class="t">${esc(r.album || '(bez tytułu)')}</div><div class="m">${esc(r.wykonawca)}${yearOf(r) ? ' (' + esc(yearOf(r)) + ')' : ''}</div>
      <div class="tags"><span class="tag b">${kolOf(r._t).label}${r['liczba płyt'] > 1 ? ' × ' + esc(r['liczba płyt']) : ''}</span><span class="tag">nr ${esc(r.id)}</span>${r['tatowa kolekcja'] ? '<span class="tag">Tatowa kolekcja</span>' : ''}${r['mono/stereo'] ? '<span class="tag">' + esc(r['mono/stereo']) + '</span>' : ''}${r['pożyczona komu'] ? '<span class="tag">pożyczona: ' + esc(r['pożyczona komu']) + '</span>' : ''}${genreOf(r) ? `<span class="tag">${esc(genreOf(r))}</span>` : ''}</div></div></li>`;
  }).join('');
}

/* ---------- Utwory i ulubione ---------- */
const UF = ['q', 'u-alb', 'u-gat', 'u-typ', 'u-side', 'u-bmin', 'u-bmax'];
function renderUtwory() {
  const U = allTracks(), v = id => $(id).value;
  fillSelect('u-alb', uniq(U.map(u => u.album)), 'wszystkie');
  fillSelect('u-gat', uniq(U.map(u => u.gatunek)), 'wszystkie');
  fillSelect('u-side', uniq(U.map(u => u._side)), 'wszystkie');
  const q = low(v('q')).trim(), bmin = num(v('u-bmin')), bmax = num(v('u-bmax'));
  const L = U.filter(u => (!q || [u.tytul, u.wykonawca, u.album].some(x => low(x).includes(q))) && (!v('u-alb') || u.album === v('u-alb')) &&
    (!v('u-gat') || u.gatunek === v('u-gat')) && (!v('u-typ') || u._table === v('u-typ')) && (!v('u-side') || u._side === v('u-side')) &&
    (bmin == null || num(u.bpm) >= bmin) && (bmax == null || (num(u.bpm) != null && num(u.bpm) <= bmax)))
    .sort((a, b) => txt(a.wykonawca, b.wykonawca) || txt(a.album, b.album) || (a._disc || 0) - (b._disc || 0) || txt(a._pos, b._pos));
  $('u-info').textContent = `Utworów: ${L.length} z ${U.length}.` + (L.length > 300 ? ' Pokazuję pierwsze 300 – zawęź filtry.' : '');
  $('u-list').innerHTML = L.slice(0, 300).map((u, i) => trackLi(u, i)).join('');
}
function renderUlubione() {
  const L = allTracks().filter(isFav).sort((a, b) => txt(a.wykonawca, b.wykonawca) || txt(a.tytul, b.tytul));
  $('f-info').textContent = L.length ? `Ulubionych: ${L.length}.` : 'Brak ulubionych. Kliknij ♡ przy utworze.';
  $('f-list').innerHTML = L.map((u, i) => trackLi(u, i)).join('');
}

/* ---------- Playlisty ---------- */
const plTracks = p => String(p.utwory || '').split(';').map(s => s.trim()).filter(Boolean);
function renderPlaylisty() {
  const P = live('Playlisty').sort((a, b) => txt(a.nazwa, b.nazwa));
  $('p-list').innerHTML = P.length ? P.map(p => `<li class="it" data-id="${esc(p.id)}"><div class="t">${esc(p.nazwa)}</div>
    <div class="m">${plTracks(p).length} utw.${p.opis ? ' · ' + esc(p.opis) : ''}</div>
    <div class="acts"><button data-act="open-p">Otwórz</button><button data-act="edit-p">Zmień nazwę/opis</button></div></li>`).join('')
    : '<li class="muted">Brak playlist. Utwórz nową albo dodaj utwór przyciskiem „+”.</li>';
  const d = $('p-detail'), p = S.openPl && live('Playlisty').find(x => x.id === S.openPl);
  if (!p) { d.hidden = true; return; }
  const U = Object.fromEntries(allTracks().map(u => [u.id, u]));
  d.hidden = false;
  d.innerHTML = `<h2>${esc(p.nazwa)}</h2><ul class="trk">${plTracks(p).map((id, i) => {
    const u = U[id];
    return `<li data-tid="${esc(id)}" data-i="${i}"><span class="pos">${i + 1}</span><span class="x">${u ? esc(u.tytul) + '<small>' + esc(u.wykonawca) + ' · ' + esc(u.album) + '</small>' : '(utwór niedostępny)'}</span>
      <span class="tb">${playBtn(u)}${u ? tidalLink(u.wykonawca + ' ' + u.tytul, u.tidal_url, 'T') : ''}
      <button data-act="up" aria-label="W górę">↑</button><button data-act="down" aria-label="W dół">↓</button><button data-act="rm" aria-label="Usuń z playlisty">✕</button></span></li>`;
  }).join('') || '<li class="muted">Playlista jest pusta.</li>'}</ul>
  <div class="acts"><button data-act="pl-copy">Kopiuj listę</button><button data-act="pl-csv">Pobierz CSV</button><button data-act="pl-close">Zamknij</button></div>
  <p class="muted">Aby przenieść playlistę do TIDAL albo YouTube Music, wklej skopiowaną listę lub plik CSV (tabela tekstowa) w serwisie ${ext('https://www.tunemymusic.com/', 'TuneMyMusic')} lub ${ext('https://soundiiz.com/', 'Soundiiz')}. To zewnętrzne usługi i proszą o logowanie do Twojego konta.</p>`;
}
let pickId = null;
function openPick(uid) {
  pickId = uid;
  $('pick-body').innerHTML = (live('Playlisty').map(p => `<button type="button" class="ed" data-id="${esc(p.id)}">${esc(p.nazwa)} (${plTracks(p).length})</button>`).join('') || '<p class="muted">Brak playlist.</p>') +
    '<div class="row"><input id="pk-new" placeholder="Nazwa nowej playlisty"><button type="button" id="pk-add" class="pri">Utwórz i dodaj</button></div>';
  $('pick').showModal();
}
function download(name, blob) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }

/* ---------- Wspólna obsługa przycisków przy utworach ---------- */
function onAction(e) {
  const b = e.target.closest('button[data-act]'); if (!b) return;
  const act = b.dataset.act, tid = b.closest('[data-tid]')?.dataset.tid, id = b.closest('[data-id]')?.dataset.id;
  if (act === 'play') playPreview(b);
  if (act === 'fav') {
    const u = findTrack(tid); if (!u) return;
    const on = !isFav(u); storeTrack(u, { ulubiony: on ? '1' : '' });
    b.textContent = on ? '♥' : '♡'; b.classList.toggle('fav', on); b.setAttribute('aria-pressed', on);
  }
  if (act === 'to-pl') openPick(tid);
  if (act === 'edit-w') openEdit('Albumy', S.data.Albumy.find(r => r.id === id));
  if (act === 'bought-w' || act === 'bought-cd') {
    const w = S.data.Albumy.find(r => r.id === id), table = act === 'bought-w' ? 'Moje winyle' : 'Moje CD', nr = nextId(table);
    /* Wybrane wydanie, okładka i lista utworów przechodzą razem z płytą do kolekcji. */
    const keep = Object.fromEntries(['numer katalogowy', 'mb_id', 'deezer_id', 'okladka_url', 'lista utworów', 'gatunek'].filter(k => w[k]).map(k => [k, w[k]]));
    saveRow(table, { ...keep, id: nr, wykonawca: w.wykonawca, album: w.album, 'data zakupu': nowIso().slice(0, 10), _deleted: '' });
    toast('Przeniesiono do kolekcji, nr ' + nr);
  }
  if (act === 'edit-p') openEdit('Playlisty', S.data.Playlisty.find(r => r.id === id));
  if (act === 'open-p') { S.openPl = id; renderPlaylisty(); $('p-detail').scrollIntoView({ behavior: 'smooth' }); }
  if (['up', 'down', 'rm', 'pl-close', 'pl-copy', 'pl-csv'].includes(act)) {
    if (act === 'pl-close') { S.openPl = null; renderPlaylisty(); return; }
    const p = { ...live('Playlisty').find(x => x.id === S.openPl) }, ids = plTracks(p);
    if (act === 'pl-copy' || act === 'pl-csv') {
      const U = Object.fromEntries(allTracks().map(u => [u.id, u])), L = ids.map(i => U[i]).filter(Boolean);
      if (act === 'pl-copy') navigator.clipboard.writeText(L.map(u => u.wykonawca + ' - ' + u.tytul).join('\n')).then(() => toast('Skopiowano listę'), () => toast('Nie udało się skopiować'));
      else download(p.nazwa + '.csv', new Blob(['\ufeffArtist,Title,Album\r\n' + L.map(u => [u.wykonawca, u.tytul, u.album].map(x => '"' + String(x).replace(/^[=+\-@]/, "'$&").replace(/"/g, '""') + '"').join(',')).join('\r\n')], { type: 'text/csv' }));
      return;
    }
    const i = +b.closest('[data-i]').dataset.i;
    if (act === 'up' && i > 0) [ids[i - 1], ids[i]] = [ids[i], ids[i - 1]];
    else if (act === 'down' && i < ids.length - 1) [ids[i + 1], ids[i]] = [ids[i], ids[i + 1]];
    else if (act === 'rm') ids.splice(i, 1);
    else return;
    p.utwory = ids.join(';'); saveRow('Playlisty', p);
  }
}

/* ---------- Dodawanie płyty ze zdjęcia ---------- */
let found = [], shot = null;
const AI_PROMPT = 'Na zdjęciu jest okładka płyty z muzyką. Podaj wykonawcę i tytuł albumu. Jeśli nie masz pewności, zostaw puste pole. Odpowiedz tylko JSON: {"wykonawca":"","album":""}';
async function askAI(dataUrl, key, prompt = AI_PROMPT) {
  const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({ contents: [{ parts: [{ text: prompt }, { inline_data: { mime_type: 'image/jpeg', data: dataUrl.split(',')[1] } }] }], generationConfig: { responseMimeType: 'application/json' } }) });
  if (!r.ok) throw new Error('Usługa rozpoznawania odpowiedziała błędem ' + r.status);
  const j = await r.json();
  return JSON.parse(j.candidates[0].content.parts.map(p => p.text || '').join(''));
}
async function readBarcode(file) {
  if (!('BarcodeDetector' in window)) return '';
  try {
    const found = await new BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e'] }).detect(await createImageBitmap(file));
    return found[0] ? found[0].rawValue : '';
  } catch (e) { return ''; }
}
const addMsg = t => { $('a-msg').textContent = t; };
async function onShot(file) {
  if (!file) return;
  $('a-res').innerHTML = ''; addMsg('Czytam zdjęcie…');
  try {
    shot = await shrink(file, 1600);
    $('a-prev').src = shot; $('a-prev').hidden = false;
    const code = await readBarcode(file);
    if (code) {
      addMsg('Kod kreskowy ' + code + '. Szukam…');
      const j = await mb('release/?limit=15&query=' + enc('barcode:' + code));
      if (j && j.releases && j.releases.length) { showFound(j.releases.map(mbHit)); return; }
      addMsg('Nie znam tego kodu kreskowego.');
    }
    const key = await kvGet('aiKey');
    if (!key) { addMsg((code ? 'Nie znam tego kodu kreskowego. ' : '') + 'Rozpoznawanie okładki wymaga klucza (Ustawienia). Wpisz wykonawcę i album poniżej – Twoje zdjęcie dodam do płyty.'); return; }
    addMsg('Rozpoznaję okładkę…');
    const g = await askAI(await shrink(file, 1000), key);
    if (!g.wykonawca && !g.album) { addMsg('Nie rozpoznałem okładki. Wpisz dane ręcznie.'); return; }
    $('a-wyk').value = g.wykonawca || ''; $('a-alb').value = g.album || '';
    await searchNew();
  } catch (e) { addMsg(e.message); }
}
const mbHit = x => ({ mb_id: x.id, wykonawca: (x['artist-credit'] || []).map(a => a.name + (a.joinphrase || '')).join(''), album: x.title,
  info: [x.date, x.country, ((x['label-info'] || [])[0] || {})['catalog-number'], ((x.media || [])[0] || {}).format].filter(Boolean).join(' · '), img: 'https://coverartarchive.org/release/' + x.id + '/front-250', n: (x.media || []).length });
async function searchNew() {
  const r = { wykonawca: $('a-wyk').value.trim(), album: $('a-alb').value.trim() };
  if (!r.album) { addMsg('Wpisz przynajmniej tytuł albumu.'); return; }
  r.wykonawca = r.wykonawca || '';
  addMsg('Szukam…');
  try {
    const j = await dz('search/album?limit=10&q=' + enc(r.wykonawca + ' ' + r.album));
    showFound((j.data || []).map(a => ({ deezer_id: String(a.id), wykonawca: a.artist && a.artist.name, album: a.title, info: a.nb_tracks + ' utw.', img: https(a.cover_medium) })));
  } catch (e) { addMsg(e.message); }
}
function showFound(list) {
  found = list;
  addMsg(list.length ? 'Wybierz właściwą płytę:' : 'Nic nie znalazłem. Możesz dodać płytę z wpisanymi danymi.');
  $('a-res').innerHTML = list.map((h, i) => `<button type="button" class="ed" data-n="${i}">${h.img ? `<img src="${esc(h.img)}" alt="">` : ''}<span><b>${esc(h.album)}</b><br>${esc(h.wykonawca)} · ${esc(h.info)}</span></button>`).join('');
}
let dupAsk = '';
async function addRecord(h) {
  const table = $('a-typ').value, album = h.album.trim(), wykonawca = (h.wykonawca || '').trim();
  if (!album) { addMsg('Wpisz tytuł albumu.'); return; }
  const dup = allKol().find(r => norm(r.album) === norm(album) && artistOk(r, wykonawca));
  if (dup && dupAsk !== dup.id + table) { dupAsk = dup.id + table; addMsg(`Uwaga: masz już tę płytę (nr ${dup.id}, ${kolOf(dup._t).label}). Kliknij jeszcze raz, żeby dodać mimo to.`); toast('Masz już tę płytę (nr ' + dup.id + ')'); return; }
  dupAsk = '';
  const row = { id: nextId(table), wykonawca, album, mb_id: h.mb_id || '', deezer_id: h.deezer_id || '', 'liczba płyt': h.n > 1 ? String(h.n) : '', _deleted: '' };
  if (shot) await addPhoto(row.id, shot);
  saveRow(table, row); $('add').close(); toast('Dodano płytę nr ' + row.id); showCard(table, row.id);
}
function openAdd() {
  shot = null; found = []; dupAsk = '';
  ['a-wyk', 'a-alb', 'a-cam', 'a-gal'].forEach(i => $(i).value = ''); $('a-res').innerHTML = ''; $('a-prev').hidden = true;
  $('a-code').value = '';
  addMsg('Zeskanuj kod kreskowy, zrób zdjęcie okładki albo wpisz nazwę.');
  $('add').showModal();
}

/* ---------- Eksport: PDF (przez drukowanie) i Excel ---------- */
const exHead = ['Nr', 'Wykonawca', 'Album', 'Nośnik', 'Gatunek', 'Rok', 'Wytwórnia', 'Nr katalogowy'];
const exRow = r => [r.id, r.wykonawca, r.album, kolOf(r._t).label, genreOf(r), yearOf(r), labelOf(r), r['numer katalogowy'] || ((cardOf(r) || {}).mb || {}).catno || ''].map(x => String(x || ''));
function indexes() {
  const A = allKol(), by = (...keys) => [...A].sort((a, b) => { for (const k of keys) { const d = txt(k(a), k(b)); if (d) return d; } return 0; }).map(exRow);
  const w = r => r.wykonawca, al = r => r.album;
  return [['Spis wg numeru', by(r => r.id)], ['Indeks zespołów (A–Z)', by(w, al)], ['Indeks płyt (A–Z)', by(al, w)], ['Wg gatunków', by(genreOf, w, al)]];
}
function printPdf() {
  const cols = [0, 1, 2, 3, 4, 5];
  $('print').innerHTML = `<h1>Moja kolekcja płyt</h1><p>Stan na ${new Date().toLocaleDateString('pl-PL')}. Płyt: ${allKol().length}. Opracował Guban przy użyciu AI.</p>` +
    indexes().map(([t, rows]) => `<h2>${esc(t)}</h2><table><tr>${cols.map(i => `<th>${exHead[i]}</th>`).join('')}</tr>${rows.map(r => `<tr>${cols.map(i => `<td>${esc(r[i])}</td>`).join('')}</tr>`).join('')}</table>`).join('');
  window.print();
}
/* Plik .xlsx to archiwum ZIP z plikami XML; budujemy je tu bez dodatkowych bibliotek. */
const CRC = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
function zip(files) {
  const te = new TextEncoder(), parts = [], dir = []; let off = 0;
  const le = (...a) => { const out = []; for (let i = 0; i < a.length; i += 2) for (let b = 0; b < a[i]; b++) out.push((a[i + 1] >>> (8 * b)) & 255); return new Uint8Array(out); };
  for (const [name, text] of files) {
    const n = te.encode(name), d = te.encode(text);
    let c = 0xffffffff; for (const x of d) c = CRC[(c ^ x) & 255] ^ (c >>> 8); c = (c ^ 0xffffffff) >>> 0;
    const head = le(4, 0x04034b50, 2, 20, 2, 0x800, 2, 0, 2, 0, 2, 0x21, 4, c, 4, d.length, 4, d.length, 2, n.length, 2, 0);
    parts.push(head, n, d);
    dir.push(le(4, 0x02014b50, 2, 20, 2, 20, 2, 0x800, 2, 0, 2, 0, 2, 0x21, 4, c, 4, d.length, 4, d.length, 2, n.length, 2, 0, 2, 0, 2, 0, 2, 0, 4, 0, 4, off), n);
    off += head.length + n.length + d.length;
  }
  const size = dir.reduce((s, x) => s + x.length, 0);
  return new Blob([...parts, ...dir, le(4, 0x06054b50, 2, 0, 2, 0, 2, files.length, 2, files.length, 4, size, 4, off, 2, 0)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
function makeXlsx() {
  const x = s => esc(String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ''));
  const names = ['Wg numeru', 'Zespoły A-Z', 'Płyty A-Z', 'Gatunki'], L = indexes();
  const sheet = rows => `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="1" width="9" customWidth="1"/><col min="2" max="3" width="36" customWidth="1"/><col min="4" max="8" width="17" customWidth="1"/></cols><sheetData>${[exHead, ...rows].map(r => '<row>' + r.map(v => `<c t="inlineStr"><is><t>${x(v)}</t></is></c>`).join('') + '</row>').join('')}</sheetData><autoFilter ref="A1:H${rows.length + 1}"/></worksheet>`;
  const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', P = 'http://schemas.openxmlformats.org/package/2006/';
  download('kolekcja_plyt.xlsx', zip([
    ['[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="${P}content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${L.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`],
    ['_rels/.rels', `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="${P}relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${R}"><sheets>${names.map((n, i) => `<sheet name="${n}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="${P}relationships">${L.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${R}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>`],
    ...L.map(([, rows], i) => [`xl/worksheets/sheet${i + 1}.xml`, sheet(rows)])
  ]));
}

/* ---------- Do kupienia (płyty, których nie masz) ---------- */
const owned = w => allKol().some(r => norm(r.album) === norm(w.album) && artistOk(r, w.wykonawca));
function renderKupic() {
  const L = live('Albumy').filter(w => !owned(w)).sort((a, b) => txt(a.wykonawca, b.wykonawca) || txt(a.album, b.album));
  $('w-info').textContent = L.length ? `Do kupienia: ${L.length}.` : 'Lista jest pusta. Dodaj płytę, której szukasz.';
  $('w-list').innerHTML = L.map(w => { const cov = coverOf(w); return `<li class="it" data-id="${esc(w.id)}"><div class="wtop" data-open="1">${cov ? `<img class="mini" src="${esc(cov)}" alt="">` : '<div class="mini nocov">♪</div>'}<div><div class="t">${esc(w.album)}</div><div class="m">${esc(w.wykonawca)}${w.uwagi ? ' · ' + esc(w.uwagi) : ''}</div></div></div>
    <div class="acts"><button type="button" class="pri" data-open="1">Okładka i odsłuch</button></div>
    <div class="acts">${shopLinks(w, 'Moje winyle')}</div>
    <div class="acts">${tidalLink(w.wykonawca + ' ' + w.album)}<button data-act="bought-w">Kupiłem winyl</button><button data-act="bought-cd">Kupiłem CD</button><button data-act="edit-w">Edytuj</button></div></li>`; }).join('');
}
function randomRecord() {
  const L = filteredKol().L.filter(r => !r['pożyczona komu']);
  if (!L.length) { toast('Brak płyt do wylosowania'); return; }
  const r = L[Math.floor(Math.random() * L.length)];
  showCard(r._t, r.id);
}

function renderValue() {
  const own = allKol().filter(r => !r['tatowa kolekcja']);
  const sum = own.reduce((s, r) => s + (num(r['cena zakupu (zł)']) || 0), 0), no = own.filter(r => num(r['cena zakupu (zł)']) == null).length;
  $('s-value').textContent = `Suma cen zakupu: ${sum.toLocaleString('pl-PL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} zł.` + (no ? ` Płyt bez wpisanej ceny: ${no}.` : '');
}
function renderAll() {
  renderStatus();
  const v = view();
  if (v === 'plyty') renderPlyty();
  if (v === 'utwory') renderUtwory();
  if (v === 'ulubione') renderUlubione();
  if (v === 'playlisty') renderPlaylisty();
  if (v === 'kupic') renderKupic();
  if (v === 'ustawienia') { renderValue(); renderShops(); renderPlays(); renderMedia(); }
}

function initViews() {
  KF.forEach(id => $(id).addEventListener('input', renderPlyty));
  UF.forEach(id => $(id).addEventListener('input', renderUtwory));
  $('k-clear').onclick = () => { KF.slice(0, -1).forEach(id => $(id).value = ''); renderPlyty(); };
  $('u-clear').onclick = () => { UF.forEach(id => $(id).value = ''); renderUtwory(); };
  ['u-list', 'f-list', 'p-list', 'p-detail', 'w-list', 'card-body'].forEach(id => $(id).addEventListener('click', onAction));
  const open = e => { const li = e.target.closest('li[data-id]'); if (li) showCard(li.dataset.t, li.dataset.id); };
  $('w-list').addEventListener('click', e => { if (e.target.closest('[data-open]')) showCard('Albumy', e.target.closest('li[data-id]').dataset.id); });
  $('k-list').addEventListener('click', open);
  $('k-list').addEventListener('keydown', e => { if (e.key === 'Enter') open(e); });
  $('add-photo').onclick = openAdd;
  $('add-p').onclick = () => openEdit('Playlisty');
  $('add-w').onclick = () => openEdit('Albumy');
  $('k-random').onclick = randomRecord;
  ['a-cam', 'a-gal'].forEach(id => $(id).addEventListener('change', e => onShot(e.target.files[0])));
  $('a-find').onclick = searchNew;
  $('a-own').onclick = () => addRecord({ wykonawca: $('a-wyk').value, album: $('a-alb').value });
  $('a-res').addEventListener('click', e => { const b = e.target.closest('button'); if (b) addRecord(found[+b.dataset.n]); });
  $('a-close').onclick = () => $('add').close();
  $('pick-body').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    let p;
    if (b.id === 'pk-add') {
      const n = $('pk-new').value.trim(); if (!n) { toast('Podaj nazwę'); return; }
      p = { id: newId('p'), nazwa: n, opis: '', utwory: '', _deleted: '' };
    } else p = { ...live('Playlisty').find(x => x.id === b.dataset.id) };
    const ids = plTracks(p);
    if (ids.includes(pickId)) { toast('Ten utwór już jest na playliście'); return; }
    const u = findTrack(pickId); if (u) storeTrack(u, {});
    ids.push(pickId); p.utwory = ids.join(';');
    saveRow('Playlisty', p); $('pick').close(); toast('Dodano do: ' + p.nazwa);
  });
  $('pick-close').onclick = () => $('pick').close();
  $('x-pdf').onclick = printPdf;
  $('x-xlsx').onclick = makeXlsx;
  $('s-export').onclick = () => download('biblioteka_muzyczna_kopia.json', new Blob([JSON.stringify({ app: 'biblioteka-muzyczna', version: VERSION, exported: nowIso(), data: S.data }, null, 1)], { type: 'application/json' }));
}
