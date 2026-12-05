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
  function buildDays(table, board) {
    const head = table.rows[0], roles = head.map(role);
    const col = r => roles.indexOf(r);
    const cDate = col('date'), cPlace = col('place'), cPlan = col('plan');
    const days = [];
    table.rows.slice(1).forEach(r => {
      const has = r.some(c => plain(c));
      if (!has) return;
      const dateTxt = plain(r[cDate]);
      if (dateTxt || !days.length) {
        days.push({ label: dateTxt || 'Dia 1', date: parseDate(dateTxt), place: cPlace > -1 ? r[cPlace] : '', plan: cPlan > -1 ? r[cPlan] : '', entries: [],
          extras: roles.map((ro, i) => ro === 'extra' && plain(r[i]) ? { label: plain(head[i]) || 'Notas', html: r[i] } : null).filter(Boolean) });
      } else {
        const d = days[days.length - 1];
        const label = plain(r[cPlace > -1 ? cPlace : 0]) || 'Nota';
        const body = r.map((c, i) => (i !== cDate && i !== (cPlace > -1 ? cPlace : 0) && plain(c)) ? c : '').filter(Boolean).join('<br>');
        d.entries.push({ label, html: body });
      }
    });
    // sem datas na tabela mas com datas da viagem: contar a partir da partida
    if (board.tripStart) {
      const s = new Date(board.tripStart + 'T12:00');
      days.forEach((d, i) => { if (!d.date && /^dia\s*\d+/i.test(d.label)) { const n = +d.label.match(/\d+/)[0] - 1; d.date = new Date(+s + n * 864e5); } else if (!d.date && !plain(d.label)) d.date = new Date(+s + i * 864e5); });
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
      if (!scope.has(it.boardId) || it.id === table.id || it.type === 'column' || it.type === 'image') continue;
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
  const cleanHTML = h => String(h || '').replace(/<(script|style|iframe)[\s\S]*?<\/\1>/gi, '').replace(/\son\w+="[^"]*"/gi, '');

  /* ---------- vista dentro da app ---------- */
  let G = null;   // { board, days, idx, scope, table }
  function open() {
    const bid = C.current; if (!bid) return;
    const board = C.state.boards[bid], table = findItinerary(bid);
    const g = $('#guide');
    if (!table) {
      g.innerHTML = `<header class="g-top"><button class="g-back" style="width:auto;font-size:15px;padding:0 10px">← Voltar ao quadro</button></header>
        <div class="g-empty"><h2>Ainda não há itinerário neste quadro</h2>
        <p>O guia é feito a partir de uma tabela cuja primeira coluna se chama <b>DIA</b> ou <b>DATA</b> (e, se quiseres, <b>LOCAL</b> e <b>PLANO</b> ou <b>DESCRIÇÃO</b>). Linhas sem data ficam no dia de cima, como hotéis e transportes.</p>
        <button class="primary g-mk">Criar tabela de itinerário</button></div>`;
      g.hidden = false; document.body.classList.add('guide-open');
      g.querySelector('.g-back').onclick = close;
      g.querySelector('.g-mk').onclick = () => {
        close();
        const p = C.centerSpot(); C.addItem('table', p.x, p.y, { w: 620, rows: [['DIA', 'LOCAL', 'PLANO', 'NOTAS'], ['Dia 1', '', '', ''], ['Dia 2', '', '', ''], ['Dia 3', '', '', '']] });
        C.render();
      };
      return;
    }
    const days = buildDays(table, board);
    const today = new Date(); let idx = days.findIndex(d => sameDay(d.date, today));
    if (idx < 0) idx = 0;
    G = { board, days, idx, table, scope: new Set(boardsUnder(bid)) };
    g.hidden = false; document.body.classList.add('guide-open');
    draw();
  }
  function close() { $('#guide').hidden = true; document.body.classList.remove('guide-open'); G = null; }

  function dayHTML(day, i, n, opts = {}) {
    const m = mapQuery(day);
    const rel = opts.related || [];
    return `
      <div class="g-day-head">
        <div class="g-num">Dia ${i + 1} <span>de ${n}</span></div>
        <h2>${esc(fmtDate(day.date) || day.label)}</h2>
        ${plain(day.place) ? `<div class="g-place">${esc(plain(day.place))}</div>` : ''}
      </div>
      ${plain(day.plan) ? `<section class="g-plan"><h3>Roteiro</h3><div class="g-rt">${cleanHTML(day.plan)}</div></section>` : ''}
      ${day.entries.length || day.extras.length ? `<section class="g-entries">${[...day.extras, ...day.entries].map(e => `
        <div class="g-entry"><div class="g-lab">${esc(e.label)}</div><div class="g-rt">${cleanHTML(e.html)}</div></div>`).join('')}</section>` : ''}
      ${m ? `<section class="g-map"><h3>${m.route ? 'Percurso' : 'Mapa'}</h3>
        ${opts.noFrame ? '' : `<div class="g-frame"><iframe loading="lazy" referrerpolicy="no-referrer-when-downgrade" src="${esc(embedUrl(m))}"></iframe></div>`}
        <a class="g-maplink" href="${esc(openUrl(m))}" target="_blank" rel="noopener">Abrir no Google Maps ${m.route ? `(${esc(m.from)} → ${esc(m.to)})` : ''}</a></section>` : ''}
      ${rel.length ? `<section class="g-rel"><h3>Do teu quadro</h3>${rel.map(it => { const s = snippet(it); return `
        <div class="g-card" data-id="${it.id}"><b>${esc(s.head)}</b>${s.body ? `<p>${esc(s.body).replace(/\n/g, '<br>')}</p>` : ''}${it.url ? `<a href="${esc(it.url)}" target="_blank" rel="noopener">${esc(it.url.replace(/^https?:\/\/(www\.)?/, '').slice(0, 50))}</a>` : ''}</div>`; }).join('')}</section>` : ''}`;
  }

  function draw() {
    const { board, days, idx } = G, day = days[idx];
    const g = $('#guide');
    g.innerHTML = `
      <header class="g-top">
        <button class="g-back" title="Voltar ao quadro">←</button>
        <div class="g-title"><b>${esc(board.title)}</b><small>Guia de viagem · ${days.length} dias</small></div>
        <button class="g-dl" title="Descarregar o guia completo (HTML) para ver offline ou imprimir">Descarregar</button>
      </header>
      <nav class="g-strip">${days.map((d, i) => `<button class="${i === idx ? 'on' : ''}${sameDay(d.date, new Date()) ? ' today' : ''}" data-i="${i}"><b>${i + 1}</b><small>${d.date ? d.date.getDate() + ' ' + MES[d.date.getMonth()].slice(0, 3) : esc(d.label).slice(0, 6)}</small></button>`).join('')}</nav>
      <article class="g-body">${dayHTML(day, idx, days.length, { related: navigator.onLine !== undefined ? related(day, G.scope, G.table) : [] })}</article>
      <footer class="g-nav"><button class="g-prev" ${idx ? '' : 'disabled'}>← Dia anterior</button><button class="g-next" ${idx < days.length - 1 ? '' : 'disabled'}>Dia seguinte →</button></footer>`;
    g.querySelector('.g-back').onclick = close;
    g.querySelector('.g-prev').onclick = () => go(idx - 1);
    g.querySelector('.g-next').onclick = () => go(idx + 1);
    g.querySelector('.g-dl').onclick = download;
    g.querySelectorAll('.g-strip button').forEach(b => b.onclick = () => go(+b.dataset.i));
    g.querySelector('.g-strip .on')?.scrollIntoView({ inline: 'center', block: 'nearest' });
    g.querySelectorAll('.g-card').forEach(c => c.onclick = e => {
      if (e.target.closest('a')) return;
      const it = C.state.items[c.dataset.id]; if (!it) return;
      close();
      if (it.type === 'board') return C.openBoard(it.ref);
      C.openBoard(it.boardId); C.focusItem?.(it.id);
    });
    g.querySelector('.g-body').scrollTop = 0;
    // deslizar para mudar de dia
    let sx = null;
    const body = g.querySelector('.g-body');
    body.addEventListener('touchstart', e => { sx = e.touches[0].clientX; }, { passive: true });
    body.addEventListener('touchend', e => {
      if (sx == null) return; const dx = e.changedTouches[0].clientX - sx; sx = null;
      if (Math.abs(dx) > 70 && !e.target.closest('.g-frame')) go(idx + (dx < 0 ? 1 : -1));
    });
  }
  function go(i) { if (!G || i < 0 || i >= G.days.length) return; G.idx = i; draw(); }

  /* ---------- ficheiro HTML independente ---------- */
  function download() {
    const { board, days, scope, table } = G;
    const css = `body{font:15px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;color:#1f2328;background:#eceeef;margin:0}
main{max-width:760px;margin:0 auto;padding:16px}
.cover{background:#fff;border-radius:12px;padding:28px 22px;margin-bottom:16px;text-align:center}
.cover h1{font-family:Iowan Old Style,Palatino,Georgia,serif;font-size:32px;margin:0 0 6px}
.toc{columns:2;font-size:14px;text-align:left;margin-top:16px}.toc a{color:inherit}
.day{background:#fff;border-radius:12px;padding:22px;margin-bottom:16px;page-break-after:always;break-after:page}
${GUIDE_CSS}
@media print{body{background:#fff}.day,.cover{border-radius:0;padding:0}.g-frame{display:none}}`;
    const body = days.map((d, i) => `<section class="day" id="d${i + 1}">${dayHTML(d, i, days.length, { related: related(d, scope, table) })}</section>`).join('');
    const toc = days.map((d, i) => `<div><a href="#d${i + 1}">Dia ${i + 1} · ${esc(d.date ? d.date.getDate() + ' ' + MES[d.date.getMonth()].slice(0, 3) : d.label)} — ${esc(plain(d.plan || d.place).split('\n')[0].slice(0, 40))}</a></div>`).join('');
    const html = `<!DOCTYPE html><html lang="pt-PT"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(board.title)} · Guia de viagem</title><style>${css}</style></head><body><main>
<div class="cover"><h1>${esc(board.title)}</h1><div>Guia de viagem · ${days.length} dias</div><nav class="toc">${toc}</nav></div>
${body}<p style="text-align:center;color:#888;font-size:12px">Feito com Wanderboard · ${new Date().toLocaleDateString('pt-PT')}</p></main></body></html>`;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
    a.download = `guia-${norm(board.title).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'viagem'}.html`;
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  const GUIDE_CSS = `.g-day-head h2{font-family:Iowan Old Style,Palatino,Georgia,serif;font-size:26px;margin:2px 0 4px;font-weight:600}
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
    if (e.key === 'Escape') close();
    if (e.key === 'ArrowRight') go(G.idx + 1);
    if (e.key === 'ArrowLeft') go(G.idx - 1);
  });
  window.WanderGuide = { open, close, buildDays, findItinerary };
})();
if (window.Caderno?.current) window.Caderno.render();
