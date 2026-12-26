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
  // horas úteis de cada dia; nos dias em que se muda de cidade, a viagem ocupa o início do dia
  const windows = b => {
    const ds = X.dayWindows(tripOf(b), new Date()), rt = b.tripRoute; if (!rt) return ds;
    const less = (d, start, end) => { const lunch = start < 750 && end > 840 ? 60 : 0, cap = end - start - lunch; return { ...d, start, end, lunch, cap: cap < 45 ? 0 : cap }; };
    for (const s of rt.stops) if (s.min && s.eve) { const d = ds.find(d => d.date === s.from); if (d) d.move = s; } else if (s.min) { const i = ds.findIndex(d => d.date === s.from); if (i >= 0) ds[i] = { ...less(ds[i], ds[i].start + s.min, Math.max(ds[i].end, Math.min(1290, ds[i].start + s.min))), move: s }; }
    if (rt.back && ds.length) { const i = ds.length - 1; ds[i] = { ...less(ds[i], ds[i].start, ds[i].end - rt.back), back: rt.back }; }
    return ds;
  };
  const stopOn = (b, d) => b.tripRoute?.stops.find(s => d >= s.from && d <= s.to);
  const zoneOut = (b, p) => b.tripRoute?.out.find(o => o.ids.includes(p.id));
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
  // "a cidade" só ocupa tempo no roteiro quando ainda não há sítios concretos marcados nela
  const covered = list => { const spots = list.filter(p => p.kind !== 'cidade').length; return spots >= 3 ? list.filter(p => p.kind !== 'cidade') : list; };
  const wide = (b, ps) => {                                                  // a viagem passa por zonas longe umas das outras?
    const pts = [b.tripFrom?.ll, b.tripTo?.ll].filter(Boolean).concat(ps.map(p => p.ll)); if (b.tripFrom?.ll && b.tripTo?.ll && X.km(b.tripFrom.ll, b.tripTo.ll) > 130) return true;
    let far = 0; for (const p of pts) for (const q of pts) far = Math.max(far, X.km(p, q)); return far > 650;
  };
  const askedFor = (b, ll) => (b.tripWant || []).findIndex(w => X.km(w.ll, ll) < 100);
  function nameOf(z) {
    const l = z.all || z.list; if (z.name) return z.name; const c = l.find(p => p.kind === 'cidade' && X.km(p.ll, z.ll) < 60) || l.find(p => p.kind === 'cidade'); if (c) return c.name;
    const n = {}; for (const p of l) { const q = C.state.items[p.id]; if (q?.src?.startsWith('guia:') && q.addr) n[q.addr] = (n[q.addr] || 0) + 1; } const said = Object.keys(n).sort((x, y) => n[y] - n[x])[0]; if (said) return said;   // o ficheiro de lugares já traz a cidade
    const k = geo['@' + z.ll.map(x => x.toFixed(1)).join()]; return k || '';
  }
  function plan(b, { force = false, fresh = false } = {}) {
    const td = today(), all = placesOf(b.id).filter(p => p.status === 'todo' && p.ll), ps = all.filter(p => !p.out && !p.abroad); let left = 0; b.tripBase = b.tripStart;
    if (!X.dayWindows(tripOf(b), new Date()).some(d => d.date >= td)) return null;
    const put = (list, days, home) => { const use = covered(list), res = X.optimise(use, days, { home, force });
      for (const p of list) { const r = res.get(p.id) || { day: null, ord: 0 }; if ((p.day || null) !== r.day || p.ord !== r.ord) { p.day = r.day; p.ord = r.ord; } if (!r.day) { if (use.includes(p)) left++; p.lock = false; } } };
    if (!b.tripFixed && !wide(b, ps)) { delete b.tripRoute; put(ps, windows(b).filter(d => d.date >= td), b.tripStay?.ll || null); return { left, n: ps.length, out: 0 }; }

    if (b.tripFixed && b.tripRoute) return planFixed(b, all, td, force);

    // várias cidades: primeiro escolher por onde se passa e quantos dias, depois encher os dias de cada cidade
    const old = b.tripRoute, days = X.dayWindows(tripOf(b), new Date()).filter(d => d.date >= td), last = days[days.length - 1].date;
    const seeds = [], seed = (name, ll) => { if (!ll) return -1; let i = seeds.findIndex(s => X.km(s.ll, ll) < 130); if (i < 0) i = seeds.push({ name, ll }) - 1; return i; };
    const here = old && td > b.tripStart && stopOn(b, td); let from = here ? seed(here.name, here.ll) : seed(b.tripFrom?.name, b.tripFrom?.ll), to = seed(b.tripTo?.name, b.tripTo?.ll);
    for (const w of b.tripWant || []) seed(w.name, w.ll);
    const Z = X.zones(ps.map(p => ({ id: p.id, ll: p.ll, dur: p.dur, must: p.must, kind: p.kind, name: p.name, pics: (p.pics || []).length })), seeds), full = Z.map(z => z.list); Z.forEach(z => { z.all = z.list; z.list = covered(z.list); });
    const big = () => Z.reduce((a, z, i) => z.list.length > Z[a].list.length ? i : a, 0); if (from < 0) from = to >= 0 ? to : big(); if (to < 0) to = from;
    const keep = !force && !fresh && old && old.stops.some(s => s.to >= td) && old.stops[old.stops.length - 1].to === last && (here || old.stops[0].from === days[0].date);
    let R;
    if (keep) {
      const zi = s => Z.reduce((a, z, i) => X.km(z.ll, s.ll) < X.km(Z[a].ll, s.ll) ? i : a, 0);
      R = { stops: old.stops.filter(s => s.to >= td).map(s => ({ z: zi(s), from: s.from, to: s.to, min: s.min, how: s.how })), back: old.back };
    }
    const wants = (b.tripWant || []).slice(); let r;
    for (;;) {                                                                // pedidos que não cabem nas datas: cai o mais antigo
      const want = {}; for (const w of wants) { const i = Z.findIndex(z => X.km(z.ll, w.ll) < 100); if (i >= 0) want[i] = { in: w.in, days: w.days }; }
      if (keep) for (const s of R.stops) want[s.z] = { in: true };
      const ask = JSON.parse(JSON.stringify(want)); r = X.chooseRoute(Z, days, { from, to, want });
      const bad = r.refused.length || r.stops.some(s => ask[s.z]?.days && r.stops.length > 1 && s.b - s.a !== ask[s.z].days); if (keep || !bad || !wants.length) break; wants.shift();
    }
    if (b.tripWant && wants.length < b.tripWant.length) { b.tripWant = wants; plan.dropped = true; }
    if (!R) R = { stops: r.stops.map(s => ({ z: s.z, from: days[s.a].date, to: days[s.b - 1].date, min: s.hop?.min || 0, how: s.hop?.how || '' })), back: r.back?.min || 0 };
    const used = new Set(R.stops.map(s => s.z)), past = old && here ? old.stops.filter(s => s.to < td) : [];
    const stops = R.stops.map(s => ({ name: nameOf(Z[s.z]), ll: Z[s.z].ll, from: here && Z[s.z].ll === here.ll ? here.from : s.from, to: s.to, min: s.min, how: s.how }));
    if (here && stops[0] && X.km(stops[0].ll, here.ll) < 130) { stops[0].from = here.from; stops[0].min = here.min; stops[0].how = here.how; }
    b.tripRoute = { stops: [...past, ...stops], back: R.back,
      out: r.out.filter(o => !used.has(o.z)).map(o => ({ name: nameOf(Z[o.z]), ll: Z[o.z].ll, km: o.km, extra: o.extra, days: o.days, gets: o.gets, net: o.net, ids: full[o.z].map(p => p.id) })).sort((x, y) => y.ids.length - x.ids.length) };
    const win = windows(b), locked = ps.filter(p => p.lock && p.day >= td), seen = new Set();
    R.stops.forEach(s => {
      const ds = win.filter(d => d.date >= td && d.date >= s.from && d.date <= s.to), mine = full[s.z].map(p => C.state.items[p.id]).filter(p => !seen.has(p.id) && (!locked.includes(p) || ds.some(d => d.date === p.day)));
      for (const p of locked) if (!mine.includes(p) && ds.some(d => d.date === p.day)) mine.push(p); mine.forEach(p => seen.add(p.id));
      put(mine, ds, b.tripStay?.ll && X.km(b.tripStay.ll, Z[s.z].ll) < 90 ? b.tripStay.ll : Z[s.z].ll);          // sem alojamento, os dias contam-se a partir do centro da cidade
    });
    let out = 0; for (const p of ps) if (!seen.has(p.id)) { if (p.day) p.day = null; p.lock = false; out++; }
    nameZones(b.id); return { left, n: ps.length, out, cities: stops.length };
  }
  /* roteiro que veio feito num ficheiro (b.tripFixed): as cidades e os dias marcados não mudam.
     Só se encaixam os lugares que entraram depois ou que ficaram por visitar; os que o roteiro deixou de fora (`off`) ficam em Rota. */
  function planFixed(b, all, td, force) {
    const rt = b.tripRoute, ps = all.filter(p => !p.out && !p.abroad), Z = X.zones(ps.map(p => ({ id: p.id, ll: p.ll, kind: p.kind, name: p.name })), rt.stops.map(s => ({ name: s.name, ll: s.ll }))), out = []; let left = 0;
    Z.forEach((z, i) => {
      const s = rt.stops[i], l = z.list.map(x => C.state.items[x.id]), free = l.filter(p => !(p.day >= td)), rest = free.filter(p => !s || p.off), add = free.filter(p => !rest.includes(p)), ds = s ? windows(b).filter(d => d.date >= td && d.date >= s.from && d.date <= s.to) : [];
      for (const p of free) { p.day = null; p.lock = false; delete p.time; }
      if (add.length && ds.length) {
        const kept = l.filter(p => p.day >= td), lock = new Map(kept.map(p => [p, p.lock])); kept.forEach(p => p.lock = true);
        const res = X.optimise([...kept, ...add], ds, { home: b.tripStay?.ll && X.km(b.tripStay.ll, s.ll) < 90 ? b.tripStay.ll : s.ll, force }); lock.forEach((v, p) => p.lock = v);
        for (const p of add) { const day = res.get(p.id)?.day; if (!day) continue; const seq = byDay(kept, day), cost = k => (k ? X.km(seq[k - 1].ll, p.ll) : 0) + (seq[k] ? X.km(p.ll, seq[k].ll) : 0) - (k && seq[k] ? X.km(seq[k - 1].ll, seq[k].ll) : 0);
          let at = 0; for (let k = 1; k <= seq.length; k++) if (cost(k) < cost(at)) at = k; p.day = day; seq.splice(at, 0, p); seq.forEach((x, k) => x.ord = k); kept.push(p); }
      }
      left += add.filter(p => !p.day).length;
      const lost = s ? rest : l.filter(p => !p.day); if (!lost.length) return;
      const near = rt.stops.reduce((a, x) => X.km(x.ll, z.ll) < X.km(a.ll, z.ll) ? x : a);
      out.push({ name: s ? s.name : nameOf(z), ll: z.ll, km: Math.round(X.km(near.ll, z.ll) / 1.3), extra: null, days: 0, gets: 0, net: 0, ids: lost.map(p => p.id), ...(s ? { near: true } : {}) });
    });
    rt.out = out.sort((x, y) => !!y.near - !!x.near || y.ids.length - x.ids.length); nameZones(b.id);
    return { left, n: ps.length, out: out.reduce((n, o) => n + o.ids.length, 0), cities: rt.stops.length };
  }
  // nomes das zonas que nenhum pin diz: pergunta-se ao mapa, uma de cada vez
  async function nameZones(bid) {
    if (nameZones.on) return; nameZones.on = true;
    try { for (let o; (o = [...(board(bid)?.tripRoute?.stops || []), ...(board(bid)?.tripRoute?.out || [])].find(x => !x.name && !x.tried)); ) {
      const k = '@' + o.ll.map(x => x.toFixed(1)).join(); if (!(k in geo)) { const n = await window.WanderMap.townAt(o.ll); if (n === undefined) return; geo[k] = n.replace(/ (City|County)$/, ''); saveGeo(); }
      const rt = board(bid)?.tripRoute; if (!rt) return; for (const x of [...rt.stops, ...rt.out]) if (X.km(x.ll, o.ll) < 5) { x.name = geo[k]; x.tried = true; } C.touch(); if (T?.id === bid) refresh();
    } } finally { nameZones.on = false; }
  }
  const nearest = (b, o) => b.tripRoute.stops.reduce((a, s) => X.km(s.ll, o.ll) < X.km(a.ll, o.ll) ? s : a).name;
  // porque é que um lugar está sem dia
  function why(b, p) {
    if (p.abroad) return `Não entra na viagem (${p.abroad}).`; if (p.out) return 'Tiraste-o do roteiro.'; const z = zoneOut(b, p); if (z?.near) return `Fica em ${z.name}, mas não está no teu roteiro. Para o juntar, escolhe um dia.`; if (z) return `Fora de rota: fica a ${z.km} km ${nearest(b, z) ? 'de ' + nearest(b, z) : 'da cidade mais próxima do roteiro'}.`;
    if (!b.tripStart) return ''; const stops = b.tripRoute?.stops, st = stops?.reduce((a, s) => X.km(s.ll, p.ll) < X.km(a.ll, p.ll) ? s : a), td = today();
    const ds = windows(b).filter(d => d.date >= td && (!st || d.date >= st.from && d.date <= st.to)), base = b.tripStay?.ll && X.km(b.tripStay.ll, p.ll) < 400 ? b.tripStay.ll : st?.ll || b.tripGeo?.ll, name = st?.name || b.tripDest;
    if (p.kind === 'cidade') return 'Já tens lugares marcados nesta cidade.';
    if (ds.length && ds.every(d => X.hoursOn(p.hours, d.date)?.open === false)) return `Está fechado ${ds.length === 1 ? 'no dia em que lá estás' : 'nos dias em que lá estás'}.`;
    const l = base && !p.approx ? X.leg(base, p.ll) : null; if (l && l.min >= 60) return `Fica a cerca de ${X.span(l.min)} de ${name}. A ida e volta não coube nos teus dias.`;
    return `Não coube: os dias em ${name} já estão cheios.`;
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
    b.tripBase = b.tripStart; const rt = b.tripFixed && b.tripRoute; delete b.tripRoute; delete b.tripFixed; if (!rt) return;
    // roteiro fixo: as cidades andam com a partida e a última acompanha o regresso
    const mv = d => { const x = X.toDate(d); x.setDate(x.getDate() + shift); return X.iso(x); }, l = rt.stops.map(s => ({ ...s, from: mv(s.from), to: mv(s.to) })).filter(s => s.from <= b.tripEnd); if (!l.length) return;
    l[0].from = b.tripStart; l[l.length - 1].to = b.tripEnd; b.tripRoute = { ...rt, stops: l }; b.tripFixed = true;
  }
  function replan(force) {
    let r; change(() => r = plan(board(), { force })); draw();
    if (!r) return toast('Esta viagem já acabou: não há dias para planear.');
    toast('Roteiro pronto.' + (r.out ? ` ${r.out === 1 ? '1 lugar ficou' : r.out + ' lugares ficaram'} fora de rota: vê porquê em Rota.` : '') + (r.left ? ` ${r.left === 1 ? '1 não coube' : r.left + ' não couberam'} nos dias da viagem.` : ''), true);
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
    const p = C.state.items[id], b = board(), d = p.day || today(); let r;
    change(() => { p.notOn = [...new Set([...(p.notOn || []), d])]; p.day = null; p.lock = false; delete p.time; delete p.off; r = plan(board()); });
    draw(); toast(p.day ? `${p.name} passou para ${long(p.day)}.` : r ? `${p.name} não coube nos dias que faltam${b.tripRoute ? ' nesta cidade' : ''}. Está em Lugares, sem dia.` : `${p.name} ficou por visitar.`, true);
  }
  function move(id, dir) {
    const p = C.state.items[id], l = byDay(placesOf(T.id), p.day).filter(x => x.status !== 'done'), i = l.indexOf(p), j = i + dir; if (j < 0 || j >= l.length) return;
    change(() => { delete l[i].time; delete l[j].time; [l[i], l[j]] = [l[j], l[i]]; l.forEach((x, k) => x.ord = k); }); draw();
  }

  /* ---------- localizar no mapa ---------- */
  let geo = {}; try { geo = JSON.parse(localStorage.getItem('wanderboard.places2')) || {}; localStorage.removeItem('wanderboard.places'); } catch {}
  const saveGeo = () => { try { localStorage.setItem('wanderboard.places2', JSON.stringify(geo)); } catch { geo = {}; } };
  const namesOf = r => [...new Set([r.name, r.display_name?.split(',')[0], ...Object.values(r.namedetails || {})].filter(Boolean))];
  const CITY = /^(city|municipality|county|state_district|region)$/, isCity = r => /^(place|boundary)$/.test(r.class) && (CITY.test(r.addresstype || '') || CITY.test(r.type) || (r.class === 'boundary' && r.place_rank < 13));
  // um nome só em caracteres que não se leem dá lugar ao que o pin dizia
  const legible = (n, q) => q && !/\p{Script=Latin}/u.test(n) && /\p{Script=Latin}/u.test(q) ? q : n;
  const kindFor = (r, q) => { const k = X.kindOf(r.class, r.type); if (!/^(jardim|terra|outro|praca)$/.test(k)) return k; const n = X.kindByName(namesOf(r).concat(q || '').join(' ')); return n === 'outro' ? k : n; };
  const slim = (r, q) => ({ name: legible(isCity(r) ? r.name.replace(/ (City|County)$/, '') : r.name || r.display_name.split(',')[0], q), ll: [+(+r.lat).toFixed(6), +(+r.lon).toFixed(6)], kind: isCity(r) ? 'cidade' : kindFor(r, q), addr: r.display_name.split(',').slice(1, 4).join(',').trim(), hours: r.extratags?.opening_hours?.slice(0, 120) || '', aka: [...new Set([r.name, r.namedetails?.['name:en'], r.namedetails?.name, r.namedetails?.['name:pt'], r.namedetails?.['alt_name:en']].filter(Boolean))].slice(0, 4) });
  async function findDest(text) {
    const rs = await window.WanderMap.search(text, { limit: 1 }); if (rs === undefined) return undefined; const r = rs[0]; if (!r) return null;
    const [s, n, w, e] = r.boundingbox.map(Number), country = r.addresstype === 'country' || r.type === 'country' || n - s > 12 || e - w > 40;
    const m = Math.max(.12, Math.min(.6, (n - s) * .35));                       // folga para os arredores
    const names = [...namesOf(r), ...Object.values(r.address || {})].map(X.norm).filter(x => x.length > 2);
    return { ll: [+r.lat, +r.lon], cc: r.address?.country_code || '', box: country ? null : [w - m, n + m, e + m, s - m].map(x => +x.toFixed(4)), names: [...new Set(names)].slice(0, 60), label: r.display_name };
  }
  const bare = n => X.norm(n).replace(/ (city|county|district|town|shi|municipality)$/, '');
  // exact: a pessoa escreveu este nome; weak: palpite tirado de uma legenda, só vale se o nome bater certo com um sítio de visita
  function fits(r, q, { exact, weak, sure }) {
    const one = !/\s/.test(q.trim()), named = namesOf(r).some(n => bare(n) === bare(q));
    if (/^(country|state|region|province|postcode)$/.test(r.addresstype || r.type)) return false;
    if (/^(place|boundary)$/.test(r.class) && !/park|protected/.test(r.type) && !named) return false;
    // uma só palavra ("Heritage", "Julie") acerta por acaso no nome de lojas e cafés: nos pins só vale para terras, monumentos e natureza
    if (!exact && !sure && (one || weak) && !/^(place|boundary|tourism|historic|natural|leisure|waterway)$/.test(r.class)) return false;
    if (!exact && (weak || one) && /^(place|boundary)$/.test(r.class) && !isCity(r) && !/town|village|suburb|quarter|neighbourhood|island|park|protected/.test(r.type + (r.addresstype || ''))) return false;
    if (one && !exact && !sure && /^(place|boundary)$/.test(r.class) && !isCity(r) && r.importance < .3) return false;          // "Bali" também é uma vila na China
    if (weak && one && !named) return false;
    if (/^(office|landuse|route|craft|emergency|man_made)$/.test(r.class) && !/tower|lighthouse|bridge|pier/.test(r.type)) return false;
    if (!exact && !sure && (r.class === 'waterway' && !/fall/.test(r.type) || r.class === 'natural' && r.type === 'water' && /\b(river|rio)\b/.test(X.norm(q)))) return false;
    if (/^(railway|highway)$/.test(r.class) && /stop|station|halt|platform|subway|bus/.test(r.type) && !/\b(station|estacao|gare|stazione)\b/.test(X.norm(q))) return false;
    if (r.class === 'highway' && !/pedestrian|footway|steps|living_street|path/.test(r.type) && !/\b(rua|avenida|street|avenue|rue|via|calle|passeig|strasse|road|estrada|largo|praca|plaza)\b/.test(X.norm(q))) return false;
    return X.nameMatches(q, namesOf(r));
  }
  // nomes que o mapa repete centenas de vezes: escolhe-se a parte que se costuma visitar, e diz-se
  const FAMOUS = [[/^(the )?great ?wall( of china)?$|^(grande )?muralha da china$|^gran muralla china$|^grande muraille$/, 'Mutianyu Great Wall', 'O pin só diz Muralha da China. Escolhi Mutianyu, a cerca de 70 km de Pequim. Se preferes outra parte, muda o nome e procura.']];
  // todos os sítios com este nome. undefined = sem rede; [] = não existe no destino
  async function locate(q, g, how = {}) {
    const star = FAMOUS.find(f => f[0].test(X.norm(q))); if (star) { const l = await locate(star[1], g, how); return l && l.map(r => ({ ...r, note: star[2] })); }
    const key = (g.box ? g.box.map(x => x.toFixed(1)).join() : g.cc) + '|' + X.norm(q) + (how.exact ? '!' : how.weak ? '?' : how.sure ? '+' : ''); if (key in geo) return geo[key];
    const look = async t => { for (const pause of [0, 4000, 12000]) {          // o mapa falha de vez em quando: insistir com calma antes de desistir
      if (pause) { if (!navigator.onLine) return undefined; await new Promise(r => setTimeout(r, pause)); }
      const rs = await window.WanderMap.search(t, { limit: 8, ...(g.box ? { box: g.box, bounded: true } : { country: g.cc }) }); if (rs) return rs; } };
    let rs = await look(q); if (!rs) return undefined; let ok = rs.filter(x => fits(x, q, how));
    const of = !ok.length && /^(\p{L}+)\s+(?:of|de|do|da|di)\s+(?:the\s+)?(.+)$/iu.exec(q);                  // "Library of Tianjin Binhai"
    if (of) { rs = await look(of[2] + ' ' + of[1]); if (!rs) return undefined; ok = rs.filter(x => fits(x, q, how)); }
    const w = q.split(/\s+/); if (!ok.length && !how.exact && w.length > 3 && X.isType(w[w.length - 1])) {          // "The Design of the New Sanxingdui Museum"
      const t = w.slice(-2).join(' '); rs = await look(t); if (!rs) return undefined; ok = rs.filter(x => fits(x, t, how)); }
    geo[key] = ok.slice(0, 4).map(r => slim(r, q)); saveGeo(); return geo[key];
  }
  // onde procurar: se se chega e parte de cidades fora do destino escrito, o país inteiro
  const scope = b => { const g = b.tripGeo; return g.box && [b.tripFrom, b.tripTo].some(c => c?.ll && !(c.ll[1] > g.box[0] && c.ll[1] < g.box[2] && c.ll[0] < g.box[1] && c.ll[0] > g.box[3])) ? { ...g, box: null } : g; };
  const inside = (a, b) => (' ' + a + ' ').includes(' ' + b + ' ') || (' ' + b + ' ').includes(' ' + a + ' ');     // "São Bento" e "Estação de São Bento"
  // o mesmo sítio com outro nome: "Yu Garden", "Yuyuan Garden, Shanghai" e "豫园"
  const callsOf = p => [p.name, ...(p.aka || [])];
  const alike = (a, b, towns) => callsOf(a).some(x => callsOf(b).some(y => X.norm(x) === X.norm(y) || X.sameName(x, y, towns)));
  const townWords = list => new Set(list.filter(p => p.kind === 'cidade').flatMap(p => callsOf(p)).concat(board()?.tripGeo?.names || [], board()?.tripFrom?.name || '', board()?.tripTo?.name || '').flatMap(n => X.norm(n).split(' ')));
  const sameSpot = (list, r, except) => { const towns = townWords(list); const guide = x => x.src?.startsWith('guia:') ? x.src : ''; return list.find(p => p !== except && p.ll && !(guide(p) && guide(r) && guide(p) !== guide(r)) && (() => {   // num ficheiro de lugares, nomes diferentes são sítios diferentes
    const d = X.km(p.ll, r.ll); if ((p.kind === 'cidade') !== (r.kind === 'cidade')) return false;
    if (r.kind === 'cidade') return d < 8 || X.norm(p.name) === X.norm(r.name) && d < 60; if (p.approx || r.approx) return d < 60 && alike(p, r, towns);
    return d < .03 || d < .4 && inside(X.norm(p.name), X.norm(r.name)) || d < 3 && alike(p, r, towns);
  })()); };
  function fill(p, r) { Object.assign(p, { name: r.name, ll: r.ll, kind: r.kind, dur: X.KINDS[r.kind][2], addr: r.addr }); if (r.aka?.length) p.aka = r.aka; if (r.hours) p.hours = r.hours; if (r.note && !p.note) p.note = r.note; if (r.approx) p.approx = r.approx; else delete p.approx; delete p.scan; }
  /* todas as fotografias do mesmo lugar ficam juntas: a primeira no próprio lugar, as outras em `pics` */
  const shotsOf = p => [...(p.pic || p.img ? [{ s: p.shot || p.src, pic: p.pic, img: p.img, url: p.url, text: p.text }] : []), ...(p.pics || [])];
  // muda a capa; `shot` guarda de que pin ela veio, quando não é o pin que criou o lugar
  function cover(p, f = {}) { for (const k of ['pic', 'img', 'url']) if (f[k]) p[k] = f[k]; else delete p[k]; if (f.s && f.s !== p.src) p.shot = f.s; else delete p.shot; }
  const ownShots = p => shotsOf(p).filter(x => !x.many);
  function addShot(p, x) {
    if (!x.pic && !x.img || shotsOf(p).some(o => (o.s && o.s === x.s) || (o.pic && o.pic === x.pic) || (o.img && o.img === x.img))) return;
    const shot = {}; for (const k of ['s', 'pic', 'img', 'url']) if (x[k]) shot[k] = x[k]; if (x.text) shot.text = x.text.slice(0, 200); if (x.many) shot.many = x.many;
    if (!p.pic && !p.img && !shot.many) { if (shot.pic) p.pic = shot.pic; if (shot.img) p.img = shot.img; if (shot.url && !p.url) p.url = shot.url; if (shot.s && shot.s !== p.src) p.shot = shot.s; return; }
    p.pics = [...(p.pics || []), shot].slice(-80); if (shot.pic) new Image().src = shot.pic;
  }

  /* cada entrada (pin, cartão ou linha de texto) entra logo como lugar "por identificar"; a procura vai preenchendo.
     Assim nada se perde se a app fechar ou a rede falhar a meio. */
  function enqueue(bid, entries) {
    const known = new Set(Object.values(C.state.items).filter(i => i.type === 'place' && i.boardId === bid && i.src).map(i => i.src)); let n = 0;
    change(() => {
      for (const e of entries) {
        if (e.src && known.has(e.src)) continue; known.add(e.src);
        const p = newPlace(bid, { name: (e.name || e.text || '').replace(/\s+/g, ' ').trim().slice(0, 80), src: e.src, scan: e.photo ? undefined : e.exact ? 'exact' : e.keep ? 'pin' : 'text' });
        if (e.text) p.text = e.text.slice(0, 600); if (e.pic) p.pic = e.pic; if (e.img) p.img = e.img; if (e.url) p.url = e.url; if (e.slug) p.slug = e.slug;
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
      const g = scope(b), skip = new Set(b.tripGeo.box && !g.box ? [] : g.names);
      const near = (l, pts, max) => l.map(r => ({ r, d: Math.min(...pts.map(c => X.km(c.ll, r.ll))) })).filter(x => x.d < max).sort((x, y) => x.d - y.d)[0]?.r;
      for (let q; !me.stop && (q = wait()).length;) {
        const id = q[0].id, exact = q[0].scan === 'exact', slug = q[0].slug || ''; me.total = me.done + q.length; status();
        let list = exact ? [{ name: q[0].name, score: 5 }, ...X.candidates(q[0].text || q[0].name, skip, 1, true)] : X.candidates(q[0].text || q[0].name || '', skip, 8, true); if (slug && !list.some(c => c.score >= 1)) list = [...list, ...X.candidates(slug, skip, 1, true)];
        const found = []; let lost = false;
        for (const c of list) {
          const how = { exact, weak: c.weak, sure: c.list }, l = await locate(c.name, g, how); if (l === undefined) { lost = true; break; }
          found.push({ ...c, how, l }); if (exact && l.length || me.stop) break;
        }
        // as cidades de que o texto fala dizem qual dos sítios com o mesmo nome é o certo
        const towns = found.filter(f => f.l[0]?.kind === 'cidade').map(f => f.l[0]), known = [b.tripFrom, b.tripTo, ...placesOf(bid)].filter(p => p?.ll && !p.approx), hits = [];
        for (const f of lost ? [] : found) {
          if (f.l[0]?.kind === 'cidade') continue; let r = towns.length ? near(f.l, towns, 160) : f.l.length > 1 && known.length ? near(f.l, known, 60) || f.l[0] : f.l[0];
          if (!r && towns.length && !exact && f.score >= 1) for (const t of towns.slice(0, 2)) { const l = await locate(f.name + ' ' + t.name, g, f.how); if (l === undefined) { lost = true; break; } if ((r = near(l, [t], 160))) break; }
          // um 📍 que o mapa não conhece, numa cidade que conhece: fica com a posição da cidade, assinalado
          if (!r && towns.length && f.list) { const k = X.kindByName(f.name); r = { name: f.name, ll: towns[0].ll, kind: k, addr: towns[0].name, approx: towns[0].name }; }
          if (r && !hits.some(h => h.name === r.name || X.km(h.ll, r.ll) < .03 && !h.approx)) hits.push(r);
        }
        if (lost) { me.fail = 'net'; return; }
        if (!hits.length) hits.push(...towns.slice(0, 3));                       // "Shanghai, China": a fotografia fica na cidade
        const p = C.state.items[id]; if (!p || !board(bid)) { me.done++; continue; }           // apagado entretanto
        if (me.stop && !hits.length) break;
        const all = placesOf(bid), shot = { s: p.src, pic: p.pic, img: p.img, url: p.url, text: p.text, ...(hits.length > 1 && hits[0].kind !== 'cidade' ? { many: hits.length } : {}) }; let own = false;
        for (const r of hits) {
          const dup = sameSpot(all, r, p); if (dup) { addShot(dup, shot); if (dup.kind !== 'cidade') me.more = (me.more || 0) + 1; continue; }
          me.found++; if (own) { const { s, ...rest } = shot, n = newPlace(bid, { ...rest, src: p.src && p.src + '+' + me.found }); for (const k of ['pic', 'img', 'url', 'text']) if (!n[k]) delete n[k]; if (n.many) { delete n.many; delete n.pic; delete n.img; addShot(n, shot); } if (!n.src) delete n.src; fill(n, r); fresh.push(n.id); } else { fill(p, r); own = true; fresh.push(p.id); if (shot.many) { delete p.pic; delete p.img; addShot(p, shot); } }
        }
        if (!own) { if (hits.length) { p.status = 'no'; p.at = 'dup'; } else if (p.scan === 'text' && !p.pic && !p.img) delete C.state.items[id]; else if (!p.name || p.name.length > 40) p.name = ''; }      // repetido, ou texto que não era um lugar
        if (C.state.items[id]) { delete C.state.items[id].scan; if (own) keepPic(p); }
        me.done++; C.touch(); if (T?.id === bid && !root.querySelector('.g-sheet')) refresh();
      }
    } finally {
      job = null;
      if (me.fail) me.fail === 'dest' ? toast(`Não encontrei "${b.tripDest || b.title}" no mapa. Corrige o destino em Editar viagem.`) : toast('Sem rede para procurar no mapa. Continua quando voltares a ter internet.');
      else if (me.found) {
        if (hasPlan(bid)) { let r; change(() => r = plan(board(bid), { fresh: me.found > 5 })); const n = fresh.filter(i => C.state.items[i]?.day).length;
          toast(r ? `${n === 1 ? C.state.items[fresh.find(i => C.state.items[i]?.day)].name + ' entrou no roteiro.' : n + ' lugares entraram no roteiro.'}${r.left + r.out ? ` Sem dia: ${r.left + r.out}.` : ''}` : 'Lugares guardados.'); }
        else toast(me.found === 1 ? 'Encontrei 1 lugar.' : `Encontrei ${me.found} lugares.`);
      } else if (!me.stop) toast(me.more ? `Juntei mais ${me.more === 1 ? '1 fotografia' : me.more + ' fotografias'} aos lugares que já tinhas.` : 'Não encontrei lugares novos.');
      if (T?.id === bid) draw();
    }
  }
  function status() { const s = root.querySelector('.t-job span'); if (s && job) s.textContent = `A procurar no mapa: ${job.done} de ${job.total}`; }
  // o Pinterest não deixa copiar as fotografias para dentro da app; pedi-las já faz com que o service worker as guarde para usar sem rede
  const keepPic = p => { if (p?.ll) for (const x of shotsOf(p)) if (x.pic) new Image().src = x.pic; };
  function dropShot(p, src) {
    const l = shotsOf(p), rest = l.filter(x => x.s !== src); if (rest.length === l.length) return; const k = rest.findIndex(x => !x.many), f = k >= 0 ? rest.splice(k, 1)[0] : {};
    if (p.src === src) p.src = src + '+' + p.id; cover(p, f); p.pics = rest;
  }
  // uma fotografia de um pin com vários lugares não serve de capa a nenhum deles; a página inteira de um PDF nem isso
  function unshare(bid) {
    const n = new Map(), ps = placesOf(bid).filter(p => p.ll), key = x => x.pic || x.img; for (const p of ps) for (const x of shotsOf(p)) n.set(key(x), (n.get(key(x)) || 0) + 1);
    for (const p of ps) { const l = shotsOf(p); if (!l.some(x => n.get(key(x)) > 1)) continue;
      const rest = l.filter(x => !(x.img && n.get(key(x)) > 1)).map(x => n.get(key(x)) > 1 ? { ...x, many: n.get(key(x)) } : x), k = rest.findIndex(x => !x.many), f = k >= 0 ? rest.splice(k, 1)[0] : {};
      cover(p, f); p.pics = rest; }
  }
  // junta lugares repetidos que entraram com nomes diferentes
  function mergeSame(bid) {
    const gone = new Set(), rank = p => (p.status === 'done' ? 8 : 0) + (p.must ? 4 : 0) + (p.lock ? 2 : 0) + (p.day ? 1 : 0); let n = 0;
    for (const p of placesOf(bid).filter(p => p.ll).sort((a, b) => rank(b) - rank(a))) { if (gone.has(p.id)) continue;
      for (let q; (q = sameSpot(placesOf(bid).filter(x => !gone.has(x.id) && x.ll), p, p)) && q.status !== 'done';) { for (const x of shotsOf(q)) addShot(p, x); if (q.note && !p.note) p.note = q.note; q.status = 'no'; q.at = 'dup'; q.day = null; gone.add(q.id); n++; } }
    return n;
  }
  /* viagens da primeira versão: voltar a ler os pins que ficaram por identificar ou que foram postos de lado por serem repetidos */
  const SCAN = 3;
  function rescan(bid) {
    const b = board(bid); if (!b || (b.tripScan || 1) >= SCAN) return;
    change(() => { const v = b.tripScan || 1; b.tripScan = SCAN; unshare(bid); if (v < 2) for (const p of Object.values(C.state.items)) if (p.type === 'place' && p.boardId === bid && /^(pin|item):/.test(p.src || '') && !p.ll && !p.scan && p.text) { p.status = 'todo'; p.scan = 'pin'; } if (mergeSame(bid) && hasPlan(bid)) plan(b); });
  }

  /* ---------- Pinterest ---------- */
  async function askPinterest(path) {
    const stop = new AbortController(), t = setTimeout(() => stop.abort(), 20000);
    try { const r = await fetch('https://widgets.pinterest.com/v3/pidgets/' + path, { signal: stop.signal, credentials: 'omit' }); return await r.json(); } finally { clearTimeout(t); }
  }
  // os textos vêm com códigos HTML ("S&#227;o Bento"); o DOMParser só os lê, não executa nada
  const decode = t => new DOMParser().parseFromString(t, 'text/html').body.textContent.trim();
  function readPins(j) {
    const d = j?.data, list = Array.isArray(d) ? d : d?.pins; if (!Array.isArray(list)) return null;
    return { title: String(d.board?.name || ''), total: +d.board?.pin_count || 0, pins: list.filter(p => p && /^\d+$/.test(String(p.id))).map(p => {
      const im = p.images || {}, best = im['564x'] || im['736x'] || im['237x'] || Object.values(im)[0], u = String(best?.url || '').replace(/^http:/, 'https:').replace('/237x/', '/564x/');
      const rich = p.rich_metadata || {}, str = x => typeof x === 'string' ? x : '';
      const text = [...new Set([str(p.title), str(p.grid_title), str(p.description), str(rich.title), str(rich.name)].map(decode).filter(Boolean))].join('\n');
      const link = String(p.link || '');
      return { src: 'pin:' + p.id, text, slug: X.slugNames(link), board: String(p.board?.url || ''), keep: true, pic: /^https:\/\/i\.pinimg\.com\//.test(u) ? u : '', url: `https://www.pinterest.com/pin/${p.id}/` };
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
    if (!ref.pin) { const src = (b.tripSrc || []).filter(s => cleanUrl(s.url || '') !== cleanUrl(url)); const was = (b.tripSrc || []).find(s => s.url === url); b.tripSrc = [...src, { t: 'pin', url: cleanUrl(url), title: r.title || ref.board || ref.user, n: r.pins.length, total: r.total, at: Date.now(), ...(was?.all ? { all: was.all } : {}) }]; C.touch(); }
    const n = enqueue(b.id, r.pins); draw();
    if (!quiet || !n) toast(n ? `${n} pins novos. Vou procurar os lugares.` : 'Não há pins novos neste quadro.');
  }
  // os links partilhados trazem códigos de convite: não se guardam
  function cleanUrl(u) { return String(u).trim().replace(/[?#].*$/, ''); }
  // pins pelo número (vindos de um ficheiro ou de links colados): o Pinterest diz a fotografia e o texto de cada um, 50 de cada vez
  async function pullPins(ids, tell) {
    const b = board(), known = new Set(Object.values(C.state.items).filter(i => i.type === 'place' && i.boardId === b.id && i.src).map(i => i.src)), want = ids.filter(i => !known.has('pin:' + i)), got = [];
    if (!want.length) return { n: 0, got: 0 };
    for (let i = 0; i < want.length; i += 50) {
      tell?.(`A ler os pins: ${i} de ${want.length}…`);
      let r = null; for (const pause of [0, 1500, 5000]) { if (pause) await new Promise(x => setTimeout(x, pause)); try { r = readPins(await askPinterest('pins/info/?pin_ids=' + want.slice(i, i + 50).join(','))); if (r) break; } catch {} }
      if (!r) { if (!got.length) throw new Error('O Pinterest não respondeu. Confirma que tens internet e tenta outra vez.'); break; }
      got.push(...r.pins); await new Promise(x => setTimeout(x, 250));
    }
    // uma página guardada também traz sugestões do Pinterest: ficam só os pins do quadro da viagem, ou do quadro que mais aparece
    const mine = new Set((b.tripSrc || []).filter(s => s.t === 'pin').map(s => X.pinterestRef(s.url)).filter(r => r?.board).map(r => `/${r.user}/${r.board}/`.toLowerCase())), key = p => { try { return decodeURIComponent(p.board).toLowerCase(); } catch { return p.board.toLowerCase(); } };
    let use = got.filter(p => mine.has(key(p)));
    if (!use.length && want.length < ids.length / 2) use = [];                  // o ficheiro já tinha sido lido: o que sobra são as sugestões
    else if (!use.length) { const n = new Map(); got.forEach(p => n.set(key(p), (n.get(key(p)) || 0) + 1)); const top = [...n].sort((x, y) => y[1] - x[1])[0]; use = top && top[0] && top[1] > got.length / 2 && got.length > 5 ? got.filter(p => key(p) === top[0]) : got; }
    else for (const s of b.tripSrc) if (s.t === 'pin' && use.length + known.size > (s.n || 0)) { const r = X.pinterestRef(s.url); if (r?.board && use.some(p => key(p) === `/${r.user}/${r.board}/`.toLowerCase())) s.all = Object.values(C.state.items).filter(i => i.type === 'place' && i.boardId === b.id && /^pin:\d+$/.test(i.src || '')).length + use.length; }
    const n = enqueue(b.id, use); draw(); return { n, got: use.length, skipped: got.length - use.length };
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
    el.querySelectorAll('.t-th img,.t-hero img').forEach(i => i.onerror = () => i.remove()); el.querySelectorAll('.t-roll img').forEach(i => i.onerror = () => { i.replaceWith(Object.assign(document.createElement('p'), { textContent: 'Esta fotografia precisa de internet.' })); });
    el.querySelectorAll('[data-timg]').forEach(s => C.getImage(s.dataset.timg).then(src => { if (!src || !s.isConnected) return; s.querySelector('img')?.remove(); const i = new Image(); i.alt = ''; i.src = src; s.prepend(i); }).catch(() => {}));
  }
  const mapsUrl = p => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(p.ll ? p.name + ' ' + (p.addr || p.ll.join(',')) : p.name);
  const dirUrl = p => 'https://www.google.com/maps/dir/?api=1&destination=' + (p.approx ? encodeURIComponent(p.name + ', ' + p.approx) : p.ll.join(','));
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
    const b = board(), ps = placesOf(b.id), r = window.WanderGuide.tripRange(b.id); if (T.tab === 'route' && !b.tripRoute) T.tab = 'plan';
    if (T.tab === 'map') { const sig = JSON.stringify([T.id, T.day, T.mapAll, ps.map(p => [p.id, p.day, p.ord, p.status, p.name, p.ll])]); if (map && sig === mapSig) return; mapSig = sig; }
    if (map) { map.remove(); map = null; }
    const range = r ? short(X.iso(r.start)) + ' a ' + short(X.iso(r.end)) : 'Sem datas';
    main.innerHTML = shell(b.title, range, `<nav class="t-tabs">${[['plan', 'Roteiro'], ...(b.tripRoute ? [['route', 'Rota']] : []), ...(ps.some(p => p.ll && shotsOf(p).length) ? [['mood', 'Fotos']] : []), ['map', 'Mapa'], ['places', 'Lugares']].map(([k, l]) => `<button data-a="tab" data-v="${k}" class="${T.tab === k ? 'on' : ''}">${l}</button>`).join('')}</nav>
      ${T.tab === 'plan' ? planHTML(b, ps) : T.tab === 'route' ? routeHTML(b, ps) : T.tab === 'mood' ? moodHTML(b, ps) : T.tab === 'map' ? mapHTML(b, ps) : placesHTML(b, ps)}`, '<button class="g-dl" data-a="edit">Editar</button>');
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
    const timed = todo.some(p => p.time), st = stopOn(b, T.day), past = T.day < td, isToday = T.day === td, live = td >= days[0].date && td <= days[days.length - 1].date;
    const missed = live ? ps.filter(p => p.status === 'todo' && p.day && p.day < td) : [];
    const from = done.length ? done[done.length - 1].ll : b.tripStay?.ll && (!st || X.km(b.tripStay.ll, st.ll) < 90) ? b.tripStay.ll : st && todo[0]?.ll && X.km(st.ll, todo[0].ll) > 30 ? st.ll : null, tl = X.timeline(todo, w, from);
    const strip = days.map((d, k) => { const l = ps.filter(p => p.day === d.date), ok = l.length && l.every(p => p.status === 'done'); return `<button data-a="day" data-v="${d.date}" class="${k === i ? 'on' : ''}${d.date === td ? ' today' : ''}"><b>${X.toDate(d.date).getDate()}</b><small>${ok ? '✓' : l.length ? l.length + (l.length === 1 ? ' lugar' : ' lug.') : 'livre'}</small></button>`; }).join('');
    const how = l => l.how === 'walk' ? `A pé, ${X.span(l.min)}` : l.how === 'transit' ? `Transportes ou carro, cerca de ${X.span(l.min)}` : `Viagem, cerca de ${X.span(l.min)}`;
    let first = true;
    const rows = tl.rows.map(r => {
      if (r.type === 'leg') return `<div class="t-leg"><span>${how(r)} · ${r.km < 1 ? Math.round(r.km * 1000 / 50) * 50 + ' m' : r.km.toFixed(1).replace('.', ',') + ' km'}</span></div>`;
      if (r.type === 'lunch') return `<div class="t-leg t-lunch"><span>Pausa para almoço</span></div>`;
      const p = r.p, n = ownShots(p).length, h = X.hoursOn(p.hours, T.day), hero = first && isToday; first = false;
      return `<article class="t-stop${hero ? ' next' : ''}">${hero ? '<div class="t-kick">A seguir</div>' : ''}
        <div class="t-row" data-a="place" data-id="${p.id}">${thumb(p)}<div class="tx"><b>${esc(p.name)}${p.must ? ' ★' : ''}</b><small>${past ? 'Por visitar' : `${X.clock(r.at)} a ${X.clock(r.until)}`}${h ? ` · <span class="${h.open ? '' : 'bad'}">${esc(h.open ? (/^\d/.test(h.text) ? 'aberto ' : '') + h.text : 'Fechado neste dia')}</span>` : ''}</small>${p.approx ? `<small>Posição aproximada, em ${esc(p.approx)}</small>` : ''}${p.note ? `<small class="note">${esc(p.note)}</small>` : ''}</div>${n > 1 ? `<button class="t-shots" data-a="place" data-id="${p.id}" aria-label="Ver ${n} fotografias">${n} fotos</button>` : ''}</div>
        <div class="t-acts"><button class="yes" data-a="done" data-id="${p.id}">Fui</button>${p.ll ? `<a href="${esc(dirUrl(p))}" target="_blank" rel="noopener noreferrer">Ir para lá</a>` : ''}<button data-a="skip" data-id="${p.id}">${isToday ? 'Hoje não deu' : past ? 'Não deu' : 'Outro dia'}</button></div></article>`;
    }).join('');
    const url = routeUrl(todo), arr = i === 0 && b.tripArr, dep = i === days.length - 1 && b.tripDep;
    const guide = window.WanderGuide.findItinerary(b.id, true);
    return `<nav class="g-strip">${strip}</nav><div class="t-body">
      ${missed.length && (isToday || past) ? `<div class="t-note"><p><b>${missed.length === 1 ? esc(missed[0].name) + ' ficou por visitar.' : missed.length + ' lugares ficaram por visitar.'}</b> Se já lá foste, abre o dia e carrega em Fui.</p><button class="primary" data-a="replan">Encaixar nos dias que faltam</button></div>` : ''}
      <div class="t-day"><div><h2>${long(T.day)}</h2><small>${st?.name ? `<b>${esc(st.name)}</b> · ` : ''}Dia ${i + 1} de ${days.length}${todo.length && !past ? ` · até às ${X.clock(tl.end)}` : ''}</small></div><div class="g-wx" hidden></div></div>
      ${i === 0 && !b.tripFrom && b.tripGeo && !b.tripGeo.box ? '<div class="t-note"><p><b>Em que cidade aterras e de que cidade partes?</b> Com isso escolho as cidades pela ordem certa e digo o que fica fora de rota.</p><button class="primary" data-a="edit">Dizer as cidades</button></div>' : ''}
      ${arr ? `<div class="t-fly">Chegada do voo${b.tripFrom?.name ? ' a ' + esc(b.tripFrom.name) : ''} às ${esc(b.tripArr)}</div>` : ''}
      ${w.move ? `<div class="t-fly">Viagem para ${esc(w.move.name || 'a próxima cidade')}: cerca de ${X.span(w.move.min)} porta a porta, de ${esc(w.move.how)}</div>` : ''}
      ${!past && !timed && tl.over > 30 ? `<div class="t-note"><p>Este dia está cheio: acaba ${X.span(tl.over)} depois do previsto.</p></div>` : ''}
      ${done.length ? `<div class="t-dones">${done.map(p => `<div class="t-done"><button data-a="done" data-id="${p.id}" title="Desmarcar" aria-label="Desmarcar ${esc(p.name)}">✓</button><span data-a="place" data-id="${p.id}">${esc(p.name)}</span></div>`).join('')}</div>` : ''}
      ${rows || (done.length ? '<p class="t-empty">Já viste tudo o que estava marcado para este dia.</p>' : w.cap ? '<p class="t-empty">Dia livre.</p>' : `<p class="t-empty">Dia de ${w.move ? 'viagem' : 'voo'}: não há tempo útil para visitas.</p>`)}
      ${dep ? `${w.back ? `<div class="t-fly">Volta a ${esc(b.tripTo?.name || b.tripRoute.stops[0].name || 'casa')}: cerca de ${X.span(w.back)}</div>` : ''}<div class="t-fly">Voo de regresso${b.tripTo?.name ? ' de ' + esc(b.tripTo.name) : ''} às ${esc(b.tripDep)}. Conta estar no aeroporto às ${X.clock(Math.max(0, X.mins(b.tripDep) - 120))}.</div>` : ''}
      <div class="t-foot">${url ? `<a class="btn" href="${esc(url)}" target="_blank" rel="noopener noreferrer">Percurso no Google Maps</a>` : ''}<button data-a="addto">+ Acrescentar lugar</button>${td <= days[days.length - 1].date && !b.tripFixed ? '<button data-a="optimise">Otimizar tudo de novo</button>' : ''}<button data-a="guide">${guide ? 'Notas e reservas do dia' : 'Juntar notas e reservas'}</button></div>
      <p class="t-fine">Horas e deslocações são estimativas. Confirma os horários antes de ir.</p></div>`;
  }

  /* rota: por que cidades se passa, quantos dias em cada uma e o que fica de fora, com as contas à vista */
  function routeHTML(b, ps) {
    const rt = b.tripRoute, td = today(), n = s => X.datesBetween(s.from, s.to).length, lastI = rt.stops.length - 1;
    const stops = rt.stops.map((s, i) => { const mine = ps.filter(p => p.day && p.day >= s.from && p.day <= s.to).length, ends = i === 0 || (i === lastI && !rt.back), days = n(s), past = s.to < td;
      return `${s.min && i ? `<div class="t-leg"><span>Cerca de ${X.span(s.min)} porta a porta, de ${esc(s.how)}</span></div>` : ''}<div class="t-city"><div class="tx"><b>${esc(s.name || 'Zona sem nome')}</b><small>${days === 1 ? short(s.from) : short(s.from) + ' a ' + short(s.to)} · ${mine === 1 ? '1 lugar' : mine + ' lugares'}</small></div>
        ${past || b.tripFixed || rt.stops.length < 2 ? `<span class="muted">${days} ${days === 1 ? 'dia' : 'dias'}</span>` : `<div class="t-step"><button data-a="days" data-v="${i}" data-d="-1" ${days < 2 ? 'disabled' : ''} aria-label="Menos um dia em ${esc(s.name)}">−</button><span>${days} ${days === 1 ? 'dia' : 'dias'}</span><button data-a="days" data-v="${i}" data-d="1" aria-label="Mais um dia em ${esc(s.name)}">+</button></div>`}
        ${ends || past || b.tripFixed ? '' : `<button class="t-drop" data-a="drop" data-v="${i}">Tirar</button>`}</div>`; }).join('');
    const abroad = ps.filter(p => p.abroad && !p.out);
    const out = rt.out.map((o, k) => ({ o, k, l: o.ids.map(id => C.state.items[id]).filter(p => p && p.status === 'todo' && !p.out && !p.day) })).filter(x => x.l.length);
    const cards = out.map(({ o, k, l }) => { const lost = Math.max(0, o.gets - o.net), all = covered(l).length;
      const verdict = o.near ? 'Perto da rota, mas fora do roteiro' : b.tripFixed ? 'Fora do teu roteiro' : o.extra == null ? 'Não cabe nas tuas datas' : o.km <= 200 ? 'Só como passeio de um dia' : o.extra >= 240 ? 'Completamente fora de rota' : o.net > 0 ? 'Possível, com mais uma mudança de cidade' : 'Perto da rota, mas sem tempo';
      const sums = b.tripFixed ? 'Para juntar um lugar, abre-o e escolhe o dia.' : o.extra == null ? 'Já não há dias livres para mais uma cidade.' : `Ir lá junta cerca de ${X.span(o.extra)} em viagens e ocupa ${o.days === 1 ? '1 dia' : o.days + ' dias'}. Dava para ver ${o.gets === all ? (all === 1 ? 'o lugar' : `os ${all} lugares`) : `${o.gets} de ${all} lugares`}${lost ? ` e perdias ${lost === 1 ? '1 lugar' : lost + ' lugares'} das outras cidades` : ''}.${o.km <= 200 ? ' Para ir e voltar no mesmo dia, abre o lugar e escolhe o dia.' : ''}`;
      return `<article class="t-out"><b>${esc(o.name || l[0].name)}</b><em class="${o.extra != null && (o.km <= 200 || o.extra < 240) ? 'soft' : ''}">${verdict}</em><p>${o.near ? '' : `Fica a ${o.km} km ${nearest(b, o) ? 'de ' + esc(nearest(b, o)) : 'da rota'}. `}${sums}</p><div class="t-mini">${l.slice(0, 6).map(p => `<button data-a="place" data-id="${p.id}" aria-label="${esc(p.name)}">${thumb(p)}<small>${esc(p.name)}</small></button>`).join('')}</div>${l.length > 6 ? `<small class="muted">E mais ${l.length - 6}, em Lugares.</small>` : ''}${o.extra == null ? '' : `<button class="t-in" data-a="include" data-v="${k}">Incluir na mesma</button>`}</article>`; }).join('');
    return `<div class="t-body">${b.tripFixed ? '<div class="t-note"><p><b>Este roteiro veio feito de um ficheiro.</b> As cidades e os dias não mudam sozinhos. Podes mudar o dia de cada lugar ao abri-lo.</p><button data-a="unfix">Deixar a app refazer tudo</button></div>' : ''}<h3>Por onde passas</h3>${stops}${rt.back ? `<div class="t-leg"><span>Volta a ${esc(b.tripTo?.name || rt.stops[0].name)}: cerca de ${X.span(rt.back)}</span></div>` : ''}
      ${(b.tripWant || []).length ? '<div class="t-foot"><button data-a="auto">Voltar à sugestão da app</button></div>' : ''}
      ${abroad.length ? `<h3>Fora desta viagem <span>${abroad.length}</span></h3><article class="t-out"><p>Estes pins estão no quadro, mas não ficam no destino da viagem.</p><div class="t-mini">${abroad.map(p => `<button data-a="place" data-id="${p.id}">${thumb(p)}<small>${esc(p.name)}, ${esc(p.abroad)}</small></button>`).join('')}</div></article>` : ''}
      ${cards ? `<h3>Fora de rota <span>${out.reduce((s, x) => s + x.l.length, 0)} lugares</span></h3>${cards}` : '<p class="t-empty">Todos os lugares ficam nas cidades por onde passas.</p>'}
      <p class="t-fine">As viagens entre cidades são estimativas pela distância. Confirma comboios e voos antes de marcar.</p></div>`;
  }
  /* fotos: o moodboard da viagem, que se faz sozinho com as fotografias arrumadas por cidade e por lugar */
  const wall = (p, l, max = 99) => `<div class="t-wall">${l.slice(0, max).map(x => `<button data-a="shots" data-id="${p.id}" data-v="${shotsOf(p).indexOf(x)}" aria-label="Ver fotografia de ${esc(p.name)}" ${x.img ? `data-timg="${esc(x.img)}"` : ''}>${x.pic ? `<img src="${esc(C.safeUrl(x.pic) || '')}" alt="" loading="lazy">` : ''}</button>`).join('')}</div>`;
  function moodHTML(b, ps) {
    const with_ = ps.filter(p => p.ll && ownShots(p).length), rt = b.tripRoute, groups = [], left = new Set(with_);
    const take = (name, sub, test) => { const l = [...left].filter(test); if (!l.length) return; l.forEach(p => left.delete(p)); groups.push({ name, sub, l: l.sort((x, y) => (x.kind === 'cidade') - (y.kind === 'cidade') || ownShots(y).length - ownShots(x).length) }); };
    take('Fora desta viagem', '', p => p.abroad); if (rt) { for (const s of rt.stops) take(s.name, `${short(s.from)} a ${short(s.to)}`, p => !zoneOut(b, p) && X.km(s.ll, p.ll) < 170); for (const o of rt.out) take(o.name, o.near ? 'Fora do roteiro' : 'Fora de rota', p => o.ids.includes(p.id)); }
    take(rt ? 'Outros' : '', '', () => true); if (groups[0]?.name === 'Fora desta viagem') groups.push(groups.shift());
    const loose = ps.filter(p => !p.ll && !p.scan && (p.pic || p.img)).length, total = with_.reduce((n, p) => n + ownShots(p).length, 0);
    return `<div class="t-body t-mood"><p class="t-hint">${total} fotografias em ${with_.length} lugares.${loose ? ` Há mais ${loose} sem lugar, em Lugares.` : ''}</p>${groups.map(g => `${g.name ? `<h2>${esc(g.name)}${g.sub ? ` <small>${esc(g.sub)}</small>` : ''}</h2>` : ''}${g.l.map(p => { const l = ownShots(p); return `<section><button class="t-name" data-a="place" data-id="${p.id}"><b>${esc(p.name)}${p.kind === 'cidade' ? ', cidade' : ''}</b><small>${p.status === 'done' ? 'Visitado' : p.day ? long(p.day) : ''}</small></button>${wall(p, l, 6)}${l.length > 6 ? `<button class="t-in" data-a="place" data-id="${p.id}">Ver as ${l.length} fotografias</button>` : ''}</section>`; }).join('')}`).join('')}</div>`;
  }

  // mudar a rota à mão: guarda-se o pedido e refaz-se o resto à volta dele
  function wish(ll, name, set) {
    const b = board(); let r; change(() => { const w = (b.tripWant || []).slice(), i = askedFor(b, ll), old = i >= 0 ? w.splice(i, 1)[0] : { name, ll }; b.tripWant = [...w, { ...old, ...set }]; plan.dropped = false; r = plan(b, { fresh: true }); });
    draw(); toast(!r ? 'Esta viagem já acabou.' : plan.dropped ? 'Não cabia tudo nas datas: desfiz um pedido anterior para dar lugar a este.' : 'Rota atualizada.', true);
  }

  function placesHTML(b, ps) {
    const scanN = ps.filter(p => p.scan).length, run = job?.id === b.id;
    const located = ps.filter(p => p.ll), planned = hasPlan(b.id), free = located.filter(p => !p.day && p.status !== 'done'), away = free.filter(p => p.abroad || planned && zoneOut(b, p) && !p.out), cities = free.filter(p => p.kind === 'cidade' && !away.includes(p)), loose = free.filter(p => !away.includes(p) && !cities.includes(p)), unk = ps.filter(p => !p.ll && !p.scan), inPlan = located.filter(p => p.day && p.status !== 'done').sort((a, z) => a.day < z.day ? -1 : a.day > z.day ? 1 : (a.ord || 0) - (z.ord || 0)), done = ps.filter(p => p.status === 'done');
    const item = (p, sub) => `<div class="t-row t-li" data-a="place" data-id="${p.id}">${thumb(p)}<div class="tx"><b>${esc(p.name || 'Pin sem texto')}${p.must ? ' ★' : ''}</b><small>${esc(sub)}</small></div></div>`;
    const sec = (t, l, sub) => l.length ? `<h3>${t} <span>${l.length}</span></h3>${l.map(p => item(p, sub(p))).join('')}` : '';
    const count = p => { const n = ownShots(p).length; return n > 1 ? ` · ${n} fotos` : ''; }, photos = unk.filter(p => p.pic || p.img), texts = unk.filter(p => !p.pic && !p.img);
    return `<div class="t-body">
      <form class="t-add" data-f="add"><input name="q" placeholder="Acrescentar um lugar" autocomplete="off" enterkeyhint="search" aria-label="Acrescentar um lugar"><button class="primary">Procurar</button></form><div class="t-hits"></div>
      <div class="t-srcs"><button data-a="pin"><b>Pinterest</b><small>Um quadro público</small></button><button data-a="mood"><b>Moodboard</b><small>Um quadro teu</small></button><button data-a="paste"><b>Lista</b><small>Colar texto</small></button><button data-a="file"><b>Ficheiro</b><small>PDF ou página</small></button></div>
      ${(b.tripSrc || []).map((s, k) => `<div class="t-src"><span>${s.t === 'pin' ? 'Pinterest' : 'Moodboard'}: <b>${esc(s.t === 'pin' ? s.title : C.state.boards[s.id]?.title || s.title)}</b></span><button data-a="again" data-v="${k}">Ver se há novos</button></div>${s.t === 'pin' && s.total > (s.all || s.n) ? `<div class="t-note"><p><b>Li ${s.all || s.n} dos ${s.total} pins.</b> Sem conta, o Pinterest só mostra os 50 mais recentes de cada quadro. Os outros entram por um ficheiro.</p><button class="primary" data-a="file">Ler os que faltam</button></div>` : ''}`).join('')}
      ${run ? `<div class="t-job"><i></i><span>A procurar no mapa: ${job.done} de ${job.total}</span><button data-a="stop">Parar</button></div>` : scanN ? `<div class="t-job"><span>${scanN === 1 ? 'Falta procurar 1' : 'Faltam procurar ' + scanN}</span><button data-a="scan">Continuar</button></div>` : ''}
      ${loose.length + (planned ? 0 : cities.length) && !run ? `<button class="primary t-new" data-a="plan">${planned ? 'Encaixar no roteiro' : 'Criar roteiro'}</button>` : ''}
      ${sec(planned ? 'Sem dia' : 'Encontrados', loose, p => planned ? why(b, p) : [kind(p)[1], p.addr].filter(Boolean).join(' · ') + count(p))}
      ${sec('Fora de rota', away, p => why(b, p) + count(p))}
      ${sec('No roteiro', inPlan, p => `${long(p.day)} · ${kind(p)[1]}${count(p)}`)}
      ${sec('Cidades', cities, p => (shotsOf(p).length === 1 ? '1 fotografia da cidade' : shotsOf(p).length + ' fotografias da cidade'))}
      ${photos.length ? `<details ${photos.length < 13 ? 'open' : ''}><summary>Fotografias sem lugar (${photos.length})</summary><p class="t-hint">Estes pins não dizem onde são. Toca numa fotografia para a juntar a um lugar ou descobrir onde é.</p><div class="t-grid">${photos.map(p => `<button data-a="place" data-id="${p.id}" aria-label="${esc(p.name || 'Fotografia sem lugar')}">${thumb(p)}</button>`).join('')}</div></details>` : ''}
      ${texts.length ? `<details ${texts.length < 6 ? 'open' : ''}><summary>Por identificar (${texts.length})</summary>${texts.map(p => item(p, 'Toca e escreve o nome do lugar')).join('')}</details>` : ''}
      ${sec('Visitados', done, p => p.day ? long(p.day) : 'Visitado')}
      ${!ps.length ? '<p class="t-empty">Começa pelo teu quadro do Pinterest. Leio os 50 pins mais recentes, e os outros a partir de um ficheiro.</p>' : ''}
      <p class="t-fine">Lugares e horários: © colaboradores do OpenStreetMap</p></div>`;
  }

  function mapHTML(b, ps) {
    const days = windows(b);
    return `<nav class="t-chips"><button data-a="mapday" data-v="" class="${T.mapAll ? 'on' : ''}">Todos</button>${days.map((d, i) => ps.some(p => p.day === d.date) ? `<button data-a="mapday" data-v="${d.date}" class="${!T.mapAll && T.day === d.date ? 'on' : ''}"><i style="background:${color(i)}"></i>${short(d.date)}</button>` : '').join('')}</nav><div id="t-map"></div>`;
  }
  const color = i => window.WanderMap.COLORS[i % window.WanderMap.COLORS.length];
  function drawMap(b, ps) {
    const el = root.querySelector('#t-map'); if (!window.L || !el) return;
    const days = windows(b).map(d => d.date), all = T.mapAll || !ps.some(p => p.day === T.day), list = ps.filter(p => p.ll && !p.abroad && (all || p.day === T.day));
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
    const shots = shotsOf(p), mates = placesOf(b.id).filter(x => x.ll).sort((x, y) => x.name.localeCompare(y.name, 'pt')), lens = !p.ll && p.pic && C.safeUrl(p.pic);
    const look = p.ll && shots.length;
    const s = sheet(`${look ? `<div class="t-head"><div class="tx"><b>${esc(p.name)}</b><small>${esc([p.abroad ? p.abroad : p.day ? long(p.day) : kind(p)[1], shots.length === 1 ? '1 fotografia' : shots.length + ' fotografias'].join(' · '))}</small></div><button data-s="ok" aria-label="Fechar">✕</button></div>${wall(p, shots)}
      <div class="t-foot t-quick"><a class="btn" href="${esc(dirUrl(p))}" target="_blank" rel="noopener noreferrer">Ir para lá</a><button data-s="done">${p.status === 'done' ? 'Afinal não fui' : 'Já fui'}</button></div><details class="t-more" ${shots.length > 2 ? '' : 'open'}><summary>Dia, notas e detalhes</summary>` : shots.length ? `<button class="t-one" data-s="shot" data-v="0" aria-label="Ver a fotografia">${thumb(p, 't-hero')}</button>` : ''}<label>Nome<input name="name" value="${esc(p.name)}"></label>
      ${!p.ll ? `${p.text ? `<p class="muted">${esc(p.text)}</p>` : ''}<button class="primary wide" data-s="find">Procurar no mapa</button><div class="t-hits"></div>${shots.length && mates.length ? `<label>Ou é de um lugar que já tens<select name="join"><option value="">Escolher…</option>${mates.map(x => `<option value="${x.id}">${esc(x.name)}</option>`).join('')}</select></label>` : ''}${lens ? `<a class="btn wide t-lens" href="https://lens.google.com/uploadbyurl?url=${encodeURIComponent(lens)}" target="_blank" rel="noopener noreferrer">Descobrir onde é com o Google Lens</a>` : ''}` : `<p class="muted">${esc([kind(p)[1], p.addr].filter(Boolean).join(' · '))}${p.hours ? `<br>Horário: ${esc(p.hours)}` : ''}${p.approx ? `<br>O mapa não conhece este sítio: usei a posição de ${esc(p.approx)}.` : ''}${!p.day && p.status !== 'done' && hasPlan(b.id) ? `<br><b>${esc(why(b, p))}</b>` : ''}</p>
      <div class="t-two"><label>Dia<select name="day"><option value="">Sem dia</option>${days.map(d => `<option value="${d}" ${d === p.day ? 'selected' : ''}>${long(d)}</option>`).join('')}</select></label><label>Tempo de visita<select name="dur">${durs.map(d => `<option value="${d}" ${d === p.dur ? 'selected' : ''}>${X.span(d)}</option>`).join('')}</select></label>${p.day ? `<label>Hora <small>Opcional</small><input type="time" name="time" value="${esc(p.time || '')}"></label>` : ''}</div>
      <label class="g-chk"><input type="checkbox" name="must" ${p.must ? 'checked' : ''}> Imperdível: entra primeiro no roteiro</label>
      <label class="g-chk"><input type="checkbox" name="lock" ${p.lock ? 'checked' : ''} ${p.day ? '' : 'disabled'}> Fixo neste dia: a otimização não o muda</label>`}
      <label>Notas<textarea name="note" placeholder="Bilhetes, o que pedir, a que horas ir…">${esc(p.note || '')}</textarea></label>
      <div class="t-foot">${p.ll ? `<a class="btn" href="${esc(mapsUrl(p))}" target="_blank" rel="noopener noreferrer">Google Maps</a>` : ''}${p.url && C.safeUrl(p.url) ? `<a class="btn" href="${esc(C.safeUrl(p.url))}" target="_blank" rel="noopener noreferrer">Ver pin</a>` : ''}
        ${p.day && l.length > 1 && l.includes(p) ? '<button data-s="up">Mais cedo</button><button data-s="down">Mais tarde</button>' : ''}${look ? '' : `<button data-s="done">${p.status === 'done' ? 'Afinal não fui' : 'Já fui'}</button>`}<button class="danger" data-s="del">Remover</button></div>
      ${p.ll && mates.length > 1 ? `<label>É o mesmo sítio que<select name="join"><option value="">Nenhum</option>${mates.filter(x => x !== p).map(x => `<option value="${x.id}">${esc(x.name)}</option>`).join('')}</select></label>` : ''}
      ${look ? '</details>' : '<div class="row"><span class="spacer"></span><button class="primary" data-s="ok">Fechar</button></div>'}`);
    loadThumbs(s);
    s.addEventListener('change', e => {
      const n = e.target.name, v = e.target.value, q = C.state.items[id]; if (!q) return; if (n === 'join') return v && join(q, C.state.items[v], s);
      change(() => {
        if (n === 'name' && v.trim()) q.name = v.trim(); if (n === 'note') q.note = v.trim();
        if (n === 'dur') q.dur = +v; if (n === 'time') { if (X.mins(v) != null) q.time = v; else delete q.time; } if (n === 'must') q.must = e.target.checked; if (n === 'lock') q.lock = e.target.checked;
        if (n === 'day') { q.day = v || null; q.lock = !!v; q.out = !v; q.ord = 99; delete q.time; const tm = s.querySelector('[name=time]'); if (tm) tm.value = ''; const lk = s.querySelector('[name=lock]'); lk.checked = q.lock; lk.disabled = !v; if (v) order(v); }
      }); draw();
    });
    s.addEventListener('click', async e => {
      const w = e.target.closest('.t-wall button'); if (w) return viewer(id, +w.dataset.v); const a = e.target.closest('[data-s]')?.dataset.s; if (!a) return;
      if (a === 'ok') return s.remove(); if (a === 'shot') return viewer(id, +e.target.closest('[data-s]').dataset.v); if (a === 'done') { s.remove(); return visited(id); }
      if (a === 'up' || a === 'down') return move(id, a === 'up' ? -1 : 1);
      if (a === 'del') { s.remove(); change(() => { const q = C.state.items[id]; if (q.src) { q.status = 'no'; q.day = null; } else delete C.state.items[id]; }); draw(); return toast(`${p.name || 'Pin'} removido.`, true); }
      if (a === 'find') hits(s.querySelector('.t-hits'), s.querySelector('[name=name]').value, r => { const dup = sameSpot(placesOf(b.id), r, p); if (dup && (p.pic || p.img)) return join(C.state.items[id], dup, s); s.remove(); change(() => { fill(C.state.items[id], r); if (hasPlan(b.id)) plan(b); }); draw(); toast(placed(C.state.items[id]), true); });
    });
  }
  // a fotografia passa para um lugar que já existe
  function join(p, to, s) {
    if (!p || !to) return; s.remove(); change(() => { for (const x of shotsOf(p)) addShot(to, x); if (p.src) { p.status = 'no'; p.at = 'dup'; p.day = null; if (p.src.startsWith('guia:')) { p.at = 'join'; p.into = to.id; } } else delete C.state.items[p.id]; });
    draw(); toast(p.ll ? `${p.name} e ${to.name} são agora o mesmo lugar.` : `Fotografia junta a ${to.name}.`, true);
  }
  // fotografias em ecrã inteiro, para copiar o ângulo no sítio
  function viewer(id, k = 0) {
    const p = C.state.items[id]; if (!p) return; const l = shotsOf(p); document.querySelector('#t-view')?.remove();
    const v = document.createElement('div'); v.id = 't-view'; v.setAttribute('role', 'dialog'); v.setAttribute('aria-label', 'Fotografias de ' + p.name);
    v.innerHTML = `<header><b>${esc(p.name || 'Fotografia')}</b><span></span><button aria-label="Fechar">✕</button></header><div class="t-roll">${l.map(x => `<figure ${x.img ? `data-timg="${esc(x.img)}"` : ''}>${x.pic ? `<img src="${esc(C.safeUrl(x.pic) || '')}" alt="">` : ''}</figure>`).join('')}</div><footer><a target="_blank" rel="noopener noreferrer">Ver pin</a>${l.length > 1 ? '<button data-v="cover">Usar como capa</button><button data-v="off">Não é deste lugar</button>' : ''}</footer>`;
    root.appendChild(v); const roll = v.querySelector('.t-roll'), at = () => Math.max(0, Math.min(l.length - 1, Math.round(roll.scrollLeft / roll.clientWidth)));
    const show = () => { const x = l[at()], a = v.querySelector('footer a'), u = x.url && C.safeUrl(x.url); v.querySelector('span').textContent = l.length > 1 ? `${at() + 1} de ${l.length}` : ''; a.hidden = !u; if (u) a.href = u; v.querySelector('b').textContent = (p.name || 'Fotografia') + (x.many ? ` (pin com ${x.many} lugares)` : ''); };
    loadThumbs(v); roll.scrollLeft = k * roll.clientWidth; show(); roll.onscroll = show; v.querySelector('header button').focus();
    const step = d => roll.scrollTo({ left: (at() + d) * roll.clientWidth, behavior: 'smooth' });
    v.onkeydown = e => { if (e.key === 'ArrowRight') step(1); if (e.key === 'ArrowLeft') step(-1); };
    v.onclick = e => {
      if (e.target.closest('header button')) return v.remove(); const a = e.target.closest('[data-v]')?.dataset.v; if (!a) return; const i = at(), order = l.slice(), [x] = order.splice(i, 1);
      if (a === 'cover') order.unshift(x);
      change(() => { const q = C.state.items[id], [f, ...rest] = order; cover(q, f); q.pics = rest;
        if (a === 'off') { const n = newPlace(q.boardId, { src: 'foto:' + C.uid() }); for (const key of ['pic', 'img', 'url', 'text']) if (x[key]) n[key] = x[key]; } });
      v.remove(); closeSheet(); draw(); toast(a === 'cover' ? 'Capa mudada.' : 'A fotografia passou para "Fotografias sem lugar".', true);
    };
  }
  // encaixar um lugar na ordem do dia que se escolheu à mão
  function order(day) { const b = board(), l = byDay(placesOf(b.id), day).filter(p => p.status !== 'done' && p.ll); X.orderTour(l, b.tripStay?.ll || null).forEach((p, i) => p.ord = i); }
  const placed = p => !p.day && zoneOut(board(p.boardId), p) ? `${p.name} ficou fora de rota. Vê porquê em Rota.` : p.day ? `${p.name} ficou em ${long(p.day)}.` : hasPlan(p.boardId) ? `${p.name} não coube nos dias da viagem. Está em Lugares, sem dia.` : `${p.name} guardado.`;

  // procurar um lugar pelo nome e escolher entre os resultados
  async function hits(box, q, pick, wide = false) {
    q = q.trim(); if (q.length < 3) return; const b = board(); box.innerHTML = '<p class="muted">A procurar…</p>';
    if (!b.tripGeo && !wide) { const g = await findDest(b.tripDest || b.title); if (g) { b.tripGeo = g; C.touch(); } }
    const g = !wide && b.tripGeo && scope(b), rs = await window.WanderMap.search(q, { limit: 5, ...(g ? g.box ? { box: g.box, bounded: true } : { country: g.cc } : {}) }); if (!box.isConnected) return;
    if (rs === undefined) return box.innerHTML = '<p class="muted">Sem ligação ao mapa. Tenta outra vez quando tiveres internet.</p>';
    if (!rs.length && g) return hits(box, q, pick, true);
    if (!rs.length) return box.innerHTML = '<p class="muted">Não encontrei. Experimenta o nome completo, ou o nome no idioma do país.</p>';
    box.innerHTML = rs.map((r, i) => `<button type="button" data-h="${i}"><b>${esc(r.name || r.display_name.split(',')[0])}</b><small>${esc(r.display_name.split(',').slice(1, 5).join(','))}</small></button>`).join('');
    box.onclick = e => { const i = e.target.closest('[data-h]')?.dataset.h; if (i != null) { box.innerHTML = ''; pick(slim(rs[i])); } };
  }
  function addPlace(r, day) {
    const b = board(), dup = sameSpot(placesOf(b.id), r); if (dup) { toast(`${dup.name} já está na viagem.`); return placeSheet(dup.id); }
    let p; change(() => { p = newPlace(b.id, {}); fill(p, r); if (day) { p.day = day; p.lock = true; p.ord = 99; order(day); } else if (hasPlan(b.id)) { if (p.kind === 'cidade' && b.tripRoute) b.tripWant = [...(b.tripWant || []).filter(w => X.km(w.ll, p.ll) > 100), { name: p.name, ll: p.ll, in: true }]; plan(b, { fresh: p.kind === 'cidade' }); } });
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
    s.querySelector('[data-s=go]').onclick = async () => {
      const ids = X.pinIds(t.value); if (ids.length) { try { const r = await pullPins(ids); s.remove(); toast(r.n ? `${r.n} pins novos. Vou procurar os lugares.` : 'Já tinha estes pins.'); } catch (e) { toast(e.message); } return; }
      const lines = t.value.split('\n').map(l => l.replace(/^\s*(?:\d{1,2}\s*[.)\-:]|[-•*✓])\s*/, '').trim()).filter(l => l.length > 2); if (!lines.length) return; s.remove();
      enqueue(T.id, lines.slice(0, 200).map(l => l.length <= 60 ? { name: l, text: l, exact: true } : { text: l })); draw();
    };
  }

  /* ficheiro de lugares já identificados: { wanderboard: 'lugares', places: [{ name, ll, kind, city, note, approx, aka, abroad, dur, day, ord, time, lock, pins }], loose, trip }, em que cada pin é { id, pic } ou { key, img }
     Cada pin fica só no lugar que o ficheiro diz, e não onde o texto o tinha posto. */
  // o roteiro que vem no ficheiro, já verificado: { start, end, arrive, depart, from, to, stops } ou null
  function tripIn(d) {
    const day = x => /^\d{4}-\d\d-\d\d$/.test(x || '') && !isNaN(X.toDate(x)) && X.iso(X.toDate(x)) === x, at = x => /^([01]\d|2[0-3]):[0-5]\d$/.test(x || '') ? x : '', str = (x, n) => typeof x === 'string' ? x.slice(0, n) : '';
    if (!d || !day(d.start) || !day(d.end) || d.end < d.start || X.datesBetween(d.start, d.end).length >= 120 || !Array.isArray(d.stops)) return null;
    const stops = d.stops.slice(0, 60).filter(s => day(s?.from) && day(s.to) && s.from <= s.to && s.from >= d.start && s.to <= d.end && Array.isArray(s.ll) && s.ll.length === 2 && s.ll.every(Number.isFinite) && Math.abs(s.ll[0]) <= 90 && Math.abs(s.ll[1]) <= 180).sort((a, b) => a.from < b.from ? -1 : 1)
      .map(s => ({ name: str(s.name, 60), ll: s.ll.slice(), from: s.from, to: s.to, min: Math.max(0, Math.min(2880, Math.round(+s.min) || 0)), how: str(s.how, 80), ...(s.eve === true || /véspera/i.test(s.how || '') ? { eve: true } : {}) }));
    return stops.length && stops.every((s, i) => !i || s.from > stops[i - 1].to) ? { start: d.start, end: d.end, arrive: at(d.arrive), depart: at(d.depart), from: str(d.from, 60), to: str(d.to, 60), stops } : null;
  }
  // o que muda na viagem se o roteiro entrar: datas, horas de voo e o roteiro que já lá está
  function tripDiff(b, t) {
    const l = [], w = (s, e) => `${short(s)} a ${short(e)}`; if (b.tripStart && (b.tripStart !== t.start || (b.tripEnd || b.tripStart) !== t.end)) l.push(`Datas: ${w(b.tripStart, b.tripEnd || b.tripStart)} passam a ${w(t.start, t.end)}.`);
    if (b.tripArr && t.arrive && b.tripArr !== t.arrive) l.push(`Chegada do voo: ${b.tripArr} passa a ${t.arrive}.`); if (b.tripDep && t.depart && b.tripDep !== t.depart) l.push(`Partida do voo: ${b.tripDep} passa a ${t.depart}.`); return l;
  }
  async function importPlaces(bid, data, tell, trip = null) {
    let made = 0, photos = 0; const list = x => Array.isArray(x) ? x : [], ok = l => Array.isArray(l) && l.length === 2 && l.every(Number.isFinite) && Math.abs(l[0]) <= 90 && Math.abs(l[1]) <= 180, str = (x, n) => typeof x === 'string' ? x.slice(0, n) : '';
    const mine = () => Object.values(C.state.items).filter(p => p.type === 'place' && p.boardId === bid), known = new Set(mine().flatMap(p => [p.src, ...shotsOf(p).map(x => x.s)]));
    // cada fotografia é um pin (número e endereço da imagem) ou vem dentro do próprio ficheiro
    const read = async x => {
      const id = str(x?.id, 24), pic = str(x?.pic, 300), key = str(x?.key, 60);
      if (/^\d+$/.test(id) && /^https:\/\/i\.pinimg\.com\//.test(pic)) return { s: 'pin:' + id, pic, url: `https://www.pinterest.com/pin/${id}/`, twin: x.twin === true };
      if (!key || known.has('foto:' + key) || !/^data:image\/(jpeg|png|webp);base64,[\w+/=]+$/.test(x.img || '') || x.img.length > 3e6) return null;
      photos++; if (photos % 20 === 1) tell?.(`A guardar as fotografias: ${photos}…`); known.add('foto:' + key); return { s: 'foto:' + key, img: await C.putImage(x.img) };
    };
    const places = [], loose = [], days = []; for (const d of list(data.places).slice(0, 1000)) { if (!str(d?.name, 80) || !ok(d.ll)) continue; const l = []; for (const x of list(d.pins).slice(0, 200)) { const y = await read(x); if (y) l.push(y); } places.push([d, l]); }
    for (const x of list(data.loose).slice(0, 1000)) { const y = await read(x); if (y) loose.push(y); }
    photos = 0; if (!board(bid)) return { made, photos };
    change(() => { const b = board(bid); b.tripScan = SCAN; unshare(bid);
      // páginas inteiras de um PDF que foi lido antes: já não fazem falta
      for (const p of mine()) if (!p.ll && p.img && /^file:.*\.pdf:/i.test(p.src || '')) { p.status = 'no'; p.at = 'dup'; delete p.scan; }
      for (const [d, l] of places) {
        const r = { name: str(d.name, 80), ll: d.ll.map(Number), kind: X.KINDS[d.kind] ? d.kind : 'outro', addr: str(d.city, 80), note: str(d.note, 300), approx: str(d.approx, 60), aka: list(d.aka).map(x => str(x, 80)).filter(Boolean).slice(0, 6), src: 'guia:' + X.norm(str(d.name, 80)) }, src = r.src, old = mine().find(p => p.src === src && p.status === 'no');
        // lugares que a app juntou por engano voltam a separar-se, com as suas fotografias; os que a pessoa juntou ficam juntos
        if (old?.at === 'dup' && old.ll && !placesOf(bid).some(p => p.src === src)) { old.status = 'todo'; delete old.at; for (const x of shotsOf(old)) for (const p of placesOf(bid)) if (p !== old && x.s) dropShot(p, x.s); }
        let to = placesOf(bid).find(p => p.src === src) || old?.into && placesOf(bid).find(p => p.id === old.into) || sameSpot(placesOf(bid), r); if (!to) { to = newPlace(bid, { src }); fill(to, r); made++; } else if (to.approx && !r.approx) fill(to, r);
        if (r.aka.length) to.aka = [...new Set([...(to.aka || []), ...r.aka])].slice(0, 8); if (d.abroad) to.abroad = str(d.abroad, 60);
        // nota nova do ficheiro: troca a que veio de um ficheiro anterior e junta-se à que a pessoa escreveu
        if (r.note && !(to.note || '').includes(r.note)) to.note = !to.note || to.note === to.fnote ? r.note : to.fnote && to.note.includes(to.fnote) ? to.note.replace(to.fnote, () => r.note) : to.note + '\n' + r.note; if (r.note) to.fnote = r.note;
        if (Number.isFinite(d.dur) && d.dur >= 5 && d.dur <= 1440) to.dur = Math.round(d.dur);
        if (trip && trip.stops.some(s => d.day >= s.from && d.day <= s.to)) days.push([to, d]);
        for (const { twin, ...x } of l) {
          if (x.pic) { for (const p of mine()) { if (p.src === x.s && !p.ll) { if (p.status === 'todo') { p.status = 'no'; p.at = 'dup'; } delete p.scan; } else if (p !== to && p.ll) { const had = shotsOf(p).length; dropShot(p, x.s); if (had && !shotsOf(p).length && p.src?.startsWith('pin:') && p.status === 'todo' && !p.must && !p.lock && !p.note) { p.status = 'no'; p.at = 'dup'; p.day = null; } } }
            if (!mine().some(p => p.src === x.s)) newPlace(bid, { src: x.s, status: 'no', at: 'dup', pic: x.pic, text: '' }); }
          if (twin) continue; const n = shotsOf(to).length; addShot(to, x); photos += shotsOf(to).length > n; } }
      for (const x of loose) if (!mine().some(p => p.src === x.s)) { const { s: src, twin, ...rest } = x; newPlace(bid, { src, ...rest }); }
      if (trip) {
        Object.assign(b, { tripStart: trip.start, tripEnd: trip.end, tripBase: trip.start, tripFixed: true, tripRoute: { stops: trip.stops, back: 0, out: [] } }); if (trip.arrive) b.tripArr = trip.arrive; if (trip.depart) b.tripDep = trip.depart; delete b.tripWant;
        const [a, z] = [trip.stops[0], trip.stops[trip.stops.length - 1]]; if (trip.from && !b.tripFrom?.ll) b.tripFrom = { name: trip.from, ll: a.ll }; if (trip.to && !b.tripTo?.ll) b.tripTo = { name: trip.to, ll: z.ll };
        // o que não está no roteiro novo sai dos dias; o que já foi visitado fica como está
        for (const p of placesOf(bid)) if (p.status === 'todo') { p.day = null; p.lock = false; delete p.time; p.off = true; }
        for (const [p, d] of days) if (p.status === 'todo') { p.day = d.day; p.ord = Number.isFinite(d.ord) ? d.ord : 99; p.lock = d.lock !== false; p.out = false; delete p.off; if (/^([01]\d|2[0-3]):[0-5]\d$/.test(d.time || '')) p.time = d.time; }
      }
      mergeSame(bid); if (trip || hasPlan(bid)) plan(b, { fresh: true });
    }); return { made, photos, loose: loose.length };
  }
  // as datas do ficheiro são outras: pergunta antes de mudar. Devolve true para usar o roteiro, false para ficar só com os lugares
  const askTrip = (s, diff) => new Promise(done => {
    const box = document.createElement('div'); box.className = 't-note t-ask'; box.innerHTML = `<p><b>Este ficheiro traz um roteiro com outras datas.</b></p>${diff.map(x => `<p>${esc(x)}</p>`).join('')}<p>O roteiro que tens agora é substituído.</p><button class="primary" data-k="1">Usar este roteiro</button><button data-k="">Ficar com as minhas datas</button>`;
    s.querySelector('.t-pick').after(box); s.querySelector('.t-pick').style.display = 'none'; s.querySelector('.t-say').textContent = ''; box.querySelector('button').focus(); box.onclick = e => { const k = e.target.closest('[data-k]'); if (k) { box.remove(); done(!!k.dataset.k); } };
  });
  function fileSheet() {
    const src = (board().tripSrc || []).find(s => s.t === 'pin' && s.total > (s.all || s.n));
    const s = sheet(`<h2>${src ? 'Ler os pins que faltam' : 'Ler um ficheiro'}</h2><p class="muted">Lido só no teu aparelho. Aceito PDF, página guardada, ZIP, JSON e texto.</p>
      <label class="primary t-pick">Escolher ficheiros<input type="file" multiple accept=".pdf,.html,.htm,.mhtml,.mht,.json,.txt,.csv,.zip,application/pdf,text/html,application/json,application/zip"></label><p class="t-say" role="status"></p><p class="t-err" role="alert"></p>
      <details><summary>Que ficheiro devo usar?</summary><ol class="t-how"><li><b>Cópia dos teus dados do Pinterest.</b> No Pinterest, em Definições, Privacidade e dados, pede os teus dados. É grátis e pode demorar 48 horas. Depois abre aqui o ficheiro que chegar.</li><li><b>PDF.</b> Se o PDF guardar os links dos pins, vou buscar a fotografia e o texto de cada um. Se for só uma imagem do quadro, separo as fotografias, mas não sei onde são.</li><li><b>Sem ficheiro:</b> divide o quadro por cidades, com até 50 pins em cada quadro, e junta cada um aqui com o link.</li></ol></details>
      <div class="row"><span class="spacer"></span><button data-s="x">Fechar</button></div>`);
    const say = s.querySelector('.t-say'), err = s.querySelector('.t-err'), inp = s.querySelector('input[type=file]'); s.querySelector('[data-s=x]').onclick = () => s.remove();
    inp.onchange = async () => {
      const files = [...inp.files]; if (!files.length) return; let shots = 0; inp.disabled = true; err.textContent = ''; const tell = m => say.textContent = m, ids = new Set(), pages = [], bid = T.id;
      try {
        for (const f of files) { tell(`A ler ${f.name}…`); const r = await window.WanderTripFile.read(f, tell); if (r.places) { const trip = tripIn(r.places.trip); if (r.places.trip && !trip) throw new Error('O roteiro deste ficheiro tem datas ou cidades que não consigo ler.');
          const diff = trip ? tripDiff(board(bid), trip) : [], go = !diff.length || await askTrip(s, diff); if (!s.isConnected) return; const use = go && trip, k = await importPlaces(bid, r.places, tell, use); s.remove(); if (T?.id !== bid) return; T.tab = use ? 'plan' : 'mood'; if (use) T.day = null; draw(); scan(bid);
          return toast(use ? `Roteiro pronto: ${trip.stops.length === 1 ? '1 cidade' : trip.stops.length + ' cidades'}, de ${short(trip.start)} a ${short(trip.end)}.` : `${k.made} lugares novos e ${k.photos} fotografias arrumadas.`, true); } r.ids.forEach(i => ids.add(i)); for (const p of r.pages) pages.push({ ...p, key: `${f.name}:${f.size}:${p.n}` }); shots += r.pages.filter(p => p.photo).length; }
        if (T?.id !== bid) return; let n = 0, extra = '';
        if (ids.size) { const r = await pullPins([...ids], tell); n = r.n; extra = r.skipped ? ` Deixei de fora ${r.skipped} que eram sugestões do Pinterest.` : ''; if (!n && r.got) extra = ''; }
        const entries = []; for (const p of pages) { if (!p.img) { for (const [k, part] of p.text.split(/\n{1,}/).map(x => x.trim()).filter(x => x.length > 2).slice(0, 400).entries()) entries.push({ src: `file:${p.key}:${k}`, text: part }); continue; } entries.push({ src: 'file:' + p.key, text: p.text, keep: true, photo: p.photo, img: await C.putImage(p.img) }); }
        if (entries.length) n += enqueue(bid, entries); s.remove(); draw(); if (shots && !ids.size) return toast(n ? `${n} fotografias separadas. Este PDF é uma imagem, sem nomes: diz onde é cada uma em Fotografias sem lugar.` : 'Já tinha estas fotografias.');
        toast(n ? `${n} ${ids.size ? 'pins novos' : n === 1 ? 'entrada nova' : 'entradas novas'}. Vou procurar os lugares.${extra}` : ids.size ? 'Já tinha todos estes pins.' + extra : 'Não encontrei pins nem texto neste ficheiro.');
      } catch (e) { say.textContent = ''; err.textContent = e.message || 'Não consegui ler este ficheiro.'; inp.value = ''; inp.disabled = false; }
    };
  }

  /* criar ou editar a viagem */
  function form(id) {
    T = { ...(T || {}), form: true }; const b = id && board(id), r = b && window.WanderGuide.tripRange(id), v = (x, d = '') => esc(x ?? d);
    let main = root.querySelector('.t-main'); if (!main) { root.innerHTML = '<div class="t-main"></div>'; main = root.firstChild; } if (map) { map.remove(); map = null; }
    main.innerHTML = shell(b ? 'Editar viagem' : 'Nova viagem', b ? b.title : 'Destino e voos', `<form class="t-body t-form" data-f="trip">
      <label>Para onde vais?<input name="dest" required placeholder="Cidade, região ou país" value="${v(b?.tripDest, b?.title)}" autocomplete="off"></label>
      <fieldset><legend>Voo de ida</legend><label>Dia de chegada<input type="date" name="start" required value="${v(r && X.iso(r.start))}"></label><label>Hora a que aterras<input type="time" name="arr" value="${v(b?.tripArr)}"></label><label class="full">Cidade onde aterras<input name="from" placeholder="Se for diferente do destino" value="${v(b?.tripFrom?.name)}" autocomplete="off"></label></fieldset>
      <fieldset><legend>Voo de regresso</legend><label>Dia<input type="date" name="end" required value="${v(r && X.iso(r.end))}"></label><label>Hora a que descola<input type="time" name="dep" value="${v(b?.tripDep)}"></label><label class="full">Cidade de onde partes<input name="to" placeholder="A mesma da chegada" value="${v(b?.tripTo?.name)}" autocomplete="off"></label></fieldset>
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
      const city = async (name, old) => { name = name.trim(); if (!name || !g) return null; if (old?.name === name && old.ll) return old; const rs = await window.WanderMap.search(name, { limit: 3, ...(g.cc ? { country: g.cc } : {}) }), r = rs && (rs.find(x => /^(place|boundary)$/.test(x.class)) || rs[0]); return r ? { name: r.name || name, ll: [+r.lat, +r.lon] } : { name, miss: rs === undefined ? 'net' : 'none' }; };
      const from = await city(e.from.value, b?.tripFrom), to = await city(e.to.value, b?.tripTo) || from;
      let home = b?.tripStay?.name === stay ? b.tripStay : stay ? { name: stay } : null;
      if (home && !home.ll && g) { const opt = g.box && !from && !to ? { box: g.box, bounded: true } : { country: g.cc }, h = (await window.WanderMap.search(stay, { limit: 1, ...opt }))?.[0]; if (h) home = { name: stay, ll: [+h.lat, +h.lon] }; }
      go.disabled = false; go.textContent = b ? 'Guardar' : 'Continuar'; if (!f.isConnected) return;
      if (g === null) return err.textContent = `Não encontrei "${dest}" no mapa. Escreve uma cidade, uma região ou um país. Se vais a várias cidades, escreve o país.`;
      const miss = [from, to].find(c => c?.miss); if (miss) return err.textContent = miss.miss === 'net' ? 'Sem ligação ao mapa para confirmar as cidades. Tenta outra vez com internet.' : `Não encontrei a cidade "${miss.name}" nesse país.`;
      let nid = id;
      change(() => {
        if (!nid) { nid = C.uid(); C.state.boards[nid] = { id: nid, title: dest.split(',')[0], kind: 'trip', parentId: null, color: '#3a7bd5', created: Date.now() }; }
        const n = board(nid), was = { ...n }, n0 = b ? { tripScan: n.tripScan || (n.tripDest ? 1 : SCAN) } : {}; Object.assign(n, { tripDest: dest, tripStart: e.start.value, tripEnd: e.end.value, tripArr: e.arr.value, tripDep: e.dep.value, tripPace: e.pace.value, tripStay: home || undefined, tripGeo: g || undefined, tripFrom: from || undefined, tripTo: to || undefined, tripScan: n0.tripScan || SCAN }); const moved = JSON.stringify([was.tripFrom?.ll, was.tripTo?.ll]) !== JSON.stringify([from?.ll, to?.ll]);
        if (!n.kind) n.kind = 'trip'; if (moved || was.tripStart !== n.tripStart || was.tripEnd !== n.tripEnd) datesChanged(nid); if (hasPlan(nid)) plan(n);
      });
      T = { id: nid, tab: b && isPlanned(nid) && placesOf(nid).length ? 'plan' : 'places', day: null }; C.render(); draw();
      if (home && !home.ll) toast('Não encontrei o alojamento no mapa. O resto ficou guardado.'); else if (b && hasPlan(nid)) toast('Roteiro ajustado.', true);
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
    if (a === 'shots') return viewer(id, +v || 0);
    if (a === 'place') return placeSheet(id);
    if (a === 'done') return visited(id);
    if (a === 'skip') return skipDay(id);
    if (a === 'plan' || a === 'replan') { const first = !hasPlan(T.id); if (!board().tripStart) return form(T.id); T.tab = 'plan'; if (a === 'plan') T.day = null; else T.day = today(); return replan(first); }
    if (a === 'optimise') return replan(true);
    if (a === 'unfix') { change(() => { const b = board(); delete b.tripFixed; for (const p of placesOf(b.id)) { delete p.off; delete p.time; if (p.status === 'todo' && p.day) p.lock = false; } plan(b, { force: true, fresh: true }); }); draw(); return toast('Roteiro refeito pela app.', true); }
    if (a === 'addto') return addSheet();
    if (a === 'pin') return pinSheet(); if (a === 'mood') return moodSheet(); if (a === 'paste') return pasteSheet(); if (a === 'file') return fileSheet();
    if (a === 'days') { const s = board().tripRoute.stops[+v], n = X.datesBetween(s.from, s.to).filter(d => d >= today()).length; return wish(s.ll, s.name, { in: true, days: Math.max(1, n + +el.dataset.d) }); }
    if (a === 'drop') { const s = board().tripRoute.stops[+v]; return wish(s.ll, s.name, { in: false, days: undefined }); }
    if (a === 'include') { const o = board().tripRoute.out[+v]; return wish(o.ll, o.name, { in: true, days: undefined }); }
    if (a === 'auto') { change(() => { delete board().tripWant; plan(board(), { fresh: true }); }); return draw(); }
    if (a === 'stop') { if (job) job.stop = true; return; }
    if (a === 'scan') { scan(T.id); return draw(); }
    if (a === 'again') { const s = board().tripSrc[+v]; if (s.t !== 'pin') return fromBoard(s.id); el.disabled = true; el.textContent = 'A ler…'; try { await pullPinterest(s.url); } catch (x) { toast(x.message); draw(); } return; }
    if (a === 'guide') { const t = T.id, i = windows(board()).findIndex(d => d.date === T.day); close(); C.openBoard(t); return window.WanderGuide.open(i < 0 ? 0 : i); }
  });
  document.addEventListener('keydown', e => { if (e.key !== 'Escape' || root.hidden) return; if (root.querySelector('#t-view')) root.querySelector('#t-view').remove(); else if (root.querySelector('.g-sheet')) closeSheet(); else root.querySelector('[data-a=back]')?.click(); });

  function show(id, placeId) {
    const b = board(id); if (!b) return;
    T = { id, tab: placesOf(id).some(p => p.day) ? 'plan' : 'places', day: null };
    root.hidden = false; document.body.classList.add('guide-open');
    if (!isPlanned(id)) return form(id);                     // quadro de viagem antigo: confirmar destino e datas primeiro
    draw(); if (placeId) placeSheet(placeId); rescan(id); if (navigator.onLine) scan(id);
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
