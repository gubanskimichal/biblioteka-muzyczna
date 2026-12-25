/* Biblioteka muzyczna – PWA. Opracował SQ3GBN przy użyciu AI */
const VERSION = '1.2.1';
/* Kolekcja posiadanych płyt. Nowy nośnik (DVD, Blu-ray, kaseta) = nowy wpis tutaj i w Code.gs. */
const KOL = [{ table: 'Moje winyle', label: 'Winyl', one: 'płyta winylowa', prefix: 'w' }, { table: 'Moje CD', label: 'CD', one: 'płyta CD', prefix: 'cd' }];
const kolOf = t => KOL.find(k => k.table === t);
const TABLES = [...KOL.map(k => k.table), 'Utwory', 'Albumy', 'Playlisty'];
const fieldsKol = t => [['wykonawca','Wykonawca'],['album','Album'],['gatunek','Gatunek'],['rok wydania egzemplarza','Rok wydania egzemplarza'],
  ['wytwórnia','Wytwórnia'],['numer katalogowy','Numer katalogowy'],['kraj wydania','Kraj wydania'],['liczba płyt','Liczba płyt'],
  ...(t === 'Moje winyle' ? [['obroty (33/45/78)','Obroty (33/45/78)']] : []),
  ['stan płyty','Stan płyty'],['stan okładki','Stan okładki'],['data zakupu','Data zakupu (rrrr-mm-dd)'],['cena zakupu (zł)','Cena zakupu (zł)'],['miejsce zakupu','Miejsce zakupu'],['uwagi','Uwagi','wide'],['okladka_url','Własna okładka – adres obrazka https (opcjonalnie)','wide']];
const F_UTW = [['tytul','Tytuł'],['wykonawca','Wykonawca'],['album','Album'],['rok','Rok'],['gatunek','Gatunek'],['podgatunek','Podgatunek'],
  ['charakter','Charakter (po przecinku)'],['bpm','BPM'],['czas','Czas (mm:ss)'],['tidal_url','Link TIDAL (https)'],['tidal_app','Link TIDAL do aplikacji (tidal://)'],
  ['youtube','YouTube (puste = wyszukiwanie)'],['spotify','Spotify (puste = wyszukiwanie)'],['soundcloud','SoundCloud (puste = wyszukiwanie)'],['zrodlo','Źródło'],['uwagi','Uwagi','wide']];
const F_ALB = [['wykonawca','Wykonawca'],['album','Album'],['rok','Rok'],['gatunek','Gatunek'],
  ['winyl','Winyl (tak/nie)'],['winyl_link','Winyl – link'],['winyl_cena','Winyl – cena zł'],
  ['cd','CD (tak/nie)'],['cd_link','CD – link'],['cd_cena','CD – cena zł'],
  ['dvd_koncert','DVD koncert (tak/nie)'],['dvd_link','DVD – link'],['dvd_cena','DVD – cena zł'],
  ['empik_url','Empik – link'],['allegro_url','Allegro – link'],['empik_panorama','Empik Panorama (Poznań)'],['empik_inne_poznan','Inne Empiki w Poznaniu'],
  ['data_sprawdzenia','Data sprawdzenia (rrrr-mm-dd)'],['tidal_url','Link TIDAL'],['zrodlo','Źródło'],['uwagi','Uwagi','wide']];
const CHAR_PRESET = ['wyciszająca','energetyczna','koncertowa','solówka gitarowa','solówka perkusyjna'];

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const enc = encodeURIComponent;
const nowIso = () => new Date().toISOString();
const newId = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const num = v => { const n = parseFloat(String(v ?? '').replace(',', '.')); return isNaN(n) ? null : n; };
const low = s => String(s ?? '').toLowerCase();

/* ---------- Pamięć lokalna (IndexedDB, zapasowo localStorage) ---------- */
let db = null;
function idbOpen() {
  return new Promise(res => {
    try {
      const r = indexedDB.open('biblioteka-muzyczna', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => { db = r.result; res(); };
      r.onerror = () => res();
    } catch (e) { res(); }
  });
}
function kvGet(k) {
  return new Promise(res => {
    if (!db) { try { res(JSON.parse(localStorage.getItem('bm_' + k))); } catch (e) { res(null); } return; }
    const r = db.transaction('kv').objectStore('kv').get(k);
    r.onsuccess = () => res(r.result ?? null); r.onerror = () => res(null);
  });
}
function kvSet(k, v) {
  return new Promise(res => {
    if (!db) { try { localStorage.setItem('bm_' + k, JSON.stringify(v)); } catch (e) {} res(); return; }
    const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k);
    t.oncomplete = () => res(); t.onerror = () => res();
  });
}

const S = { data: Object.fromEntries(TABLES.map(t => [t, []])), queue: [], cfg: { url: '', token: '' }, lastSync: '', openPl: null };
const live = t => S.data[t].filter(r => String(r._deleted) !== '1');
async function persist() { await kvSet('data', S.data); await kvSet('queue', S.queue); await kvSet('lastSync', S.lastSync); }

