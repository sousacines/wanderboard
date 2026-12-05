/* Caderno de Viagem — quadros visuais offline-first.
   Dados: um único documento guardado no IndexedDB (e, mais tarde, sincronizado com o Google Drive). */
'use strict';

/* ---------- armazenamento ---------- */
const DB_NAME = 'caderno-viagem', STORE = 'kv';
function idb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, 2);
    r.onupgradeneeded = () => {
      if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE);
      if (!r.result.objectStoreNames.contains('img')) r.result.createObjectStore('img');
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function dbGet(key, store = STORE) {
  const db = await idb();
  return new Promise((res, rej) => {
    const t = db.transaction(store).objectStore(store).get(key);
    t.onsuccess = () => res(t.result); t.onerror = () => rej(t.error);
  });
}
async function dbKeys(store) {
  const db = await idb();
  return new Promise((res, rej) => {
    const t = db.transaction(store).objectStore(store).getAllKeys();
    t.onsuccess = () => res(t.result); t.onerror = () => rej(t.error);
  });
}
/* imagens guardadas à parte (não pesam no documento principal nem na sincronização) */
const imgCache = new Map();
async function putImage(dataUrl) {
  const id = 'i' + uid(); imgCache.set(id, dataUrl); await dbSet(id, dataUrl, 'img'); return id;
}
async function getImage(id) {
  if (!imgCache.has(id)) { const v = await dbGet(id, 'img'); if (v) imgCache.set(id, v); }
  return imgCache.get(id);
}
async function dbSet(key, val, store = STORE) {
  const db = await idb();
  return new Promise((res, rej) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).put(val, key);
    tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error);
  });
}

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const COLORS = ['#fffdf8', '#fde8c8', '#fbd3c4', '#dcecc8', '#cfe6ea', '#e2daf2', '#f1e5a6'];
const BOARD_COLORS = ['#1f3a3d', '#d9643a', '#3d7a5e', '#5a6fb0', '#a0527a', '#c29a2e'];

let state = null;          // { version, updatedAt, boards:{}, items:{}, arrows:{} }
let current = null;        // id do quadro aberto
let view = { x: 120, y: 40, z: 1 };
let selected = null;       // { kind:'item'|'arrow', id }
let tool = null;           // 'arrow'
let arrowFrom = null;

function emptyState() {
  const id = uid();
  return {
    version: 1, updatedAt: Date.now(),
    boards: { [id]: { id, title: 'A minha primeira viagem', parentId: null, color: BOARD_COLORS[0], created: Date.now() } },
    items: {}, arrows: {}
  };
}

let saveTimer = null;
function touch() {
  state.updatedAt = Date.now();
  setStatus('A guardar…');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    stamp();
    await dbSet('state', state);
    setStatus('Guardado');
    document.dispatchEvent(new CustomEvent('state-saved'));
  }, 400);
}
/* marca cada entidade alterada com u (hora) e regista apagados — usado na fusão entre aparelhos */
let snap = null;
const COLLS = ['boards', 'items', 'arrows'];
function snapshot() {
  const m = new Map();
  for (const c of COLLS) for (const e of Object.values(state[c])) { const { u, ...rest } = e; m.set(c + ':' + e.id, JSON.stringify(rest)); }
  return m;
}
function stamp() {
  const now = Date.now(), cur = snapshot();
  state.deleted ||= {};
  if (snap) {
    for (const [k, v] of cur) if (snap.get(k) !== v) { const [c, id] = k.split(':'); state[c][id].u = now; }
    for (const k of snap.keys()) if (!cur.has(k)) state.deleted[k.split(':')[1]] = now;
  } else for (const c of COLLS) for (const e of Object.values(state[c])) e.u ||= now;
  snap = cur;
}
function resetSnapshot() { snap = snapshot(); }
const $ = s => document.querySelector(s);
function setStatus(t) { $('#status').textContent = t; }

/* ---------- modelo ---------- */
function itemsOf(boardId) { return Object.values(state.items).filter(i => i.boardId === boardId); }
function childBoards(boardId) { return Object.values(state.boards).filter(b => b.parentId === boardId); }
function topBoards() { return Object.values(state.boards).filter(b => !b.parentId); }

