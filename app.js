// Jobbkartan – visar Arbetsförmedlingens platsannonser (JobTech JobSearch API) på en karta.
const API = 'https://jobsearch.api.jobtechdev.se/search';
const CONCURRENCY = 10;
const PAGE = 100;        // max per anrop i API:et
const MAX_OFFSET = 2000; // API:et tillåter inte offset över 2000
const COLORS = ['#eef3fb', '#c6dbef', '#9ecae1', '#6baed6', '#3182bd', '#08519c', '#08306b'];

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n) => n.toLocaleString('sv-SE');

let geoLayer, counts = {}, breaks = [], features = [], scanId = 0;
let current = null; // vald kommun: {code, name, ads, total, offset, city}

const map = L.map('map', { zoomSnap: 0.25 }).setView([62.5, 16.5], 5);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> | Data: Arbetsförmedlingen / JobTech',
  maxZoom: 18,
}).addTo(map);
const cluster = L.markerClusterGroup({ maxClusterRadius: 45 });
map.addLayer(cluster);

async function api(params) {
  const url = API + '?' + new URLSearchParams(params);
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const r = await fetch(url, { headers: { accept: 'application/json' } });
      if (r.ok) return r.json();
      if (r.status < 500 && r.status !== 429) throw new Error('HTTP ' + r.status);
    } catch (e) {
      if (attempt === 3) throw e;
    }
    await new Promise((res) => setTimeout(res, 500 * 2 ** attempt));
  }
  throw new Error('API svarar inte');
}

function filterParams() {
  const p = {};
  const q = $('q').value.trim();
  if (q) p.q = q;
  if ($('field').value) p['occupation-field'] = $('field').value;
  return p;
}

// ---------- Karta över kommuner ----------
function colorFor(n) {
  if (!n) return COLORS[0];
  let i = 1;
  while (i < breaks.length && n > breaks[i]) i++;
  return COLORS[Math.min(i, COLORS.length - 1)];
}

function computeBreaks() {
  // kvantilgränser så att varje färgklass får ungefär lika många kommuner
  const vals = Object.values(counts).filter((n) => n > 0).sort((a, b) => a - b);
  breaks = [0];
  for (let i = 1; i < COLORS.length; i++) {
    const v = vals.length ? vals[Math.min(vals.length - 1, Math.floor((vals.length * i) / (COLORS.length - 1)) - 1)] : i;
    breaks.push(Math.max(v ?? i, breaks[breaks.length - 1] + 1));
  }
  const rows = [`<div><i style="background:${COLORS[0]}"></i>0</div>`];
  for (let i = 1; i < COLORS.length; i++) {
    const lo = breaks[i - 1] + 1, hi = breaks[i];
    const label = i === COLORS.length - 1 ? `${fmt(lo)}+` : lo >= hi ? fmt(hi) : `${fmt(lo)}–${fmt(hi)}`;
    rows.push(`<div><i style="background:${COLORS[i]}"></i>${label}</div>`);
  }
  $('legend').innerHTML = '<b>Annonser</b>' + rows.join('');
}

function style(f) {
  const sel = current && current.code === f.properties.id;
  return {
    fillColor: colorFor(counts[f.properties.id]),
    fillOpacity: current ? (sel ? 0.1 : 0.45) : 0.75,
    color: sel ? '#d6336c' : '#fff',
    weight: sel ? 3 : 0.7,
  };
}

function refreshMap() {
  computeBreaks();
  geoLayer.setStyle(style);
  geoLayer.eachLayer((l) => {
    const p = l.feature.properties;
    const n = counts[p.id];
    l.setTooltipContent(`<b>${esc(p.kom_namn)}</b><br>${n == null ? '…' : fmt(n) + ' annonser'}`);
  });
}

function renderToplist() {
  const top = features
    .filter((f) => counts[f.properties.id] > 0)
    .sort((a, b) => counts[b.properties.id] - counts[a.properties.id])
    .slice(0, 25);
  $('toplist').innerHTML = top
    .map((f) => `<li data-code="${f.properties.id}"><span>${esc(f.properties.kom_namn)}</span><b>${fmt(counts[f.properties.id])}</b></li>`)
    .join('');
}

