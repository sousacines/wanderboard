/* Guia de viagem por dia: lê a tabela de itinerário do quadro (DIA | LOCAL | PLANO…)
   e mostra uma página por dia com roteiro, alojamento/transportes, mapa e cartões relacionados.
   Também gera um ficheiro HTML independente para guardar no telemóvel ou imprimir. */
'use strict';
(function () {
  const C = window.Caderno;
  const $ = s => document.querySelector(s);
  const esc = t => String(t ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const plain = h => String(h || '').replace(/<(br|\/p|\/li|\/div)[^>]*>/gi, '\n').replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/[ \t]+/g, ' ').trim();
  const norm = t => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const DOW = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
  const MES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

  /* ---------- ler o itinerário ---------- */
  const isDayHeader = t => /^(dia|dias|data|datas|day|date)\b/.test(norm(plain(t)));
  function boardsUnder(id) {
    const out = [id], all = Object.values(C.state.boards);
    for (let i = 0; i < out.length; i++) all.forEach(b => { if (b.parentId === out[i] && !out.includes(b.id)) out.push(b.id); });
    return out;
  }
  function findItinerary(bid, onlyHere) {
    // primeiro neste quadro, depois nos sub-quadros; a tabela com mais linhas ganha
    for (const ids of onlyHere ? [[bid]] : [[bid], boardsUnder(bid)]) {
      const set = new Set(ids);
      const ts = Object.values(C.state.items).filter(i => i.type === 'table' && set.has(i.boardId) && i.rows?.length > 1 && i.rows[0].some(isDayHeader));
      if (ts.length) return ts.sort((a, b) => b.rows.length - a.rows.length)[0];
    }
    return null;
  }
  function parseDate(t) {
    const m = plain(t).match(/(\d{1,2})[\/.-](\d{1,2})(?:[\/.-](\d{2,4}))?/);
    if (!m) return null;
    let y = m[3] ? +m[3] : new Date().getFullYear(); if (y < 100) y += 2000;
    const d = new Date(y, +m[2] - 1, +m[1], 12); return isNaN(d) ? null : d;
  }
  function role(h) {
    const n = norm(plain(h));
    if (isDayHeader(n)) return 'date';
    if (/^(local|locais|cidade|sitio|lugar|destino|place|city)/.test(n)) return 'place';
    if (/^(descri|plano|programa|atividade|roteiro|o que|plan)/.test(n)) return 'plan';
    return 'extra';
  }
  function columns(table) {
    const roles = table.rows[0].map(role);
    const cDate = Math.max(0, roles.indexOf('date')), cPlace = roles.indexOf('place'), cPlan = roles.indexOf('plan');
    const cLab = cPlace > -1 ? cPlace : (cDate === 0 ? 1 : 0);
    return { roles, cDate, cPlace, cPlan, cLab };
  }
  function buildDays(table, board) {
    const head = table.rows[0], { roles, cDate, cPlace, cPlan, cLab } = columns(table);
    const days = [];
    table.rows.forEach((r, ri) => {
      if (!ri) return;
      const has = r.some(c => plain(c));
      const dateTxt = plain(r[cDate]);
      if (dateTxt || !days.length) {
        if (!has && !days.length) return;
        days.push({ row: ri, last: ri, label: dateTxt || 'Dia 1', date: parseDate(dateTxt), place: cPlace > -1 ? r[cPlace] : '', plan: cPlan > -1 ? r[cPlan] : '', entries: [],
          extras: roles.map((ro, i) => ro === 'extra' && i !== cLab ? { row: ri, col: i, label: plain(head[i]) || 'Notas', html: r[i] || '' } : null).filter(Boolean) });
      } else {
        const d = days[days.length - 1]; d.last = ri;
        if (!has) return;
        const bodyCols = r.map((c, i) => (i !== cDate && i !== cLab && plain(c)) ? i : -1).filter(i => i > -1);
        d.entries.push({ row: ri, label: plain(r[cLab]) || 'Nota', html: bodyCols.map(i => r[i]).join('<br>'), cols: bodyCols });
      }
    });
    if (board.tripStart) {
      const s = new Date(board.tripStart + 'T12:00');
      days.forEach((d, i) => { if (!d.date && /^dia\s*\d+/i.test(d.label)) { const n = +d.label.match(/\d+/)[0] - 1; d.date = new Date(+s + n * 864e5); } });
    }
    return days;
  }

  /* ---------- mapa de cada dia ---------- */
  function mapQuery(day) {
    const plan = plain(day.plan).split('\n')[0], place = plain(day.place).split('\n')[0];
    const parts = (plan.includes('→') ? plan : place.includes('→') ? place : '').split('→').map(s => s.replace(/\(.*?\)/g, '').trim()).filter(Boolean);
    if (parts.length >= 2) return { route: true, from: parts[0], to: parts[parts.length - 1] };
    const q = [plan, place].filter(Boolean).join(', ').replace(/\s+/g, ' ').slice(0, 120);
    return q ? { q } : null;
  }
  const embedUrl = m => m.route
    ? `https://maps.google.com/maps?saddr=${encodeURIComponent(m.from)}&daddr=${encodeURIComponent(m.to)}&output=embed`
    : `https://maps.google.com/maps?q=${encodeURIComponent(m.q)}&z=12&output=embed`;
  const openUrl = m => m.route
    ? `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(m.from)}&destination=${encodeURIComponent(m.to)}`
    : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(m.q)}`;

  /* ---------- cartões relacionados (o "guia") ---------- */
  function keywords(day) {
    const t = [plain(day.plan), plain(day.place)].join(' ').replace(/[→()|,/+&]/g, ' ');
    const stop = new Set(['para', 'pelo', 'pela', 'com', 'dos', 'das', 'del', 'de', 'la', 'los', 'las', 'the', 'livre', 'dia', 'inteiro', 'inteligente', 'voo', 'internacional', 'chegada', 'regresso', 'argentina', 'chile', 'end']);
    return [...new Set(norm(t).split(/\s+/).filter(w => w.length > 3 && !stop.has(w)))];
  }
  function itemText(i) {
    return [i.title, i.place, plain(i.html), i.note, i.caption, i.url, ...(i.tasks || []).map(t => t.text), i.type === 'board' ? C.state.boards[i.ref]?.title : ''].filter(Boolean).join(' ');
  }
  function related(day, scope, table) {
    const kw = keywords(day); if (!kw.length) return [];
    const res = [];
    for (const it of Object.values(C.state.items)) {
      if (!scope.has(it.boardId) || it.id === table.id || it.type === 'column' || it.type === 'image' || it.type === 'place') continue;
      const tx = norm(itemText(it)); if (!tx) continue;
      const hits = kw.filter(k => tx.includes(k)).length;
      if (hits) res.push({ it, score: hits + (it.type === 'board' ? 1 : 0) });
    }
    return res.sort((a, b) => b.score - a.score).slice(0, 6).map(r => r.it);
  }
  function snippet(it) {
    const head = it.type === 'board' ? C.state.boards[it.ref]?.title : it.title || it.place || '';
    const body = plain(it.html || it.note || (it.tasks || []).map(t => (t.done ? '✓ ' : '• ') + t.text).join('\n'));
    return { head: head || body.split('\n')[0].slice(0, 80), body: (head ? body : body.split('\n').slice(1).join('\n')).slice(0, 260) };
  }

  /* ---------- formato ---------- */
  const fmtDate = d => d ? `${DOW[d.getDay()]}, ${d.getDate()} de ${MES[d.getMonth()]}` : '';
  const sameDay = (a, b) => a && b && a.toDateString() === b.toDateString();
  const cleanHTML = h => C.safeHTML(h);   // mesmo filtro de segurança da app

  /* ---------- tempo (Open-Meteo, sem chave) ---------- */
  const WX = { 0: '☀️', 1: '🌤️', 2: '⛅', 3: '☁️', 45: '🌫️', 48: '🌫️', 51: '🌦️', 53: '🌦️', 55: '🌧️', 61: '🌦️', 63: '🌧️', 65: '🌧️', 71: '🌨️', 73: '🌨️', 75: '❄️', 80: '🌦️', 81: '🌧️', 82: '⛈️', 95: '⛈️', 96: '⛈️', 99: '⛈️' };
  let wxCache = {}; try { wxCache = JSON.parse(localStorage.getItem('wanderboard.wx')) || {}; } catch {}
  async function weather(day) {
    const m = mapQuery(day); if (!m || !day.date || !window.WanderMap?.geocode) return null;
    const q = m.route ? m.to : m.q;
    let ll = await window.WanderMap.geocode(q);
    if (!ll) { const pl = plain(day.place).split('\n')[0].replace(/[|→].*$/, '').trim(); if (pl) ll = await window.WanderMap.geocode(pl); }
    return ll ? weatherAt(ll, day) : null;
  }
  async function weatherAt(ll, day) {
    const ds = iso(day.date), today = new Date(); today.setHours(12, 0, 0, 0);
    const ahead = Math.round((day.date - today) / 864e5);
    const forecast = ahead >= 0 && ahead <= 15;
    const key = ll.map(x => x.toFixed(2)).join(',') + '|' + ds + '|' + (forecast ? 'f' : 'c');
    const hit = wxCache[key]; if (hit && (!forecast || Date.now() - hit.at < 3 * 3600e3)) return hit;
    let url;
    if (forecast) url = `https://api.open-meteo.com/v1/forecast?latitude=${ll[0]}&longitude=${ll[1]}&daily=weathercode,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&start_date=${ds}&end_date=${ds}`;
    else {   // longe ou no passado: o mesmo dia no ano anterior, como referência do clima
      const ref = new Date(day.date); ref.setFullYear(Math.min(ref.getFullYear(), today.getFullYear()) - (ahead >= 0 ? 1 : 0));
      if (ahead < 0 && -ahead < 5) return null;
      url = `https://archive-api.open-meteo.com/v1/archive?latitude=${ll[0]}&longitude=${ll[1]}&daily=weathercode,temperature_2m_max,temperature_2m_min,precipitation_sum&timezone=auto&start_date=${iso(ref)}&end_date=${iso(ref)}`;
    }
    try {
      const j = await (await fetch(url)).json(); const d = j.daily; if (!d) return null;
      const r = { at: Date.now(), forecast, code: d.weathercode[0], max: Math.round(d.temperature_2m_max[0]), min: Math.round(d.temperature_2m_min[0]),
        rain: forecast ? d.precipitation_probability_max?.[0] : null };
      wxCache[key] = r; localStorage.setItem('wanderboard.wx', JSON.stringify(wxCache)); return r;
    } catch { return null; }
  }
  async function fillWeather(day, el) {
    if (!el || !navigator.onLine) return;
    const w = await (day.ll ? weatherAt(day.ll, day) : weather(day)); if (!w || !el.isConnected) return;
    el.innerHTML = `${WX[w.code] || '🌡️'} <b>${w.max}°</b> / ${w.min}°${w.rain != null ? ` · chuva ${w.rain}%` : ''}<small>${w.forecast ? 'previsão' : 'clima típico nesta data'}</small>`;
    el.hidden = false;
  }

  /* ---------- câmbio (open.er-api.com, atualizado 1x por dia) ---------- */
  let fx = null; try { fx = JSON.parse(localStorage.getItem('wanderboard.fx')); } catch {}
  async function rates() {
    if (fx && Date.now() - fx.at < 864e5) return fx.r;
    try { const j = await (await fetch('https://open.er-api.com/v6/latest/EUR')).json(); if (j.rates) { fx = { at: Date.now(), r: j.rates }; localStorage.setItem('wanderboard.fx', JSON.stringify(fx)); } } catch {}
    return fx?.r || null;
  }
  const CUR = { 'US$': 'USD', 'USD': 'USD', 'ARS': 'ARS', 'CLP': 'CLP', 'GBP': 'GBP', '£': 'GBP', 'BRL': 'BRL', 'R$': 'BRL', 'JPY': 'JPY', '¥': 'JPY', 'THB': 'THB', 'MXN': 'MXN', 'PEN': 'PEN', 'COP': 'COP', 'UYU': 'UYU', 'BOB': 'BOB', 'CHF': 'CHF', 'MAD': 'MAD', 'TRY': 'TRY', 'AED': 'AED', 'IDR': 'IDR', 'VND': 'VND', 'SGD': 'SGD', 'CNY': 'CNY', 'JOD': 'JOD', 'HUF': 'HUF', 'CAD': 'CAD', 'AUD': 'AUD' };
  const numOf = s => { s = s.replace(/\s/g, ''); const lc = s.lastIndexOf(','), ld = s.lastIndexOf('.');
    if (lc > -1 && ld > -1) s = lc > ld ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
    else if (lc > -1) s = /,\d{3}$/.test(s) ? s.replace(/,/g, '') : s.replace(',', '.');
    else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, ''); return parseFloat(s); };
  // acrescenta "≈ x €" a valores noutras moedas no texto do dia
  function convertAmounts(root, r) {
    if (!r) return;
    const codes = Object.keys(CUR).map(c => c.replace(/[$]/g, '\\$')).join('|');
    const re = new RegExp(`(?:(?<![A-Za-z])(${codes})\\s?(\\d[\\d.,\\s]*\\d|\\d)|(\\d[\\d.,\\s]*\\d|\\d)\\s?(${codes})(?![A-Za-z]))`, 'gi');
    // os campos são editáveis: a conversão aparece numa linha por baixo de cada um
    root.querySelectorAll('.g-fxline').forEach(x => x.remove());
    root.querySelectorAll('[data-f]').forEach(el => {
      const t = el.innerText || ''; const out = []; let m; re.lastIndex = 0;
      while ((m = re.exec(t))) {
        const code = CUR[(m[1] || m[4]).toUpperCase()], v = numOf(m[2] || m[3]);
        if (!code || !r[code] || !isFinite(v) || v <= 0) continue;
        const eur = v / r[code];
        out.push(`${v.toLocaleString('pt-PT')} ${code} ≈ <b>${eur.toLocaleString('pt-PT', { maximumFractionDigits: eur < 100 ? 2 : 0 })} €</b>`);
      }
      if (out.length) { const d = document.createElement('div'); d.className = 'g-fxline'; d.innerHTML = '💱 ' + out.join(' · '); el.after(d); }
    });
  }

  /* ---------- vista dentro da app ---------- */
  let G = null;   // { board, days, idx, scope, table }
  const pad = n => String(n).padStart(2, '0');
  const dmy = d => pad(d.getDate()) + '/' + pad(d.getMonth() + 1) + '/' + d.getFullYear();
  const iso = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());

  function open(startIdx) {
    const bid = C.current; if (!bid) return;
    const board = C.state.boards[bid], table = findItinerary(bid);
    const g = $('#guide');
    g.hidden = false; document.body.classList.add('guide-open');
    if (!table) return setup(board);
    const days = buildDays(table, board);
    let idx = startIdx ?? days.findIndex(d => sameDay(d.date, new Date()));
    if (idx < 0) idx = 0;
    G = { board, days, idx, table, scope: new Set(boardsUnder(bid)) };
    draw();
  }
  function close() { $('#guide').hidden = true; document.body.classList.remove('guide-open'); G = null; C.render(); }

  /* primeiro uso: um único passo para criar o guia */
  function setup(board) {
    const g = $('#guide');
    const s = board.tripStart || '', e = board.tripEnd || '';
    g.innerHTML = `<header class="g-top"><button class="g-back" title="Voltar ao quadro">←</button>
        <div class="g-title"><b>${esc(board.title)}</b><small>Guia por dia</small></div></header>
      <div class="g-setup">
        <div class="g-ill">${'<span></span>'.repeat(3)}</div>
        <h2>Cria o guia deste quadro</h2>
        <p>Escolhe as datas e fica pronto um dia por página, onde escreves o plano, o alojamento, os transportes e as notas. Os mapas aparecem sozinhos.</p>
        <div class="g-dates"><label>Primeiro dia<input type="date" id="gs-start" value="${s}"></label><label>Último dia<input type="date" id="gs-end" value="${e}"></label></div>
        <button class="primary g-go">Criar guia</button>
        <button class="g-nodate">Ainda não sei as datas · começar com 3 dias</button>
      </div>`;
    g.querySelector('.g-back').onclick = close;
    const make = (start, end) => {
      let rows;
      if (start && end) {
        const a = new Date(start + 'T12:00'), b = new Date(end + 'T12:00');
        const n = Math.max(1, Math.min(120, Math.round((b - a) / 864e5) + 1));
        rows = Array.from({ length: n }, (_, i) => [dmy(new Date(+a + i * 864e5)), '', '', '']);
        board.tripStart = start; board.tripEnd = end;
      } else rows = [1, 2, 3].map(n => ['Dia ' + n, '', '', '']);
      const p = C.centerSpot();
      C.addItem('table', p.x, p.y, { w: 640, rows: [['DIA', 'LOCAL', 'PLANO', 'NOTAS'], ...rows] });
      if (!board.kind) board.kind = 'trip';
      C.touch(); open(0);
    };
    g.querySelector('.g-go').onclick = () => {
      let a = g.querySelector('#gs-start').value, b = g.querySelector('#gs-end').value;
      if (!a) return g.querySelector('#gs-start').focus();
      if (!b) b = a; if (b < a) [a, b] = [b, a];
      make(a, b);
    };
    g.querySelector('.g-nodate').onclick = () => make(null, null);
  }

  /* ---------- editar a tabela a partir do guia ---------- */
  function ensureCol(kind) {
    const t = G.table, cols = columns(t);
    const c = kind === 'place' ? cols.cPlace : cols.cPlan;
    if (c > -1) return c;
    t.rows.forEach((r, i) => r.push(i ? '' : (kind === 'place' ? 'LOCAL' : 'PLANO')));
    if (t.hdr) t.hdr.forEach((r, i) => r.push(i === 0));
    return t.rows[0].length - 1;
  }
  function setCell(r, c, html) { G.table.rows[r][c] = html; C.touch(); }
  function rebuild(keepIdx) { G.days = buildDays(G.table, G.board); G.idx = Math.min(keepIdx ?? G.idx, G.days.length - 1); }
  function addEntry(day, label) {
    const t = G.table, { cLab } = columns(t), cPlan = ensureCol('plan');
    const row = t.rows[0].map(() => ''); row[cLab] = label;
    t.rows.splice(day.last + 1, 0, row); if (t.hdr) t.hdr.splice(day.last + 1, 0, row.map(() => false));
    C.touch(); rebuild(); draw();
    const ent = [...document.querySelectorAll('.g-entry')].pop()?.querySelector('.g-rt'); ent?.focus();
  }
  // juntar uma entrada já preenchida a um dia (usado pela reserva colada)
  function addFilledEntry(dayIdx, label, html) {
    const t = G.table, { cLab } = columns(t), cPlan = ensureCol('plan'), day = G.days[dayIdx];
    const row = t.rows[0].map(() => ''); row[cLab] = label; row[cPlan] = html;
    t.rows.splice(day.last + 1, 0, row); if (t.hdr) t.hdr.splice(day.last + 1, 0, row.map(() => false));
    C.touch(); rebuild(dayIdx);
  }
  /* ---------- colar uma reserva ---------- */
  function pasteBooking() {
    const B = window.WanderBooking; if (!B || !G) return;
    const year = G.days.find(d => d.date)?.date.getFullYear();
    const dlg = document.createElement('div'); dlg.className = 'g-sheet';
    dlg.innerHTML = `<div class="g-sheet-in"><h2>Colar reserva</h2>
      <p class="muted">Copia o email ou a página de confirmação (voo, hotel, comboio, carro, bilhete…) e cola aqui. A app lê as datas e os detalhes e põe tudo no dia certo. O texto não sai do teu aparelho.</p>
      <textarea placeholder="Cola aqui o texto da reserva…"></textarea>
      <div class="g-prev" hidden></div>
      <div class="row"><button class="g-cancel">Cancelar</button><span class="spacer"></span><button class="primary g-ok" disabled>Adicionar ao guia</button></div></div>`;
    $('#guide').appendChild(dlg);
    const ta = dlg.querySelector('textarea'), prev = dlg.querySelector('.g-prev'), ok = dlg.querySelector('.g-ok');
    let res = null;
    const dayOf = d => d ? G.days.findIndex(x => sameDay(x.date, d)) : -1;
    const show = () => {
      if (!ta.value.trim()) { prev.hidden = true; ok.disabled = true; return; }
      res = B.parse(ta.value, year);
      const di = dayOf(res.start), dco = res.end ? dayOf(res.end) : -1;
      prev.hidden = false; ok.disabled = false;
      prev.innerHTML = `<div class="g-prow"><label>Tipo <select class="p-type">${['Voo', 'Alojamento', 'Transporte', 'Atividade', 'Restaurante', 'Nota'].map(x => `<option ${x === res.type ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
        <label>Dia <select class="p-day">${G.days.map((d, i) => `<option value="${i}" ${i === (di > -1 ? di : G.idx) ? 'selected' : ''}>Dia ${i + 1}${d.date ? ' · ' + d.date.getDate() + ' ' + MES[d.date.getMonth()].slice(0, 3) : ''}</option>`).join('')}</select></label></div>
        ${res.start && di < 0 ? `<div class="g-warn">A data da reserva (${res.start.toLocaleDateString('pt-PT')}) não está no guia. Escolhe o dia acima.</div>` : ''}
        <div class="g-card g-pcard" contenteditable="true">${cleanHTML(res.html)}</div>
        ${dco > -1 && dco !== di ? `<label class="g-chk"><input type="checkbox" class="p-out" checked> Lembrar o check-out no dia ${dco + 1}</label>` : ''}`;
      prev.dataset.out = dco;
    };
    ta.addEventListener('input', show);
    ta.addEventListener('paste', () => setTimeout(show, 0));
    dlg.querySelector('.g-cancel').onclick = () => dlg.remove();
    ok.onclick = () => {
      const type = prev.querySelector('.p-type').value, di = +prev.querySelector('.p-day').value;
      const html = prev.querySelector('.g-pcard').innerHTML;
      addFilledEntry(di, type, html);
      const out = +prev.dataset.out;
      if (prev.querySelector('.p-out')?.checked && out > -1) addFilledEntry(out, 'Nota', `<b>Check-out</b> · ${res.title.replace(/</g, '&lt;')}`);
      dlg.remove(); G.idx = di; draw(); C.toast?.('Reserva adicionada ao dia ' + (di + 1));
    };
    setTimeout(() => ta.focus(), 50);
  }
  function addDay() {
    const t = G.table, { cDate } = columns(t), last = G.days[G.days.length - 1];
    const row = t.rows[0].map(() => '');
    row[cDate] = last?.date ? dmy(new Date(+last.date + 864e5)) : 'Dia ' + (G.days.length + 1);
    t.rows.push(row); if (t.hdr) t.hdr.push(row.map(() => false));
    if (G.board.tripEnd && last?.date) G.board.tripEnd = iso(new Date(+last.date + 864e5));
    C.touch(); rebuild(G.days.length); draw();
  }
  function removeRow(r) {
    G.table.rows.splice(r, 1); if (G.table.hdr) G.table.hdr.splice(r, 1);
    C.touch(); rebuild(); draw();
  }

  const ED = (cls, html, ph, attrs) => `<div class="${cls}" contenteditable="${attrs.edit ? 'true' : 'false'}" data-ph="${esc(ph)}" ${attrs.data || ''}>${cleanHTML(html)}</div>`;
  const ENTRY_TYPES = [['Alojamento', 'Hotel, morada, check-in…'], ['Transporte', 'Voo, comboio, transfer, horários…'], ['Atividade', 'Visita, tour, reserva…'], ['Restaurante', 'Onde comer…'], ['Nota', 'Qualquer coisa a lembrar…']];
  function mapHTML(m, noFrame) {
    if (!m) return '';
    return `<h3>${m.route ? 'Percurso' : 'Mapa'}</h3>
      ${noFrame ? '' : `<div class="g-frame"><iframe loading="lazy" referrerpolicy="no-referrer-when-downgrade" src="${esc(embedUrl(m))}"></iframe></div>`}
      <a class="g-maplink" href="${esc(openUrl(m))}" target="_blank" rel="noopener">Abrir no Google Maps ${m.route ? `(${esc(m.from)} → ${esc(m.to)})` : ''}</a>`;
  }
  function dayHTML(day, i, n, opts = {}) {
    const m = mapQuery(day), rel = opts.related || [], edit = !!opts.edit;
    const show = (h) => edit || plain(h);
    const ph = l => (ENTRY_TYPES.find(t => norm(t[0]) === norm(l)) || [, 'Escreve aqui…'])[1];
    return `
      <div class="g-day-head">
        <div class="g-num">Dia ${i + 1} <span>de ${n}</span></div>
        <h2>${esc(fmtDate(day.date) || day.label)}</h2>
        ${edit ? '<div class="g-wx" hidden></div>' : ''}
        ${show(day.place) ? ED('g-place', day.place, 'Onde? (cidade, zona…)', { edit, data: `data-f="place" data-row="${day.row}"` }) : ''}
      </div>
      ${show(day.plan) ? `<section class="g-plan"><h3>Roteiro</h3>${ED('g-rt', day.plan, 'O que vais fazer neste dia? Escreve à vontade…', { edit, data: `data-f="plan" data-row="${day.row}"` })}</section>` : ''}
      <section class="g-entries">${[...day.extras.filter(e => edit || plain(e.html)).map(e => ({ ...e, extra: true })), ...day.entries].map(e => `
        <div class="g-entry"><div class="g-lab">${esc(e.label)}</div>
          ${ED('g-rt', e.html, ph(e.label), { edit, data: e.extra ? `data-f="cell" data-row="${e.row}" data-col="${e.col}"` : `data-f="entry" data-row="${e.row}"` })}
          ${edit && !e.extra ? `<button class="g-del" data-row="${e.row}" title="Apagar">×</button>` : ''}</div>`).join('')}
        ${edit ? `<div class="g-add">${ENTRY_TYPES.map(t => `<button data-add="${t[0]}">+ ${t[0]}</button>`).join('')}<button class="g-paste">Colar reserva</button></div>` : ''}
      </section>
      ${m ? `<section class="g-map">${mapHTML(m, opts.noFrame)}</section>` : ''}
      ${rel.length ? `<section class="g-rel"><h3>Do teu quadro</h3>${rel.map(it => { const s = snippet(it); return `
        <div class="g-card" data-id="${esc(it.id)}"><b>${esc(s.head)}</b>${s.body ? `<p>${esc(s.body).replace(/\n/g, '<br>')}</p>` : ''}${it.url && C.safeUrl(it.url) ? `<a href="${esc(C.safeUrl(it.url))}" target="_blank" rel="noopener noreferrer">${esc(it.url.replace(/^https?:\/\/(www\.)?/, '').slice(0, 50))}</a>` : ''}</div>`; }).join('')}</section>` : ''}`;
  }

  function draw() {
    const { board, days, idx } = G, day = days[idx];
    const g = $('#guide');
    g.innerHTML = `
      <header class="g-top">
        <button class="g-back" title="Voltar ao quadro">←</button>
        <div class="g-title"><b>${esc(board.title)}</b><small>Guia por dia · ${days.length} dias</small></div>
        <button class="g-dl g-pdf" title="Guardar o guia completo em PDF, com índice e links clicáveis">PDF</button>
        <button class="g-dl g-html" title="Descarregar o guia como página HTML que abre sem internet">Offline</button>
      </header>
      <nav class="g-strip">${days.map((d, i) => `<button class="${i === idx ? 'on' : ''}${sameDay(d.date, new Date()) ? ' today' : ''}" data-i="${i}"><b>${i + 1}</b><small>${d.date ? d.date.getDate() + ' ' + MES[d.date.getMonth()].slice(0, 3) : esc(d.label).slice(0, 6)}</small></button>`).join('')}<button class="g-addday" title="Acrescentar um dia">+</button></nav>
      <article class="g-body">${dayHTML(day, idx, days.length, { edit: true, related: related(day, G.scope, G.table) })}</article>
      <footer class="g-nav"><button class="g-prev" ${idx ? '' : 'disabled'}>← Dia anterior</button><button class="g-next" ${idx < days.length - 1 ? '' : 'disabled'}>Dia seguinte →</button></footer>`;
    g.querySelector('.g-back').onclick = close;
    g.querySelector('.g-prev').onclick = () => go(idx - 1);
    g.querySelector('.g-next').onclick = () => go(idx + 1);
    g.querySelector('.g-pdf').onclick = pdf;
    g.querySelector('.g-html').onclick = download;
    g.querySelectorAll('.g-strip button[data-i]').forEach(b => b.onclick = () => go(+b.dataset.i));
    g.querySelector('.g-addday').onclick = addDay;
    // edição direta: cada campo grava na tabela do itinerário
    g.querySelectorAll('.g-body [contenteditable="true"]').forEach(el => {
      el.addEventListener('input', () => {
        const r = +el.dataset.row, f = el.dataset.f, html = el.innerHTML;
        if (f === 'place') setCell(r, ensureCol('place'), html);
        else if (f === 'plan') setCell(r, ensureCol('plan'), html);
        else if (f === 'cell') setCell(r, +el.dataset.col, html);
        else if (f === 'entry') {
          const t = G.table, { cDate, cLab } = columns(t), cp = ensureCol('plan');
          t.rows[r].forEach((_, i) => { if (i !== cDate && i !== cLab && i !== cp) t.rows[r][i] = ''; });
          setCell(r, cp, html);
        }
      });
      el.addEventListener('blur', () => {
        if (el.dataset.f !== 'place' && el.dataset.f !== 'plan') return;
        rebuild(); const m = mapQuery(G.days[G.idx]); const sec = g.querySelector('.g-map');
        if (m && sec) sec.innerHTML = mapHTML(m);
        else if (m) { const s2 = document.createElement('section'); s2.className = 'g-map'; s2.innerHTML = mapHTML(m); g.querySelector('.g-entries').after(s2); }
      });
      el.addEventListener('paste', e => { e.preventDefault(); document.execCommand('insertText', false, e.clipboardData.getData('text/plain')); });
    });
    g.querySelectorAll('.g-add button[data-add]').forEach(b => b.onclick = () => addEntry(G.days[G.idx], b.dataset.add));
    g.querySelector('.g-paste').onclick = pasteBooking;
    g.querySelectorAll('.g-del').forEach(b => b.onclick = () => removeRow(+b.dataset.row));
    g.querySelector('.g-strip .on')?.scrollIntoView({ inline: 'center', block: 'nearest' });
    g.querySelectorAll('.g-card').forEach(c => c.onclick = e => {
      if (e.target.closest('a')) return;
      const it = C.state.items[c.dataset.id]; if (!it) return;
      close();
      if (it.type === 'board') return C.openBoard(it.ref);
      C.openBoard(it.boardId); C.focusItem?.(it.id);
    });
    g.querySelector('.g-body').scrollTop = 0;
    fillWeather(day, g.querySelector('.g-wx'));
    const idxAt = G.idx; if (navigator.onLine || fx) rates().then(r => { if (G && G.idx === idxAt) { try { convertAmounts(g.querySelector('.g-body'), r); } catch (e) { console.warn('fx', e); } } });
    // deslizar para mudar de dia
    let sx = null;
    const body = g.querySelector('.g-body');
    body.addEventListener('touchstart', e => { sx = e.touches[0].clientX; }, { passive: true });
    body.addEventListener('touchend', e => {
      if (sx == null) return; const dx = e.changedTouches[0].clientX - sx; sx = null;
      if (Math.abs(dx) > 70 && !e.target.closest('.g-frame,[contenteditable="true"]')) go(idx + (dx < 0 ? 1 : -1));
    });
  }
  function go(i) { if (!G || i < 0 || i >= G.days.length) return; rebuild(i); draw(); }

  /* ---------- ficheiro HTML independente ---------- */
  function buildDoc() {
    const { board, days, scope, table } = G;
    const css = `body{font:15px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;color:#1f2328;background:#eceeef;margin:0}
.wb-doc main{max-width:760px;margin:0 auto;padding:16px}
.wb-doc .cover{background:#fff;border-radius:12px;padding:28px 22px;margin-bottom:16px;text-align:center}
.wb-doc .cover h1{font-size:30px;font-weight:700;letter-spacing:-.01em;margin:0 0 6px}
.wb-doc .toc{columns:2;font-size:14px;text-align:left;margin-top:16px}.wb-doc .toc a{color:inherit;text-decoration:none}.wb-doc .toc div{padding:3px 0;break-inside:avoid}
.wb-doc .day{background:#fff;border-radius:12px;padding:22px;margin-bottom:16px;page-break-before:always;break-before:page}
.wb-doc .top{float:right;font-size:12px;color:#8a949e;text-decoration:none}
${GUIDE_CSS}
@media print{body{background:#fff}.wb-doc .day,.wb-doc .cover{border-radius:0;padding:0 0 10px}.wb-doc .g-frame{display:none}.wb-doc a{color:#2f6fd6}@page{margin:14mm}}`;
    const body = days.map((d, i) => `<section class="day" id="d${i + 1}"><a class="top" href="#indice">↑ Índice</a>${dayHTML(d, i, days.length, { related: related(d, scope, table) })}</section>`).join('');
    const toc = days.map((d, i) => `<div><a href="#d${i + 1}"><b>Dia ${i + 1}</b> · ${esc(d.date ? d.date.getDate() + ' ' + MES[d.date.getMonth()].slice(0, 3) : d.label)}${plain(d.plan || d.place) ? ' — ' + esc(plain(d.plan || d.place).split('\n')[0].slice(0, 40)) : ''}</a></div>`).join('');
    const inner = `<main><div class="cover" id="indice"><h1>${esc(board.title)}</h1><div>Guia por dia · ${days.length} dias</div><nav class="toc">${toc}</nav></div>
${body}<p style="text-align:center;color:#888;font-size:12px">Feito com Wanderboard · ${new Date().toLocaleDateString('pt-PT')}</p></main>`;
    return { css, inner, name: `guia-${norm(board.title).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'viagem'}` };
  }
  // ficheiro HTML: abre em qualquer telemóvel sem internet (os mapas abrem quando houver rede)
  function download() {
    const { css, inner, name } = buildDoc();
    const html = `<!DOCTYPE html><html lang="pt-PT"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(G.board.title)} · Guia</title><style>${css}</style></head><body class="wb-doc">${inner}</body></html>`;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
    a.download = name + '.html'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  // PDF interativo: índice com ligações para cada dia, links do Google Maps e das reservas clicáveis
  function pdf() {
    const { css, inner, name } = buildDoc();
    let root = document.getElementById('print-root');
    if (!root) { root = document.createElement('div'); root.id = 'print-root'; document.body.appendChild(root); }
    root.className = 'wb-doc';
    root.innerHTML = `<style>${css.replace(/(^|\})\s*body\{/g, '$1#print-root{')}</style>` + inner.replace(/<div class="g-frame">[\s\S]*?<\/div>/g, '');
    const t = document.title; document.title = name;
    document.body.classList.add('printing');
    const done = () => { document.body.classList.remove('printing'); document.title = t; removeEventListener('afterprint', done); };
    addEventListener('afterprint', done);
    setTimeout(() => { print(); setTimeout(done, 1500); }, 100);
  }

  const GUIDE_CSS = `.g-wx{display:inline-flex;align-items:baseline;gap:6px;margin:4px 0 2px;font-size:15px;background:#f3f6fa;border-radius:999px;padding:4px 12px}
.g-wx small{color:#8a949e;font-size:11.5px;margin-left:4px}
.g-fxline{color:#2e7d55;font-size:12.5px;margin-top:4px}.g-entry{flex-wrap:wrap}.g-entry .g-fxline{flex-basis:100%;padding-left:104px}@media (max-width:600px){.g-entry .g-fxline{padding-left:0}}
.g-sheet{position:absolute;inset:0;background:rgba(20,30,40,.35);display:flex;align-items:flex-end;justify-content:center;z-index:5}
.g-sheet-in{background:#fff;width:100%;max-width:620px;max-height:92%;overflow:auto;border-radius:16px 16px 0 0;padding:20px 18px calc(18px + env(safe-area-inset-bottom))}
@media (min-width:700px){.g-sheet{align-items:center}.g-sheet-in{border-radius:14px}}
.g-sheet h2{margin:0 0 6px;font-size:20px}.g-sheet .muted{color:#6b7580;font-size:13.5px;margin:0 0 12px}
.g-sheet textarea{width:100%;min-height:120px;border:1px solid #dfe3e6;border-radius:10px;padding:10px;font:inherit;font-size:14px;resize:vertical}
.g-prow{display:flex;gap:10px;margin:12px 0}.g-prow label{flex:1;font-size:12px;font-weight:700;color:#6b7580}
.g-prow select{display:block;width:100%;margin-top:4px;padding:9px;border:1px solid #dfe3e6;border-radius:8px;font:inherit;background:#fff}
.g-pcard{cursor:text;outline:none;line-height:1.5}.g-pcard b{display:inline}.g-warn{background:#fff4e5;color:#8a5a00;border-radius:8px;padding:8px 10px;font-size:13px;margin-bottom:8px}
.g-chk{display:flex;gap:8px;align-items:center;font-size:13.5px;margin-top:6px}
.g-sheet .row{display:flex;gap:8px;margin-top:14px}.g-sheet .spacer{flex:1}.g-sheet .row button{padding:10px 14px;border-radius:8px;font-weight:600}
.g-add .g-paste{border-style:solid;background:#1f2328;color:#fff;border-color:#1f2328}
[contenteditable="true"][data-ph]:empty:before{content:attr(data-ph);color:#a5adb5}
.g-body [contenteditable="true"]{outline:none;border-radius:6px;padding:4px 6px;margin:0 -6px;transition:background .15s}
.g-body [contenteditable="true"]:hover{background:#f5f6f7}.g-body [contenteditable="true"]:focus{background:#f1f5fd;box-shadow:inset 0 0 0 1px #c9d7f2}
.g-entry .g-rt[contenteditable="true"]{margin:0;padding:2px 4px}
.g-entry{position:relative}.g-del{position:absolute;top:6px;right:6px;width:26px;height:26px;border-radius:6px;color:#a5adb5;font-size:18px;line-height:1}.g-del:hover{background:#e9ebed;color:#333}
.g-add{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px}.g-add button{font-size:12.5px;font-weight:600;color:#5f6b76;padding:6px 10px;border-radius:999px;border:1px dashed #cfd5da}
.g-add button:hover{border-style:solid;color:#1f2328}
.g-day-head h2{font-size:24px;margin:2px 0 4px;font-weight:700;letter-spacing:-.01em}
.g-num{font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#d0473a}.g-num span{color:#999;font-weight:500}
.g-place{color:#5f6b76;font-weight:600;font-size:14px;text-transform:uppercase;letter-spacing:.03em}
.g-body section,.day section{margin-top:20px}
section h3{font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#8a949e;margin:0 0 8px;font-weight:700}
.g-rt p{margin:0 0 6px}.g-rt a{color:#2f6fd6}
.g-plan .g-rt{font-size:17px}
.g-entry{display:flex;gap:12px;padding:10px 12px;background:#f5f6f7;border-radius:8px;margin-bottom:8px}
.g-lab{flex:0 0 92px;font-size:11px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:#5f6b76;padding-top:3px}
.g-entry .g-rt{flex:1;min-width:0;overflow-wrap:anywhere}
.g-frame{height:260px;border-radius:10px;overflow:hidden;background:#e6e8ea}.g-frame iframe{width:100%;height:100%;border:0}
.g-maplink{display:inline-block;margin-top:8px;font-size:13px;color:#2f6fd6}
.g-card{border:1px solid #e3e6e8;border-radius:8px;padding:10px 12px;margin-bottom:8px;cursor:pointer}
.g-card b{display:block}.g-card p{margin:4px 0 0;color:#5f6b76;font-size:13.5px}.g-card a{font-size:12.5px;color:#2f6fd6}
@media (max-width:600px){.g-entry{flex-direction:column;gap:2px}.g-lab{flex:none}}`;
  const st = document.createElement('style'); st.textContent = GUIDE_CSS; document.head.appendChild(st);

  document.addEventListener('keydown', e => {
    if (!G) return;
    if (e.key === 'Escape') { if (e.target.isContentEditable) return e.target.blur(); close(); }
    if (e.target.isContentEditable || e.target.tagName === 'INPUT') return;
    if (e.key === 'ArrowRight') go(G.idx + 1);
    if (e.key === 'ArrowLeft') go(G.idx - 1);
  });
  // datas de uma viagem: as do quadro ou as do itinerário
  function tripRange(bid) {
    const b = C.state.boards[bid]; if (!b) return null;
    if (b.tripStart) return { start: new Date(b.tripStart + 'T12:00'), end: new Date((b.tripEnd || b.tripStart) + 'T12:00') };
    const t = findItinerary(bid, true); if (!t) return null;
    const ds = buildDays(t, b).map(d => d.date).filter(Boolean); if (!ds.length) return null;
    return { start: ds[0], end: ds[ds.length - 1] };
  }
  window.WanderGuide = { tripRange, fillWeather, pdf: () => G && pdf(), open, close, buildDays, findItinerary, mapQuery, plain, columns, boardsUnder };
})();
if (window.Caderno?.state) window.Caderno.render();
