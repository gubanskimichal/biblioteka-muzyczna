/* Biblioteka muzyczna – narzędzia: sklepy, stan każdej płyty, kadrowanie zdjęć, czytnik kodów kreskowych. */

/* ---------- Sklepy i „gdzie kupiłem” ---------- */
const SHOP_NAMES = ['Allegro', 'Empik', 'Winylownia.pl', 'Pyra Winyl', 'Longplay Vinyl Shop & Cafe', 'Perola Records'];
const myShops = () => live('Sklepy').slice().sort((a, b) => txt(a.nazwa, b.nazwa));
/* Najpierw miejsca już używane (od najczęstszych), potem Twoje sklepy i sklepy wbudowane. */
function shopSuggestions() {
  const n = {};
  allKol().forEach(r => { const m = String(r['miejsce zakupu'] || '').trim(); if (m) n[m] = (n[m] || 0) + 1; });
  const hist = Object.keys(n).sort((a, b) => n[b] - n[a] || txt(a, b));
  const seen = new Set(hist.map(low));
  return hist.concat(myShops().map(s => s.nazwa).concat(SHOP_NAMES).filter(x => !seen.has(low(x)) && seen.add(low(x))));
}
function addShop(nazwa, adres) {
  nazwa = String(nazwa || '').trim(); adres = String(adres || '').trim();
  if (!nazwa) { toast('Podaj nazwę sklepu'); return false; }
  if (adres && !/^https?:\/\//i.test(adres)) adres = 'https://' + adres;
  adres = adres.replace(/^http:/i, 'https:');
  const old = myShops().find(s => low(s.nazwa) === low(nazwa));
  saveRow('Sklepy', { id: old ? old.id : newId('s'), nazwa, adres: adres || (old ? old.adres : ''), _deleted: '' });
  toast('Zapisano sklep: ' + nazwa);
  return true;
}
const customShopLinks = q => myShops().filter(s => https(s.adres)).map(s => ext(s.adres.replace(/\{szukaj\}/g, q), esc(s.nazwa))).join('');
function renderShops() {
  $('sh-list').innerHTML = myShops().map(s => `<li class="pl-tr" data-sid="${esc(s.id)}"><span class="x">${esc(s.nazwa)}<br><small class="muted">${esc(s.adres || 'bez adresu strony')}</small></span><button type="button" aria-label="Usuń sklep">✕</button></li>`).join('');
}

/* Ściągawka do stanów. Opisy skrócone ze źródeł podanych na dole. */
const GRADE_HELP = [
  ['M – Mint, idealny', 'nieużywana, często w folii, bez żadnych śladów', 'jak nowa'],
  ['NM – Near Mint, prawie idealny', 'grana kilka razy, bez widocznego zużycia', 'prawie bez śladów, bez pisania i zagnieceń'],
  ['EX – Excellent, świetny (skala brytyjska)', 'ślady grania, drobne ryski widoczne pod mocnym światłem, dźwięk prawie bez strat', 'lekkie zużycie lub zagniecenia'],
  ['VG+ – Very Good Plus, bardzo dobry z plusem', 'lekkie rysy, których nie słychać', 'lekkie przetarcia na krawędziach'],
  ['VG – Very Good, bardzo dobry', 'widoczne rysy, słychać trzaski w cichych miejscach, nie przeskakuje', 'większe zużycie, może być pęknięta krawędź'],
  ['G+ – Good Plus, dobry z plusem', 'mocne ślady, stałe trzaski, zużyte rowki', '–'],
  ['G – Good, dobry (w praktyce słaby)', 'duże zużycie, wyraźnie gorszy dźwięk', 'przetarcia w kształcie płyty, zagięcia, pęknięty grzbiet'],
  ['P – Poor, zły', 'może przeskakiwać lub nie grać', 'podarta, niekompletna lub jej brak']];
const gradeHelp = () => `<details class="wide"><summary>? Co oznaczają stany (M, NM, EX, VG…)</summary>
  <p class="muted">W aplikacji „Stan płyty” to sam krążek, a „Stan okładki” to koperta lub okładka. W ogłoszeniach zapis typu VG+/G+ najczęściej znaczy płyta/okładka, ale niektóre sklepy brytyjskie podają najpierw okładkę. Sprawdź zasadę sprzedawcy.</p>
  <table class="kv">${GRADE_HELP.map(([g, d, s]) => `<tr><td><b>${g}</b></td><td>Płyta: ${d}.<br>Okładka: ${s}.</td></tr>`).join('')}</table>
  <p class="muted">Plus przy ocenie (np. EX+) sprzedawcy dopisują dla stanu trochę lepszego niż sama litera; w użytych źródłach EX+ nie ma osobnego opisu. Źródła: ${ext('https://musicgoldmine.com/pages/music-media-grading-guide', 'Goldmine')}, ${ext('https://www.mylegendvinyl.co.uk/record-grading/', 'My Legend Vinyl')}, ${ext('https://atlasrecords.co.uk/pages/grading', 'Atlas Records')}.</p></details>`;

/* Dodatki w oknie edycji płyty: stan każdej płyty w albumie i lista miejsc zakupu. */
function enhanceEdit(row) {
  const stan = $('e-stan płyty'), ile = $('e-liczba płyt'), miejsce = $('e-miejsce zakupu');
  /* Data zakupu: kalendarz z wyborem (starszy zapis w innym formacie zostaje jako tekst). */
  const data = $('e-data zakupu');
  if (/^(\d{4}-\d{2}-\d{2})?$/.test(data.value)) {
    data.type = 'date';
    data.addEventListener('click', () => { try { data.showPicker(); } catch (e) {} });
  }
  /* Tatowa kolekcja: chowamy cenę i datę zakupu (wpisane wcześniej wartości zostają w arkuszu). */
  const tata = $('e-tatowa kolekcja');
  const hideBuy = () => ['data zakupu', 'cena zakupu (zł)'].forEach(k => { $('e-' + k).closest('label').hidden = tata.checked; });
  tata.addEventListener('change', hideBuy); hideBuy();
  const block = after => { const d = document.createElement('div'); d.className = 'wide'; after.closest('label').after(d); return d; };
  const box = block(stan);
  const draw = () => {
    const c = row.wykonawca ? cardOf(row) : null;
    const n = Math.min(20, parseInt(ile.value, 10) || (c && c.mb && c.mb.discs) || 1);
    stan.closest('label').hidden = n > 1;
    if (n < 2) { box.innerHTML = ''; return; }
    const parts = {};
    String(stan.value).split(';').forEach(p => { const m = p.match(/^\s*(\d+):\s*(.*?)\s*$/); if (m) parts[m[1]] = m[2]; else if (p.trim() && !parts[1]) parts[1] = p.trim(); });
    box.innerHTML = '<div class="grid">' + Array.from({ length: n }, (_, i) => `<label>Stan płyty ${i + 1} z ${n}<input data-disc="${i + 1}" list="dl-stan" value="${esc(parts[i + 1] || '')}"></label>`).join('') + '</div>';
  };
  box.addEventListener('input', () => { stan.value = [...box.querySelectorAll('[data-disc]')].filter(x => x.value.trim()).map(x => x.dataset.disc + ': ' + x.value.trim()).join('; '); });
  ile.addEventListener('input', draw);
  draw();
  block($('e-stan okładki')).innerHTML = gradeHelp();
  const chips = block(miejsce);
  const drawChips = () => {
    chips.innerHTML = '<div class="chips">' + shopSuggestions().map(s => `<button type="button" data-shop="${esc(s)}">${esc(s)}</button>`).join('') +
      '<button type="button" data-newshop="1">+ Dodaj wpisany sklep do listy</button></div>';
  };
  chips.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.shop) miejsce.value = b.dataset.shop;
    else if (addShop(miejsce.value)) drawChips();
  });
  drawChips();
}

