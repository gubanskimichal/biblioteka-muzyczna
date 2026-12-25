/* Karty płyt: okładki, dane wydania i utwory z serwisu Deezer (publiczne API, bez klucza). */
/* Zapytania idą przez odizolowaną ramkę (sandbox), żeby obcy skrypt nie widział danych ani tokenu aplikacji. */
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
  /* Jedno zapytanie naraz; Deezer ogranicza liczbę zapytań (kod błędu 4), wtedy czekamy. */
  return path => {
    const p = chain.then(async () => {
      for (let i = 0; i < 3; i++) {
        const d = await once(path);
        await new Promise(r => setTimeout(r, 120));
        if (d && d.error && d.error.code === 4) { await new Promise(r => setTimeout(r, 5000)); continue; }
        if (!d || d.error) throw new Error('Deezer nie odpowiada');
        return d;
      }
      throw new Error('Deezer: za dużo zapytań');
    });
    chain = p.catch(() => {});
    return p;
  };
})();

const https = u => /^https:\/\//.test(String(u || '')) ? String(u) : '';
const norm = s => String(s || '').toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/\(.*?\)|\[.*?\]/g, ' ').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').replace(/\bthe\b/g, ' ').replace(/\s+/g, ' ').trim();
const cardKey = r => [norm(r.wykonawca), norm(r.album), r.deezer_id || ''].join('|');

async function dzSearch(r) {
  const artist = String(r.wykonawca || '').split(/[+,]| feat\. /)[0].trim();
  const seen = new Map();
  for (const q of [`${artist} ${r.album}`, `artist:"${artist}" album:"${r.album}"`]) {
    const j = await dz('search/album?limit=25&q=' + encodeURIComponent(q));
    (j.data || []).forEach(a => seen.set(a.id, a));
  }
  const arts = String(r.wykonawca || '').split(/[+,&]/).map(norm).filter(Boolean), title = norm(r.album);
  return [...seen.values()].map(a => {
    const an = norm(a.artist && a.artist.name), t = norm(a.title);
    const artOk = arts.some(x => an.includes(x) || x.includes(an));
    const ts = t === title ? 3 : t.startsWith(title + ' ') ? 2 : t.includes(title) ? 1 : 0;
    const exact = String(a.title).toLowerCase() === String(r.album).toLowerCase() ? 1 : 0;
    return { a, artOk, ts, score: (artOk ? 10 : 0) + ts * 2 + exact };
  }).sort((x, y) => y.score - x.score);
}

async function fetchCard(r) {
  const key = cardKey(r);
  let id = r.deezer_id, sure = !!r.deezer_id;
  if (!id) {
    const L = await dzSearch(r), best = L[0];
    if (!best || !best.artOk || best.ts < 2) return { key, none: true, at: Date.now() };
    id = best.a.id;
    sure = best.ts === 3 && norm(r.wykonawca) !== norm(r.album) && !/demo|single|karaoke|tribute/i.test(best.a.title) && best.a.nb_tracks > 2;
  }
  const a = await dz('album/' + encodeURIComponent(id) + '?x=1');
  const t = await dz('album/' + encodeURIComponent(id) + '/tracks?limit=200');
  return { key, sure, at: Date.now(), id: a.id, title: a.title, artist: a.artist && a.artist.name, date: a.release_date, label: a.label,
    nb: a.nb_tracks, dur: a.duration, link: https(a.link), small: https(a.cover_medium), big: https(a.cover_big),
    tracks: (t.data || []).map(x => ({ id: x.id, t: x.title, d: x.duration, disc: x.disk_number, bpm: null })) };
}

const CARDS = { map: {}, busy: false, err: '' };
const cardOf = r => { const c = CARDS.map[r.id]; return c && c.key === cardKey(r) ? c : null; };
const coverOf = (r, size) => https(r.okladka_url) || (cardOf(r) || {})[size] || '';
const saveCards = () => kvSet('cards', CARDS.map);

/* Pobiera brakujące karty po kolei; nieznalezione próbuje ponownie po tygodniu. */
async function fillCards() {
  if (CARDS.busy || !navigator.onLine) return;
  CARDS.busy = true; CARDS.err = '';
  try {
    for (;;) {
      const r = allKol().find(x => { const c = cardOf(x); return !c || (c.none && Date.now() - c.at > 7 * 864e5); });
      if (!r) break;
      CARDS.map[r.id] = await fetchCard(r);
      await saveCards(); renderPlyty();
    }
  } catch (e) { CARDS.err = e.message; }
  finally { CARDS.busy = false; renderPlyty(); }
}

/* ---------- Okno płyty ---------- */
let openCard = null; // { table, id }
const mmss = s => s ? Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0') : '–';
const rowOf = o => o && S.data[o.table].find(r => r.id === o.id && String(r._deleted) !== '1');
const ext = (url, label) => url ? `<a href="${esc(url)}" target="_blank" rel="noopener">${label}</a>` : '';