function addItem(type, x, y, extra = {}) {
  const it = { id: uid(), boardId: current, type, x: Math.round(x), y: Math.round(y), w: 240, color: COLORS[0], ...extra };
  if (type === 'note') it.html = '';
  if (type === 'todo') { it.title = ''; it.tasks = [{ id: uid(), text: '', done: false }]; }
  if (type === 'link') { it.url = extra.url || ''; it.title = extra.title || ''; it.note = ''; }
  if (type === 'image') { it.w = 280; it.caption = ''; }
  if (type === 'column') { it.title = ''; it.children = []; it.w = 270; it.color = 'transparent'; }
  if (type === 'board') {
    const b = { id: uid(), title: extra.title || 'Novo quadro', parentId: current, color: BOARD_COLORS[Object.keys(state.boards).length % BOARD_COLORS.length], created: Date.now() };
    state.boards[b.id] = b; it.ref = b.id; it.w = 220;
  }
  state.items[it.id] = it;
  touch();
  return it;
}

function deleteItem(id) {
  const it = state.items[id]; if (!it) return;
  if (it.type === 'column') it.children.forEach(c => { const ch = state.items[c]; if (ch) { ch.columnId = null; ch.x = it.x + 290; ch.y = it.y; } });
  if (it.columnId && state.items[it.columnId]) {
    const col = state.items[it.columnId]; col.children = col.children.filter(c => c !== id);
  }
  if (it.type === 'board' && it.ref) {
    if (!confirm('Apagar este sub-quadro e tudo o que está dentro?')) return;
    deleteBoardDeep(it.ref);
  }
  delete state.items[id];
  for (const a of Object.values(state.arrows)) if (a.from === id || a.to === id) delete state.arrows[a.id];
  touch();
}
function deleteBoardDeep(bid) {
  childBoards(bid).forEach(b => deleteBoardDeep(b.id));
  itemsOf(bid).forEach(i => delete state.items[i.id]);
  for (const a of Object.values(state.arrows)) if (a.boardId === bid) delete state.arrows[a.id];
  delete state.boards[bid];
}

/* ---------- vista / navegação ---------- */
function openBoard(id) {
  current = id; selected = null; setTool(null);
  const saved = state.boards[id].view; view = saved ? { ...saved } : { x: 120, y: 40, z: 1 };
  $('#home').hidden = true;
  location.hash = id;
  render();
}
function showHome() {
  current = null; $('#home').hidden = false; location.hash = '';
  renderHome(); renderCrumbs();
}
function applyView() {
  $('#world').style.transform = `translate(${view.x}px,${view.y}px) scale(${view.z})`;
  $('#btn-zoom-reset').textContent = Math.round(view.z * 100) + '%';
  $('#viewport').style.backgroundPosition = `${view.x}px ${view.y}px`;
  $('#viewport').style.backgroundSize = `${22 * view.z}px ${22 * view.z}px`;
  if (current && state.boards[current]) state.boards[current].view = { ...view };
}
function toWorld(cx, cy) {
  const r = $('#viewport').getBoundingClientRect();
  return { x: (cx - r.left - view.x) / view.z, y: (cy - r.top - view.y) / view.z };
}
function zoomAt(f, cx, cy) {
  const r = $('#viewport').getBoundingClientRect();
  cx = cx ?? r.left + r.width / 2; cy = cy ?? r.top + r.height / 2;
  const p = toWorld(cx, cy);
  view.z = Math.min(2.5, Math.max(0.2, view.z * f));
  view.x = cx - r.left - p.x * view.z; view.y = cy - r.top - p.y * view.z;
  applyView(); drawArrows();
}

/* ---------- render ---------- */
function render() {
  renderCrumbs(); applyView();
  const host = $('#items'); host.innerHTML = '';
  const its = itemsOf(current);
  its.filter(i => !i.columnId).sort((a, b) => (a.type === 'column' ? -1 : 0) - (b.type === 'column' ? -1 : 0))
     .forEach(it => host.appendChild(renderItem(it)));
  drawArrows();
}