async function scan() {
  const id = ++scanId;
  const base = filterParams();
  counts = {};
  $('scanBtn').disabled = true;
  $('status').textContent = 'Skannar alla 290 kommuner …';
  $('bar').style.width = '0';
  refreshMap();

  const total = api({ ...base, limit: 0 }).then((d) => ($('totalCount').textContent = fmt(d.total.value)));

  let done = 0, failed = 0;
  const queue = features.map((f) => f.properties.id);
  async function worker() {
    while (queue.length && id === scanId) {
      const code = queue.shift();
      try {
        const d = await api({ ...base, municipality: code, limit: 0 });
        counts[code] = d.total.value;
      } catch {
        failed++;
      }
      done++;
      if (id !== scanId) return;
      $('bar').style.width = (100 * done) / features.length + '%';
      if (done % 15 === 0 || done === features.length) { refreshMap(); renderToplist(); }
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  await total.catch(() => {});
  if (id !== scanId) return;
  refreshMap();
  renderToplist();
  $('scanBtn').disabled = false;
  setTimeout(() => ($('bar').style.width = '0'), 600);
  const withJobs = Object.values(counts).filter((n) => n > 0).length;
  $('status').textContent = `${withJobs} av 290 kommuner har annonser` +
    (failed ? ` (${failed} kunde inte hämtas)` : '') + ` · uppdaterad ${new Date().toLocaleTimeString('sv-SE')}`;
  if (current) openKommun(current.code);
}

// ---------- Vald kommun: annonser och orter ----------
async function openKommun(code) {
  const f = features.find((x) => x.properties.id === code);
  if (!f) return;
  current = { code, name: f.properties.kom_namn, ads: [], total: 0, offset: 0, city: null };
  $('overview').hidden = true;
  $('detail').hidden = false;
  $('kName').textContent = current.name;
  $('kMeta').textContent = 'Hämtar annonser …';
  $('ads').innerHTML = '';
  $('cities').innerHTML = '';
  cluster.clearLayers();
  geoLayer.setStyle(style);
  geoLayer.eachLayer((l) => l.feature.properties.id === code && map.fitBounds(l.getBounds(), { padding: [30, 30] }));
  await loadMore();
}

async function loadMore() {
  const k = current;
  $('moreBtn').disabled = true;
  try {
    // hämta upp till 5 sidor (500 annonser) per klick
    for (let i = 0; i < 5 && k.offset <= MAX_OFFSET; i++) {
      const d = await api({ ...filterParams(), municipality: k.code, limit: PAGE, offset: k.offset, sort: 'pubdate-desc' });
      if (k !== current) return;
      k.total = d.total.value;
      k.ads.push(...d.hits);
      k.offset += PAGE;
      renderDetail();
      if (k.ads.length >= k.total) break;
    }
  } catch (e) {
    $('kMeta').textContent = 'Kunde inte hämta annonser: ' + e.message;
  }
  $('moreBtn').disabled = false;
  $('moreBtn').hidden = k.ads.length >= k.total || k.offset > MAX_OFFSET;
}

function cityOf(ad) {
  const c = (ad.workplace_address?.city || ad.workplace_address?.municipality || 'Okänd ort').trim();
  // "UPPSALA" och "uppsala" ska räknas som samma ort
  return c.toLocaleLowerCase('sv-SE').replace(/(^|[\s-])\p{L}/gu, (m) => m.toLocaleUpperCase('sv-SE'));
}

function renderDetail() {
  const k = current;
  const byCity = {};
  k.ads.forEach((a) => (byCity[cityOf(a)] = (byCity[cityOf(a)] || 0) + 1));
  const cities = Object.entries(byCity).sort((a, b) => b[1] - a[1]);
  $('cities').innerHTML = cities
    .map(([c, n]) => `<li data-city="${esc(c)}" class="${k.city === c ? 'on' : ''}">${esc(c)} · ${n}</li>`)
    .join('');

  const shown = k.city ? k.ads.filter((a) => cityOf(a) === k.city) : k.ads;
  $('kMeta').textContent = `${fmt(k.total)} annonser · ${fmt(k.ads.length)} hämtade` +
    (k.total > MAX_OFFSET + PAGE ? ` (API:et visar högst ${fmt(MAX_OFFSET + PAGE)})` : '');
  $('ads').innerHTML = shown
    .map((a) => {
      const meta = [a.employer?.name, cityOf(a), a.occupation?.label].filter(Boolean).map(esc).join(' · ');
      const date = a.publication_date ? a.publication_date.slice(0, 10) : '';
      const dl = a.application_deadline ? ' · sista dag ' + a.application_deadline.slice(0, 10) : '';
      return `<li><a href="${esc(a.webpage_url)}" target="_blank" rel="noopener">${esc(a.headline)}</a>
        <div class="muted">${meta}</div><div class="muted">Publicerad ${date}${dl}</div></li>`;
    })
    .join('');

  cluster.clearLayers();
  const markers = [];
  shown.forEach((a) => {
    const c = a.workplace_address?.coordinates;
    if (!c || c[0] == null || c[1] == null) return;
    markers.push(
      L.marker([c[1], c[0]]).bindPopup(
        `<b><a href="${esc(a.webpage_url)}" target="_blank" rel="noopener">${esc(a.headline)}</a></b><br>${esc(a.employer?.name)}<br>${esc(cityOf(a))}`
      )
    );
  });
  cluster.addLayers(markers);
}

function backToCountry() {
  current = null;
  cluster.clearLayers();
  $('detail').hidden = true;
  $('overview').hidden = false;
  geoLayer.setStyle(style);
  map.fitBounds(geoLayer.getBounds());
}

// ---------- Start ----------
async function init() {
  const geo = await fetch('data/kommuner.geojson').then((r) => r.json());
  features = geo.features;
  geoLayer = L.geoJSON(geo, {
    style,
    onEachFeature: (f, l) => {
      l.bindTooltip(f.properties.kom_namn, { sticky: true });
      l.on('click', () => openKommun(f.properties.id));
      l.on('mouseover', () => l.setStyle({ weight: 2, color: '#333' }));
      l.on('mouseout', () => geoLayer.resetStyle(l));
    },
  }).addTo(map);
  map.fitBounds(geoLayer.getBounds());

  $('filters').addEventListener('submit', (e) => { e.preventDefault(); scan(); });
  $('field').addEventListener('change', scan);
  $('backBtn').addEventListener('click', backToCountry);
  $('moreBtn').addEventListener('click', loadMore);
  $('toplist').addEventListener('click', (e) => { const li = e.target.closest('li'); if (li) openKommun(li.dataset.code); });
  $('cities').addEventListener('click', (e) => {
    const li = e.target.closest('li');
    if (!li) return;
    current.city = current.city === li.dataset.city ? null : li.dataset.city;
    renderDetail();
  });

  // yrkesområden till filtret
  api({ limit: 0, stats: 'occupation-field', 'stats.limit': 30 })
    .then((d) => {
      d.stats[0].values
        .sort((a, b) => a.term.localeCompare(b.term, 'sv'))
        .forEach((v) => $('field').add(new Option(`${v.term} (${fmt(v.count)})`, v.concept_id)));
    })
    .catch(() => {});

  scan();
}

init().catch((e) => ($('status').textContent = 'Fel vid start: ' + e.message));