function saveRow(table, row) {
  row._updated = nowIso();
  const arr = S.data[table], i = arr.findIndex(r => r.id === row.id);
  if (i >= 0) arr[i] = row; else arr.push(row);
  S.queue = S.queue.filter(c => !(c.table === table && c.row.id === row.id));
  S.queue.push({ table, row: { ...row } });
  persist(); renderAll(); syncSoon(); fillCards();
}

/* ---------- Linki ---------- */
function links(u) {
  const q = [u.wykonawca, u.tytul || u.album].filter(Boolean).join(' ');
  const web = u.tidal_url || ('https://tidal.com/search?q=' + enc(q));
  let app = u.tidal_app || '';
  if (!app && u.tidal_url) {
    const m = u.tidal_url.match(/(track|album|playlist|artist|video)\/([\w-]+)/);
    if (m) app = 'tidal://' + m[1] + '/' + m[2];
  }
  return {
    web, app, hasId: !!app,
    yt: u.youtube || ('https://www.youtube.com/results?search_query=' + enc(q)),
    sp: u.spotify || ('https://open.spotify.com/search/' + enc(q)),
    sc: u.soundcloud || ('https://soundcloud.com/search?q=' + enc(q))
  };
}
function linkBtns(u) {
  const L = links(u);
  return `<a class="td" href="${esc(L.web)}" target="_blank" rel="noopener">TIDAL (przeglądarka)</a>` +
    (L.hasId ? `<a class="td" href="${esc(L.app)}">TIDAL (aplikacja)</a>`
             : `<a href="${esc(L.web)}" target="_blank" rel="noopener" title="Brak ID utworu TIDAL – otworzy wyszukiwanie">TIDAL (aplikacja) – brak ID</a>`) +
    `<a class="yt" href="${esc(L.yt)}" target="_blank" rel="noopener">YouTube</a>` +
    `<a class="spo" href="${esc(L.sp)}" target="_blank" rel="noopener">Spotify</a>` +
    `<a class="sc" href="${esc(L.sc)}" target="_blank" rel="noopener">SoundCloud</a>`;
}

/* ---------- Filtry ---------- */
const albumOf = u => {
  const A = live('Albumy');
  return A.find(a => u.album_id && a.id === u.album_id) || A.find(a => low(a.album) === low(u.album) && low(a.wykonawca) === low(u.wykonawca));
};
const chars = u => String(u.charakter || '').split(/[,;]/).map(s => s.trim()).filter(Boolean);
const decade = r => { const y = parseInt(r, 10); return y > 1000 ? Math.floor(y / 10) * 10 : null; };

function fillSelect(id, values, label) {
  const el = $(id), cur = el.value;
  el.innerHTML = `<option value="">${label}</option>` + values.map(v => `<option value="${esc(v)}">${esc(v)}</option>`).join('');
  if (values.includes(cur)) el.value = cur;
}
const uniq = a => [...new Set(a.filter(v => v !== '' && v != null))].sort((x, y) => String(x).localeCompare(String(y), 'pl'));

function renderFilters() {
  const U = live('Utwory');
  fillSelect('f-gat', uniq(U.map(u => u.gatunek)), 'wszystkie');
  fillSelect('f-wyk', uniq(U.map(u => u.wykonawca)), 'wszyscy');
  fillSelect('f-char', uniq([...CHAR_PRESET, ...U.flatMap(chars)]), 'każdy');
  fillSelect('f-dek', uniq(U.map(u => decade(u.rok))).map(String), 'wszystkie');
  fillSelect('f-src', uniq(U.map(u => u.zrodlo)), 'wszystkie');
}

function filtered() {
  const q = low($('q').value).trim(), g = $('f-gat').value, w = $('f-wyk').value, ch = $('f-char').value,
    dk = $('f-dek').value, fmt = $('f-fmt').value, src = $('f-src').value, bmin = num($('f-bmin').value), bmax = num($('f-bmax').value);
  const active = [g, w, ch, dk, fmt, src].filter(Boolean).length + (bmin != null) + (bmax != null);
  $('f-count').textContent = active ? `(aktywne: ${active})` : '';
  return live('Utwory').filter(u => {
    if (q && ![u.tytul, u.wykonawca, u.album, u.uwagi, u.gatunek, u.podgatunek, u.charakter].some(v => low(v).includes(q))) return false;
    if (g && u.gatunek !== g) return false;
    if (w && u.wykonawca !== w) return false;
    if (ch && !chars(u).includes(ch)) return false;
    if (dk && String(decade(u.rok)) !== dk) return false;
    if (src && u.zrodlo !== src) return false;
    if (bmin != null || bmax != null) {
      const b = num(u.bpm); if (b == null) return false;
      if (bmin != null && b < bmin) return false;
      if (bmax != null && b > bmax) return false;
    }
    if (fmt) { const a = albumOf(u); if (!a || low(a[fmt]) !== 'tak') return false; }
    return true;
  }).sort((a, b) => (a.wykonawca || '').localeCompare(b.wykonawca || '', 'pl') || (a.rok || '').localeCompare(b.rok || '') || (a.tytul || '').localeCompare(b.tytul || '', 'pl'));
}

