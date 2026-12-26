/* Mapa do quadro: um pin por local (cartões de mapa, dias do itinerário, alojamentos),
   com uma cor por dia e o percurso da viagem ligado por ordem.
   Mapa: OpenStreetMap (Leaflet, incluído na app). Localização das moradas: Nominatim, com cache. */
'use strict';
(function () {
  const C = window.Caderno, $ = s => document.querySelector(s);
  const esc = t => String(t ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const COLORS = ['#d0473a', '#2f6fd6', '#2e9e6a', '#c7831a', '#8a4fd1', '#d24f94', '#1f9aa8', '#6b7a2a', '#b5523b', '#4a5bc4'];
  const GEO_KEY = 'wanderboard.geo';
  let geo = {}; try { geo = JSON.parse(localStorage.getItem(GEO_KEY)) || {}; } catch {}
  const saveGeo = () => localStorage.setItem(GEO_KEY, JSON.stringify(geo));
  let map = null, layer = null, cancel = false;

  /* ---------- recolher os locais ---------- */
  function collect(bid) {
    const W = window.WanderGuide, plain = W.plain, places = [];
    const add = (label, q, day, kind, extra = {}) => { q = (q || '').replace(/\s+/g, ' ').trim(); if (q.length > 1) places.push({ label: label.trim(), q: q.slice(0, 140), day, kind, ...extra }); };
    const table = W.findItinerary(bid);
    let region = '';
    if (table) {
      const days = W.buildDays(table, C.state.boards[bid]);
      days.forEach((d, i) => {
        const m = W.mapQuery(d);
        const ctxPlace = plain(d.place).split('\n')[0].replace(/[|→].*$/, '').trim();
        if (m?.route) { add(m.from, m.from, i, 'route'); add(m.to, m.to, i, 'route'); region = m.to; }
        else if (m?.q) {
          const pl = plain(d.plan).split('\n')[0].replace(/\(.*?\)/g, '').trim();
          // tentar do mais exato ao mais geral (ex.: "Buenos Aires Essencial" → "Buenos Aires")
          const words = pl.split(/\s+/), alts = [pl, words.slice(0, 2).join(' ') + (ctxPlace ? ', ' + ctxPlace : ''), words.slice(0, 2).join(' '), ctxPlace];
          add(pl || ctxPlace, m.q, i, 'day', { alts: alts.filter(Boolean) });
        }
        d.entries.forEach(e => {
          if (!/hotel|aloj|hostel|estadia|dormir|airbnb|apartamento/i.test(e.label)) return;
          const t = plain(e.html), addr = (t.match(/Morada:\s*(.+?)(?:Check|\n|$)/i) || [])[1];
          const name = t.split('\n')[0].replace(/Morada:.*/i, '').trim();
          if (addr) add(name || 'Alojamento', addr, i, 'hotel');
          else if (name) add(name, name + (region ? ', ' + region : ''), i, 'hotel');
        });
      });
    }
    const scope = new Set(W.boardsUnder(bid));
    Object.values(C.state.items).forEach(it => {
      if (!scope.has(it.boardId) || it.type === 'place') return;
      if (it.type === 'map' && it.place) add(it.place, it.place, null, 'card', { id: it.id });
      if (it.type === 'link' && /google\.[^/]+\/maps|maps\.app\.goo|goo\.gl\/maps/.test(it.url || '')) {
        const at = (it.url.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/) || []);
        const qq = decodeURIComponent((it.url.match(/\/place\/([^/@]+)/) || it.url.match(/[?&]q(?:uery)?=([^&]+)/) || [])[1] || '').replace(/\+/g, ' ');
        if (at[1]) places.push({ label: it.title || qq || 'Local', q: '', ll: [+at[1], +at[2]], day: null, kind: 'card', id: it.id });
        else if (qq) add(it.title || qq, qq, null, 'card', { id: it.id });
      }
    });
    // sem repetidos
    const seen = new Set();
    return places.filter(p => { const k = (p.q || p.ll.join()) + '|' + p.day; if (seen.has(k)) return false; seen.add(k); return true; });
  }

  /* ---------- localizar ---------- */
  let lastCall = 0;
  async function geocode(q) {
    if (q in geo) return geo[q];
    const wait = 1100 - (Date.now() - lastCall); if (wait > 0) await new Promise(r => setTimeout(r, wait));
    lastCall = Date.now();
    try {
      const r = await fetch('https://nominatim.openstreetmap.org/search?format=json&limit=1&accept-language=pt&q=' + encodeURIComponent(q));
      const j = await r.json();
      geo[q] = j[0] ? [+j[0].lat, +j[0].lon] : null;
    } catch { return undefined; }            // sem rede: tentar outra vez mais tarde
    saveGeo(); return geo[q];
  }

  // um pedido que nunca responde não pode parar a procura toda
  const late = () => { const c = new AbortController(); setTimeout(() => c.abort(), 15000); return { signal: c.signal }; };

  // procura com detalhes (tipo, nomes, horário), usada nas viagens; partilha o limite de 1 pedido por segundo
  async function search(q, { box = null, bounded = false, country = '', limit = 1 } = {}) {
    const wait = 1100 - (Date.now() - lastCall); lastCall = Date.now() + Math.max(0, wait);
    if (wait > 0) await new Promise(r => setTimeout(r, wait));
    const p = new URLSearchParams({ format: 'json', limit, 'accept-language': 'pt,en', namedetails: 1, extratags: 1, addressdetails: 1, q });
    if (box) { p.set('viewbox', box.join(',')); if (bounded) p.set('bounded', 1); }
    if (country) p.set('countrycodes', country);
    try { const r = await fetch('https://nominatim.openstreetmap.org/search?' + p, late()); return r.ok ? await r.json() : undefined; }
    catch { return undefined; }              // sem rede: tentar outra vez mais tarde
  }

  // nome da cidade onde fica um ponto
  async function townAt(ll) {
    const wait = 1100 - (Date.now() - lastCall); lastCall = Date.now() + Math.max(0, wait);
    if (wait > 0) await new Promise(r => setTimeout(r, wait));
    try { const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=json&zoom=10&accept-language=pt,en&lat=${ll[0]}&lon=${ll[1]}`, late()), a = (await r.json()).address || {}; return a.city || a.town || a.municipality || a.county || a.state_district || a.state || ''; }
    catch { return undefined; }
  }

  /* ---------- vista ---------- */
  function open() {
    const bid = C.current; if (!bid) return;
    const board = C.state.boards[bid], places = collect(bid);
    const el = $('#bmap');
    el.innerHTML = `<header class="g-top"><button class="g-back" title="Voltar ao quadro">←</button>
      <div class="g-title"><b>${esc(board.title)}</b><small class="bm-status">${places.length} locais</small></div></header>
      <div class="bm-wrap"><div id="bm-map"></div><aside class="bm-list"></aside></div>`;
    el.hidden = false; document.body.classList.add('guide-open'); cancel = false;
    el.querySelector('.g-back').onclick = close;
    if (!places.length) {
      el.querySelector('.bm-wrap').innerHTML = `<div class="g-empty"><h2>Ainda não há locais neste quadro</h2><p>Os pins vêm dos <b>cartões de Mapa</b>, dos links do Google Maps e dos dias do <b>Guia por dia</b> (locais, percursos e alojamentos). Acrescenta um e volta aqui.</p></div>`;
      return;
    }
    if (!window.L) { el.querySelector('#bm-map').innerHTML = '<div class="g-empty"><p>O mapa precisa de internet da primeira vez.</p></div>'; }
    else {
      map = L.map('bm-map', { zoomControl: true, attributionControl: true }).setView([20, 0], 2);
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(map);
      layer = L.layerGroup().addTo(map);
    }
    const list = el.querySelector('.bm-list');
    list.innerHTML = places.map((p, i) => `<button class="bm-item" data-i="${i}"><i style="background:${p.day == null ? '#5f6b76' : COLORS[p.day % COLORS.length]}">${p.day == null ? '•' : p.day + 1}</i>
      <span><b>${esc(p.label)}</b><small>${{ route: 'Percurso', day: 'Dia', hotel: 'Alojamento', card: 'Cartão' }[p.kind]}${p.day != null ? ' · dia ' + (p.day + 1) : ''}</small></span></button>`).join('');
    place(places, el);
  }
  async function place(places, el) {
    const pts = [], status = el.querySelector('.bm-status');
    let done = 0, miss = 0;
    for (const [i, p] of places.entries()) {
      if (cancel) return;
      let ll = p.ll || await geocode(p.q);
      for (const a of p.alts || []) { if (ll || cancel) break; ll = await geocode(a); }
      done++;
      if (!ll) { miss++; el.querySelector(`.bm-item[data-i="${i}"]`)?.classList.add('miss'); }
      else {
        p.ll = ll; pts.push(p);
        if (map) {
          const col = p.day == null ? '#5f6b76' : COLORS[p.day % COLORS.length];
          const icon = L.divIcon({ className: 'bm-pin', html: `<span style="background:${col}">${p.kind === 'hotel' ? '⌂' : p.day == null ? '•' : p.day + 1}</span>`, iconSize: [26, 26], iconAnchor: [13, 13] });
          p.marker = L.marker(ll, { icon }).addTo(layer).bindPopup(`<b>${esc(p.label)}</b><br><a target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=${ll.join(',')}">Abrir no Google Maps</a>`);
          if (pts.length === 1) map.setView(ll, 6); else map.fitBounds(L.latLngBounds(pts.map(x => x.ll)), { padding: [40, 40], maxZoom: 12 });
        }
      }
      status.textContent = done < places.length ? `A localizar ${done}/${places.length}…` : `${pts.length} locais${miss ? ` · ${miss} sem localização` : ''}`;
    }
    if (map) {
      const route = pts.filter(p => p.day != null && p.kind !== 'hotel').sort((a, b) => a.day - b.day);
      if (route.length > 1) L.polyline(route.map(p => p.ll), { color: '#1f2328', weight: 2, opacity: .5, dashArray: '6 6' }).addTo(layer);
    }
    el.querySelectorAll('.bm-item').forEach(b => b.onclick = () => {
      const p = places[+b.dataset.i]; if (!p.ll || !map) return;
      map.setView(p.ll, Math.max(map.getZoom(), 13)); p.marker?.openPopup();
      if (innerWidth < 700) el.querySelector('#bm-map').scrollIntoView({ behavior: 'smooth' });
    });
  }
  function close() {
    cancel = true; if (map) { map.remove(); map = null; }
    $('#bmap').hidden = true; document.body.classList.remove('guide-open');
  }
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#bmap').hidden) close(); });
  window.WanderMap = { open, close, collect, geocode, search, townAt, COLORS };
})();