function renderCrumbs() {
  const c = $('#crumbs'); c.innerHTML = '';
  if (!current) { c.textContent = 'Caderno de Viagem'; return; }
  const chain = []; let b = state.boards[current];
  while (b) { chain.unshift(b); b = b.parentId && state.boards[b.parentId]; }
  chain.forEach((bd, i) => {
    if (i) { const s = document.createElement('span'); s.className = 'sep'; s.textContent = '›'; c.appendChild(s); }
    const a = document.createElement('a'); a.textContent = bd.title || 'Sem título';
    a.onclick = () => openBoard(bd.id); c.appendChild(a);
  });
}

function renderHome() {
  const list = $('#board-list'); list.innerHTML = '';
  topBoards().sort((a, b) => b.created - a.created).forEach(b => {
    const d = document.createElement('div'); d.className = 'board-card';
    d.style.borderTop = `6px solid ${b.color}`;
    const n = itemsOf(b.id).length;
    d.innerHTML = `<b></b><small>${n} ${n === 1 ? 'cartão' : 'cartões'}</small>`;
    d.querySelector('b').textContent = b.title;
    d.onclick = () => openBoard(b.id);
    list.appendChild(d);
  });
}

function editable(tag, value, ph, onInput, cls = '') {
  const el = document.createElement(tag);
  el.contentEditable = 'true'; el.dataset.ph = ph; if (cls) el.className = cls;
  el.innerHTML = value || '';
  el.addEventListener('input', () => { onInput(el); touch(); });
  el.addEventListener('pointerdown', e => e.stopPropagation());
  el.addEventListener('paste', e => {          // colar só texto
    e.preventDefault();
    document.execCommand('insertText', false, e.clipboardData.getData('text/plain'));
  });
  return el;
}
const esc = s => (s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function renderItem(it) {
  const el = document.createElement('div');
  el.className = `item ${it.type}` + (selected?.id === it.id ? ' sel' : '');
  el.dataset.id = it.id;
  el.style.left = it.x + 'px'; el.style.top = it.y + 'px'; el.style.width = it.w + 'px';
  if (it.type !== 'column') el.style.background = it.color;

  if (it.type !== 'board') { const g = document.createElement('div'); g.className = 'grip'; el.appendChild(g); }
  const body = document.createElement('div'); body.className = 'body'; el.appendChild(body);

  if (it.type === 'note') {
    body.appendChild(editable('div', it.html, 'Escreve aqui…', e => it.html = e.innerHTML));
  }
  if (it.type === 'todo') {
    const tt = editable('div', esc(it.title), 'Lista de tarefas', e => it.title = e.textContent, 'title');
    tt.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); body.querySelector('li [contenteditable]')?.focus(); } });
    body.appendChild(tt);
    const ul = document.createElement('ul');
    it.tasks.forEach((t, idx) => {
      const li = document.createElement('li'); if (t.done) li.className = 'done';
      const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = t.done;
      cb.onchange = () => { t.done = cb.checked; li.classList.toggle('done', t.done); touch(); };
      cb.addEventListener('pointerdown', e => e.stopPropagation());
      const tx = editable('div', esc(t.text), 'Tarefa', e => t.text = e.textContent);
      tx.style.flex = '1';
      tx.addEventListener('keydown', e => {
        if (e.key === 'Enter') { e.preventDefault(); it.tasks.splice(idx + 1, 0, { id: uid(), text: '', done: false }); touch(); rerender(it, idx + 1); }
        if (e.key === 'Backspace' && !tx.textContent && it.tasks.length > 1) { e.preventDefault(); it.tasks.splice(idx, 1); touch(); rerender(it, Math.max(0, idx - 1)); }
      });
      li.append(cb, tx); ul.appendChild(li);
    });
    body.appendChild(ul);
    const add = document.createElement('button'); add.className = 'add-task'; add.textContent = '+ tarefa';
    add.onclick = () => { it.tasks.push({ id: uid(), text: '', done: false }); touch(); rerender(it, it.tasks.length - 1); };
    body.appendChild(add);
  }
  if (it.type === 'link') {
    body.appendChild(editable('div', esc(it.title), 'Título', e => it.title = e.textContent, 'title'));
    const a = document.createElement('a'); a.href = it.url; a.target = '_blank'; a.rel = 'noopener';
    try { a.textContent = new URL(it.url).hostname.replace(/^www\./, ''); } catch { a.textContent = it.url; }
    a.addEventListener('pointerdown', e => e.stopPropagation());
    body.appendChild(a);
    body.appendChild(editable('div', esc(it.note), 'Nota', e => it.note = e.textContent));
  }
  if (it.type === 'image') {
    const img = document.createElement('img'); img.alt = it.caption || '';
    if (it.src) img.src = it.src;
    else if (it.img) getImage(it.img).then(src => { if (src) { img.src = src; img.onload = drawArrows; } else img.alt = 'Imagem ainda a sincronizar…'; });
    body.appendChild(img);
    body.appendChild(editable('div', esc(it.caption), 'Legenda', e => it.caption = e.textContent, 'cap'));
  }
  if (it.type === 'column') {
    body.style.padding = '4px 12px 8px';
    body.appendChild(editable('div', esc(it.title), 'Título da coluna', e => it.title = e.textContent, 'title'));
    const ci = document.createElement('div'); ci.className = 'colitems';
    it.children.forEach(cid => { const ch = state.items[cid]; if (ch) ci.appendChild(renderItem(ch)); });
    el.appendChild(ci);
  }
  if (it.type === 'board') {
    el.removeChild(body);
    const b = state.boards[it.ref] || { title: '?', color: '#999' };
    const ico = document.createElement('div'); ico.className = 'ico'; ico.style.background = b.color; ico.textContent = '▣';
    const txt = document.createElement('div');
    const title = editable('div', esc(b.title), 'Nome do quadro', e => { b.title = e.textContent; }, 'title');
    const cnt = document.createElement('div'); cnt.className = 'count';
    const n = itemsOf(it.ref).length; cnt.textContent = `${n} ${n === 1 ? 'cartão' : 'cartões'}`;
    txt.append(title, cnt);
    const open = document.createElement('button'); open.className = 'open'; open.textContent = 'Abrir ›';
    open.addEventListener('pointerdown', e => e.stopPropagation());
    open.onclick = () => openBoard(it.ref);
    el.append(ico, txt, open);
    el.addEventListener('dblclick', e => { if (!e.target.isContentEditable) openBoard(it.ref); });
  }

  if (!it.columnId) {
    const rz = document.createElement('div'); rz.className = 'resize'; el.appendChild(rz);
  }
  const del = document.createElement('button'); del.className = 'del'; del.textContent = '✕'; del.title = 'Apagar';
  del.addEventListener('pointerdown', e => e.stopPropagation());
  del.onclick = () => { deleteItem(it.id); selected = null; render(); };
  el.appendChild(del);
  if (it.type !== 'column' && it.type !== 'board') {
    const sw = document.createElement('div'); sw.className = 'swatches';
    COLORS.forEach(c => {
      const i = document.createElement('i'); i.style.background = c;
      i.addEventListener('pointerdown', e => e.stopPropagation());
      i.onclick = () => { it.color = c; el.style.background = c; touch(); };
      sw.appendChild(i);
    });
    el.appendChild(sw);
  }
  return el;
}

