/* Biblioteka muzyczna – rdzeń: pamięć, synchronizacja, edycja, ustawienia. Opracował Guban przy użyciu AI */
const VERSION = '3.2.0';
/* Kolekcja posiadanych płyt. Nowy nośnik (DVD, Blu-ray, kaseta) = nowy wpis tutaj i w Code.gs. */
const KOL = [{ table: 'Moje winyle', label: 'Winyl', one: 'płyta winylowa', prefix: 'w' }, { table: 'Moje CD', label: 'CD', one: 'płyta CD', prefix: 'cd' }];
const kolOf = t => KOL.find(k => k.table === t);
const TABLES = [...KOL.map(k => k.table), 'Utwory', 'Playlisty', 'Albumy', 'Sklepy'];
const F_WISH = [['wykonawca','Wykonawca'],['album','Album'],['numer katalogowy','Numer katalogowy'],['uwagi','Uwagi','wide'],['lista utworów','Lista utworów (jeden w wierszu, np. „A1 Tytuł 3:20”)','wide'],['okladka_url','Własna okładka – adres obrazka https (opcjonalnie)','wide']];
const GRADES = ['M','NM','EX','VG+','VG','G+','G','P'];
const fieldsKol = t => [['wykonawca','Wykonawca'],['album','Album'],['gatunek','Gatunek'],['rok wydania egzemplarza','Rok wydania egzemplarza'],
  ['wytwórnia','Wytwórnia'],['numer katalogowy','Numer katalogowy'],['kraj wydania','Kraj wydania'],['liczba płyt','Liczba płyt'],
  ...(t === 'Moje winyle' ? [['obroty (33/45/78)','Obroty (33/45/78)']] : []),
  ['mono/stereo','Mono / stereo'],['tatowa kolekcja','Tatowa kolekcja'],
  ['stan płyty','Stan płyty'],['stan okładki','Stan okładki'],['data zakupu','Data zakupu'],['cena zakupu (zł)','Cena zakupu (zł)'],['miejsce zakupu','Miejsce zakupu'],['pożyczona komu','Pożyczona komu (puste = w domu)'],['uwagi','Uwagi','wide'],['lista utworów','Lista utworów (jeden w wierszu, np. „A1 Tytuł 3:20”)','wide'],['okladka_url','Własna okładka – adres obrazka https (opcjonalnie)','wide']];
const BUY_FIELDS = ['data zakupu', 'cena zakupu (zł)', 'miejsce zakupu'];
const F_UTW = [['tytul','Tytuł'],['wykonawca','Wykonawca'],['album','Album'],['rok','Rok'],['gatunek','Gatunek'],['bpm','BPM (tempo)'],['czas','Czas (mm:ss)'],['tidal_url','Link TIDAL (https)'],['youtube','YouTube (puste = wyszukiwanie)'],['uwagi','Uwagi','wide']];

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const enc = encodeURIComponent;
const nowIso = () => new Date().toISOString();
const newId = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const num = v => { const n = parseFloat(String(v ?? '').replace(',', '.')); return isNaN(n) ? null : n; };
const low = s => String(s ?? '').toLowerCase();
const https = u => /^https:\/\//.test(String(u || '')) ? String(u) : '';
const txt = (x, y) => String(x || '').localeCompare(String(y || ''), 'pl', { numeric: true });
const uniq = a => [...new Set(a.filter(v => v !== '' && v != null))].sort(txt);
const ext = (url, label, cls = '') => url ? `<a class="${cls}" href="${esc(url)}" target="_blank" rel="noopener">${label}</a>` : '';

/* TIDAL na Androidzie (sprawdzone na telefonie): „intent:” otwiera zapisany link do albumu lub utworu, a wyszukiwanie tylko „tidal://search”. */
const isAndroid = /Android/i.test(navigator.userAgent);
function tidalLink(q, url, label = 'TIDAL') {
  const web = https(url) || 'https://tidal.com/search?q=' + enc(q);
  if (!isAndroid) return ext(web, label, 'td');
  if (!https(url)) return `<a class="td" href="${esc('tidal://search?q=' + enc(q))}">${label}</a>`;
  const href = 'intent://' + web.replace(/^https:\/\//, '') + '#Intent;scheme=https;package=com.aspiro.tidal;S.browser_fallback_url=' + enc(web) + ';end';
  return `<a class="td" href="${esc(href)}">${label}</a>`;
}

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
    if (!db) { try { localStorage.setItem('bm_' + k, JSON.stringify(v)); } catch (e) { toast('Brak miejsca w pamięci przeglądarki'); } res(); return; }
    const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k);
    t.oncomplete = () => res(); t.onerror = () => { toast('Nie udało się zapisać w urządzeniu'); res(); };
  });
}