/* ---------- Kadrowanie i obracanie własnych zdjęć ---------- */
let crop = null;
async function openCrop(rec, id) {
  const p = (await getPhotos(rec)).find(x => x.id === id); if (!p) return;
  const img = new Image();
  img.onload = () => {
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
    c.getContext('2d').drawImage(img, 0, 0);
    crop = { rec, id, src: c, box: [0, 0, 1, 1], changed: false };
    $('crop').showModal(); drawCrop();
  };
  img.src = p.data;
}
function drawCrop() {
  const v = $('crop-view'), s = crop.src;
  v.width = s.width; v.height = s.height; v.getContext('2d').drawImage(s, 0, 0);
  placeCrop();
}
function placeCrop() {
  const [x0, y0, x1, y1] = crop.box;
  Object.assign($('crop-box').style, { left: x0 * 100 + '%', top: y0 * 100 + '%', width: (x1 - x0) * 100 + '%', height: (y1 - y0) * 100 + '%' });
}
function rotateCrop(dir) {
  const s = crop.src, c = document.createElement('canvas'), g = (c.width = s.height, c.height = s.width, c.getContext('2d'));
  g.translate(c.width / 2, c.height / 2); g.rotate(dir * Math.PI / 2); g.drawImage(s, -s.width / 2, -s.height / 2);
  crop.src = c; crop.box = [0, 0, 1, 1]; crop.changed = true; drawCrop();
}
async function saveCrop() {
  const [x0, y0, x1, y1] = crop.box, s = crop.src;
  if (crop.changed) {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round((x1 - x0) * s.width)); c.height = Math.max(1, Math.round((y1 - y0) * s.height));
    c.getContext('2d').drawImage(s, x0 * s.width, y0 * s.height, c.width, c.height, 0, 0, c.width, c.height);
    await replacePhoto(crop.rec, crop.id, c.toDataURL('image/jpeg', 0.88));
    toast('Zapisano zdjęcie');
  }
  $('crop').close(); if ($('card').open) renderCard(); renderAll();
}
function initCrop() {
  const area = $('crop-area');
  let drag = null;
  area.addEventListener('pointerdown', e => {
    const r = area.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    const h = e.target.dataset.h;
    drag = { h: h || (e.target.id === 'crop-box' ? 'move' : ''), x, y, box: crop.box.slice() };
    if (drag.h) { area.setPointerCapture(e.pointerId); e.preventDefault(); }
  });
  area.addEventListener('pointermove', e => {
    if (!drag || !drag.h) return;
    const r = area.getBoundingClientRect(), dx = (e.clientX - r.left) / r.width - drag.x, dy = (e.clientY - r.top) / r.height - drag.y;
    let [x0, y0, x1, y1] = drag.box;
    const cl = (v, a, b) => Math.min(b, Math.max(a, v));
    if (drag.h === 'move') { const w = x1 - x0, h = y1 - y0; x0 = cl(x0 + dx, 0, 1 - w); y0 = cl(y0 + dy, 0, 1 - h); x1 = x0 + w; y1 = y0 + h; }
    else {
      if (drag.h.includes('w')) x0 = cl(x0 + dx, 0, x1 - .08);
      if (drag.h.includes('e')) x1 = cl(x1 + dx, x0 + .08, 1);
      if (drag.h.includes('n')) y0 = cl(y0 + dy, 0, y1 - .08);
      if (drag.h.includes('s')) y1 = cl(y1 + dy, y0 + .08, 1);
    }
    crop.box = [x0, y0, x1, y1]; crop.changed = true; placeCrop();
  });
  area.addEventListener('pointerup', () => drag = null);
  area.addEventListener('pointercancel', () => drag = null);
  $('crop-l').onclick = () => rotateCrop(-1);
  $('crop-r').onclick = () => rotateCrop(1);
  $('crop-ok').onclick = saveCrop;
  $('crop-no').onclick = () => $('crop').close();
}

