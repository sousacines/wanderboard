/* Viagens: a "outra app" dentro do Wanderboard.
   Uma viagem é um quadro (kind 'trip') com datas e horas dos voos; cada lugar é um item do tipo 'place' nesse quadro,
   por isso sincroniza, partilha-se e funciona offline como o resto. Os cálculos estão em trip-core.js. */
'use strict';
(function () {
  const C = window.Caderno, X = window.TripCore, root = document.querySelector('#tripapp');
  const esc = t => String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const plain = h => window.WanderGuide.plain(h);
  const DOW = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'], MES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  const short = s => { const d = X.toDate(s); return d.getDate() + ' ' + MES[d.getMonth()]; };
  const long = s => { const d = X.toDate(s); return DOW[d.getDay()] + ', ' + short(s); };
  const today = () => X.iso(new Date());
  const LAST = 'wanderboard.trip';
  let T = null;                       // { id, tab, day }  id null = lista de viagens
  let job = null;                     // procura de lugares em curso: { id, done, total, stop }
  let map = null, mapSig = '';

  /* ---------- dados ---------- */
  const board = (id = T?.id) => C.state.boards[id];
  const placesOf = id => Object.values(C.state.items).filter(i => i.type === 'place' && i.boardId === id && i.status !== 'no');
  const byDay = (ps, d) => ps.filter(p => p.day === d).sort((a, b) => (a.ord || 0) - (b.ord || 0));
  const isPlanned = id => !!C.state.boards[id]?.tripDest || Object.values(C.state.items).some(i => i.type === 'place' && i.boardId === id);
  const tripOf = b => ({ start: b.tripStart, end: b.tripEnd || b.tripStart, arrive: b.tripArr, depart: b.tripDep, pace: b.tripPace });
  const windows = b => X.dayWindows(tripOf(b), new Date());
  const kind = p => X.KINDS[p.kind] || X.KINDS.outro;
  // cada ação é um passo próprio no Desfazer
  function change(fn) { C.stamp(); fn(); C.touch(); C.stamp(); }
  function newPlace(bid, data) {
    const id = 'pl' + C.uid();
    return C.state.items[id] = { id, boardId: bid, type: 'place', x: 0, y: 0, w: 240, name: '', status: 'todo', day: null, ord: 0, kind: 'outro', dur: 60, ...data };
  }
  function toast(msg, undo) {
    let t = document.querySelector('#t-toast'); if (!t) { t = document.createElement('div'); t.id = 't-toast'; document.body.appendChild(t); }
    t.innerHTML = `<span>${esc(msg)}</span>${undo ? '<button>Desfazer</button>' : ''}`; t.classList.add('show');
    if (undo) t.querySelector('button').onclick = () => { t.classList.remove('show'); C.undo(); draw(); };
    clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), undo ? 7000 : 3800);
  }

  /* ---------- roteiro ---------- */
  function plan(b, { force = false } = {}) {
    const td = today(), days = windows(b).filter(d => d.date >= td); if (!days.length) return null;
    const ps = placesOf(b.id).filter(p => p.status === 'todo' && p.ll && !p.out);
    const res = X.optimise(ps, days, { home: b.tripStay?.ll || null, force });
    let left = 0; b.tripBase = b.tripStart;
    for (const p of ps) { const r = res.get(p.id); if (!r) continue; p.day = r.day; p.ord = r.ord; if (!r.day) { left++; p.lock = false; } }
    return { left, n: ps.length };
  }
  const hasPlan = id => placesOf(id).some(p => p.day);
  // as datas mudaram (aqui ou no quadro): os dias andam com a partida e o que ficar fora das datas volta a "sem dia"
  function datesChanged(id) {
    const b = board(id); if (!b?.tripStart) return;
    const base = b.tripBase || b.tripStart, ds = new Set(X.datesBetween(b.tripStart, b.tripEnd)), shift = Math.round((X.toDate(b.tripStart) - X.toDate(base)) / 864e5);
    for (const p of placesOf(id)) if (p.day && p.status !== 'done') {
      if (shift) { const d = X.toDate(p.day); d.setDate(d.getDate() + shift); p.day = X.iso(d); }
      if (!ds.has(p.day)) { p.day = null; p.lock = false; }
    }
    b.tripBase = b.tripStart;
  }
  function replan(force) {
    let r; change(() => r = plan(board(), { force })); draw();
    if (!r) return toast('Esta viagem já acabou: não há dias para planear.');
    toast(r.left ? `Roteiro pronto. ${r.left === 1 ? '1 lugar não coube' : r.left + ' lugares não couberam'} nos dias da viagem.` : 'Roteiro pronto.', true);
  }
  function visited(id) {
    const p = C.state.items[id], td = today(), b = board(); if (!p) return;
    change(() => {
      if (p.status === 'done') { p.status = 'todo'; delete p.doneAt; return; }
      p.status = 'done'; p.doneAt = Date.now();
      if (!p.day || (p.day > td && td >= b.tripStart)) p.day = td >= b.tripStart && td <= (b.tripEnd || b.tripStart) ? td : p.day;
    });
    draw();
  }
  function skipDay(id) {
    const p = C.state.items[id], d = p.day || today(); let r;
    change(() => { p.notOn = [...new Set([...(p.notOn || []), d])]; p.day = null; p.lock = false; r = plan(board()); });
    draw(); toast(p.day ? `${p.name} passou para ${long(p.day)}.` : r ? `${p.name} não coube nos dias que faltam. Está em Lugares, sem dia.` : `${p.name} ficou por visitar.`, true);
  }
  function move(id, dir) {
    const p = C.state.items[id], l = byDay(placesOf(T.id), p.day).filter(x => x.status !== 'done'), i = l.indexOf(p), j = i + dir; if (j < 0 || j >= l.length) return;
    change(() => { [l[i], l[j]] = [l[j], l[i]]; l.forEach((x, k) => x.ord = k); }); draw();
  }

  /* ---------- localizar no mapa ---------- */
  let geo = {}; try { geo = JSON.parse(localStorage.getItem('wanderboard.places')) || {}; } catch {}
  const saveGeo = () => { try { localStorage.setItem('wanderboard.places', JSON.stringify(geo)); } catch { geo = {}; } };
  const namesOf = r => [...new Set([r.name, r.display_name?.split(',')[0], ...Object.values(r.namedetails || {})].filter(Boolean))];
  const slim = (r, name) => ({ name: r.name || r.display_name.split(',')[0], ll: [+(+r.lat).toFixed(6), +(+r.lon).toFixed(6)], kind: X.kindOf(r.class, r.type), addr: r.display_name.split(',').slice(1, 4).join(',').trim(), hours: r.extratags?.opening_hours?.slice(0, 120) || '', alt: name });
  async function findDest(text) {
    const rs = await window.WanderMap.search(text, { limit: 1 }); if (rs === undefined) return undefined; const r = rs[0]; if (!r) return null;
    const [s, n, w, e] = r.boundingbox.map(Number), country = r.addresstype === 'country' || r.type === 'country' || n - s > 12 || e - w > 40;
    const m = Math.max(.12, Math.min(.6, (n - s) * .35));                       // folga para os arredores
    const names = [...namesOf(r), ...Object.values(r.address || {})].map(X.norm).filter(x => x.length > 2);
    return { ll: [+r.lat, +r.lon], cc: r.address?.country_code || '', box: country ? null : [w - m, n + m, e + m, s - m].map(x => +x.toFixed(4)), names: [...new Set(names)].slice(0, 60), label: r.display_name };
  }
  function fits(r, q, exact) {
    // uma só palavra ("Heritage", "Julie") acerta por acaso no nome de lojas e cafés: nos pins só vale para terras, monumentos e natureza
    if (!exact && !/\s/.test(q.trim()) && !/^(place|boundary|tourism|historic|natural|leisure|waterway)$/.test(r.class)) return false;
    if (/^(office|landuse|route|craft|emergency|man_made)$/.test(r.class) && !/tower|lighthouse|bridge|pier/.test(r.type)) return false;
    if (r.class === 'highway' && !/pedestrian|footway|steps|living_street|path/.test(r.type) && !/\b(rua|avenida|street|avenue|rue|via|calle|passeig|strasse|road|estrada|largo|praca|plaza)\b/.test(X.norm(q))) return false;
    if (/^(country|state|region|province|county|district|postcode)$/.test(r.addresstype || r.type) || (r.class === 'boundary' && r.type !== 'national_park' && r.type !== 'protected_area' && r.place_rank < 13)) return false;
    return X.nameMatches(q, namesOf(r));
  }
  // undefined = sem rede; null = não existe no destino
  async function locate(q, g, exact) {
    const key = (g.box ? g.box.map(x => x.toFixed(1)).join() : g.cc) + '|' + X.norm(q) + (exact ? '!' : ''); if (key in geo) return geo[key];
    let rs; for (const pause of [0, 4000, 12000]) {                             // o mapa falha de vez em quando: insistir com calma antes de desistir
      if (pause) { if (!navigator.onLine) return undefined; await new Promise(r => setTimeout(r, pause)); }
      rs = await window.WanderMap.search(q, { limit: 3, ...(g.box ? { box: g.box, bounded: true } : { country: g.cc }) }); if (rs) break;
    }
    if (!rs) return undefined;
    const r = rs.find(x => fits(x, q, exact)); geo[key] = r ? slim(r) : null; saveGeo(); return geo[key];
  }
  const inside = (a, b) => (' ' + a + ' ').includes(' ' + b + ' ') || (' ' + b + ' ').includes(' ' + a + ' ');     // "São Bento" e "Estação de São Bento"
  const sameSpot = (list, r, except) => list.find(p => p !== except && p.ll && (X.norm(p.name) === X.norm(r.name) && X.km(p.ll, r.ll) < 1.5 || X.km(p.ll, r.ll) < .4 && inside(X.norm(p.name), X.norm(r.name)) || X.km(p.ll, r.ll) < .03));
  function fill(p, r) { Object.assign(p, { name: r.name, ll: r.ll, kind: r.kind, dur: X.KINDS[r.kind][2], addr: r.addr }); if (r.hours) p.hours = r.hours; delete p.scan; }

  /* cada entrada (pin, cartão ou linha de texto) entra logo como lugar "por identificar"; a procura vai preenchendo.
     Assim nada se perde se a app fechar ou a rede falhar a meio. */
  function enqueue(bid, entries) {
    const known = new Set(Object.values(C.state.items).filter(i => i.type === 'place' && i.boardId === bid && i.src).map(i => i.src)); let n = 0;
    change(() => {
      for (const e of entries) {
        if (e.src && known.has(e.src)) continue; known.add(e.src);
        const p = newPlace(bid, { name: (e.name || e.text || '').replace(/\s+/g, ' ').trim().slice(0, 80), src: e.src, scan: e.exact ? 'exact' : e.keep ? 'pin' : 'text' });
        if (e.text) p.text = e.text.slice(0, 600); if (e.pic) p.pic = e.pic; if (e.img) p.img = e.img; if (e.url) p.url = e.url;
        if (e.ll) { p.ll = e.ll; delete p.scan; } n++;
      }
    });
    if (n) scan(bid); return n;
  }
  async function scan(bid) {
    if (job) return; const b = board(bid), wait = () => placesOf(bid).filter(p => p.scan); if (!b || !wait().length) return;
    const me = job = { id: bid, done: 0, total: wait().length, found: 0 }, fresh = [];
    try {
      if (!b.tripGeo) { const g = await findDest(b.tripDest || b.title); if (!g) { me.fail = g === null ? 'dest' : 'net'; return; } b.tripGeo = g; C.touch(); }
      const g = b.tripGeo, skip = new Set(g.names);
      for (let q; !me.stop && (q = wait()).length;) {
        const id = q[0].id; me.total = me.done + q.length; status();
        const names = q[0].scan === 'exact' ? [q[0].name, ...X.candidates(q[0].text || q[0].name, skip, 1)] : X.candidates(q[0].text || q[0].name, skip, 4), hits = [];
        for (const n of names) {
          const r = await locate(n, g, q[0].scan === 'exact'); if (r === undefined) { me.fail = 'net'; return; }
          if (r && !hits.some(h => h.name === r.name)) hits.push(r); if (r && q[0].scan === 'exact') break;
          if (me.stop) break;
        }
        const p = C.state.items[id]; if (!p || !board(bid)) { me.done++; continue; }           // apagado entretanto
        if (me.stop && !hits.length) break;
        const all = placesOf(bid), pics = {}; for (const k of ['pic', 'img', 'url', 'src']) if (p[k]) pics[k] = p[k];
        let own = false;
        for (const r of hits) {
          const dup = sameSpot(all, r, p);
          if (dup) { if (!dup.pic && !dup.img) { if (pics.pic) dup.pic = pics.pic; if (pics.img) dup.img = pics.img; } continue; }
          me.found++; if (own) { const n = newPlace(bid, { ...pics }); fill(n, r); fresh.push(n.id); } else { fill(p, r); own = true; fresh.push(p.id); }
        }
        if (!own) { if (hits.length) p.status = 'no'; else if (p.scan === 'text') delete C.state.items[id]; }      // repetido, ou texto que não era um lugar
        if (C.state.items[id]) delete C.state.items[id].scan;
        me.done++; C.touch(); draw();
        keepPic(p);
      }
    } finally {
      job = null;
      if (me.fail) me.fail === 'dest' ? toast(`Não encontrei "${b.tripDest || b.title}" no mapa. Corrige o destino em Editar viagem.`) : toast('Sem rede para procurar no mapa. Continua quando voltares a ter internet.');
      else if (me.found) {
        if (hasPlan(bid)) { let r; change(() => r = plan(board(bid))); const n = fresh.filter(i => C.state.items[i]?.day).length;
          toast(r ? `${n === 1 ? C.state.items[fresh.find(i => C.state.items[i]?.day)].name + ' entrou no roteiro.' : n + ' lugares entraram no roteiro.'}${r.left ? ` Sem dia: ${r.left}.` : ''}` : 'Lugares guardados.'); }
        else toast(me.found === 1 ? 'Encontrei 1 lugar.' : `Encontrei ${me.found} lugares.`);
      } else if (!me.stop) toast('Não encontrei lugares novos.');
      if (T?.id === bid) draw();
    }
  }
  function status() { const s = root.querySelector('.t-job span'); if (s && job) s.textContent = `A procurar no mapa: ${job.done} de ${job.total}`; }
  // o Pinterest não deixa copiar as fotografias para dentro da app; pedi-las já faz com que o service worker as guarde para usar sem rede
  const keepPic = p => { if (p?.ll && p.pic) new Image().src = p.pic; };

  /* ---------- Pinterest ---------- */
  async function askPinterest(path) {
    const stop = new AbortController(), t = setTimeout(() => stop.abort(), 20000);
    try { const r = await fetch('https://widgets.pinterest.com/v3/pidgets/' + path, { signal: stop.signal, credentials: 'omit' }); return await r.json(); } finally { clearTimeout(t); }
  }
  // os textos vêm com códigos HTML ("S&#227;o Bento"); o DOMParser só os lê, não executa nada
  const decode = t => new DOMParser().parseFromString(t, 'text/html').body.textContent.trim();
  function readPins(j) {
    const d = j?.data, list = Array.isArray(d) ? d : d?.pins; if (!Array.isArray(list)) return null;
    return { title: String(d.board?.name || ''), pins: list.filter(p => p && /^\d+$/.test(String(p.id))).map(p => {
      const im = p.images || {}, best = im['564x'] || im['736x'] || im['237x'] || Object.values(im)[0], u = String(best?.url || '').replace(/^http:/, 'https:').replace('/237x/', '/564x/');
      const rich = p.rich_metadata || {}, str = x => typeof x === 'string' ? x : '';
      const text = [...new Set([str(p.title), str(p.grid_title), str(p.description), str(rich.title), str(rich.name)].map(decode).filter(Boolean))].join('\n');
      return { src: 'pin:' + p.id, text, keep: true, pic: /^https:\/\/i\.pinimg\.com\//.test(u) ? u : '', url: `https://www.pinterest.com/pin/${p.id}/` };
    }) };
  }
  async function pullPinterest(url, quiet) {
    const ref = X.pinterestRef(url), b = board();
    if (!ref) throw new Error('Esse link não parece ser de um quadro do Pinterest. Deve ser do género pinterest.com/nome/quadro.');
    if (ref.short) throw new Error('Os links curtos (pin.it) não dizem de que quadro são. Abre-o no browser e copia o endereço completo que aparece lá em cima.');
    const u = encodeURIComponent; let j;
    try { j = await askPinterest(ref.pin ? `pins/info/?pin_ids=${ref.pin}` : ref.board ? `boards/${u(ref.user)}/${u(ref.board)}/pins/` : `users/${u(ref.user)}/pins/`); }
    catch { throw new Error('O Pinterest não respondeu. Confirma que tens internet e que o quadro é público.'); }
    const r = readPins(j); if (!r || !r.pins.length) throw new Error('Não consegui ver pins neste quadro. Os quadros secretos não dão: tem de ser público.');
    if (!ref.pin) { const src = (b.tripSrc || []).filter(s => s.url !== url); b.tripSrc = [...src, { t: 'pin', url, title: r.title || ref.board || ref.user, n: r.pins.length, at: Date.now() }]; C.touch(); }
    const n = enqueue(b.id, r.pins); draw();
    if (!quiet || !n) toast(n ? `${n} pins novos. Vou procurar os lugares.` : 'Não há pins novos neste quadro.');
  }

  /* ---------- lugares a partir de um quadro do Wanderboard ---------- */
  function entriesFrom(bid) {
    const scope = new Set(window.WanderGuide.boardsUnder(bid)), out = [];
    for (const m of window.WanderMap.collect(bid)) if (m.kind === 'card') out.push({ src: 'card:' + m.id, name: m.label, text: m.label, ll: m.ll, exact: true });
    const has = new Set(out.map(o => o.src));
    for (const i of Object.values(C.state.items)) {
      if (!scope.has(i.boardId) || i.type === 'place' || has.has('card:' + i.id)) continue;
      const text = [i.type === 'board' ? C.state.boards[i.ref]?.title : i.title, plain(i.html), i.caption, i.note, ...(i.tasks || []).map(t => t.text), ...(i.rows || []).slice(1).flat().map(plain)].filter(Boolean).join('\n');
      if (text && !(i.type === 'todo' && /^(documentos|mala)$/i.test(i.title || ''))) out.push({ src: 'item:' + i.id, text: text.slice(0, 1500), img: i.img || (i.type === 'board' ? C.state.boards[i.ref]?.cover : '') });
    }
    return out;
  }

  /* ---------- ecrã ---------- */
  const thumb = (p, cls = 't-th') => `<span class="${cls}" ${p.img ? `data-timg="${esc(p.img)}"` : ''}>${p.pic ? `<img src="${esc(C.safeUrl(p.pic) || '')}" alt="" loading="lazy">` : ''}<i>${kind(p)[0]}</i></span>`;
  function loadThumbs(el) {
    el.querySelectorAll('.t-th img,.t-hero img').forEach(i => i.onerror = () => i.remove());
    el.querySelectorAll('[data-timg]').forEach(s => C.getImage(s.dataset.timg).then(src => { if (!src || !s.isConnected) return; s.querySelector('img')?.remove(); const i = new Image(); i.alt = ''; i.src = src; s.prepend(i); }).catch(() => {}));
  }
  const mapsUrl = p => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(p.ll ? p.name + ' ' + (p.addr || p.ll.join(',')) : p.name);
  const dirUrl = p => 'https://www.google.com/maps/dir/?api=1&destination=' + p.ll.join(',');
  function routeUrl(list) {
    const l = list.filter(p => p.ll).slice(0, 10); if (l.length < 2) return '';
    return `https://www.google.com/maps/dir/?api=1&origin=${l[0].ll.join(',')}&destination=${l[l.length - 1].ll.join(',')}${l.length > 2 ? '&waypoints=' + encodeURIComponent(l.slice(1, -1).map(p => p.ll.join(',')).join('|')) : ''}`;
  }
  const shell = (title, sub, inner, right = '') => `<header class="g-top"><button class="g-back" data-a="back" title="Voltar" aria-label="Voltar">←</button><div class="g-title"><b>${esc(title)}</b><small>${esc(sub)}</small></div>${right}</header>${inner}`;

  function draw() {
    if (!T || root.hidden) return;
    let main = root.querySelector('.t-main'); if (!main) { root.innerHTML = '<div class="t-main"></div>'; main = root.firstChild; }
    if (T.id && !board()) T = { id: null };
    if (T.form) return;
    const key = [T.id, T.tab, T.day].join(), old = main.querySelector('.t-body'), top = draw.key === key && old ? old.scrollTop : 0; draw.key = key;
    if (!T.id) return drawList(main);
    const b = board(), ps = placesOf(b.id), r = window.WanderGuide.tripRange(b.id);
    if (T.tab === 'map') { const sig = JSON.stringify([T.id, T.day, T.mapAll, ps.map(p => [p.id, p.day, p.ord, p.status, p.name, p.ll])]); if (map && sig === mapSig) return; mapSig = sig; }
    if (map) { map.remove(); map = null; }
    const range = r ? short(X.iso(r.start)) + ' a ' + short(X.iso(r.end)) : 'Sem datas';
    main.innerHTML = shell(b.title, range, `<nav class="t-tabs">${[['plan', 'Roteiro'], ['map', 'Mapa'], ['places', `Lugares${ps.length ? ' · ' + ps.length : ''}`]].map(([k, l]) => `<button data-a="tab" data-v="${k}" class="${T.tab === k ? 'on' : ''}">${l}</button>`).join('')}</nav>
      ${T.tab === 'plan' ? planHTML(b, ps) : T.tab === 'map' ? mapHTML(b, ps) : placesHTML(b, ps)}`, '<button class="g-dl" data-a="edit">Editar</button>');
    const body = main.querySelector('.t-body'); if (body) body.scrollTop = top;
    main.querySelector('.g-strip .on')?.scrollIntoView({ inline: 'center', block: 'nearest' });
    loadThumbs(main);
    if (T.tab === 'map') drawMap(b, ps);
    if (T.tab === 'plan' && T.day) { const l = byDay(ps, T.day).filter(p => p.ll), ll = l[0]?.ll || b.tripGeo?.ll; if (ll) window.WanderGuide.fillWeather({ date: X.toDate(T.day), ll }, main.querySelector('.g-wx')); }
    try { localStorage.setItem(LAST, JSON.stringify({ id: T.id, tab: T.tab, at: Date.now() })); } catch {}
  }

  function drawList(main) {
    const td = today(), all = Object.values(C.state.boards).map(b => ({ b, r: window.WanderGuide.tripRange(b.id) })).filter(t => t.r || t.b.kind === 'trip' && t.b.tripDest);
    const next = all.filter(t => !t.r || X.iso(t.r.end) >= td).sort((a, b) => (a.r?.start || 9e15) - (b.r?.start || 9e15)), past = all.filter(t => t.r && X.iso(t.r.end) < td).sort((a, b) => b.r.start - a.r.start);
    const row = ({ b, r }) => { const ps = placesOf(b.id), done = ps.filter(p => p.status === 'done').length;
      const d = r ? Math.round((r.start - X.toDate(td)) / 864e5) : null, when = !r ? 'Sem datas' : d > 1 ? `Faltam ${d} dias` : d === 1 ? 'É amanhã' : X.iso(r.end) >= td ? `Em viagem, dia ${1 - d}` : `${short(X.iso(r.start))} ${r.start.getFullYear()}`;
      return `<button class="t-trip" data-a="open" data-id="${esc(b.id)}"><span class="t-ico"></span><span class="tx"><b>${esc(b.title)}</b><small>${when}${ps.length ? ` · ${done ? done + ' de ' : ''}${ps.length} lugares${done ? ' visitados' : ''}` : ''}</small></span><em>›</em></button>`; };
    main.innerHTML = shell('Viagens', 'Roteiros feitos a partir da tua inspiração', `<div class="t-body"><button class="primary t-new" data-a="new">+ Nova viagem</button>
      ${next.length ? '<h3>A seguir</h3>' + next.map(row).join('') : '<p class="t-empty">Ainda não tens viagens marcadas. Cria uma com o destino e os voos, junta o teu quadro do Pinterest e a app monta o roteiro.</p>'}
      ${past.length ? `<details><summary>Viagens passadas (${past.length})</summary>${past.map(row).join('')}</details>` : ''}</div>`);
    main.querySelectorAll('.t-trip').forEach(el => el.querySelector('.t-ico').replaceWith(iconFor(C.state.boards[el.dataset.id])));
  }
  function iconFor(b) {
    const s = document.createElement('span'); s.className = 't-ico'; s.style.backgroundColor = b.color || '#5f6b76'; s.textContent = (b.title || '?').trim().charAt(0).toUpperCase();
    if (b.cover) C.getImage(b.cover).then(src => { if (src) { s.style.backgroundImage = `url("${src}")`; s.textContent = ''; } }).catch(() => {}); return s;
  }

  /* roteiro do dia: o ecrã para usar na rua */
  function planHTML(b, ps) {
    const td = today(), days = windows(b);
    if (!days.length) return `<div class="t-body"><div class="t-cta"><h2>Quando vais?</h2><p>Com as datas e as horas dos voos consigo distribuir os lugares pelos dias.</p><button class="primary" data-a="edit">Pôr as datas</button></div></div>`;
    if (!ps.some(p => p.day)) { const n = ps.filter(p => p.ll).length;
      return `<div class="t-body"><div class="t-cta"><h2>${n ? `${n === 1 ? '1 lugar pronto' : n + ' lugares prontos'} para o roteiro` : 'Primeiro, os lugares'}</h2><p>${n ? 'Junto os que ficam perto uns dos outros, conto com as horas dos voos e evito os dias em que estão fechados, quando o mapa sabe o horário.' : 'Junta um quadro do Pinterest, um moodboard teu ou uma lista. A app encontra os lugares no mapa.'}</p>${n ? '<button class="primary" data-a="plan">Criar roteiro</button>' : '<button class="primary" data-a="tab" data-v="places">Juntar lugares</button>'}</div></div>`; }
    if (!days.some(d => d.date === T.day)) T.day = days.some(d => d.date === td) ? td : td > days[days.length - 1].date ? days[days.length - 1].date : days[0].date;
    const i = days.findIndex(d => d.date === T.day), w = days[i], list = byDay(ps, T.day), done = list.filter(p => p.status === 'done'), todo = list.filter(p => p.status !== 'done');
    const past = T.day < td, isToday = T.day === td, live = td >= days[0].date && td <= days[days.length - 1].date;
    const missed = live ? ps.filter(p => p.status === 'todo' && p.day && p.day < td) : [];
    const from = done.length ? done[done.length - 1].ll : b.tripStay?.ll, tl = X.timeline(todo, w, from);
    const strip = days.map((d, k) => { const l = ps.filter(p => p.day === d.date), ok = l.length && l.every(p => p.status === 'done'); return `<button data-a="day" data-v="${d.date}" class="${k === i ? 'on' : ''}${d.date === td ? ' today' : ''}"><b>${X.toDate(d.date).getDate()}</b><small>${ok ? '✓' : l.length ? l.length + (l.length === 1 ? ' lugar' : ' lug.') : 'livre'}</small></button>`; }).join('');
    const how = l => l.how === 'walk' ? `A pé, ${X.span(l.min)}` : l.how === 'transit' ? `Transportes ou carro, cerca de ${X.span(l.min)}` : `Viagem, cerca de ${X.span(l.min)}`;
    let first = true;
    const rows = tl.rows.map(r => {
      if (r.type === 'leg') return `<div class="t-leg"><span>${how(r)} · ${r.km < 1 ? Math.round(r.km * 1000 / 50) * 50 + ' m' : r.km.toFixed(1).replace('.', ',') + ' km'}</span></div>`;
      if (r.type === 'lunch') return `<div class="t-leg t-lunch"><span>Pausa para almoço</span></div>`;
      const p = r.p, h = X.hoursOn(p.hours, T.day), hero = first && isToday; first = false;
      return `<article class="t-stop${hero ? ' next' : ''}">${hero ? '<div class="t-kick">A seguir</div>' : ''}
        <div class="t-row" data-a="place" data-id="${p.id}">${thumb(p)}<div class="tx"><b>${esc(p.name)}${p.must ? ' ★' : ''}</b><small>${past ? 'Por visitar' : `${X.clock(r.at)} a ${X.clock(r.until)}`}${h ? ` · <span class="${h.open ? '' : 'bad'}">${esc(h.open ? (/^\d/.test(h.text) ? 'aberto ' : '') + h.text : 'Fechado neste dia')}</span>` : ''}</small>${p.note ? `<small class="note">${esc(p.note)}</small>` : ''}</div></div>
        <div class="t-acts"><button class="yes" data-a="done" data-id="${p.id}">Fui</button>${p.ll ? `<a href="${esc(dirUrl(p))}" target="_blank" rel="noopener noreferrer">Ir para lá</a>` : ''}<button data-a="skip" data-id="${p.id}">${isToday ? 'Hoje não deu' : past ? 'Não deu' : 'Outro dia'}</button></div></article>`;
    }).join('');
    const url = routeUrl(todo), arr = i === 0 && b.tripArr, dep = i === days.length - 1 && b.tripDep;
    const guide = window.WanderGuide.findItinerary(b.id, true);
    return `<nav class="g-strip">${strip}</nav><div class="t-body">
      ${missed.length && (isToday || past) ? `<div class="t-note"><p><b>${missed.length === 1 ? esc(missed[0].name) + ' ficou por visitar.' : missed.length + ' lugares ficaram por visitar.'}</b> Se já lá foste, abre o dia e carrega em Fui.</p><button class="primary" data-a="replan">Encaixar nos dias que faltam</button></div>` : ''}
      <div class="t-day"><div><h2>${long(T.day)}</h2><small>Dia ${i + 1} de ${days.length}${todo.length && !past ? ` · até às ${X.clock(tl.end)}` : ''}</small></div><div class="g-wx" hidden></div></div>
      ${arr ? `<div class="t-fly">Chegada do voo às ${esc(b.tripArr)}</div>` : ''}
      ${!past && tl.over > 30 ? `<div class="t-note"><p>Este dia está cheio: acaba ${X.span(tl.over)} depois do previsto.</p></div>` : ''}
      ${done.length ? `<div class="t-dones">${done.map(p => `<div class="t-done"><button data-a="done" data-id="${p.id}" title="Desmarcar" aria-label="Desmarcar ${esc(p.name)}">✓</button><span data-a="place" data-id="${p.id}">${esc(p.name)}</span></div>`).join('')}</div>` : ''}
      ${rows || (done.length ? '<p class="t-empty">Já viste tudo o que estava marcado para este dia.</p>' : w.cap ? '<p class="t-empty">Dia livre.</p>' : '<p class="t-empty">Dia de voo: não há tempo útil para visitas.</p>')}
      ${dep ? `<div class="t-fly">Voo de regresso às ${esc(b.tripDep)}. Conta estar no aeroporto às ${X.clock(Math.max(0, X.mins(b.tripDep) - 120))}.</div>` : ''}
      <div class="t-foot">${url ? `<a class="btn" href="${esc(url)}" target="_blank" rel="noopener noreferrer">Percurso no Google Maps</a>` : ''}<button data-a="addto">+ Acrescentar lugar</button>${td <= days[days.length - 1].date ? '<button data-a="optimise">Otimizar tudo de novo</button>' : ''}<button data-a="guide">${guide ? 'Notas e reservas do dia' : 'Juntar notas e reservas'}</button></div>
      <p class="t-fine">Horas e deslocações são estimativas. Confirma os horários antes de ir.</p></div>`;
  }

  function placesHTML(b, ps) {
    const scanN = ps.filter(p => p.scan).length, run = job?.id === b.id;
    const located = ps.filter(p => p.ll), loose = located.filter(p => !p.day && p.status !== 'done'), unk = ps.filter(p => !p.ll && !p.scan), inPlan = located.filter(p => p.day && p.status !== 'done').sort((a, z) => a.day < z.day ? -1 : a.day > z.day ? 1 : (a.ord || 0) - (z.ord || 0)), done = ps.filter(p => p.status === 'done');
    const item = (p, sub) => `<div class="t-row t-li" data-a="place" data-id="${p.id}">${thumb(p)}<div class="tx"><b>${esc(p.name || 'Pin sem texto')}${p.must ? ' ★' : ''}</b><small>${esc(sub)}</small></div></div>`;
    const sec = (t, l, sub) => l.length ? `<h3>${t} <span>${l.length}</span></h3>${l.map(p => item(p, sub(p))).join('')}` : '';
    const planned = hasPlan(b.id);
    return `<div class="t-body">
      <form class="t-add" data-f="add"><input name="q" placeholder="Acrescentar um lugar" autocomplete="off" enterkeyhint="search" aria-label="Acrescentar um lugar"><button class="primary">Procurar</button></form><div class="t-hits"></div>
      <div class="t-srcs"><button data-a="pin"><b>Pinterest</b><small>Um quadro público</small></button><button data-a="mood"><b>Moodboard</b><small>Um quadro teu</small></button><button data-a="paste"><b>Lista</b><small>Colar texto</small></button></div>
      ${(b.tripSrc || []).map((s, k) => `<div class="t-src"><span>${s.t === 'pin' ? 'Pinterest' : 'Moodboard'}: <b>${esc(s.t === 'pin' ? s.title : C.state.boards[s.id]?.title || s.title)}</b></span><button data-a="again" data-v="${k}">Ver se há novos</button></div>`).join('')}
      ${run ? `<div class="t-job"><i></i><span>A procurar no mapa: ${job.done} de ${job.total}</span><button data-a="stop">Parar</button></div>` : scanN ? `<div class="t-job"><span>${scanN === 1 ? 'Falta procurar 1' : 'Faltam procurar ' + scanN}</span><button data-a="scan">Continuar</button></div>` : ''}
      ${loose.length && !run ? `<button class="primary t-new" data-a="plan">${planned ? 'Encaixar no roteiro' : 'Criar roteiro'}</button>` : ''}
      ${sec(planned ? 'Sem dia' : 'Encontrados', loose, p => p.out ? 'Fora do roteiro' : [kind(p)[1], p.addr].filter(Boolean).join(' · '))}
      ${sec('No roteiro', inPlan, p => `${long(p.day)} · ${kind(p)[1]}`)}
      ${unk.length ? `<details ${unk.length < 6 ? 'open' : ''}><summary>Por identificar (${unk.length})</summary>${unk.map(p => item(p, 'Toca e escreve o nome do lugar')).join('')}</details>` : ''}
      ${sec('Visitados', done, p => p.day ? long(p.day) : 'Visitado')}
      ${!ps.length ? '<p class="t-empty">Do Pinterest leio os 50 pins mais recentes de cada quadro, porque é o que o Pinterest mostra sem conta.</p>' : ''}
      <p class="t-fine">Lugares e horários: © colaboradores do OpenStreetMap</p></div>`;
  }

  function mapHTML(b, ps) {
    const days = windows(b);
    return `<nav class="t-chips"><button data-a="mapday" data-v="" class="${T.mapAll ? 'on' : ''}">Todos</button>${days.map((d, i) => ps.some(p => p.day === d.date) ? `<button data-a="mapday" data-v="${d.date}" class="${!T.mapAll && T.day === d.date ? 'on' : ''}"><i style="background:${color(i)}"></i>${short(d.date)}</button>` : '').join('')}</nav><div id="t-map"></div>`;
  }
  const color = i => window.WanderMap.COLORS[i % window.WanderMap.COLORS.length];
  function drawMap(b, ps) {
    const el = root.querySelector('#t-map'); if (!window.L || !el) return;
    const days = windows(b).map(d => d.date), all = T.mapAll || !ps.some(p => p.day === T.day), list = ps.filter(p => p.ll && (all || p.day === T.day));
    map = L.map(el).setView(b.tripGeo?.ll || [30, 0], b.tripGeo ? 12 : 2);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(map);
    const pts = [];
    const pin = (ll, bg, txt, pop) => { pts.push(ll); return L.marker(ll, { icon: L.divIcon({ className: 'bm-pin', html: `<span style="background:${bg}">${txt}</span>`, iconSize: [26, 26], iconAnchor: [13, 13] }) }).addTo(map).bindPopup(pop); };
    if (b.tripStay?.ll) pin(b.tripStay.ll, '#1f2328', '⌂', `<b>${esc(b.tripStay.name)}</b>`);
    days.forEach((d, i) => { const l = byDay(list, d); l.forEach((p, k) => pin(p.ll, p.status === 'done' ? '#43a36b' : color(i), p.status === 'done' ? '✓' : k + 1, pop(p)));
      if (l.length > 1) L.polyline(l.map(p => p.ll), { color: color(i), weight: 3, opacity: .55 }).addTo(map); });
    list.filter(p => !p.day).forEach(p => pin(p.ll, '#8a949e', '•', pop(p)));
    if (pts.length) map.fitBounds(L.latLngBounds(pts), { padding: [36, 36], maxZoom: 15 });
    function pop(p) { return `<b>${esc(p.name)}</b><br>${p.day ? esc(long(p.day)) : 'Sem dia'}<br><a href="#" data-a="place" data-id="${p.id}">Ver detalhes</a>`; }
  }

  /* ---------- folhas (por cima do ecrã) ---------- */
  function sheet(html) {
    root.querySelector('.g-sheet')?.remove(); document.querySelector('#t-toast')?.classList.remove('show');
    const s = document.createElement('div'); s.className = 'g-sheet'; s.innerHTML = `<div class="g-sheet-in t-sheet">${html}</div>`;
    s.addEventListener('pointerdown', e => { if (e.target === s) s.remove(); }); root.appendChild(s); return s;
  }
  const closeSheet = () => root.querySelector('.g-sheet')?.remove();
  function placeSheet(id) {
    const p = C.state.items[id]; if (!p) return; const b = board(), days = windows(b).map(d => d.date);
    const durs = [...new Set([15, 30, 45, 60, 75, 90, 120, 150, 180, 210, 240, 300, 360, 480, p.dur])].sort((a, b) => a - b), l = p.day ? byDay(placesOf(b.id), p.day).filter(x => x.status !== 'done') : [];
    const s = sheet(`${p.img || p.pic ? thumb(p, 't-hero') : ''}<label>Nome<input name="name" value="${esc(p.name)}"></label>
      ${!p.ll ? `${p.text ? `<p class="muted">${esc(p.text)}</p>` : ''}<button class="primary wide" data-s="find">Procurar no mapa</button><div class="t-hits"></div>` : `<p class="muted">${esc([kind(p)[1], p.addr].filter(Boolean).join(' · '))}${p.hours ? `<br>Horário: ${esc(p.hours)}` : ''}</p>
      <div class="t-two"><label>Dia<select name="day"><option value="">Sem dia</option>${days.map(d => `<option value="${d}" ${d === p.day ? 'selected' : ''}>${long(d)}</option>`).join('')}</select></label><label>Tempo de visita<select name="dur">${durs.map(d => `<option value="${d}" ${d === p.dur ? 'selected' : ''}>${X.span(d)}</option>`).join('')}</select></label></div>
      <label class="g-chk"><input type="checkbox" name="must" ${p.must ? 'checked' : ''}> Imperdível: entra primeiro no roteiro</label>
      <label class="g-chk"><input type="checkbox" name="lock" ${p.lock ? 'checked' : ''} ${p.day ? '' : 'disabled'}> Fixo neste dia: a otimização não o muda</label>`}
      <label>Notas<textarea name="note" placeholder="Bilhetes, o que pedir, a que horas ir…">${esc(p.note || '')}</textarea></label>
      <div class="t-foot">${p.ll ? `<a class="btn" href="${esc(mapsUrl(p))}" target="_blank" rel="noopener noreferrer">Google Maps</a>` : ''}${p.url && C.safeUrl(p.url) ? `<a class="btn" href="${esc(C.safeUrl(p.url))}" target="_blank" rel="noopener noreferrer">Ver pin</a>` : ''}
        ${p.day && l.length > 1 && l.includes(p) ? '<button data-s="up">Mais cedo</button><button data-s="down">Mais tarde</button>' : ''}<button data-s="done">${p.status === 'done' ? 'Afinal não fui' : 'Já fui'}</button><button class="danger" data-s="del">Remover</button></div>
      <div class="row"><span class="spacer"></span><button class="primary" data-s="ok">Fechar</button></div>`);
    loadThumbs(s);
    s.addEventListener('change', e => {
      const n = e.target.name, v = e.target.value, q = C.state.items[id]; if (!q) return;
      change(() => {
        if (n === 'name' && v.trim()) q.name = v.trim(); if (n === 'note') q.note = v.trim();
        if (n === 'dur') q.dur = +v; if (n === 'must') q.must = e.target.checked; if (n === 'lock') q.lock = e.target.checked;
        if (n === 'day') { q.day = v || null; q.lock = !!v; q.out = !v; q.ord = 99; const lk = s.querySelector('[name=lock]'); lk.checked = q.lock; lk.disabled = !v; if (v) order(v); }
      }); draw();
    });
    s.addEventListener('click', async e => {
      const a = e.target.closest('[data-s]')?.dataset.s; if (!a) return;
      if (a === 'ok') return s.remove(); if (a === 'done') { s.remove(); return visited(id); }
      if (a === 'up' || a === 'down') return move(id, a === 'up' ? -1 : 1);
      if (a === 'del') { s.remove(); change(() => { const q = C.state.items[id]; if (q.src) { q.status = 'no'; q.day = null; } else delete C.state.items[id]; }); draw(); return toast(`${p.name || 'Pin'} removido.`, true); }
      if (a === 'find') hits(s.querySelector('.t-hits'), s.querySelector('[name=name]').value, r => { s.remove(); change(() => { fill(C.state.items[id], r); if (hasPlan(b.id)) plan(b); }); draw(); toast(placed(C.state.items[id]), true); });
    });
  }
  // encaixar um lugar na ordem do dia que se escolheu à mão
  function order(day) { const b = board(), l = byDay(placesOf(b.id), day).filter(p => p.status !== 'done' && p.ll); X.orderTour(l, b.tripStay?.ll || null).forEach((p, i) => p.ord = i); }
  const placed = p => p.day ? `${p.name} ficou em ${long(p.day)}.` : hasPlan(p.boardId) ? `${p.name} não coube nos dias da viagem. Está em Lugares, sem dia.` : `${p.name} guardado.`;

  // procurar um lugar pelo nome e escolher entre os resultados
  async function hits(box, q, pick, wide) {
    q = q.trim(); if (q.length < 3) return; const b = board(); box.innerHTML = '<p class="muted">A procurar…</p>';
    if (!b.tripGeo && !wide) { const g = await findDest(b.tripDest || b.title); if (g) { b.tripGeo = g; C.touch(); } }
    const g = !wide && b.tripGeo, rs = await window.WanderMap.search(q, { limit: 5, ...(g ? g.box ? { box: g.box, bounded: true } : { country: g.cc } : {}) }); if (!box.isConnected) return;
    if (rs === undefined) return box.innerHTML = '<p class="muted">Sem ligação ao mapa. Tenta outra vez quando tiveres internet.</p>';
    if (!rs.length && g) return hits(box, q, pick, true);
    if (!rs.length) return box.innerHTML = '<p class="muted">Não encontrei. Experimenta o nome completo, ou o nome no idioma do país.</p>';
    box.innerHTML = rs.map((r, i) => `<button type="button" data-h="${i}"><b>${esc(r.name || r.display_name.split(',')[0])}</b><small>${esc(r.display_name.split(',').slice(1, 5).join(','))}</small></button>`).join('');
    box.onclick = e => { const i = e.target.closest('[data-h]')?.dataset.h; if (i != null) { box.innerHTML = ''; pick(slim(rs[i])); } };
  }
  function addPlace(r, day) {
    const b = board(), dup = sameSpot(placesOf(b.id), r); if (dup) { toast(`${dup.name} já está na viagem.`); return placeSheet(dup.id); }
    let p; change(() => { p = newPlace(b.id, {}); fill(p, r); if (day) { p.day = day; p.lock = true; p.ord = 99; order(day); } else if (hasPlan(b.id)) plan(b); });
    draw(); toast(placed(p), true);
  }
  function addSheet() {
    const day = T.day, live = day >= today();
    const s = sheet(`<h2>Acrescentar lugar</h2><form class="t-add"><input name="q" placeholder="Nome do lugar" autocomplete="off" enterkeyhint="search" aria-label="Nome do lugar"><button class="primary">Procurar</button></form>
      <label class="g-chk"><input type="radio" name="w" value="" checked> No melhor dia para o percurso</label>${live ? `<label class="g-chk"><input type="radio" name="w" value="1"> Em ${long(day)}</label>` : ''}<div class="t-hits"></div><div class="row"><span class="spacer"></span><button data-s="x">Cancelar</button></div>`);
    s.querySelector('input').focus(); s.querySelector('[data-s]').onclick = closeSheet;
    s.querySelector('form').onsubmit = e => { e.preventDefault(); hits(s.querySelector('.t-hits'), s.querySelector('[name=q]').value, r => { const w = s.querySelector('[name=w]:checked').value; s.remove(); addPlace(r, w && day); }); };
  }
  function pinSheet() {
    const s = sheet(`<h2>Quadro do Pinterest</h2><p class="muted">Cola o link do quadro. Tem de ser público, e leio os 50 pins mais recentes. O link fica guardado na viagem para depois ires buscar os novos.</p>
      <input name="u" type="url" placeholder="https://pt.pinterest.com/nome/quadro" autocomplete="off" aria-label="Link do quadro"><p class="t-err" role="alert"></p><div class="row"><button data-s="x">Cancelar</button><span class="spacer"></span><button class="primary" data-s="go">Ir buscar</button></div>`);
    const i = s.querySelector('input'), go = s.querySelector('[data-s=go]'), err = s.querySelector('.t-err'); i.focus(); s.querySelector('[data-s=x]').onclick = closeSheet;
    const run = async () => { err.textContent = ''; go.disabled = true; go.textContent = 'A ler…'; try { await pullPinterest(i.value.trim()); s.remove(); } catch (e) { err.textContent = e.message; } go.disabled = false; go.textContent = 'Ir buscar'; };
    go.onclick = run; i.onkeydown = e => { if (e.key === 'Enter') run(); };
  }
  function moodSheet() {
    const s = sheet('<h2>Moodboard</h2><p class="muted">Leio as notas, os links, as legendas e os mapas do quadro que escolheres, e dos quadros dentro dele.</p><input name="q" placeholder="Procurar um quadro" autocomplete="off" aria-label="Procurar um quadro"><div class="t-hits"></div><div class="row"><span class="spacer"></span><button data-s="x">Cancelar</button></div>');
    const q = s.querySelector('input'), box = s.querySelector('.t-hits'), b = board(); s.querySelector('[data-s]').onclick = closeSheet;
    const words = X.norm(b.tripDest || b.title).split(' ').filter(w => w.length > 3);
    const list = () => { const n = X.norm(q.value), l = Object.values(C.state.boards).filter(x => x.kind !== 'home' && (!n || X.norm(x.title).includes(n)));
      const rank = x => x.id === b.id ? 0 : words.some(w => X.norm(x.title).includes(w)) ? 1 : 2; l.sort((x, y) => rank(x) - rank(y) || (y.u || 0) - (x.u || 0));
      box.innerHTML = l.slice(0, 30).map(x => `<button type="button" data-h="${esc(x.id)}"><b>${esc(x.title || 'Sem título')}</b><small>${x.id === b.id ? 'O quadro desta viagem' : esc(C.state.boards[x.parentId]?.title || '')}</small></button>`).join('') || '<p class="muted">Nenhum quadro com esse nome.</p>'; };
    list(); q.oninput = list;
    box.onclick = e => { const id = e.target.closest('[data-h]')?.dataset.h; if (!id) return; s.remove(); b.tripSrc = [...(b.tripSrc || []).filter(x => x.id !== id), { t: 'board', id, title: C.state.boards[id].title }]; C.touch(); fromBoard(id); };
  }
  function fromBoard(id) { if (!C.state.boards[id]) return toast('Esse quadro já não existe.'); const n = enqueue(T.id, entriesFrom(id)); draw(); if (!n) toast('Não há nada novo neste quadro.'); }
  function pasteSheet() {
    const s = sheet('<h2>Colar uma lista</h2><p class="muted">Um lugar por linha. Também podes colar um texto de um blogue ou de uma mensagem.</p><textarea rows="7" placeholder="Livraria Lello&#10;Torre dos Clérigos"></textarea><div class="row"><button data-s="x">Cancelar</button><span class="spacer"></span><button class="primary" data-s="go">Procurar lugares</button></div>');
    const t = s.querySelector('textarea'); t.focus(); s.querySelector('[data-s=x]').onclick = closeSheet;
    s.querySelector('[data-s=go]').onclick = () => {
      const lines = t.value.split('\n').map(l => l.replace(/^\s*(?:\d{1,2}\s*[.)\-:]|[-•*✓])\s*/, '').trim()).filter(l => l.length > 2); if (!lines.length) return; s.remove();
      enqueue(T.id, lines.slice(0, 200).map(l => l.length <= 60 ? { name: l, text: l, exact: true } : { text: l })); draw();
    };
  }

  /* criar ou editar a viagem */
  function form(id) {
    T = { ...(T || {}), form: true }; const b = id && board(id), r = b && window.WanderGuide.tripRange(id), v = (x, d = '') => esc(x ?? d);
    let main = root.querySelector('.t-main'); if (!main) { root.innerHTML = '<div class="t-main"></div>'; main = root.firstChild; } if (map) { map.remove(); map = null; }
    main.innerHTML = shell(b ? 'Editar viagem' : 'Nova viagem', b ? b.title : 'Destino e voos', `<form class="t-body t-form" data-f="trip">
      <label>Para onde vais?<input name="dest" required placeholder="Cidade, região ou país" value="${v(b?.tripDest, b?.title)}" autocomplete="off"></label>
      <fieldset><legend>Voo de ida</legend><label>Dia de chegada<input type="date" name="start" required value="${v(r && X.iso(r.start))}"></label><label>Hora a que aterras<input type="time" name="arr" value="${v(b?.tripArr)}"></label></fieldset>
      <fieldset><legend>Voo de regresso</legend><label>Dia<input type="date" name="end" required value="${v(r && X.iso(r.end))}"></label><label>Hora a que descola<input type="time" name="dep" value="${v(b?.tripDep)}"></label></fieldset>
      <label>Onde ficas? <small>Opcional. O percurso de cada dia começa aqui.</small><input name="stay" placeholder="Nome ou morada do alojamento" value="${v(b?.tripStay?.name)}" autocomplete="off"></label>
      <fieldset class="t-pace"><legend>Ritmo</legend>${[['calmo', 'Calmo', '10h às 17h30'], ['normal', 'Normal', '9h30 às 19h'], ['cheio', 'Cheio', '9h às 21h']].map(([k, l, d]) => `<label><input type="radio" name="pace" value="${k}" ${k === (b?.tripPace || 'normal') ? 'checked' : ''}><span><b>${l}</b><small>${d}</small></span></label>`).join('')}</fieldset>
      <p class="t-err" role="alert"></p><button class="primary wide">${b ? 'Guardar' : 'Continuar'}</button>${b ? '<button type="button" class="wide" data-a="board">Abrir o quadro desta viagem</button>' : ''}</form>`);
    const f = main.querySelector('form'), e = f.elements; e.start.onchange = () => { e.end.min = e.start.value; if (!e.end.value || e.end.value < e.start.value) e.end.value = e.start.value; };
    f.onsubmit = async ev => {
      ev.preventDefault(); const err = f.querySelector('.t-err'), go = f.querySelector('.primary'), dest = e.dest.value.trim(), stay = e.stay.value.trim(); err.textContent = '';
      if (e.end.value < e.start.value) return err.textContent = 'O regresso é antes da chegada.';
      if (X.datesBetween(e.start.value, e.end.value).length >= 120) return err.textContent = 'Só consigo planear viagens até 119 dias.';
      go.disabled = true; go.textContent = 'A procurar no mapa…';
      let g = b?.tripDest === dest ? b.tripGeo : null; if (!g) g = await findDest(dest);
      let home = b?.tripStay?.name === stay ? b.tripStay : stay ? { name: stay } : null;
      if (home && !home.ll && g) { const opt = g.box ? { box: g.box, bounded: true } : { country: g.cc }, h = (await window.WanderMap.search(stay, { limit: 1, ...opt }))?.[0]; if (h) home = { name: stay, ll: [+h.lat, +h.lon] }; }
      go.disabled = false; go.textContent = b ? 'Guardar' : 'Continuar'; if (!f.isConnected) return;
      if (g === null) return err.textContent = `Não encontrei "${dest}" no mapa. Confirma o nome ou acrescenta o país.`;
      let nid = id;
      change(() => {
        if (!nid) { nid = C.uid(); C.state.boards[nid] = { id: nid, title: dest.split(',')[0], kind: 'trip', parentId: null, color: '#3a7bd5', created: Date.now() }; }
        const n = board(nid); Object.assign(n, { tripDest: dest, tripStart: e.start.value, tripEnd: e.end.value, tripArr: e.arr.value, tripDep: e.dep.value, tripPace: e.pace.value, tripStay: home || undefined, tripGeo: g || undefined });
        if (!n.kind) n.kind = 'trip'; datesChanged(nid); if (hasPlan(nid)) plan(n);
      });
      T = { id: nid, tab: b && isPlanned(nid) && placesOf(nid).length ? 'plan' : 'places', day: null }; C.render(); draw();
      if (home && !home.ll) toast('Não encontrei o alojamento no mapa. O resto ficou guardado.'); else if (b && hasPlan(nid)) toast('Roteiro ajustado às novas datas.', true);
    };
  }

  /* ---------- toques ---------- */
  root.addEventListener('submit', e => {
    if (e.target.dataset.f !== 'add') return; e.preventDefault();
    hits(root.querySelector('.t-main .t-hits'), e.target.q.value, r => { document.activeElement?.blur(); addPlace(r); });
  });
  root.addEventListener('click', async e => {
    const el = e.target.closest('[data-a]'); if (!el || el.closest('.t-sheet')) return; const { a, v, id } = el.dataset; if (el.tagName === 'A') e.preventDefault();
    if (a === 'back') { if (T.form) { T.form = false; if (T.id) return draw(); } if (T.id) { T = { id: null }; localStorage.removeItem(LAST); return draw(); } return close(); }
    if (a === 'new') { T = { id: null }; return form(null); }
    if (a === 'open') return show(id);
    if (a === 'edit') return form(T.id);
    if (a === 'board') { const t = T.id; close(); return C.openBoard(t); }
    if (a === 'tab') { T.tab = v; mapSig = ''; T.mapAll = !T.day; return draw(); }
    if (a === 'day') { T.day = v; return draw(); }
    if (a === 'mapday') { T.mapAll = !v; if (v) T.day = v; return draw(); }
    if (a === 'place') return placeSheet(id);
    if (a === 'done') return visited(id);
    if (a === 'skip') return skipDay(id);
    if (a === 'plan' || a === 'replan') { const first = !hasPlan(T.id); if (!board().tripStart) return form(T.id); T.tab = 'plan'; if (a === 'plan') T.day = null; else T.day = today(); return replan(first); }
    if (a === 'optimise') return replan(true);
    if (a === 'addto') return addSheet();
    if (a === 'pin') return pinSheet(); if (a === 'mood') return moodSheet(); if (a === 'paste') return pasteSheet();
    if (a === 'stop') { if (job) job.stop = true; return; }
    if (a === 'scan') { scan(T.id); return draw(); }
    if (a === 'again') { const s = board().tripSrc[+v]; if (s.t !== 'pin') return fromBoard(s.id); el.disabled = true; el.textContent = 'A ler…'; try { await pullPinterest(s.url); } catch (x) { toast(x.message); draw(); } return; }
    if (a === 'guide') { const t = T.id, i = windows(board()).findIndex(d => d.date === T.day); close(); C.openBoard(t); return window.WanderGuide.open(i < 0 ? 0 : i); }
  });
  document.addEventListener('keydown', e => { if (e.key !== 'Escape' || root.hidden) return; if (root.querySelector('.g-sheet')) closeSheet(); else root.querySelector('[data-a=back]')?.click(); });

  function show(id, placeId) {
    const b = board(id); if (!b) return;
    T = { id, tab: placesOf(id).some(p => p.day) ? 'plan' : 'places', day: null };
    root.hidden = false; document.body.classList.add('guide-open');
    if (!isPlanned(id)) return form(id);                     // quadro de viagem antigo: confirmar destino e datas primeiro
    draw(); if (placeId) placeSheet(placeId); if (navigator.onLine) scan(id);
  }
  function open(id, placeId) { if (id) return show(id, placeId); T = { id: null }; root.hidden = false; document.body.classList.add('guide-open'); draw(); }
  function close() { closeSheet(); if (map) { map.remove(); map = null; } root.hidden = true; root.innerHTML = ''; T = null; localStorage.removeItem(LAST); document.body.classList.remove('guide-open'); C.render(); }
  // chegou uma alteração de outro aparelho: atualizar, sem apagar o que se está a escrever
  function refresh() { if (T && !root.hidden && !T.form && !root.querySelector('.t-main')?.contains(document.activeElement?.closest?.('input,textarea') || null)) draw(); }

  document.querySelector('#btn-trips').onclick = () => open();
  document.querySelector('#trip-btn').onclick = () => open(C.current);
  window.WanderTrips = { open, close, refresh, isPlanned, datesChanged };
  // o iPhone fecha a app em segundo plano: ao voltar durante a viagem, abre onde se estava
  (function resume() {
    if (!C.state) return setTimeout(resume, 60);
    C.render();
    let l = null; try { l = JSON.parse(localStorage.getItem(LAST)); } catch {}
    if (l?.id && Date.now() - l.at < 12 * 36e5 && C.state.boards[l.id] && !/access_token|abrir=/.test(window.WanderStartHash || '')) { show(l.id); if (T && !T.form && l.tab) { T.tab = l.tab; T.mapAll = true; draw(); } }
  })();
})();