function rerender(it, focusTask) {
  const old = document.querySelector(`.item[data-id="${it.id}"]`);
  if (!old) return render();
  const nu = renderItem(it); old.replaceWith(nu);
  if (focusTask != null) {
    const t = nu.querySelectorAll('li [contenteditable]')[focusTask];
    if (t) { t.focus(); const r = document.createRange(); r.selectNodeContents(t); r.collapse(false); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
  }
  drawArrows();
}

/* ---------- setas ---------- */
function rectOf(id) {
  const el = document.querySelector(`.item[data-id="${id}"]`);
  if (!el) return null;
  const a = el.getBoundingClientRect(), p = toWorld(a.left, a.top);
  return { x: p.x, y: p.y, w: a.width / view.z, h: a.height / view.z };
}
function edgePoint(r, tx, ty) {
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2, dx = tx - cx, dy = ty - cy;
  if (!dx && !dy) return { x: cx, y: cy };
  const s = Math.min(Math.abs((r.w / 2 + 6) / (dx || 1e-9)), Math.abs((r.h / 2 + 6) / (dy || 1e-9)));
  return { x: cx + dx * s, y: cy + dy * s };
}
function drawArrows() {
  const svg = $('#arrows');
  svg.querySelectorAll('line').forEach(l => l.remove());
  if (!current) return;
  Object.values(state.arrows).filter(a => a.boardId === current).forEach(a => {
    const r1 = rectOf(a.from), r2 = rectOf(a.to); if (!r1 || !r2) return;
    const p1 = edgePoint(r1, r2.x + r2.w / 2, r2.y + r2.h / 2), p2 = edgePoint(r2, r1.x + r1.w / 2, r1.y + r1.h / 2);
    const l = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    l.setAttribute('x1', p1.x); l.setAttribute('y1', p1.y); l.setAttribute('x2', p2.x); l.setAttribute('y2', p2.y);
    l.setAttribute('marker-end', 'url(#head)');
    if (selected?.id === a.id) l.classList.add('sel');
    l.addEventListener('pointerdown', e => { e.stopPropagation(); select({ kind: 'arrow', id: a.id }); });
    svg.appendChild(l);
  });
}

/* ---------- seleção e ferramentas ---------- */
function select(s) {
  selected = s;
  document.querySelectorAll('.item.sel').forEach(e => e.classList.remove('sel'));
  if (s?.kind === 'item') document.querySelector(`.item[data-id="${s.id}"]`)?.classList.add('sel');
  drawArrows();
}
function setTool(t) {
  tool = t; arrowFrom = null;
  document.querySelectorAll('#toolbar [data-tool]').forEach(b => b.classList.toggle('on', b.dataset.tool === t));
  hint(t === 'arrow' ? 'Clica no cartão de origem' : '');
}
function hint(t) { const h = $('#hint'); h.textContent = t; h.classList.toggle('show', !!t); }

/* ---------- interação: arrastar, redimensionar, mover a vista ---------- */
let drag = null;
const pointers = new Map();

$('#viewport').addEventListener('pointerdown', e => {
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 2) { drag = { kind: 'pinch', d: pinchDist(), z: view.z }; return; }
  const itemEl = e.target.closest('.item');
  if (tool === 'arrow') {
    if (!itemEl) return setTool(null);
    const id = itemEl.dataset.id;
    if (!arrowFrom) { arrowFrom = id; hint('Agora clica no cartão de destino'); }
    else if (id !== arrowFrom) {
      const a = { id: uid(), boardId: current, from: arrowFrom, to: id };
      state.arrows[a.id] = a; touch(); setTool(null); drawArrows();
    }
    return;
  }
  if (!itemEl) {           // fundo: mover a vista
    select(null); document.activeElement?.blur?.();
    drag = { kind: 'pan', sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y };
    $('#viewport').setPointerCapture(e.pointerId);
    return;
  }
  const id = itemEl.dataset.id, it = state.items[id];
  select({ kind: 'item', id });
  if (e.target.classList.contains('resize')) {
    drag = { kind: 'resize', id, sx: e.clientX, w: it.w };
  } else {
    const p = toWorld(e.clientX, e.clientY);
    const r = rectOf(id);
    drag = { kind: 'move', id, ox: p.x - r.x, oy: p.y - r.y, sx: e.clientX, sy: e.clientY, started: false, el: itemEl };
  }
  $('#viewport').setPointerCapture(e.pointerId);
});

