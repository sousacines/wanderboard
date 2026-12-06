/* Organizador de vida (protótipo): tarefas pessoais e de trabalho num painel "Hoje"
   que junta tarefas, viagens próximas e listas de tarefas dos quadros dessas viagens.
   As tarefas vivem em state.tasks (uma entidade por tarefa), por isso sincronizam
   pelo Drive e funcionam offline como os quadros. */
'use strict';
(function () {
  const C = window.Caderno;
  const $ = s => document.querySelector(s);
  const esc = t => String(t ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const plain = h => String(h || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
  const AREAS = { pessoal: 'Pessoal', trabalho: 'Trabalho' };
  const DOW = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
  const MES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  let tab = 'hoje', linkTo = null;

  const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const addDays = (n, from = new Date()) => { const d = new Date(from); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + n); return d; };
  const today = () => iso(new Date());
  function fmtDue(s) {
    if (!s) return '';
    if (s === today()) return 'hoje';
    if (s === iso(addDays(1))) return 'amanhã';
    if (s < today()) return 'atrasada · ' + fmtDay(s);
    return fmtDay(s);
  }
  function fmtDay(s) { const d = new Date(s + 'T12:00'); return `${DOW[d.getDay()]} ${d.getDate()} ${MES[d.getMonth()]}`; }

  const tasks = () => (C.state.tasks ||= {});
  const list = f => Object.values(tasks()).filter(f).sort((a, b) => (a.due || '9') < (b.due || '9') ? -1 : (a.due || '9') > (b.due || '9') ? 1 : a.created - b.created);

  /* "Comprar adaptador amanhã #trabalho" → data e área a partir do texto */
  function parse(text) {
    let t = ' ' + text + ' ', due = null, area = null;
    const rules = [[/\s(hoje)\s/i, 0], [/\s(amanh[ãa])\s/i, 1], [/\s(depois de amanh[ãa])\s/i, 2], [/\s(pr[oó]xima semana)\s/i, 7]];
    for (const [re, n] of rules) if (re.test(t)) { due = iso(addDays(n)); t = t.replace(re, ' '); }
    const m = t.match(/\s(\d{1,2})\/(\d{1,2})\s/);
    if (m) { const y = new Date().getFullYear(); let d = new Date(y, +m[2] - 1, +m[1], 12); if (iso(d) < today()) d = new Date(y + 1, +m[2] - 1, +m[1], 12); due = iso(d); t = t.replace(m[0], ' '); }
    const a = t.match(/\s#(\p{L}+)/u);
    if (a) { area = a[1].toLowerCase(); t = t.replace(a[0], ' '); }
    return { title: t.trim(), due, area };
  }
  function addTask(text, extra = {}) {
    const p = parse(text); if (!p.title) return;
    const id = C.uid();
    tasks()[id] = { id, title: p.title, area: p.area || extra.area || 'pessoal', due: p.due || extra.due || null,
      boardId: extra.boardId || null, done: false, created: Date.now() };
    C.touch(); draw();
  }

  /* viagens a decorrer ou a começar nos próximos 60 dias */
  function upcomingTrips(days = 60) {
    const W = window.WanderGuide; if (!W) return [];
    const t0 = addDays(0), lim = addDays(days);
    return Object.values(C.state.boards).map(b => ({ b, r: W.tripRange(b.id) }))
      .filter(x => x.r && x.r.end >= t0 && x.r.start <= lim).sort((x, y) => x.r.start - y.r.start);
  }
  function boardsUnder(id) {
    const out = [id], all = Object.values(C.state.boards);
    for (let i = 0; i < out.length; i++) all.forEach(b => { if (b.parentId === out[i] && !out.includes(b.id)) out.push(b.id); });
    return out;
  }
  /* tarefas por fazer nas listas ("Tarefas") dentro dos quadros dessas viagens */
  function tripChecklist(bid) {
    const set = new Set(boardsUnder(bid)), out = [];
    for (const it of Object.values(C.state.items)) if (it.type === 'todo' && set.has(it.boardId))
      for (const t of it.tasks || []) if (!t.done && plain(t.text)) out.push({ it, t });
    return out;
  }

  /* ---------- desenho ---------- */
  function row(t) {
    const b = t.boardId && C.state.boards[t.boardId];
    const late = t.due && t.due < today() && !t.done;
    return `<li class="lf-task${t.done ? ' done' : ''}" data-id="${t.id}">
      <input type="checkbox"${t.done ? ' checked' : ''}>
      <span class="lf-title" contenteditable="true" spellcheck="false">${esc(t.title)}</span>
      <span class="lf-meta">${t.due ? `<span class="lf-due${late ? ' late' : ''}">${fmtDue(t.due)}</span>` : ''}
        <span class="lf-area a-${esc(t.area)}">${esc(AREAS[t.area] || t.area)}</span>
        ${b ? `<a class="lf-board" data-open="${b.id}">${esc(b.title)}</a>` : ''}</span>
      <button class="lf-date ghost" title="Data">📅</button><button class="lf-del ghost" title="Apagar">✕</button></li>`;
  }
  const section = (title, items, empty = '') => items.length || empty
    ? `<section><h3>${title}</h3>${items.length ? `<ul>${items.join('')}</ul>` : `<p class="lf-empty">${empty}</p>`}</section>` : '';

  function viewHoje() {
    const td = today(), w = addDays(0);
    const trips = upcomingTrips();
    const tripHTML = trips.map(({ b, r }) => {
      const d = Math.round((r.start - w) / 864e5), now = d <= 0;
      const open = tripChecklist(b.id).length + list(t => !t.done && t.boardId && boardsUnder(b.id).includes(t.boardId)).length;
      return `<div class="lf-trip${now ? ' now' : ''}" data-open="${b.id}"><b>${esc(b.title)}</b>
        <small>${now ? `Em viagem · dia ${Math.round((w - r.start) / 864e5) + 1}` : d === 1 ? 'É amanhã!' : `Faltam ${d} dias`}${open ? ` · ${open} por fazer` : ''}</small></div>`;
    }).join('');
    const late = list(t => !t.done && t.due && t.due < td).map(row);
    const now = list(t => !t.done && t.due === td).map(row);
    const doneToday = list(t => t.done && t.doneAt && iso(new Date(t.doneAt)) === td).map(row);
    // listas das viagens que começam nas próximas 3 semanas
    const soon = trips.filter(x => (x.r.start - w) / 864e5 <= 21);
    const fromTrips = soon.flatMap(({ b }) => tripChecklist(b.id).slice(0, 8).map(({ it, t }) =>
      `<li class="lf-task lf-ext" data-item="${it.id}" data-sub="${t.id}"><input type="checkbox">
        <span class="lf-title">${esc(plain(t.text))}</span><span class="lf-meta"><a class="lf-board" data-open="${it.boardId}" data-focus="${it.id}">${esc(b.title)}${it.title ? ' · ' + esc(plain(it.title)) : ''}</a></span></li>`));
    return (tripHTML ? `<section><h3>Viagens</h3><div class="lf-trips">${tripHTML}</div></section>` : '')
      + section('Atrasadas', late)
      + section('Hoje', now, late.length ? '' : 'Nada marcado para hoje. Bom dia! ☀️')
      + section('Para preparar as viagens', fromTrips)
      + section('Feitas hoje', doneToday);
  }
  function viewCaixa() {
    return section('Sem data', list(t => !t.done && !t.due).map(row), 'A caixa está vazia. Escreve acima o que te vier à cabeça.');
  }
  function viewProximos() {
    const out = [], trips = upcomingTrips(30);
    for (let i = 0; i < 14; i++) {
      const d = iso(addDays(i));
      const ts = list(t => !t.done && t.due === d).map(row);
      const ev = trips.filter(x => iso(x.r.start) === d).map(x => `<div class="lf-trip" data-open="${x.b.id}"><b>✈️ ${esc(x.b.title)}</b><small>Começa a viagem</small></div>`).join('');
      if (ts.length || ev) out.push(`<section><h3>${i === 0 ? 'Hoje' : i === 1 ? 'Amanhã' : fmtDay(d)}</h3>${ev}${ts.length ? `<ul>${ts.join('')}</ul>` : ''}</section>`);
    }
    const later = list(t => !t.done && t.due && t.due > iso(addDays(13))).map(row);
    return out.join('') + section('Mais tarde', later) || '<p class="lf-empty">Nada nas próximas duas semanas.</p>';
  }
  function viewAreas() {
    const open = list(t => !t.done);
    const areas = [...new Set(['pessoal', 'trabalho', ...open.map(t => t.area)])];
    const byArea = areas.map(a => section(AREAS[a] || a, open.filter(t => t.area === a && !t.boardId).map(row), 'Sem tarefas.'));
    const boards = [...new Set(open.filter(t => t.boardId).map(t => t.boardId))].filter(id => C.state.boards[id]);
    const byBoard = boards.map(id => section('📋 ' + esc(C.state.boards[id].title), open.filter(t => t.boardId === id).map(row)));
    return byArea.join('') + byBoard.join('');
  }

  function draw() {
    const box = $('#life'); if (!box || box.hidden) return;
    const cur = C.current && C.state.boards[C.current];
    if (linkTo && !C.state.boards[linkTo]) linkTo = null;
    box.querySelector('.lf-tabs').innerHTML = [['hoje', 'Hoje'], ['caixa', 'Caixa'], ['proximos', 'Próximos'], ['areas', 'Áreas']]
      .map(([k, l]) => `<button data-tab="${k}" class="${tab === k ? 'on' : ''}">${l}${k === 'caixa' ? ` <span>${list(t => !t.done && !t.due).length || ''}</span>` : ''}</button>`).join('');
    const link = box.querySelector('.lf-link');
    link.hidden = !cur || cur.kind === 'home' || cur.kind === 'inbox';
    if (!link.hidden) link.innerHTML = `<label><input type="checkbox"${linkTo === cur.id ? ' checked' : ''}> ligar a «${esc(cur.title)}»</label>`;
    box.querySelector('.lf-body').innerHTML = { hoje: viewHoje, caixa: viewCaixa, proximos: viewProximos, areas: viewAreas }[tab]();
  }

  function open() {
    let box = $('#life');
    if (!box) {
      box = document.createElement('div'); box.id = 'life';
      box.innerHTML = `<div class="lf-panel"><header><h2>O meu dia</h2><button class="lf-close ghost" title="Fechar">✕</button></header>
        <form class="lf-add"><input placeholder="Nova tarefa… (ex.: Renovar passaporte amanhã #pessoal)" enterkeyhint="done">
        <select><option value="pessoal">Pessoal</option><option value="trabalho">Trabalho</option></select><button class="primary">+</button></form>
        <div class="lf-link"></div><nav class="lf-tabs"></nav><div class="lf-body"></div></div>`;
      document.body.appendChild(box);
      wire(box);
    }
    const cur = C.current && C.state.boards[C.current];
    linkTo = cur && cur.kind !== 'home' && cur.kind !== 'inbox' ? cur.id : null;
    box.hidden = false; document.body.classList.add('life-open'); draw();
    if (matchMedia('(pointer:fine)').matches) box.querySelector('.lf-add input').focus();
  }
  function close() { $('#life').hidden = true; document.body.classList.remove('life-open'); }

  function wire(box) {
    box.addEventListener('click', e => { if (e.target === box) close(); });
    box.querySelector('.lf-close').onclick = close;
    box.querySelector('.lf-add').onsubmit = e => {
      e.preventDefault(); const inp = box.querySelector('.lf-add input');
      addTask(inp.value, { area: box.querySelector('.lf-add select').value, boardId: linkTo,
        due: tab === 'hoje' ? today() : null });
      inp.value = '';
    };
    box.querySelector('.lf-link').onchange = e => { const cur = C.state.boards[C.current]; linkTo = e.target.checked && cur ? cur.id : null; };
    box.querySelector('.lf-tabs').onclick = e => { const b = e.target.closest('[data-tab]'); if (b) { tab = b.dataset.tab; draw(); } };
    const body = box.querySelector('.lf-body');
    body.addEventListener('click', e => {
      const op = e.target.closest('[data-open]');
      if (op) { e.preventDefault(); close(); C.openBoard(op.dataset.open); if (op.dataset.focus) setTimeout(() => C.focusItem(op.dataset.focus), 50); return; }
      const li = e.target.closest('.lf-task'); if (!li) return;
      const t = tasks()[li.dataset.id];
      if (e.target.closest('.lf-del') && t) { delete tasks()[t.id]; C.touch(); draw(); }
      if (e.target.closest('.lf-date') && t) {
        const inp = document.createElement('input'); inp.type = 'date'; inp.value = t.due || '';
        inp.className = 'lf-datepick'; e.target.closest('.lf-date').replaceWith(inp);
        inp.onchange = () => { t.due = inp.value || null; C.touch(); draw(); };
        inp.onblur = () => draw(); inp.focus(); inp.showPicker?.();
      }
    });
    body.addEventListener('change', e => {
      if (e.target.type !== 'checkbox') return;
      const li = e.target.closest('.lf-task');
      if (li.dataset.item) {                    // tarefa de uma lista num quadro
        const it = C.state.items[li.dataset.item], st = it?.tasks?.find(x => x.id === li.dataset.sub);
        if (st) { st.done = e.target.checked; C.touch(); setTimeout(draw, 400); }
        return;
      }
      const t = tasks()[li.dataset.id]; if (!t) return;
      t.done = e.target.checked; t.doneAt = t.done ? Date.now() : undefined;
      C.touch(); li.classList.toggle('done', t.done);
    });
    body.addEventListener('focusout', e => {
      const el = e.target.closest('.lf-title[contenteditable]'); if (!el) return;
      const t = tasks()[el.closest('.lf-task').dataset.id];
      const v = el.textContent.trim();
      if (t && v && v !== t.title) { t.title = v; C.touch(); }
    });
    body.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('.lf-title')) { e.preventDefault(); e.target.blur(); } });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && !box.hidden) close(); });
    document.addEventListener('state-saved', () => { if (!box.hidden && !box.contains(document.activeElement)) draw(); });
  }

  /* botão "Hoje" na barra de cima e atalho Ctrl+J */
  const btn = document.createElement('button');
  btn.id = 'btn-life'; btn.className = 'ghost'; btn.title = 'O meu dia: tarefas e viagens (Ctrl+J)'; btn.textContent = '☀︎ Hoje';
  $('#status')?.after(btn); btn.onclick = open;
  document.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'j') { e.preventDefault(); open(); } });

  const css = document.createElement('style');
  css.textContent = `
#btn-life{font-weight:600;color:var(--ink);margin-right:4px}
#life{position:fixed;inset:0;background:rgba(20,30,40,.25);z-index:90;display:flex;justify-content:flex-end}
#life[hidden]{display:none}
#life .lf-panel{width:min(460px,100%);height:100%;background:var(--bg);box-shadow:var(--shadow-lg);display:flex;flex-direction:column;overflow:hidden}
#life header{display:flex;align-items:center;justify-content:space-between;padding:14px 16px 4px}
#life h2{font-family:var(--serif);font-size:22px;margin:0}
#life .lf-add{display:flex;gap:6px;padding:8px 16px}
#life .lf-add input{flex:1;min-width:0;padding:9px 11px;border:1px solid var(--line);border-radius:8px;font:inherit;background:var(--paper)}
#life .lf-add select{border:1px solid var(--line);border-radius:8px;background:var(--paper);font:inherit;padding:0 6px}
#life .lf-link{padding:0 18px 6px;font-size:13px;color:var(--muted)}
#life .lf-tabs{display:flex;gap:4px;padding:4px 16px 8px;border-bottom:1px solid var(--line)}
#life .lf-tabs button{padding:6px 12px;border-radius:16px;color:var(--muted);font-weight:600}
#life .lf-tabs button.on{background:var(--ink);color:#fff}
#life .lf-tabs span{font-weight:400;opacity:.7}
#life .lf-body{overflow-y:auto;padding:4px 16px 40px;flex:1}
#life section h3{font-size:12px;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);margin:16px 2px 6px}
#life ul{list-style:none;margin:0;padding:0;background:var(--paper);border-radius:8px;box-shadow:var(--shadow)}
#life .lf-task{display:flex;align-items:flex-start;gap:8px;padding:9px 10px;border-bottom:1px solid var(--line);flex-wrap:wrap}
#life .lf-task:last-child{border-bottom:0}
#life .lf-task input[type=checkbox]{margin-top:3px;width:16px;height:16px;flex:none}
#life .lf-title{flex:1;min-width:150px;outline:none}
#life .lf-task.done .lf-title{text-decoration:line-through;color:var(--faint)}
#life .lf-meta{order:5;display:flex;gap:6px;flex-wrap:wrap;font-size:12px;width:100%;padding-left:24px;color:var(--muted)}
#life .lf-meta:empty{display:none}
#life .lf-due.late{color:var(--danger);font-weight:600}
#life .lf-area{padding:0 7px;border-radius:9px;background:#eef1f3}
#life .a-trabalho{background:#e7effa;color:#2c5ea8}
#life .lf-board{color:var(--accent);cursor:pointer;text-decoration:none}
#life .lf-date,#life .lf-del{padding:0 4px;font-size:13px;opacity:0;margin-left:auto}
#life .lf-del{margin-left:0}
#life .lf-task:hover .lf-date,#life .lf-task:hover .lf-del{opacity:.7}
@media (pointer:coarse){#life .lf-date,#life .lf-del{opacity:.5}}
#life .lf-ext .lf-title{color:var(--ink)}
#life .lf-trips{display:flex;flex-direction:column;gap:6px}
#life .lf-trip{background:var(--paper);border-radius:8px;padding:9px 12px;box-shadow:var(--shadow);cursor:pointer;display:flex;flex-direction:column;margin-bottom:6px}
#life .lf-trip.now{border-left:4px solid var(--accent)}
#life .lf-trip small{color:var(--muted)}
#life .lf-empty{color:var(--muted);font-size:14px;padding:4px 2px}
@media (max-width:600px){#btn-life{padding:6px 4px}}`;
  document.head.appendChild(css);

  window.WanderLife = { open, close, addTask, parse };
})();