/* ---------- Widoki ---------- */
function renderUtwory() {
  const L = filtered(), all = live('Utwory').length;
  $('u-info').textContent = all ? `Pokazano ${L.length} z ${all} utworów.` : 'Baza jest pusta. Dodaj utwór przyciskiem „+ Utwór”, zaimportuj plik JSON w Ustawieniach albo połącz aplikację z arkuszem.';
  $('u-list').innerHTML = L.slice(0, 400).map(u => {
    const a = albumOf(u);
    const fm = a ? ['winyl', 'cd', 'dvd_koncert'].filter(f => low(a[f]) === 'tak').map(f => ({ winyl: 'winyl', cd: 'CD', dvd_koncert: 'DVD' })[f]) : [];
    return `<li class="it" data-id="${esc(u.id)}"><div class="t">${esc(u.tytul || '(bez tytułu)')}</div>
      <div class="m">${esc(u.wykonawca)}${u.album ? ' · ' + esc(u.album) : ''}${u.rok ? ' (' + esc(u.rok) + ')' : ''}${u.czas ? ' · ' + esc(u.czas) : ''}</div>
      <div class="tags">${u.bpm ? `<span class="tag b">${esc(u.bpm)} BPM</span>` : ''}${u.gatunek ? `<span class="tag">${esc(u.gatunek)}${u.podgatunek ? ' / ' + esc(u.podgatunek) : ''}</span>` : ''}
      ${chars(u).map(c => `<span class="tag">${esc(c)}</span>`).join('')}${fm.map(f => `<span class="tag">${esc(f)}</span>`).join('')}${u.zrodlo ? `<span class="tag">${esc(u.zrodlo)}</span>` : ''}</div>
      <div class="acts">${linkBtns(u)}<button data-act="edit-u">Edytuj</button><button data-act="to-pl">+ Playlista</button></div></li>`;
  }).join('') + (L.length > 400 ? `<li class="muted">…i ${L.length - 400} więcej – zawęź filtry.</li>` : '');
}

function renderAlbumy() {
  const q = low($('qa').value).trim();
  const L = live('Albumy').filter(a => !q || [a.album, a.wykonawca, a.gatunek].some(v => low(v).includes(q)))
    .sort((a, b) => (a.wykonawca || '').localeCompare(b.wykonawca || '', 'pl') || (a.rok || '').localeCompare(b.rok || ''));
  $('a-info').textContent = `Albumów: ${L.length}.`;
  const fmt = (a, f, n) => {
    const v = low(a[f]); if (!v) return '';
    const link = a[f === 'dvd_koncert' ? 'dvd_link' : f + '_link'], cena = a[f === 'dvd_koncert' ? 'dvd_cena' : f + '_cena'];
    const txt = `${n}: ${esc(a[f])}${cena ? ' · ' + esc(cena) + ' zł' : ''}`;
    return link ? `<a href="${esc(link)}" target="_blank" rel="noopener">${txt}</a>` : `<span class="tag">${txt}</span>`;
  };
  $('a-list').innerHTML = L.map(a => `<li class="it" data-id="${esc(a.id)}"><div class="t">${esc(a.album)}</div>
    <div class="m">${esc(a.wykonawca)}${a.rok ? ' (' + esc(a.rok) + ')' : ''}${a.gatunek ? ' · ' + esc(a.gatunek) : ''}${a.data_sprawdzenia ? ' · sprawdzono ' + esc(a.data_sprawdzenia) : ''}</div>
    <div class="tags">${a.empik_panorama ? `<span class="tag b">Empik Panorama: ${esc(a.empik_panorama)}</span>` : ''}${a.empik_inne_poznan ? `<span class="tag">Inne Empiki Poznań: ${esc(a.empik_inne_poznan)}</span>` : ''}</div>
    <div class="acts">${fmt(a, 'winyl', 'Winyl')}${fmt(a, 'cd', 'CD')}${fmt(a, 'dvd_koncert', 'DVD')}
      ${a.empik_url ? `<a href="${esc(a.empik_url)}" target="_blank" rel="noopener">Empik</a>` : ''}${a.allegro_url ? `<a href="${esc(a.allegro_url)}" target="_blank" rel="noopener">Allegro</a>` : ''}
      ${linkBtns({ ...a, tytul: '' })}<button data-act="edit-a">Edytuj</button></div></li>`).join('');
}