function pinchDist() { const [a, b] = [...pointers.values()]; return Math.hypot(a.x - b.x, a.y - b.y); }

$('#viewport').addEventListener('pointermove', e => {
  if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (!drag) return;
  if (drag.kind === 'pinch' && pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    zoomAt((drag.z * pinchDist() / drag.d) / view.z, (a.x + b.x) / 2, (a.y + b.y) / 2); return;
  }
  if (drag.kind === 'pan') {
    view.x = drag.vx + e.clientX - drag.sx; view.y = drag.vy + e.clientY - drag.sy; applyView(); return;
  }
  if (drag.kind === 'resize') {
    const it = state.items[drag.id]; it.w = Math.max(140, Math.round(drag.w + (e.clientX - drag.sx) / view.z));
    document.querySelector(`.item[data-id="${drag.id}"]`).style.width = it.w + 'px'; drawArrows(); return;
  }
  if (drag.kind === 'move') {
    if (!drag.started) {
      if (Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 4) return;
      drag.started = true;
      const it = state.items[drag.id];
      if (it.columnId) {                       // tirar da coluna
        const col = state.items[it.columnId]; col.children = col.children.filter(c => c !== it.id);
        it.columnId = null;
        const p = toWorld(e.clientX, e.clientY); it.x = p.x - drag.ox; it.y = p.y - drag.oy;
        render(); drag.el = document.querySelector(`.item[data-id="${it.id}"]`); select({ kind: 'item', id: it.id });
      }
      drag.el.style.zIndex = 10;
    }
    const it = state.items[drag.id], p = toWorld(e.clientX, e.clientY);
    it.x = Math.round(p.x - drag.ox); it.y = Math.round(p.y - drag.oy);
    drag.el.style.left = it.x + 'px'; drag.el.style.top = it.y + 'px';
    if (it.type !== 'column') highlightColumn(e.clientX, e.clientY, it.id);
    drawArrows();
  }
});