/* ---------- Kod kreskowy: skanowanie kamerą na żywo i wpisywanie cyfr ---------- */
let scanStream = null, scanUi = null;
function stopScan() {
  if (scanStream) scanStream.getTracks().forEach(t => t.stop());
  scanStream = null;
  if (scanUi) { scanUi.video.hidden = true; scanUi.button.textContent = 'Skanuj kod kreskowy'; scanUi = null; }
}
/* Czytnik: wbudowany w przeglądarkę (np. Chrome na Androidzie), a gdy go brak (np. Windows, iPhone) – biblioteka zxing.js. */
let zxing = null;
const loadZxing = () => zxing || (zxing = new Promise((ok, no) => {
  const s = document.createElement('script'); s.src = 'zxing.js'; s.onload = () => ok(window.ZXing);
  s.onerror = () => { zxing = null; s.remove(); no(new Error('Nie udało się wczytać czytnika kodów.')); };
  document.head.append(s);
}));
async function makeReader() {
  if ('BarcodeDetector' in window && (await BarcodeDetector.getSupportedFormats().catch(() => [])).includes('ean_13')) {
    const det = new BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e'] });
    return async v => ((await det.detect(v).catch(() => []))[0] || {}).rawValue;
  }
  const Z = await loadZxing(), F = Z.BarcodeFormat, reader = new Z.MultiFormatReader(), canvas = document.createElement('canvas'), ctx = canvas.getContext('2d', { willReadFrequently: true });
  reader.setHints(new Map([[Z.DecodeHintType.POSSIBLE_FORMATS, [F.EAN_13, F.EAN_8, F.UPC_A, F.UPC_E]], [Z.DecodeHintType.TRY_HARDER, true]]));
  return async v => {
    if (!v.videoWidth) return '';
    canvas.width = v.videoWidth; canvas.height = v.videoHeight; ctx.drawImage(v, 0, 0);
    try { return reader.decodeWithState(new Z.BinaryBitmap(new Z.HybridBinarizer(new Z.HTMLCanvasElementLuminanceSource(canvas)))).getText(); } catch (e) { return ''; }
  };
}
/* Skanowanie w dowolnym oknie: obraz z aparatu w „video”, po odczytaniu kodu wołamy onCode. */
async function scanInto(video, button, say, onCode) {
  if (scanStream) { const same = scanUi && scanUi.video === video; stopScan(); if (same) return; }
  if (!navigator.mediaDevices) { say('Ta przeglądarka nie daje dostępu do aparatu. Wpisz cyfry spod pasków.'); return; }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } } });
    if (!video.closest('dialog').open || !video.isConnected) { stream.getTracks().forEach(t => t.stop()); return; }
    scanStream = stream; scanUi = { video, button };
    video.srcObject = stream; video.hidden = false; await video.play();
    button.textContent = 'Zatrzymaj skanowanie'; say('Skieruj aparat na kod kreskowy z tyłu okładki.');
    let read;
    try { read = await makeReader(); } catch (e) { stopScan(); say(e.message); return; }
    while (scanStream === stream) {
      if (!video.isConnected) { stopScan(); return; }
      const code = await read(video);
      if (code && scanStream === stream) { stopScan(); await onCode(code); return; }
      await new Promise(r => setTimeout(r, 250));
    }
  } catch (e) { stopScan(); say('Nie mogę włączyć aparatu. Zezwól na dostęp albo wpisz cyfry kodu.'); }
}
const startScan = () => scanInto($('a-video'), $('a-scan'), addMsg, async code => { $('a-code').value = code; await findByCode(code); });
async function findByCode(code) {
  code = String(code || '').replace(/\D/g, '');
  if (code.length < 8) { addMsg('Kod kreskowy ma co najmniej 8 cyfr.'); return; }
  $('a-res').innerHTML = ''; addMsg('Kod ' + code + '. Szukam…');
  try {
    const j = await mb('release/?limit=15&query=' + enc('barcode:' + code)).catch(() => null);
    if (j && j.releases && j.releases.length) { showFound(j.releases.map(mbHit)); return; }
    const a = await dz('album/upc:' + code + '?x=1').catch(() => null);
    if (a && a.id) { showFound([{ deezer_id: String(a.id), wykonawca: a.artist && a.artist.name, album: a.title, info: a.nb_tracks + ' utw.', img: https(a.cover_medium) }]); return; }
    addMsg('Nie znam tego kodu kreskowego. Wpisz wykonawcę i album poniżej.');
  } catch (e) { addMsg(e.message); }
}

function initTools() {
  initCrop();
  $('a-scan').onclick = startScan;
  $('a-codef').onclick = () => { stopScan(); findByCode($('a-code').value); };
  $('add').addEventListener('close', stopScan);
  $('add-scan').onclick = () => { openAdd(); startScan(); };
  $('sh-add').onclick = () => { if (addShop($('sh-n').value, $('sh-a').value)) { $('sh-n').value = $('sh-a').value = ''; renderShops(); } };
  $('sh-list').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.textContent !== 'Usunąć?') { b.textContent = 'Usunąć?'; return; }
    const s = live('Sklepy').find(x => x.id === b.closest('[data-sid]').dataset.sid);
    saveRow('Sklepy', { ...s, _deleted: '1' }); renderShops();
  });
}