const plTracks = p => String(p.utwory || '').split(';').map(s => s.trim()).filter(Boolean);
function renderPlaylisty() {
  const P = live('Playlisty').sort((a, b) => (a.nazwa || '').localeCompare(b.nazwa || '', 'pl'));
  $('p-list').innerHTML = P.length ? P.map(p => `<li class="it" data-id="${esc(p.id)}"><div class="t">${esc(p.nazwa)}</div>
    <div class="m">${plTracks(p).length} utw.${p.opis ? ' · ' + esc(p.opis) : ''}</div>
    <div class="acts"><button data-act="open-p">Otwórz</button><button data-act="edit-p">Zmień nazwę/opis</button></div></li>`).join('')
    : '<li class="muted">Brak playlist. Utwórz nową albo dodaj utwór przyciskiem „+ Playlista” na liście utworów.</li>';
  const d = $('p-detail'), p = S.openPl && live('Playlisty').find(x => x.id === S.openPl);
  if (!p) { d.hidden = true; return; }
  const U = Object.fromEntries(S.data.Utwory.map(u => [u.id, u]));
  const ids = plTracks(p);
  d.hidden = false;
  d.innerHTML = `<h2>${esc(p.nazwa)}</h2><div class="it">${ids.map((id, i) => {
    const u = U[id];
    return `<div class="pl-tr" data-i="${i}"><span class="x">${i + 1}. ${u ? esc(u.wykonawca) + ' – ' + esc(u.tytul) + (u.bpm ? ' · ' + esc(u.bpm) + ' BPM' : '') : '(utwór usunięty: ' + esc(id) + ')'}</span>
      ${u ? `<a class="td" href="${esc(links(u).web)}" target="_blank" rel="noopener" style="background:#000;color:#fff;padding:6px 8px;border-radius:6px;text-decoration:none;font-size:13px">TIDAL</a>` : ''}
      <button data-act="up" aria-label="W górę">↑</button><button data-act="down" aria-label="W dół">↓</button><button data-act="rm" aria-label="Usuń z playlisty">✕</button></div>`;
  }).join('') || '<p class="muted">Playlista jest pusta.</p>'}</div>
  <div class="row"><button id="pl-close">Zamknij</button></div>`;
}

function renderStatus() {
  const on = navigator.onLine;
  $('st-net').innerHTML = on ? '<span class="on">● online</span>' : '<span class="off">● offline</span>';
  $('st-q').textContent = S.queue.length;
  $('st-sync').textContent = S.cfg.url ? (S.lastSync ? 'synchr. ' + new Date(S.lastSync).toLocaleString('pl-PL') : 'nie synchronizowano') : 'brak połączenia z arkuszem (Ustawienia)';
}
/* ---------- Moje płyty ---------- */
const allKol = () => KOL.flatMap(k => live(k.table).map(r => ({ ...r, _t: k.table })));
function renderPlyty() {
  const A = allKol();
  fillSelect('k-gat', uniq(A.map(r => r.gatunek)), 'wszystkie');
  const q = low($('qk').value).trim(), t = $('k-typ').value, g = $('k-gat').value, sort = $('k-sort').value;
  const txt = (x, y) => String(x || '').localeCompare(String(y || ''), 'pl');
  const L = A.filter(r => (!t || r._t === t) && (!g || r.gatunek === g) &&
      (!q || fieldsKol(r._t).some(([k]) => low(r[k]).includes(q))))
    .sort((a, b) => sort === 'data' ? txt(b['data zakupu'], a['data zakupu']) : sort === 'album' ? txt(a.album, b.album)
      : txt(a.wykonawca, b.wykonawca) || txt(a.album, b.album));
  const suma = L.reduce((s, r) => s + (num(r['cena zakupu (zł)']) || 0), 0);
  $('k-info').textContent = A.length
    ? `Pozycji: ${L.length} z ${A.length} (${KOL.map(k => k.label + ': ' + live(k.table).length).join(', ')}). Suma cen zakupu pokazanych: ${suma.toLocaleString('pl-PL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} zł.`
    : 'Brak płyt w tym urządzeniu. Połącz aplikację z arkuszem w zakładce Ustawienia.';
  if (CARDS.busy) $('k-info').textContent += ' Pobieram okładki…';
  else if (CARDS.err) $('k-info').textContent += ' Okładki: ' + CARDS.err + '.';
  const tag = (v, p = '') => v ? `<span class="tag">${p}${esc(v)}</span>` : '';
  $('k-list').innerHTML = L.map(r => {
    const s = enc([r.wykonawca, r.album].filter(Boolean).join(' '));
    const cov = coverOf(r, 'small');
    return `<li class="it pl" tabindex="0" data-id="${esc(r.id)}" data-t="${esc(r._t)}">${cov ? `<img class="mini" src="${esc(cov)}" alt="" loading="lazy">` : '<div class="mini nocov">♪</div>'}<div class="x"><div class="t">${esc(r.album || '(bez tytułu)')}</div>
      <div class="m">${esc(r.wykonawca)}${r['rok wydania egzemplarza'] ? ' (' + esc(r['rok wydania egzemplarza']) + ')' : ''}</div>
      <div class="tags"><span class="tag b">${kolOf(r._t).label}${r['liczba płyt'] > 1 ? ' × ' + esc(r['liczba płyt']) : ''}</span>${tag(r.gatunek)}${tag(r['wytwórnia'])}${tag(r['numer katalogowy'], 'nr ')}${tag(r['stan płyty'], 'płyta: ')}${tag(r['stan okładki'], 'okładka: ')}${tag(r['cena zakupu (zł)'] && String(r['cena zakupu (zł)']).replace('.', ',') + ' zł')}${tag(r['data zakupu'], 'kupiona ')}</div>
      ${r.uwagi ? `<div class="m">${esc(r.uwagi)}</div>` : ''}
      <div class="acts"><a href="https://tidal.com/search?q=${s}" target="_blank" rel="noopener">Szukaj w TIDAL</a><a href="https://www.youtube.com/results?search_query=${s}" target="_blank" rel="noopener">Szukaj w YouTube</a><button data-act="edit-k">Edytuj</button></div></div></li>`;
  }).join('');
}
function renderAll() { renderPlyty(); renderFilters(); renderUtwory(); renderAlbumy(); renderPlaylisty(); renderStatus(); }