const S = { data: Object.fromEntries(TABLES.map(t => [t, []])), queue: [], cfg: { url: '', token: '' }, lastSync: '', openPl: null };
const live = t => S.data[t].filter(r => String(r._deleted) !== '1');
const allKol = () => KOL.flatMap(k => live(k.table).map(r => ({ ...r, _t: k.table })));
async function persist() { await kvSet('data', S.data); await kvSet('queue', S.queue); await kvSet('lastSync', S.lastSync); }

function saveRow(table, row) {
  row = { ...row }; delete row._t;
  row._updated = nowIso();
  const arr = S.data[table], i = arr.findIndex(r => r.id === row.id);
  if (i >= 0) arr[i] = row; else arr.push(row);
  S.queue = S.queue.filter(c => !(c.table === table && c.row.id === row.id));
  S.queue.push({ table, row: { ...row } });
  persist(); renderAll(); syncSoon(); fillCards();
}
/* Kolejny numer płyty: w016, cd002… */
function nextId(table) {
  const p = kolOf(table).prefix, re = new RegExp('^' + p + '(\\d+)$');
  const max = S.data[table].reduce((m, r) => { const x = String(r.id).match(re); return x ? Math.max(m, +x[1]) : m; }, 0);
  return p + String(max + 1).padStart(3, '0');
}

function toast(t) { const el = $('toast'); el.textContent = t; el.classList.add('show'); clearTimeout(toast.h); toast.h = setTimeout(() => el.classList.remove('show'), 3000); }

/* ---------- Edycja (okno dialogowe) ---------- */
let dlgCtx = null;
function openEdit(table, row) {
  const K = kolOf(table);
  const fields = K ? fieldsKol(table) : table === 'Utwory' ? F_UTW : table === 'Albumy' ? F_WISH : [['nazwa', 'Nazwa'], ['opis', 'Opis', 'wide']];
  const isNew = !row;
  row = row ? { ...row } : K ? { id: nextId(table) } : { id: newId(table[0].toLowerCase()), utwory: '' };
  dlgCtx = { table, row, fields };
  $('dlg-title').textContent = (isNew ? 'Nowy: ' : 'Edycja: ') + (K ? K.one + ' (nr ' + row.id + ')' : table === 'Utwory' ? 'utwór' : table === 'Albumy' ? 'płyta do kupienia' : 'playlista');
  $('dlg-body').innerHTML = fields.map(([k, n, w]) => k === 'tatowa kolekcja'
    ? `<label class="wide check"><input type="checkbox" id="e-${k}" ${row[k] ? 'checked' : ''}> ${esc(n)} (bez ceny i daty zakupu)</label>`
    : k === 'mono/stereo' ? `<label>${esc(n)}<select id="e-${k}">${uniq(['mono', 'stereo', row[k] || '']).concat('').sort().map(v => `<option value="${esc(v)}" ${v === (row[k] || '') ? 'selected' : ''}>${esc(v || '—')}</option>`).join('')}</select></label>`
    : `<label class="${w || ''}">${esc(n)}${k === 'uwagi' || k === 'opis' || k === 'lista utworów'
    ? `<textarea id="e-${k}">${esc(row[k] ?? '')}</textarea>`
    : `<input id="e-${k}" value="${esc(row[k] ?? '')}" list="${k === 'wykonawca' ? 'dl-wyk' : k === 'gatunek' ? 'dl-gat' : k.startsWith('stan ') ? 'dl-stan' : ''}">`}</label>`).join('') +
    `<datalist id="dl-stan">${GRADES.map(v => `<option value="${v}">`).join('')}</datalist><datalist id="dl-wyk">${uniq(allKol().map(a => a.wykonawca)).map(v => `<option value="${esc(v)}">`).join('')}</datalist>
     <datalist id="dl-gat">${uniq(allKol().map(u => u.gatunek)).map(v => `<option value="${esc(v)}">`).join('')}</datalist>`;
  $('dlg-del').hidden = isNew;
  if (K) enhanceEdit(row);
  if (K || table === 'Albumy') enhanceEditSearch(table, row);
  $('dlg').showModal();
}
function initCore() {
  $('dlg-form').addEventListener('submit', e => {
    e.preventDefault();
    const { table, row, fields } = dlgCtx;
    const before = { ...row };
    fields.forEach(([k]) => { const el = $('e-' + k); row[k] = el.type === 'checkbox' ? (el.checked ? '1' : '') : el.value.trim(); });
    if (table === 'Utwory' && !row.tytul) { toast('Podaj tytuł'); return; }
    if ((kolOf(table) || table === 'Albumy') && !row.album) { toast('Podaj nazwę albumu'); return; }
    if (table === 'Playlisty' && !row.nazwa) { toast('Podaj nazwę playlisty'); return; }
    if ((kolOf(table) || table === 'Albumy') && (before.wykonawca !== row.wykonawca || before.album !== row.album)) { row.deezer_id = ''; row.mb_id = ''; }
    row._deleted = '';
    saveRow(table, row); $('dlg').close(); toast('Zapisano');
  });
  $('dlg-cancel').onclick = () => $('dlg').close();
  $('dlg-del').onclick = () => {
    const { table, row } = dlgCtx, b = $('dlg-del');
    if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Na pewno usunąć?'; return; }
    row._deleted = '1'; saveRow(table, row); $('dlg').close(); toast('Usunięto');
  };
  $('dlg').addEventListener('close', () => { $('dlg-del').dataset.sure = ''; $('dlg-del').textContent = 'Usuń'; });
  $('s-save').onclick = async () => { readCfg(); await kvSet('cfg', S.cfg); toast('Zapisano ustawienia'); renderStatus(); sync(true); };
  $('s-test').onclick = async () => {
    readCfg(); $('s-msg').textContent = 'Sprawdzam…';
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
  $('s-ai-save').onclick = async () => { await kvSet('aiKey', $('s-ai').value.trim()); toast('Zapisano klucz w tym urządzeniu'); };
  addEventListener('online', () => { renderStatus(); sync(); fillCards(); });
  addEventListener('offline', renderStatus);
  document.querySelectorAll('nav button').forEach(b => b.onclick = () => showView(b.dataset.v));
}
const readCfg = () => { S.cfg = { url: $('s-url').value.trim(), token: $('s-token').value.trim() }; };
function showView(v) {
  document.querySelectorAll('nav button').forEach(x => x.classList.toggle('on', x.dataset.v === v));
  document.querySelectorAll('main > section').forEach(s => s.hidden = s.id !== 'v-' + v);
  try { localStorage.setItem('bm_view', v); } catch (e) {}
  renderAll();
}
function renderStatus() {
  $('st-net').innerHTML = navigator.onLine ? '<span class="on">● online</span>' : '<span class="off">● offline</span>';
  $('st-q').textContent = S.queue.length;
  $('st-sync').textContent = S.cfg.url ? (S.lastSync ? 'synchr. ' + new Date(S.lastSync).toLocaleString('pl-PL') : 'nie synchronizowano') : 'brak połączenia z arkuszem (Ustawienia)';
}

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
  if (syncing || !S.cfg.url || !S.cfg.token || !navigator.onLine) { renderStatus(); return; }
  syncing = true;
  try {
    if (S.queue.length) {
      const batch = S.queue.slice(0, 200);
      await api('POST', null, { action: 'push', changes: batch });
      S.queue = S.queue.filter(c => !batch.includes(c));
    }
    const j = await api('GET', { action: 'pull' });
    const before = JSON.stringify(S.data);
    TABLES.forEach(t => { if (j.data[t]) merge(t, j.data[t]); });
    S.lastSync = j.time; await persist();
    $('s-msg').textContent = '';
    if (before !== JSON.stringify(S.data)) { renderAll(); fillCards(); }
    await syncPhotos();
    fillMedia(); // w tle: nie wstrzymuje synchronizacji
    if (manual) toast('Zsynchronizowano');
  } catch (e) {
    $('s-msg').textContent = 'Synchronizacja nieudana: ' + e.message;
    if (manual) toast('Błąd synchronizacji: ' + e.message);
  } finally { syncing = false; renderStatus(); }
}