function renderCard() {
  const r = rowOf(openCard); if (!r) return;
  const c = cardOf(r), q = enc([r.wykonawca, r.album].filter(Boolean).join(' ')), img = coverOf(r, 'big');
  const own = fieldsKol(openCard.table).filter(([k]) => !['wykonawca', 'album', 'okladka_url'].includes(k) && r[k])
    .map(([k, n]) => `<tr><td>${esc(n)}</td><td>${esc(r[k])}</td></tr>`).join('');
  const found = c && !c.none;
  const discs = found && c.tracks.some(t => t.disc > 1);
  $('card-body').innerHTML = `<div class="card-top">
    <div class="card-cov">${img ? `<img src="${esc(img)}" alt="Okładka">` : '<div class="nocov">♪</div>'}
      <div class="muted">${https(r.okladka_url) ? 'okładka: Twój adres' : img ? 'okładka: Deezer' : 'brak okładki'}</div></div>
    <div class="card-info"><h2>${esc(r.wykonawca)} – <i>${esc(r.album)}</i></h2>
      <div class="tags"><span class="tag b">${kolOf(openCard.table).label}${r['liczba płyt'] > 1 ? ' × ' + esc(r['liczba płyt']) : ''}</span></div>
      ${found && !c.sure ? '<p class="warn">Dopasowanie niepewne – sprawdź okładkę i utwory, w razie czego „Zmień wydanie”.</p>' : ''}
      <table class="kv">
        <tr><td>Wydanie (Deezer)</td><td>${found ? `<i>${esc(c.title)}</i>, ${esc(c.artist)}; data w serwisie ${esc(c.date || '–')}${c.label ? '; wytwórnia ' + esc(c.label) : ''}; ${esc(c.nb)} utw., ${mmss(c.dur)}<br><span class="muted">To wydanie z serwisu – Twoja płyta może mieć inną listę utworów.</span>`
          : c && c.none ? 'nie znalazłem pewnego dopasowania – użyj „Zmień wydanie”' : 'pobieram… (potrzebny internet)'}</td></tr>
        ${own}
        <tr><td>Posłuchaj</td><td class="acts">${ext('https://tidal.com/search?q=' + q, 'TIDAL')}${found ? ext(c.link, 'Deezer') : ''}${ext('https://open.spotify.com/search/' + q, 'Spotify')}${ext('https://www.youtube.com/results?search_query=' + q, 'YouTube')}</td></tr>
        <tr><td>Sprawdź cenę</td><td class="acts">${ext('https://www.empik.com/szukaj/produkt?q=' + q, 'Empik')}${ext('https://allegro.pl/listing?string=' + q, 'Allegro')}</td></tr>
      </table></div></div>
    ${found && c.tracks.length ? `<table class="trk"><tr><th>#</th><th>Utwór</th><th>Czas</th><th title="tempo, uderzenia na minutę">BPM</th></tr>${c.tracks.map((t, i) =>
      `${discs && (i === 0 || t.disc !== c.tracks[i - 1].disc) ? `<tr><th colspan="4">Płyta ${esc(t.disc)} (wg Deezer)</th></tr>` : ''}<tr><td>${i + 1}</td><td>${esc(t.t)}</td><td>${mmss(t.d)}</td><td>${t.bpm ? Math.round(t.bpm) : t.bpm === 0 ? '–' : '…'}</td></tr>`).join('')}</table>
      <p class="muted">BPM (tempo, uderzenia na minutę) to wartość z Deezera, „–” oznacza brak danych.</p>` : ''}`;
}

/* BPM wymaga osobnego zapytania o każdy utwór, więc pobieramy je dopiero po otwarciu karty. */
async function fillBpm() {
  const o = openCard, r = rowOf(o), c = r && cardOf(r);
  if (!c || c.none) return;
  try {
    for (const t of c.tracks) {
      if (openCard !== o) break;
      if (t.bpm !== null) continue;
      const j = await dz('track/' + t.id + '?x=1');
      t.bpm = Number(j.bpm) || 0; renderCard();
    }
  } catch (e) {}
  await saveCards();
}

async function showCard(table, id) {
  openCard = { table, id };
  renderCard(); if (!$('card').open) $('card').showModal();
  $('card').scrollTop = 0;
  const o = openCard, r = rowOf(o);
  if (r && !cardOf(r) && navigator.onLine) {
    try { CARDS.map[r.id] = await fetchCard(r); await saveCards(); renderPlyty(); } catch (e) { toast(e.message); }
    if (openCard === o) renderCard();
  }
  fillBpm();
}

async function changeEdition() {
  const o = openCard, r = rowOf(o); if (!r) return;
  $('card-body').innerHTML = '<p>Szukam w Deezerze…</p>';
  try {
    const L = (await dzSearch(r)).slice(0, 12);
    if (openCard !== o) return;
    $('card-body').innerHTML = `<h2>Wybierz wydanie</h2>${L.length ? L.map(({ a }) => `<button type="button" class="ed" data-dz="${esc(a.id)}">
      <img src="${esc(https(a.cover_medium))}" alt=""><span><b>${esc(a.title)}</b><br>${esc(a.artist && a.artist.name)} · ${esc(a.nb_tracks)} utw.</span></button>`).join('')
      : '<p class="muted">Deezer nic nie znalazł. W „Edytuj” możesz wkleić adres obrazka okładki.</p>'}<button type="button" data-back="1">Wróć</button>`;
  } catch (e) { toast(e.message); renderCard(); }
}

$('card-body').addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.back) renderCard();
  if (b.dataset.dz) {
    const r = { ...rowOf(openCard), deezer_id: b.dataset.dz };
    saveRow(openCard.table, r); delete CARDS.map[r.id];
    await showCard(openCard.table, r.id);
  }
});
$('card-close').onclick = () => $('card').close();
$('card-change').onclick = changeEdition;
$('card-edit').onclick = () => { const o = openCard; $('card').close(); openEdit(o.table, rowOf(o)); };
$('card').addEventListener('close', () => { openCard = null; });
$('k-list').addEventListener('click', e => {
  if (e.target.closest('a,button')) return;
  const li = e.target.closest('li[data-id]'); if (li) showCard(li.dataset.t, li.dataset.id);
});
$('k-list').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('li[data-id]')) showCard(e.target.dataset.t, e.target.dataset.id); });