function toast(t) { const el = $('toast'); el.textContent = t; el.classList.add('show'); clearTimeout(toast.h); toast.h = setTimeout(() => el.classList.remove('show'), 2600); }

/* ---------- Edycja (okno dialogowe) ---------- */
let dlgCtx = null;
function openEdit(table, row) {
  const K = kolOf(table);
  const fields = K ? fieldsKol(table) : table === 'Utwory' ? F_UTW : table === 'Albumy' ? F_ALB : [['nazwa', 'Nazwa'], ['opis', 'Opis', 'wide']];
  const isNew = !row;
  row = row ? { ...row } : K ? { id: newId(K.prefix) } : { id: newId(table[0].toLowerCase()), zrodlo: table === 'Playlisty' ? undefined : 'ręcznie', utwory: '' };
  dlgCtx = { table, row, fields };
  $('dlg-title').textContent = (isNew ? 'Nowy: ' : 'Edycja: ') + (K ? K.one : ({ Utwory: 'utwór', Albumy: 'album', Playlisty: 'playlista' })[table]);
  $('dlg-body').innerHTML = fields.map(([k, n, w]) => `<label class="${w || ''}">${esc(n)}${k === 'uwagi' || k === 'opis'
    ? `<textarea id="e-${k}">${esc(row[k] ?? '')}</textarea>`
    : `<input id="e-${k}" value="${esc(row[k] ?? '')}" ${k === 'bpm' || k === 'rok' ? 'inputmode="numeric"' : ''} list="${k === 'charakter' ? 'dl-char' : k === 'wykonawca' ? 'dl-wyk' : k === 'gatunek' ? 'dl-gat' : ''}">`}</label>`).join('') +
    `<datalist id="dl-char">${uniq([...CHAR_PRESET, ...live('Utwory').flatMap(chars)]).map(v => `<option value="${esc(v)}">`).join('')}</datalist>
     <datalist id="dl-wyk">${uniq(live('Utwory').concat(live('Albumy'), allKol()).map(a => a.wykonawca)).map(v => `<option value="${esc(v)}">`).join('')}</datalist>
     <datalist id="dl-gat">${uniq(live('Utwory').concat(allKol()).map(u => u.gatunek)).map(v => `<option value="${esc(v)}">`).join('')}</datalist>`;
  $('dlg-del').hidden = isNew;
  $('dlg').showModal();
  setTimeout(() => $('e-' + fields[0][0])?.focus(), 50);
}
$('dlg-form').addEventListener('submit', e => {
  e.preventDefault();
  const { table, row, fields } = dlgCtx;
  fields.forEach(([k]) => { row[k] = $('e-' + k).value.trim(); });
  if (row.bpm && num(row.bpm) == null) { toast('BPM musi być liczbą'); return; }
  if (table === 'Utwory' && !row.tytul) { toast('Podaj tytuł'); return; }
  if ((table === 'Albumy' || kolOf(table)) && !row.album) { toast('Podaj nazwę albumu'); return; }
  if (table === 'Playlisty' && !row.nazwa) { toast('Podaj nazwę playlisty'); return; }
  const before = kolOf(table) && S.data[table].find(r => r.id === row.id);
  if (before && (before.wykonawca !== row.wykonawca || before.album !== row.album)) row.deezer_id = '';
  row._deleted = '';
  saveRow(table, row); $('dlg').close(); toast('Zapisano');
});
$('dlg-cancel').onclick = () => $('dlg').close();
$('dlg-del').onclick = () => {
  const { table, row } = dlgCtx;
  if ($('dlg-del').dataset.sure !== '1') { $('dlg-del').dataset.sure = '1'; $('dlg-del').textContent = 'Na pewno usunąć?'; return; }
  $('dlg-del').dataset.sure = ''; $('dlg-del').textContent = 'Usuń';
  row._deleted = '1'; saveRow(table, row); $('dlg').close(); toast('Usunięto');
};
$('dlg').addEventListener('close', () => { $('dlg-del').dataset.sure = ''; $('dlg-del').textContent = 'Usuń'; });