function columnAt(cx, cy, exclude) {
  for (const el of document.querySelectorAll('#items > .item.column')) {
    if (el.dataset.id === exclude) continue;
    const r = el.getBoundingClientRect();
    if (cx >= r.left && cx <= r.right && cy >= r.top && cy <= r.bottom) return el;
  }
  return null;
}
function highlightColumn(cx, cy, id) {
  document.querySelectorAll('.item.column.drop').forEach(e => e.classList.remove('drop'));
  const c = columnAt(cx, cy, id); if (c) c.classList.add('drop');
}

function endDrag(e) {
  pointers.delete(e.pointerId);
  if (!drag) return;
  if (drag.kind === 'pinch') { if (pointers.size < 2) drag = null; return; }
  if (drag.kind === 'move' && drag.started) {
    const it = state.items[drag.id];
    const colEl = it.type !== 'column' && it.type !== 'board' ? columnAt(e.clientX, e.clientY, it.id) : null;
    document.querySelectorAll('.item.column.drop').forEach(x => x.classList.remove('drop'));
    if (colEl) {
      const col = state.items[colEl.dataset.id];
      const kids = [...colEl.querySelectorAll(':scope > .colitems > .item')];
      let idx = kids.findIndex(k => { const r = k.getBoundingClientRect(); return e.clientY < r.top + r.height / 2; });
      if (idx < 0) idx = kids.length;
      col.children.splice(idx, 0, it.id); it.columnId = col.id;
    }
    touch(); render(); select({ kind: 'item', id: it.id });
  } else if (drag.kind === 'resize' || drag.kind === 'pan') touch();
  drag = null;
}
$('#viewport').addEventListener('pointerup', endDrag);
$('#viewport').addEventListener('pointercancel', endDrag);

$('#viewport').addEventListener('wheel', e => {
  e.preventDefault();
  if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY * 0.01), e.clientX, e.clientY);
  else { view.x -= e.deltaX; view.y -= e.deltaY; applyView(); }
}, { passive: false });

$('#viewport').addEventListener('dblclick', e => {
  if (e.target.closest('.item')) return;
  const p = toWorld(e.clientX, e.clientY);
  const it = addItem('note', p.x - 120, p.y - 20); render(); focusItem(it.id);
});