/* ---------- Samoczynna aktualizacja ---------- */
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

/* ---------- Start (po wczytaniu pozostałych plików) ---------- */
addEventListener('DOMContentLoaded', async () => {
  initCore(); initCards(); initViews(); initTools(); initSearch(); initDiscover();
  $('ver').textContent = VERSION;
  await idbOpen();
  const d = (await kvGet('data')) || {};
  TABLES.forEach(t => S.data[t] = d[t] || []);
  S.queue = (await kvGet('queue')) || [];
  S.cfg = (await kvGet('cfg')) || S.cfg;
  S.lastSync = (await kvGet('lastSync')) || '';
  const h = new URLSearchParams(location.hash.slice(1));
  if (h.get('u') && h.get('t') && /^https:\/\/script\.google\.com\//.test(h.get('u'))) {
    S.cfg = { url: h.get('u'), token: h.get('t') }; await kvSet('cfg', S.cfg); history.replaceState(null, '', location.pathname); toast('Połączono z arkuszem');
  }
  $('s-url').value = S.cfg.url; $('s-token').value = S.cfg.token; $('s-ai').value = (await kvGet('aiKey')) || '';
  CARDS.map = (await kvGet('cards2')) || {};
  await loadPhotoIndex();
  let v = 'plyty'; try { v = localStorage.getItem('bm_view') || v; } catch (e) {}
  showView($('v-' + v) ? v : 'plyty');
  sync(); fillCards();
  setInterval(() => { if (!document.hidden) sync(); }, 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { sync(); fillCards(); } });
  if ('serviceWorker' in navigator) autoUpdate();
});