/* ---------- Playlisty ---------- */
let pickId = null;
function openPick(uid) {
  pickId = uid;
  const P = live('Playlisty');
  $('pick-body').innerHTML = (P.map(p => `<button class="pk" data-id="${esc(p.id)}" style="display:block;width:100%;text-align:left;margin:4px 0">${esc(p.nazwa)} (${plTracks(p).length})</button>`).join('') || '<p class="muted">Brak playlist.</p>') +
    `<div class="row"><input id="pk-new" placeholder="Nazwa nowej playlisty"><button id="pk-add" class="pri">Utwórz i dodaj</button></div>`;
  $('pick').showModal();
}
$('pick-body').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  let p;
  if (b.id === 'pk-add') {
    const n = $('pk-new').value.trim(); if (!n) { toast('Podaj nazwę'); return; }
    p = { id: newId('p'), nazwa: n, opis: '', utwory: '', _deleted: '' };
  } else if (b.classList.contains('pk')) p = { ...live('Playlisty').find(x => x.id === b.dataset.id) };
  if (!p) return;
  const ids = plTracks(p);
  if (ids.includes(pickId)) { toast('Ten utwór już jest na playliście'); return; }
  ids.push(pickId); p.utwory = ids.join(';');
  saveRow('Playlisty', p); $('pick').close(); toast('Dodano do: ' + p.nazwa);
});
$('pick-close').onclick = () => $('pick').close();

$('p-detail').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.id === 'pl-close') { S.openPl = null; renderPlaylisty(); return; }
  const tr = b.closest('.pl-tr'); if (!tr) return;
  const p = { ...live('Playlisty').find(x => x.id === S.openPl) }, ids = plTracks(p), i = +tr.dataset.i;
  if (b.dataset.act === 'up' && i > 0) [ids[i - 1], ids[i]] = [ids[i], ids[i - 1]];
  else if (b.dataset.act === 'down' && i < ids.length - 1) [ids[i + 1], ids[i]] = [ids[i], ids[i + 1]];
  else if (b.dataset.act === 'rm') ids.splice(i, 1);
  else return;
  p.utwory = ids.join(';'); saveRow('Playlisty', p);
});

/* ---------- Zdarzenia list ---------- */
document.addEventListener('click', e => {
  const b = e.target.closest('button[data-act]'); if (!b || b.closest('#p-detail')) return;
  const id = b.closest('[data-id]')?.dataset.id, act = b.dataset.act;
  if (act === 'edit-k') { const t = b.closest('[data-t]').dataset.t; openEdit(t, S.data[t].find(r => r.id === id)); }
  if (act === 'edit-u') openEdit('Utwory', S.data.Utwory.find(r => r.id === id));
  if (act === 'edit-a') openEdit('Albumy', S.data.Albumy.find(r => r.id === id));
  if (act === 'edit-p') openEdit('Playlisty', S.data.Playlisty.find(r => r.id === id));
  if (act === 'to-pl') openPick(id);
  if (act === 'open-p') { S.openPl = id; renderPlaylisty(); $('p-detail').scrollIntoView({ behavior: 'smooth' }); }
});
$('add-w').onclick = () => openEdit('Moje winyle');
$('add-cd').onclick = () => openEdit('Moje CD');
['qk', 'k-typ', 'k-gat', 'k-sort'].forEach(id => $(id).addEventListener('input', renderPlyty));
$('add-u').onclick = () => openEdit('Utwory');
$('add-a').onclick = () => openEdit('Albumy');
$('add-p').onclick = () => openEdit('Playlisty');
document.querySelectorAll('nav button').forEach(b => b.onclick = () => {
  document.querySelectorAll('nav button').forEach(x => x.classList.toggle('on', x === b));
  ['plyty', 'utwory', 'albumy', 'playlisty', 'ustawienia'].forEach(v => $('v-' + v).hidden = v !== b.dataset.v);
  try { localStorage.setItem('bm_view', b.dataset.v); } catch (e) {}
});
['q', 'f-gat', 'f-wyk', 'f-char', 'f-dek', 'f-fmt', 'f-src', 'f-bmin', 'f-bmax'].forEach(id => $(id).addEventListener('input', renderUtwory));
$('qa').addEventListener('input', renderAlbumy);
$('f-clear').onclick = () => { ['q', 'f-gat', 'f-wyk', 'f-char', 'f-dek', 'f-fmt', 'f-src', 'f-bmin', 'f-bmax'].forEach(id => $(id).value = ''); renderUtwory(); };