document.addEventListener('keydown', e => {
  if (e.target.isContentEditable || e.target.tagName === 'INPUT') {
    if (e.key === 'Escape') e.target.blur();
    return;
  }
  if ((e.key === 'Delete' || e.key === 'Backspace') && selected && current) {
    if (selected.kind === 'item') deleteItem(selected.id);
    else { delete state.arrows[selected.id]; touch(); }
    selected = null; render();
  }
  if (e.key === 'Escape') { setTool(null); select(null); }
});

function focusItem(id) {
  const ed = document.querySelector(`.item[data-id="${id}"] [contenteditable]`);
  if (ed) ed.focus();
  select({ kind: 'item', id });
}

/* ---------- adicionar a partir da barra ---------- */
function centerSpot() {           // primeiro lugar livre perto do centro da vista
  const r = $('#viewport').getBoundingClientRect();
  const c = toWorld(r.left + r.width / 2, r.top + r.height / 3);
  const boxes = itemsOf(current).filter(i => !i.columnId).map(i => rectOf(i.id)).filter(Boolean);
  const free = (x, y) => !boxes.some(b => x < b.x + b.w + 20 && x + 260 > b.x && y < b.y + b.h + 20 && y + 140 > b.y);
  for (let ring = 0; ring < 12; ring++)
    for (let dx = -ring; dx <= ring; dx++) for (let dy = -ring; dy <= ring; dy++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
      const x = c.x - 130 + dx * 280, y = c.y - 60 + dy * 160;
      if (free(x, y)) return { x, y };
    }
  return { x: c.x - 120, y: c.y };
}
document.querySelectorAll('#toolbar [data-add]').forEach(b => b.onclick = async () => {
  if (!current) return;
  const type = b.dataset.add, p = centerSpot();
  if (type === 'image') return $('#file-image').click();
  if (type === 'link') {
    const url = prompt('Cola o endereço (URL):'); if (!url) return;
    const full = /^https?:\/\//i.test(url) ? url : 'https://' + url;
    let title = ''; try { title = new URL(full).hostname.replace(/^www\./, ''); } catch {}
    addItem('link', p.x, p.y, { url: full, title });
  } else addItem(type, p.x, p.y);
  render();
  const last = Object.values(state.items).filter(i => i.boardId === current).pop();
  if (last) focusItem(last.id);
});
document.querySelectorAll('#toolbar [data-tool]').forEach(b => b.onclick = () => setTool(tool === b.dataset.tool ? null : b.dataset.tool));

