/* Viagens, parte de cálculo (sem ecrã nem rede): descobrir nomes de lugares em textos,
   horários de abertura, tempos de deslocação e a distribuição dos lugares pelos dias. */
'use strict';
(function () {
  const norm = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

  /* ---------- datas (texto AAAA-MM-DD, sem fusos horários) ---------- */
  const pad = n => String(n).padStart(2, '0');
  const iso = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const toDate = s => new Date(s + 'T12:00');
  function datesBetween(a, b) {
    const out = []; if (!a) return out;
    const d = toDate(a), end = toDate(b || a);
    while (d <= end && out.length < 120) { out.push(iso(d)); d.setDate(d.getDate() + 1); }
    return out;
  }
  const mins = t => { const m = /^(\d{1,2}):(\d{2})$/.exec(t || ''); return m ? +m[1] * 60 + +m[2] : null; };
  const clock = m => pad(Math.floor(m / 60) % 24) + ':' + pad(Math.round(m) % 60);
  const span = m => { m = Math.round(m); return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + pad(m % 60) : ''); };

  /* ---------- nomes de lugares num texto ---------- */
  const JOIN = new Set('de da do das dos del della delle di du des la le les el los las of the and e y et van von der den al d l i a o'.split(' '));
  // palavras que aparecem com maiúscula nos pins mas não são nomes de lugares
  const NOISE = new Set(('best top visit visiting things thing travel traveling travelling traveler guide guides itinerary itineraries what where when why how who which your you my our this that these those ' +
    'do see eat go get here there trip trips tips tip photo photos photography photographer picture pictures spots spot instagram instagrammable aesthetic ultimate perfect first time times day days hour hours week weekend ' +
    'must places place bucket list hidden gems gem beautiful amazing cool free cheap budget food foodie restaurants cafes bars hotels hotel shops map summer winter spring autumn fall vacation holiday europe world city cities ' +
    'more read click save pin follow link bio new old from for with in on at to by is are was be it its an most every all one two three ' +
    'melhor melhores roteiro roteiros viagem viagens dicas dica guia o que fazer onde comer ficar visitar ver dia dias lugares lugar sitios sitio imperdiveis imperdivel fotos foto inspiracao ferias verao inverno primavera outono ' +
    'colorful incredible complete discover explore embark whether dive planning staying looking great want need check each then find learn guided ready schedule possibly like local worthy streets street vintage ancient apaixonante vista vistas views view sign cheat sheet pinterest flickr telegraph board post article read tour tours itinerario ' +
    'mejores mejor que hacer donde viaje viajes ruta lugares fotografia como para por com con em no na nos nas um uma os as se mais ' +
    'january february march april may june july august september october november december janeiro fevereiro marco abril maio junho julho agosto setembro outubro novembro dezembro').split(' '));
  const isNoise = w => w !== 'Sé' && (NOISE.has(norm(w)) || /^\d+$/.test(w) || /^(i|that|it|you|we|they|here|there|don|let|what)['’]\p{L}+$/iu.test(w));
  const TYPE = /^(se|museu|museum|museo|musee|igreja|church|catedral|cathedral|castelo|castle|palacio|palace|ponte|bridge|torre|tower|parque|park|jardim|jardin|jardins|garden|gardens|praia|beach|mercado|market|miradouro|cafe|restaurante|restaurant|bar|templo|temple|lago|lake|monte|mount|praca|plaza|square|rua|street|avenida|livraria|bookstore|estacao|station|teatro|theatre|theater|galeria|gallery|ilha|island|mosteiro|monastery|capela|chapel|bairro|padaria|pastelaria|gelataria|gelateria|trattoria|bakery|zoo|aquario|aquarium|cascata|waterfall|falls)$/;
  function trimName(words) {
    while (words.length && (isNoise(words[0]) || JOIN.has(norm(words[0])))) {
      // artigos que fazem parte do nome ("La Boqueria", "The Shed") ficam
      if (JOIN.has(norm(words[0])) && /^(la|le|les|el|los|las|the)$/i.test(words[0]) && /^\p{Lu}/u.test(words[0]) && words[1] && !isNoise(words[1])) break;
      words.shift();
    }
    while (words.length && !(words.length === 2 && /^\d{1,3}$/.test(words[1])) && (isNoise(words[words.length - 1]) || JOIN.has(norm(words[words.length - 1])))) words.pop();
    return words;
  }
  /* devolve os nomes mais prováveis, do mais para o menos seguro. `skip`: nomes do próprio destino. */
  function candidates(text, skip = new Set(), max = 5) {
    const out = [], seen = new Set();
    const put = (s, score) => {
      const words = trimName(s.replace(/[“”"«»*_~]/g, ' ').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean));
      const name = words.join(' ').replace(/(['’]s)?[.,'’]+$|['’]s$/, ''), k = norm(name);
      const rest = k.split(' ').filter(w => !skip.has(w) && !JOIN.has(w));               // "Colorful Porto", "Porto Portugal": só o destino
      if (!rest.length || (rest.length === 1 && rest[0] !== k && k.split(' ').some(w => skip.has(w)) && !TYPE.test(rest[0]))) return;
      if (k.length < 4 || name.length > 70 || words.length > 8 || seen.has(k) || skip.has(k)) return;
      if (words.length === 1 && TYPE.test(k)) return;                       // só "Museu" ou "Praia" não chega
      seen.add(k); out.push({ name, score: score + Math.min(words.length, 4) * .1 + (words.some(w => TYPE.test(norm(w))) ? .5 : 0) });
    };
    let t = String(text || '').replace(/https?:\/\/\S+|\bwww\.\S+|\b[\w-]+\.(?:com|net|org|pt|es|fr|eu|co\.uk)\b/gi, ' ')
      .replace(/\b(?:photo by|foto de|by|via|por:)\s+@?\p{Lu}[\p{L}_]*(?:\s+\p{Lu}[\p{L}]*)*/gu, '\n')          // créditos: "by Rui Videira"
      .replace(/\p{L}+(?:[-\/]\p{L}+)+/gu, w => w.split(/[-\/]/).some(x => skip.has(norm(x))) ? w.replace(/[-\/]/g, '\n') : w.replace(/\//g, '\n')).replace(/\r/g, '');
    for (const m of t.matchAll(/#([\p{L}\p{N}]+)/gu)) {                      // #LivrariaLello
      const w = m[1].replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2'); if (w.includes(' ')) put(w, .8);
    }
    t = t.replace(/#[\p{L}\p{N}_]+/gu, '\n');
    for (const m of t.matchAll(/(?:📍|📌|🗺️?)\s*([^\n|•,#]{3,70})/gu)) put(m[1].split(/\s[-–—]\s/)[0], 3);
    for (const line of t.split(/\n/)) {
      const m = /^\s*(?:\d{1,2}\s*[.)\-–:]|[-•*✓→])\s*(.{3,80})$/u.exec(line);        // listas: "3. Torre dos Clérigos"
      if (m) put(m[1].split(/\s[-–—:]\s|:|,|\(/)[0], 2);
    }
    for (let seg of t.replace(/\p{Extended_Pictographic}/gu, '\n').split(/[\n|•·;:!?()\[\]“”"]|\.\s|,|\s[-–—~]\s/)) {
      seg = seg.trim(); if (!seg) continue;
      const letters = seg.replace(/[^\p{L}]/gu, '');
      if (letters.length > 3 && letters === letters.toUpperCase()) seg = seg.toLowerCase().replace(/(^|[\s'’-])(\p{L})/gu, (x, a, b) => a + b.toUpperCase());
      for (const m of norm(seg) ? seg.matchAll(/(\p{L}{3,})\s+(d[aeo]s?|di|del|della|du|des|of)\s+(\p{Ll}[\p{L}'’-]{2,}(?:\s+(?:d[aeo]s?|del)\s+\p{L}{3,})?)/gu) : [])
        if (TYPE.test(norm(m[1])) && !isNoise(m[3])) put(m[0], .9);          // "miradouro da vitória", tudo em minúsculas
      const many = seg.split(/\s+/).length > 2; let run = [], at0 = true;
      const flush = () => { const caps = run.filter(w => /^\p{Lu}/u.test(w) && !isNoise(w)).length, lone = at0 && many && run.length === 1; at0 = false;
        if (caps && !lone) {                                                    // a maiúscula de início de frase não é um nome
        const s = run.join(' '), two = s.split(/\s(?:and|e|y|et|&)\s/);
        // "Casa Guedes e Mercado do Bolhão" são dois lugares; "Torre e Igreja dos Clérigos" é só um
        (two.length > 1 && two.every(x => x.split(' ').filter(w => /^\p{Lu}/u.test(w)).length > 1) ? two : [s]).forEach(x => put(x, caps > 1 ? 1 : .3));
      } run = []; };
      for (const w of seg.split(/\s+/)) {
        if (/^(in|at|to|near|em|no|na|en|à|from|with|for|is|are)$/i.test(w)) flush();
        else if (/^['’]?[\p{Lu}]/u.test(w) || (run.length && (JOIN.has(norm(w)) || /^[&\d]/.test(w)))) run.push(w);
        else { flush(); at0 = false; }
      }
      flush();
    }
    return out.sort((a, b) => b.score - a.score).slice(0, max).map(c => c.name);
  }
  // o resultado do mapa corresponde mesmo ao nome procurado?
  function nameMatches(query, names) {
    const q = norm(query).split(' ').filter(w => w.length > 2 && !JOIN.has(w)); if (!q.length) return false;
    const strong = q.filter(w => !TYPE.test(w)), need = strong.length ? strong : q;
    return names.some(n => { const have = norm(n).split(' '); const hit = need.filter(w => have.some(h => h === w || (w.length > 4 && h.length > 4 && (h.startsWith(w.slice(0, 5)) && w.slice(0, 5) === h.slice(0, 5)))));
      const own = have.filter(w => w.length > 2 && !JOIN.has(w) && !TYPE.test(w));       // "Valdevez" não chega para "Torneio dos Arcos de Valdevez"
      return hit.length / need.length >= .6 && (!own.length || hit.length / own.length >= .34); });
  }

  /* ---------- tipo de lugar e tempo de visita ---------- */
  const KINDS = {
    museu: ['🖼️', 'Museu', 120], comer: ['🍽️', 'Comer', 75], cafe: ['☕', 'Café', 45], vista: ['🌅', 'Miradouro', 30], jardim: ['🌳', 'Parque', 75], praia: ['🏖️', 'Praia', 150],
    igreja: ['⛪', 'Templo ou igreja', 45], monumento: ['🏛️', 'Monumento', 75], diversao: ['🎡', 'Diversão', 210], compras: ['🛍️', 'Compras', 60], terra: ['🏘️', 'Vila ou bairro', 180],
    natureza: ['⛰️', 'Natureza', 120], praca: ['📍', 'Praça ou rua', 30], outro: ['📍', 'Lugar', 60]
  };
  function kindOf(cls, type) {
    const t = `${cls}/${type}`;
    if (/museum|gallery|arts_centre/.test(t)) return 'museu';
    if (/amenity\/(cafe|ice_cream)|bakery|pastry|confectionery/.test(t)) return 'cafe';
    if (/restaurant|fast_food|food_court|amenity\/(bar|pub|biergarten)/.test(t)) return 'comer';
    if (/viewpoint/.test(t)) return 'vista';
    if (/beach/.test(t)) return 'praia';
    if (/theme_park|zoo|aquarium|water_park|stadium/.test(t)) return 'diversao';
    if (/leisure\/(park|garden|nature_reserve)|national_park/.test(t)) return 'jardim';
    if (/place_of_worship|church|cathedral|chapel|mosque|temple|monastery|shrine/.test(t)) return 'igreja';
    if (/marketplace|^shop\/|mall/.test(t)) return 'compras';
    if (/^natural\/|waterfall|^waterway\//.test(t)) return 'natureza';
    if (/^place\/(square)|^highway\/|bridge/.test(t)) return 'praca';
    if (/^place\/|^boundary\//.test(t)) return 'terra';
    if (/^historic\/|castle|palace|attraction|artwork|theatre|tower|library/.test(t)) return 'monumento';
    return 'outro';
  }
  // horário no formato do OpenStreetMap ("Tu-Su 10:00-18:00; Mo off"): aberto nesse dia? null = não se sabe
  const WD = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
  function hoursOn(oh, date) {
    if (!oh || !date) return null;
    if (/24\/7/.test(oh)) return { open: true, text: 'Sempre aberto' };
    const day = toDate(date).getDay(); let res = null, anyDays = false;
    for (const raw of oh.split(';')) {
      const r = raw.trim(); if (!r) continue;
      const m = /^((?:(?:Mo|Tu|We|Th|Fr|Sa|Su|PH|SH)(?:\s*[-,]\s*)?)+)\s*:?\s*(.*)$/.exec(r);
      if (!m && !/^(\d{1,2}:\d{2}|off|closed)/.test(r)) return null;          // meses, semanas…: não arriscar
      let covers = !m; const rest = m ? m[2] : r;
      if (m) {
        const parts = m[1].replace(/\s/g, '').split(',').filter(x => x && !/^(PH|SH)$/.test(x)); if (!parts.length) continue;
        anyDays = true;
        for (const p of parts) { const [a, b] = p.split('-').map(x => WD.indexOf(x)); if (a < 0) continue; if (b == null ? a === day : a <= b ? day >= a && day <= b : day >= a || day <= b) covers = true; }
      }
      if (!covers) continue;
      res = /off|closed/.test(rest) ? { open: false, text: 'Fechado' } : { open: true, text: rest.replace(/"[^"]*"/g, '').replace(/-/g, '–').replace(/,\s*/g, ' e ').trim().slice(0, 40) };
    }
    return res || (anyDays ? { open: false, text: 'Fechado' } : null);
  }

  /* ---------- distâncias e deslocações (estimativas em linha reta com desvio) ---------- */
  function km(a, b) {
    if (!a || !b) return 0;
    const r = Math.PI / 180, x = Math.sin((b[0] - a[0]) * r / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin((b[1] - a[1]) * r / 2) ** 2;
    return 12742 * Math.asin(Math.sqrt(x)) * 1.3;
  }
  function leg(a, b) {
    const d = km(a, b);
    if (d < 1.8) return { km: d, min: Math.round(d / 4.6 * 60), how: 'walk' };
    if (d < 30) return { km: d, min: Math.round(10 + d / 22 * 60), how: 'transit' };
    return { km: d, min: Math.round(30 + d / 75 * 60), how: 'far' };
  }

  /* ---------- horas disponíveis em cada dia ---------- */
  const PACE = { calmo: [600, 1050], normal: [570, 1140], cheio: [540, 1260] };
  function dayWindows(trip, now) {
    const [s0, e0] = PACE[trip.pace] || PACE.normal, ds = datesBetween(trip.start, trip.end);
    const today = now ? iso(now) : '';
    return ds.map((date, i) => {
      let start = s0, end = e0;
      const arr = mins(trip.arrive), dep = mins(trip.depart);
      if (i === 0 && arr != null) start = Math.max(start, arr + 90);           // sair do aeroporto e deixar as malas
      if (i === ds.length - 1 && dep != null) end = Math.min(end, dep - 180);   // estar no aeroporto 2 h antes
      if (i === 0 && arr != null && start > 1080) end = Math.max(end, Math.min(1320, start + 120));   // chegada ao fim da tarde: ainda dá para um passeio curto
      if (date === today) start = Math.max(start, Math.ceil((now.getHours() * 60 + now.getMinutes()) / 15) * 15);
      const lunch = start < 750 && end > 840 ? 60 : 0;
      const cap = end - start - lunch; return { date, start, end, lunch, cap: cap < 45 ? 0 : cap };
    });
  }

  /* ---------- melhor ordem dentro de um dia ---------- */
  function tourMin(list, home) {
    let t = 0, prev = home; for (const p of list) { if (prev) t += leg(prev, p.ll).min; prev = p.ll; }
    return t + (home && prev && list.length ? leg(prev, home).min * .5 : 0);
  }
  function orderTour(list, home) {
    if (list.length < 2) return list.slice();
    let best = null, bestT = Infinity;
    const starts = home ? [null] : list;
    for (const s of starts) {
      const left = list.slice(), out = []; let at = home;
      if (s) { out.push(s); left.splice(left.indexOf(s), 1); at = s.ll; }
      while (left.length) { let k = 0, d = Infinity; left.forEach((p, i) => { const x = km(at, p.ll); if (x < d) { d = x; k = i; } }); const p = left.splice(k, 1)[0]; out.push(p); at = p.ll; }
      for (let again = true, guard = 0; again && guard < 30; guard++) {          // 2-opt e mudar um lugar de sítio
        again = false; let cur = tourMin(out, home);
        for (let i = 0; i < out.length - 1; i++) for (let j = i + 1; j < out.length; j++) {
          const r = [...out.slice(0, i), ...out.slice(i, j + 1).reverse(), ...out.slice(j + 1)], t = tourMin(r, home);
          if (t < cur - .01) { out.splice(0, out.length, ...r); cur = t; again = true; }
        }
        for (let i = 0; i < out.length; i++) for (let j = 0; j < out.length; j++) if (i !== j) {
          const r = out.slice(), p = r.splice(i, 1)[0]; r.splice(j, 0, p); const t = tourMin(r, home);
          if (t < cur - .01) { out.splice(0, out.length, ...r); cur = t; again = true; }
        }
      }
      const t = tourMin(out, home); if (t < bestT) { bestT = t; best = out; }
    }
    return best;
  }

  // percurso por muitos lugares: vizinho mais próximo e depois 2-opt só com as ligações que mudam
  function longPath(P, home) {
    const n = P.length, m = P.map(a => P.map(b => km(a.ll, b.ll))), left = new Set(P.keys());
    const far = P.map((_, i) => m[i].reduce((a, b) => a + b, 0));
    let at = home ? [...left].reduce((a, b) => km(home, P[b].ll) < km(home, P[a].ll) ? b : a) : far.indexOf(Math.max(...far));
    const o = [at]; left.delete(at);
    while (left.size) { let b = -1; for (const i of left) if (b < 0 || m[at][i] < m[at][b]) b = i; o.push(at = b); left.delete(b); }
    for (let again = true, g = 0; again && g < 40; g++) {
      again = false;
      for (let i = 0; i < n - 1; i++) for (let j = i + 1; j < n; j++) {
        const a = i ? m[o[i - 1]][o[i]] : 0, b = j < n - 1 ? m[o[j]][o[j + 1]] : 0, c = i ? m[o[i - 1]][o[j]] : 0, d = j < n - 1 ? m[o[i]][o[j + 1]] : 0;
        if (c + d < a + b - 1e-6) { for (let x = i, y = j; x < y; x++, y--) [o[x], o[y]] = [o[y], o[x]]; again = true; }
      }
    }
    return o.map(i => P[i]);
  }

  /* ---------- distribuir os lugares pelos dias ----------
     places: { id, ll, dur, must, day, lock, notOn[], hours }   days: dayWindows a planear
     Minimiza deslocações, sem encher um dia mais do que cabe, sem marcar visitas a sítios fechados e, salvo `force`,
     mexendo o menos possível no que já estava combinado. O que não cabe fica sem dia. */
  function optimise(places, days, { home = null, force = false } = {}) {
    const D = days.length, stop = Date.now() + 1500, P = places.filter(p => p.ll), NONE = -1;
    const near = home && P.length && km(home, P[0].ll) < 25000 ? home : null, homeFor = list => near && list.length && Math.min(...list.map(p => km(near, p.ll))) < 60 ? near : null;
    const idx = new Map(days.map((d, i) => [d.date, i])), at = new Map(), memo = new Map(), key = list => list.map(p => p.id).sort().join();
    const tour = list => { const k = key(list); let r = memo.get(k); if (!r) { const h = homeFor(list), o = orderTour(list, h); r = { o, t: tourMin(o, h), c: list.length ? [0, 1].map(x => list.reduce((s, p) => s + p.ll[x], 0) / list.length) : null }; memo.set(k, r); } return r; };
    const fits = P.map(p => days.map(d => (p.notOn || []).includes(d.date) ? 5000 : hoursOn(p.hours, d.date)?.open === false ? 260 : 0));
    const pi = new Map(P.map((p, i) => [p.id, i])), prev = P.map(p => idx.has(p.day) ? idx.get(p.day) : NONE);
    const fixed = P.map((p, i) => p.lock && prev[i] !== NONE);
    const own = (p, d) => { const i = pi.get(p.id); return d === NONE ? 260 + p.dur * 2 + (p.must ? 1500 : 0) : fits[i][d] + (!force && prev[i] !== NONE && prev[i] !== d ? 25 : 0); };
    const bins = days.map(() => []);
    const dayCost = (d, list) => {
      if (!list.length) return days[d].cap > 120 ? 40 : 0; const cap = days[d].cap, r = tour(list), load = r.t + list.reduce((s, p) => s + p.dur, 0);
      if (!cap) return 3000 * list.length;
      return r.t + 12 * Math.max(0, load - cap - 10) + 80 * Math.min(4, load / cap) ** 2 + list.reduce((s, p) => s + own(p, d), 0);
    };
    const chain = bs => { let t = 0, last = near; for (const b of bs) if (b.length) { const c = tour(b).c; if (last) t += leg(last, c).min * .5; last = c; } return t; };
    const costs = bins.map((b, d) => dayCost(d, b)); let link = 0, out = [];
    const total = () => costs.reduce((a, b) => a + b, 0) + link + out.reduce((s, p) => s + own(p, NONE), 0);
    P.forEach((p, i) => { at.set(p.id, NONE); if (fixed[i] || (!force && prev[i] !== NONE)) { bins[prev[i]].push(p); at.set(p.id, prev[i]); } });
    bins.forEach((b, d) => costs[d] = dayCost(d, b)); link = chain(bins);
    // entrada: primeiro os imperdíveis e os mais demorados, cada um no dia onde custa menos
    // plano de raiz: um percurso por todos os lugares, cortado em dias (assim cada terra fica em dias seguidos)
    if (P.length > 1 && P.every((p, i) => at.get(p.id) === NONE)) {
      const path = longPath(P, near), sum = path.reduce((s, p, i) => s + p.dur + (i ? Math.min(60, leg(path[i - 1].ll, p.ll).min) : 0), 0);
      const room = days.reduce((s, d) => s + d.cap, 0), scale = Math.min(1, sum / Math.max(1, room)); let d = 0, used = 0;
      for (const [i, p] of path.entries()) {
        const need = p.dur + (i ? Math.min(60, leg(path[i - 1].ll, p.ll).min) : 0);
        while (d < D && (!days[d].cap || (used && used + need / 2 > days[d].cap * scale))) { d++; used = 0; }
        if (d >= D) break;
        bins[d].push(p); at.set(p.id, d); used += need;
      }
      bins.forEach((b, d) => costs[d] = dayCost(d, b)); link = chain(bins);
    }
    const loose = P.filter(p => at.get(p.id) === NONE).sort((a, b) => !!b.must - !!a.must || b.dur - a.dur); out = loose.slice();
    const tryMove = (p, to) => {
      const from = at.get(p.id), before = total();
      const a = from === NONE ? null : bins[from].filter(x => x !== p), b = to === NONE ? null : [...bins[to], p];
      const nb = bins.map((x, d) => d === from ? a : d === to ? b : x);
      const cA = a ? dayCost(from, a) : 0, cB = b ? dayCost(to, b) : 0, l = chain(nb);
      const after = before - link + l - (a ? costs[from] : own(p, NONE)) + cA - (b ? costs[to] : 0) + (b ? cB : own(p, NONE));
      return { gain: before - after, apply() { if (a) { bins[from] = a; costs[from] = cA; } else out = out.filter(x => x !== p); if (b) { bins[to] = b; costs[to] = cB; } else out.push(p); link = l; at.set(p.id, to); } };
    };
    const improve = p => { let best = null; for (let d = NONE; d < D; d++) if (d !== at.get(p.id)) { const m = tryMove(p, d); if (m.gain > .5 && (!best || m.gain > best.gain)) best = m; } best?.apply(); return !!best; };
    loose.forEach(improve);
    for (let pass = 0, again = true; again && pass < 25 && Date.now() < stop; pass++) {
      again = false;
      P.forEach((p, i) => { if (!fixed[i] && improve(p)) again = true; });
      for (let i = 0; i < P.length && Date.now() < stop; i++) for (let j = i + 1; j < P.length; j++) {          // trocar dois lugares entre dias
        const p = P[i], q = P[j], a = at.get(p.id), b = at.get(q.id); if (a === b || fixed[i] || fixed[j]) continue;
        const A = a === NONE ? null : [...bins[a].filter(x => x !== p), q], B = b === NONE ? null : [...bins[b].filter(x => x !== q), p];
        const cA = A ? dayCost(a, A) : 0, cB = B ? dayCost(b, B) : 0;
        const rough = (A ? costs[a] - cA : own(p, NONE) - own(q, NONE)) + (B ? costs[b] - cB : own(q, NONE) - own(p, NONE)); if (rough < -30) continue;
        const l = chain(bins.map((x, d) => d === a ? A : d === b ? B : x)); if (rough + link - l < .5) continue;
        if (A) { bins[a] = A; costs[a] = cA; } if (B) { bins[b] = B; costs[b] = cB; }
        if (!A) out = [...out.filter(x => x !== p), q].filter(x => x !== p); if (!B) out = [...out.filter(x => x !== q), p];
        at.set(p.id, b); at.set(q.id, a); link = l; again = true;
      }
      for (let a = 0; a < D; a++) for (let b = a + 1; b < D; b++) {                         // trocar dias inteiros (viagens por várias terras)
        if ([...bins[a], ...bins[b]].some(p => fixed[pi.get(p.id)]) || (!bins[a].length && !bins[b].length)) continue;
        const cA = dayCost(a, bins[b]), cB = dayCost(b, bins[a]), l = chain(bins.map((x, d) => d === a ? bins[b] : d === b ? bins[a] : x));
        if (costs[a] + costs[b] + link - cA - cB - l < .5) continue;
        [bins[a], bins[b]] = [bins[b], bins[a]]; costs[a] = cA; costs[b] = cB; link = l;
        bins[a].forEach(p => at.set(p.id, a)); bins[b].forEach(p => at.set(p.id, b)); again = true;
      }
    }
    const res = new Map();
    bins.forEach((b, d) => {
      const same = !force && b.length && b.every(p => p.day === days[d].date) && P.filter(p => p.day === days[d].date).length === b.length;
      (same ? b.slice().sort((x, y) => (x.ord || 0) - (y.ord || 0)) : tour(b).o).forEach((p, i) => res.set(p.id, { day: days[d].date, ord: i }));
    });
    out.forEach(p => res.set(p.id, { day: null, ord: 0 }));
    return res;
  }

  /* ---------- horas previstas num dia ---------- */
  function timeline(list, win, from, food = p => p.kind === 'comer') {
    const rows = []; let t = win.start, prev = from, lunch = !win.lunch || list.some(food);
    for (const p of list) {
      const l = prev && p.ll ? leg(prev, p.ll) : null;
      if (!lunch && t >= 735) { rows.push({ type: 'lunch', at: t, until: t + 60 }); t += 60; lunch = true; }
      if (l && l.km > .05) { rows.push({ type: 'leg', ...l, from: prev, to: p.ll }); t += l.min; }
      t = Math.ceil(t / 5) * 5;
      rows.push({ type: 'stop', p, at: t, until: t + p.dur }); t += p.dur; prev = p.ll || prev;
    }
    return { rows, end: t, over: Math.max(0, t - win.end) };
  }

  /* ---------- endereços do Pinterest ---------- */
  function pinterestRef(s) {
    s = String(s || '').trim();
    if (/(^|\/\/)pin\.it\//i.test(s)) return { short: true };
    const m = /(?:https?:\/\/)?(?:[\w-]+\.)?pinterest\.[a-z.]{2,6}\/([^?#\s]+)/i.exec(s); if (!m) return null;
    const parts = m[1].split('/').filter(Boolean).map(x => { try { return decodeURIComponent(x); } catch { return x; } });
    if (parts[0] === 'pin' && /(\d{6,})/.test(parts[1] || '')) return { pin: parts[1].match(/(\d{6,})/)[1] };
    if (!parts.length || /^(search|ideas|today|settings|_|resource|business|login)$/.test(parts[0])) return null;
    const board = parts[1] && !/^(_|boards|pins|_saved|_created|created|saved)/.test(parts[1]) ? parts[1] : '';
    return { user: parts[0], board };
  }

  window.TripCore = { norm, iso, toDate, datesBetween, mins, clock, span, candidates, nameMatches, KINDS, kindOf, hoursOn, km, leg, dayWindows, orderTour, optimise, timeline, pinterestRef };
})();