/* ---------- Synchronizacja z Apps Script ---------- */
let syncing = false, syncT = null;
const syncSoon = () => { clearTimeout(syncT); syncT = setTimeout(sync, 1500); };
async function api(method, params, body) {
  const u = new URL(S.cfg.url);
  if (method === 'GET') { Object.entries(params).forEach(([k, v]) => u.searchParams.set(k, v)); u.searchParams.set('token', S.cfg.token); }
  const r = await fetch(u, method === 'GET' ? { cache: 'no-store' } :
    { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ ...body, token: S.cfg.token }) });
  const j = await r.json();
  if (!j.ok) throw new Error(j.error || 'błąd API');
  return j;
}
/* Arkusz jest wzorcem: przyjmujemy cały jego obraz, zachowując tylko zmiany jeszcze niewysłane. */
function merge(table, rows) {
  const pend = S.queue.filter(c => c.table === table).map(c => c.row);
  const ids = new Set(pend.map(r => r.id));
  S.data[table] = rows.filter(r => !ids.has(r.id)).concat(pend);
}
async function sync(manual) {
  if (syncing || !S.cfg.url || !S.cfg.token) { renderStatus(); return; }
  if (!navigator.onLine) { renderStatus(); return; }
  syncing = true;
  try {
    if (S.queue.length) {
      const batch = S.queue.slice(0, 200);
      await api('POST', null, { action: 'push', changes: batch });
      S.queue = S.queue.filter(c => !batch.includes(c));
    }
    const j = await api('GET', { action: 'pull' });
    TABLES.forEach(t => { if (j.data[t]) merge(t, j.data[t]); });
    $('s-msg').textContent = '';
    S.lastSync = j.time;
    await persist(); renderAll(); fillCards();
    if (manual) toast('Zsynchronizowano');
  } catch (e) {
    $('s-msg').textContent = 'Synchronizacja nieudana: ' + e.message;
    if (manual) toast('Błąd synchronizacji: ' + e.message);
  } finally { syncing = false; renderStatus(); }
}

/* ---------- Ustawienia ---------- */
$('s-save').onclick = async () => {
  S.cfg = { url: $('s-url').value.trim(), token: $('s-token').value.trim() };
  await kvSet('cfg', S.cfg); toast('Zapisano ustawienia'); renderStatus(); sync(true);
};
$('s-test').onclick = async () => {
  S.cfg = { url: $('s-url').value.trim(), token: $('s-token').value.trim() };
  $('s-msg').textContent = 'Sprawdzam…';
  try { const j = await api('GET', { action: 'ping' }); $('s-msg').textContent = 'Połączenie OK. Wersja API ' + j.version + '.'; }
  catch (e) { $('s-msg').textContent = 'Brak połączenia: ' + e.message; }
};
$('s-sync').onclick = () => sync(true);
$('s-link').onclick = async () => {
  if (!S.cfg.url || !S.cfg.token) { toast('Najpierw zapisz adres i token'); return; }
  const link = location.origin + location.pathname + '#' + new URLSearchParams({ u: S.cfg.url, t: S.cfg.token });
  try { await navigator.clipboard.writeText(link); toast('Skopiowano link. Wyślij go tylko do siebie.'); }
  catch (e) { $('s-msg').textContent = link; }
};
$('s-export').onclick = () => {
  const blob = new Blob([JSON.stringify({ app: 'biblioteka-muzyczna', version: VERSION, exported: nowIso(), data: S.data }, null, 1)], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'biblioteka_muzyczna_eksport.json'; a.click();
};

/* Import: eksport tej aplikacji albo drzewo gatunki → wykonawcy → albumy → utwory (nazwy pól rozpoznawane elastycznie). */
const pick = (o, re) => { for (const k of Object.keys(o)) if (re.test(k) && (typeof o[k] !== 'object' || o[k] === null)) return o[k]; return ''; };
const pickArr = (o, re) => { for (const k of Object.keys(o)) if (re.test(k) && Array.isArray(o[k])) return o[k]; return null; };
const name = o => typeof o === 'string' ? o : pick(o, /^(nazwa|name|tytul|tytuł|title)$/i);
const yesNo = v => v === true ? 'tak' : v === false ? 'nie' : (v ?? '') === '' ? '' : String(v);
function importTree(j) {
  const out = { Utwory: [], Albumy: [] };
  const fmtVal = (o, re) => { const v = Object.entries(o).find(([k]) => re.test(k)); if (!v) return ['', '']; const x = v[1];
    if (x && typeof x === 'object') return [yesNo(x.dostepny ?? x.dostępny ?? x.available ?? 'tak'), x.link || x.url || '']; return [yesNo(x), '']; };
  const walkAlbum = (al, ctx) => {
    const aid = newId('a');
    const [wy, wyl] = fmtVal(al, /^(winyl|vinyl|lp)/i), [cd, cdl] = fmtVal(al, /^cd/i), [dv, dvl] = fmtVal(al, /^dvd/i);
    const a = { id: aid, wykonawca: ctx.wyk, album: name(al), rok: String(pick(al, /^(rok|year)$/i) || ''), gatunek: ctx.gat,
      winyl: wy, winyl_link: wyl, cd, cd_link: cdl, dvd_koncert: dv, dvd_link: dvl,
      empik_url: pick(al, /empik.*(url|link)|^empik$/i), allegro_url: pick(al, /allegro/i), tidal_url: pick(al, /tidal/i),
      empik_panorama: String(pick(al, /panorama/i) || ''), empik_inne_poznan: String(pick(al, /poznan|poznań/i) || ''),
      data_sprawdzenia: String(pick(al, /data|sprawdz/i) || ''), uwagi: String(pick(al, /uwagi|opis|note/i) || ''), zrodlo: 'biblioteka_plyt.json', _deleted: '' };
    out.Albumy.push(a);
    (pickArr(al, /utw|track|songs/i) || []).forEach(t => {
      const o = typeof t === 'string' ? { tytul: t } : t;
      out.Utwory.push({ id: newId('u'), tytul: name(o), wykonawca: ctx.wyk, album: a.album, album_id: aid, rok: a.rok, gatunek: ctx.gat,
        podgatunek: String(pick(o, /podgat/i) || ''), charakter: [].concat(o.charakter || o.character || '').join(', '),
        bpm: String(pick(o, /bpm|tempo/i) || ''), czas: String(pick(o, /czas|duration|dlug/i) || ''), tidal_url: pick(o, /tidal/i),
        zrodlo: 'biblioteka_plyt.json', uwagi: String(pick(o, /uwagi|opis|note/i) || ''), _deleted: '' });
    });
  };
  const walk = (node, ctx) => {
    if (Array.isArray(node)) { node.forEach(n => walk(n, ctx)); return; }
    if (!node || typeof node !== 'object') return;
    const g = pickArr(node, /gatun|genre/i), w = pickArr(node, /wykonaw|artist|zesp/i), a = pickArr(node, /album|plyt|płyt|discograph/i);
    if (g) g.forEach(x => walk(x, { ...ctx, gat: name(x) || ctx.gat }));
    if (w) w.forEach(x => walk(x, { ...ctx, wyk: name(x) || ctx.wyk }));
    if (a) a.forEach(x => walkAlbum(x, ctx));
    if (!g && !w && !a) Object.entries(node).forEach(([k, v]) => {   // np. {"Rock": {"Pink Floyd": [...]}}
      if (v && typeof v === 'object') walk(v, !ctx.gat ? { ...ctx, gat: k } : !ctx.wyk ? { ...ctx, wyk: k } : ctx);
    });
  };
  walk(j, { gat: '', wyk: '' });
  return out;
}
$('s-file').addEventListener('change', async e => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const j = JSON.parse(await f.text());
    const got = j.app === 'biblioteka-muzyczna' ? j.data : importTree(j);
    let n = 0;
    for (const t of TABLES) for (const r of (got[t] || [])) {
      const dup = t === 'Utwory' ? live('Utwory').some(u => low(u.tytul) === low(r.tytul) && low(u.wykonawca) === low(r.wykonawca) && low(u.album) === low(r.album))
        : t === 'Albumy' ? live('Albumy').some(a => low(a.album) === low(r.album) && low(a.wykonawca) === low(r.wykonawca)) : live('Playlisty').some(p => p.id === r.id);
      if (dup) continue;
      r._updated = nowIso(); S.data[t].push(r); S.queue.push({ table: t, row: { ...r } }); n++;
    }
    await persist(); renderAll(); syncSoon();
    $('s-imp').textContent = `Zaimportowano ${n} nowych pozycji (utwory: ${(got.Utwory || []).length}, albumy: ${(got.Albumy || []).length} w pliku; duplikaty pominięto). Sprawdź poprawność na liście.`;
  } catch (err) { $('s-imp').textContent = 'Nie udało się odczytać pliku: ' + err.message; }
  e.target.value = '';
});