/* imagens: reduzidas a 1600px e guardadas como JPEG/PNG embutido */
function readImage(file) {
  return new Promise(res => {
    const fr = new FileReader();
    fr.onload = () => {
      const img = new Image();
      img.onload = () => {
        const max = 1600, s = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement('canvas'); c.width = img.width * s; c.height = img.height * s;
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        res(c.toDataURL(file.type === 'image/png' ? 'image/png' : 'image/jpeg', 0.85));
      };
      img.onerror = () => res(fr.result);
      img.src = fr.result;
    };
    fr.readAsDataURL(file);
  });
}
async function addImages(files, at) {
  let p = at || centerSpot();
  for (const f of files) {
    if (!f.type.startsWith('image/')) continue;
    addItem('image', p.x, p.y, { img: await putImage(await readImage(f)) });
    p = { x: p.x + 300, y: p.y };
  }
  render();
}
$('#file-image').onchange = e => { addImages([...e.target.files]); e.target.value = ''; };
$('#viewport').addEventListener('dragover', e => e.preventDefault());
$('#viewport').addEventListener('drop', e => {
  e.preventDefault(); if (!current) return;
  const p = toWorld(e.clientX, e.clientY);
  if (e.dataTransfer.files.length) return addImages([...e.dataTransfer.files], p);
  const url = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain');
  if (/^https?:\/\//.test(url)) { addItem('link', p.x, p.y, { url, title: new URL(url).hostname }); render(); }
});
document.addEventListener('paste', e => {
  if (!current || e.target.isContentEditable) return;
  const files = [...e.clipboardData.files];
  if (files.length) return addImages(files);
  const t = e.clipboardData.getData('text/plain').trim(); if (!t) return;
  const p = centerSpot();
  if (/^https?:\/\/\S+$/.test(t)) addItem('link', p.x, p.y, { url: t, title: new URL(t).hostname.replace(/^www\./, '') });
  else addItem('note', p.x, p.y, { html: esc(t).replace(/\n/g, '<br>') });
  render();
});

/* ---------- topo e menu ---------- */
$('#btn-home').onclick = showHome;
$('#btn-zoom-in').onclick = () => zoomAt(1.2);
$('#btn-zoom-out').onclick = () => zoomAt(1 / 1.2);
$('#btn-zoom-reset').onclick = () => { view.z = 1; applyView(); drawArrows(); };
$('#btn-menu').onclick = e => { e.stopPropagation(); $('#menu').hidden = !$('#menu').hidden; };
document.addEventListener('click', e => { if (!e.target.closest('#menu')) $('#menu').hidden = true; });
$('#btn-new-board').onclick = () => {
  const title = prompt('Nome da viagem:', 'Nova viagem'); if (!title) return;
  const id = uid();
  state.boards[id] = { id, title, parentId: null, color: BOARD_COLORS[topBoards().length % BOARD_COLORS.length], created: Date.now() };
  touch(); openBoard(id);
};
$('#menu').addEventListener('click', async e => {
  const act = e.target.dataset.act; if (!act) return;
  $('#menu').hidden = true;
  if (act === 'sync') return window.CadernoSync?.open();
  if (act === 'export') {
    const images = {};
    for (const it of Object.values(state.items)) if (it.img) images[it.img] = await getImage(it.img);
    const blob = new Blob([JSON.stringify({ ...state, images })], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
    a.download = `caderno-viagem-${new Date().toISOString().slice(0, 10)}.json`; a.click();
  }
  if (act === 'import') $('#file-backup').click();
  if (act === 'rename' && current) {
    const b = state.boards[current], t = prompt('Nome do quadro:', b.title);
    if (t) { b.title = t; touch(); render(); }
  }
  if (act === 'delete-board' && current) {
    const b = state.boards[current];
    if (!confirm(`Apagar "${b.title}" e tudo o que tem dentro?`)) return;
    const parent = b.parentId;
    for (const it of Object.values(state.items)) if (it.type === 'board' && it.ref === b.id) delete state.items[it.id];
    deleteBoardDeep(b.id);
    if (!Object.keys(state.boards).length) state = emptyState();
    touch(); parent ? openBoard(parent) : showHome();
  }
});
$('#file-backup').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    if (!data.boards || !data.items) throw new Error('formato');
    if (!confirm('Substituir tudo o que está nesta app pelo conteúdo da cópia?')) return;
    const images = data.images || {}; delete data.images;
    for (const [id, d] of Object.entries(images)) if (d) { imgCache.set(id, d); await dbSet(id, d, 'img'); }
    state = data; state.arrows ||= {}; touch(); showHome();
  } catch { alert('Este ficheiro não é uma cópia de segurança válida.'); }
};
window.addEventListener('hashchange', () => {
  const id = location.hash.slice(1);
  if (id && state.boards[id] && id !== current) openBoard(id);
  if (!id && current) showHome();
});

/* ---------- arranque ---------- */
(async function init() {
  try { state = await dbGet('state'); } catch (e) { console.error(e); }
  if (!state) { state = emptyState(); }
  stamp(); await dbSet('state', state);
  const h = location.hash.slice(1);
  if (h && state.boards[h]) openBoard(h);
  else if (topBoards().length === 1 && !itemsOf(topBoards()[0].id).length) openBoard(topBoards()[0].id);
  else showHome();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  window.addEventListener('online', () => setStatus('Guardado'));
  window.addEventListener('offline', () => setStatus('Offline · guardado neste aparelho'));
})();

/* API mínima para módulos seguintes (importador, sincronização, viagens) */
window.Caderno = {
  get state() { return state; }, set state(s) { state = s; },
  touch, render: () => current ? render() : renderHome(), openBoard, showHome, uid, addItem,
  setStatus, resetSnapshot, stamp, putImage, getImage, dbGet, dbSet, dbKeys, imgCache,
  get current() { return current; }, readImage
};