/* ---------- Samoczynna aktualizacja: nowa wersja instaluje się i sama przeładowuje aplikację ---------- */
function autoUpdate() {
  const sw = navigator.serviceWorker, had = !!sw.controller;
  let pending = false, done = false;
  const reload = () => { if (pending && !done && !document.querySelector('dialog[open]')) { done = true; location.reload(); } };
  sw.addEventListener('controllerchange', () => { if (had) { pending = true; reload(); } });
  sw.register('sw.js', { updateViaCache: 'none' }).then(reg => {
    reg.update().catch(() => {});
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { reg.update().catch(() => {}); reload(); } });
  }).catch(() => {});
}

/* ---------- Start (po wczytaniu karty.js) ---------- */
addEventListener('online', () => { renderStatus(); sync(); });
addEventListener('offline', renderStatus);
addEventListener('DOMContentLoaded', async () => {
  $('ver').textContent = VERSION;
  await idbOpen();
  S.data = (await kvGet('data')) || S.data;
  TABLES.forEach(t => S.data[t] = S.data[t] || []);
  S.queue = (await kvGet('queue')) || [];
  S.cfg = (await kvGet('cfg')) || S.cfg;
  S.lastSync = (await kvGet('lastSync')) || '';
  const h = new URLSearchParams(location.hash.slice(1));
  if (h.get('u') && h.get('t') && /^https:\/\/script\.google\.com\//.test(h.get('u'))) {
    S.cfg = { url: h.get('u'), token: h.get('t') }; await kvSet('cfg', S.cfg); history.replaceState(null, '', location.pathname); toast('Połączono z arkuszem');
  }
  $('s-url').value = S.cfg.url; $('s-token').value = S.cfg.token;
  try { const v = localStorage.getItem('bm_view'); if (v) document.querySelector(`nav button[data-v="${v}"]`)?.click(); } catch (e) {}
  CARDS.map = (await kvGet('cards')) || {};
  renderAll();
  sync(); fillCards();
  setInterval(() => { if (!document.hidden) sync(); }, 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
  if ('serviceWorker' in navigator) autoUpdate();
});
