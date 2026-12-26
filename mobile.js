/* Telemóvel: toques na vista em lista, seleção de vários cartões, mover para outro quadro e guardar offline. */
'use strict';
(function () {
  const vp = $('#viewport'), bar = $('#selbar');
  IC.listview = '<rect x="4" y="4" width="16" height="6" rx="1.5"/><rect x="4" y="14" width="16" height="6" rx="1.5"/>';
  IC.canvasview = '<rect x="3" y="4" width="8" height="7" rx="1.5"/><rect x="14" y="7" width="7" height="5" rx="1.5"/><rect x="6" y="14" width="10" height="6" rx="1.5"/>';

  /* ---------- lista ou quadro livre ---------- */
  const modeBtn = $('#btn-mode');
  function paintMode() {
    const l = listMode();
    modeBtn.innerHTML = icon(l ? 'canvasview' : 'listview');
    modeBtn.title = l ? 'Ver como quadro livre' : 'Ver em lista'; modeBtn.setAttribute('aria-label', modeBtn.title);
  }
  modeBtn.onclick = () => {
    localStorage.setItem('wanderboard.mode', listMode() ? 'canvas' : 'list');
    stopPicking(); paintMode(); openBoard(current);
    toast(listMode() ? 'Vista em lista' : 'Quadro livre: belisca para aproximar');
  };
  phoneMQ.addEventListener('change', () => { paintMode(); if (state && current) render(); });
  paintMode();

  /* ---------- toques na lista ---------- */
  let hold = null, held = false;
  const stopHold = () => { clearTimeout(hold?.t); hold = null; };
  vp.addEventListener('pointerdown', e => {
    held = false; stopHold();
    if (!listMode() || picking) return;
    const el = e.target.closest('.item');
    if (!el || e.target.closest('[contenteditable="true"],input,audio')) return;
    hold = { x: e.clientX, y: e.clientY, t: setTimeout(() => { hold = null; held = true; navigator.vibrate?.(15); startPicking(el.dataset.id); }, 450) };
  });
  vp.addEventListener('pointermove', e => { if (hold && Math.hypot(e.clientX - hold.x, e.clientY - hold.y) > 8) stopHold(); });
  for (const t of ['pointerup', 'pointercancel', 'scroll']) vp.addEventListener(t, stopHold);
  vp.addEventListener('contextmenu', e => { if (listMode() && !e.target.isContentEditable) e.preventDefault(); });
  vp.addEventListener('click', e => {
    const el = e.target.closest('.item');
    if (held) { held = false; e.preventDefault(); e.stopPropagation(); return; }     // fim do toque longo
    if (picking) { e.preventDefault(); e.stopPropagation(); if (listMode() && el) toggle(el.dataset.id); return; }
    if (!listMode() || e.target.isContentEditable) return;
    if (!el) return select(null);
    if (e.target.closest('a,button,input,audio,.swatches')) return;
    if (state.items[el.dataset.id]?.type === 'board') return;                          // o próprio cartão abre o quadro
    select({ kind: 'item', id: el.dataset.id });
    const f = e.target.closest('[data-ed]');
    if (f) enterEdit(f, e.clientX, e.clientY);
  }, true);

  /* ---------- escolher vários ---------- */
  function paintBar() {
    bar.firstElementChild.textContent = sel.size === 1 ? '1 cartão' : sel.size + ' cartões';
    bar.querySelectorAll('button:not([data-s=done])').forEach(b => b.disabled = !sel.size);
  }
  function startPicking(id) {
    document.activeElement?.blur?.();
    picking = true; document.body.classList.add('picking'); sel.clear(); if (id) sel.add(id); paintSel(); paintBar();
  }
  function stopPicking() {
    if (!picking) return;
    picking = false; document.body.classList.remove('picking'); sel.clear(); paintSel();
  }
  function toggle(id) { select({ kind: 'item', id }, true); if (!sel.size) return stopPicking(); paintBar(); }      // sem nada escolhido, volta o menu de baixo
  bar.addEventListener('click', e => {
    const a = e.target.dataset.s; if (!a) return;
    if (a === 'done') return stopPicking();
    if (a === 'move') return openMove();
    if (a === 'dup') {
      const ids = [...sel].filter(id => state.items[id]?.type !== 'board');
      if (!ids.length) return toast('Os quadros duplicam-se no menu de cada quadro');
      sel = new Set(ids); pasteClip(copySel(), 30); stopPicking(); return toast('Duplicado');
    }
    if (a === 'del') {
      const ids = [...sel]; stopPicking(); ids.forEach(deleteItem); render();
      if (ids.some(id => !state.items[id])) toast('Apagado. O botão Desfazer traz de volta.');
    }
  });

  /* ---------- mover para outro quadro ---------- */
  const mdlg = $('#move-dlg'), mq = $('#move-q'), ml = $('#move-list');
  function within(bid, roots) { for (let b = state.boards[bid]; b; b = state.boards[b.parentId]) if (roots.has(b.id)) return true; return false; }
  function openMove() { mq.value = ''; listTargets(); mdlg.showModal(); }
  function listTargets() {
    const roots = new Set([...sel].map(id => state.items[id]).filter(i => i?.type === 'board').map(i => i.ref)), q = norm(mq.value.trim());
    let rec = []; try { rec = JSON.parse(localStorage.getItem('wanderboard.recent')) || []; } catch {}
    const rank = b => b.kind === 'home' ? -2 : b.id === state.boards[current]?.parentId ? -1 : rec.includes(b.id) ? rec.indexOf(b.id) : 99;
    const list = Object.values(state.boards).filter(b => b.id !== current && !within(b.id, roots) && (!q || norm(b.title || '').includes(q)))
      .sort((a, b) => rank(a) - rank(b) || (a.title || '').localeCompare(b.title || '')).slice(0, 40);
    ml.innerHTML = list.length ? '' : '<p class="muted">Nenhum quadro com esse nome.</p>';
    list.forEach(b => {
      const x = document.createElement('button'); x.type = 'button'; x.innerHTML = '<span></span><small></small>';
      x.firstChild.textContent = b.title || 'Sem título'; x.lastChild.textContent = b.kind === 'home' ? '' : boardPath(b.id) || 'Início';
      x.onclick = () => { mdlg.close(); moveTo(b.id); }; ml.appendChild(x);
    });
  }
  mq.addEventListener('input', listTargets);
  mq.addEventListener('keydown', e => { if (e.key === 'Enter') e.preventDefault(); });
  function moveTo(bid) {
    // um cartão que já vai dentro de uma coluna escolhida segue com ela
    const ids = [...sel].filter(id => state.items[id] && !sel.has(state.items[id].columnId));
    const there = itemsOf(bid).filter(i => !i.columnId);
    const x0 = there.length ? Math.min(...there.map(i => i.x)) : 0;
    let y = there.length ? Math.max(...there.map(i => i.y + guessHeight(i))) + 40 : 0;
    for (const id of ids) {
      const it = state.items[id], col = it.columnId && state.items[it.columnId];
      if (col) col.children = col.children.filter(c => c !== id);
      it.columnId = null; it.boardId = bid; it.x = x0; it.y = Math.round(y); y += guessHeight(it) + 30;
      if (it.type === 'column') it.children.forEach(c => { if (state.items[c]) state.items[c].boardId = bid; });
      if (it.type === 'board' && !it.alias && state.boards[it.ref]) state.boards[it.ref].parentId = bid;
    }
    for (const a of Object.values(state.arrows)) {
      const f = state.items[a.from], t = state.items[a.to];
      if (!f || !t || f.boardId !== t.boardId) delete state.arrows[a.id]; else a.boardId = f.boardId;
    }
    stopPicking(); touch(); render(); toast(`Movido para "${state.boards[bid].title}"`);
  }

  // sem ampliar a página toda: escondia o topo e cortava o menu. No quadro livre, beliscar aproxima o quadro.
  for (const t of ['gesturestart', 'gesturechange']) document.addEventListener(t, e => e.preventDefault(), { passive: false });

  /* ---------- Hoje: roteiro do dia, sem precisar de internet ---------- */
  function openToday() {
    const W = window.WanderGuide, now = new Date(); now.setHours(12, 0, 0, 0);
    const trips = Object.values(state.boards).map(b => ({ b, r: W?.tripRange(b.id) })).filter(t => t.r && t.r.end >= now).sort((a, b) => a.r.start - b.r.start);
    const on = trips.filter(t => t.r.start <= now).pop(), t = on || trips[0];
    if (!t) return toast('Ainda não há viagens com datas. Abre um quadro e escolhe "Datas da viagem" no menu ⋯');
    if (window.WanderTrips?.isPlanned(t.b.id)) window.WanderTrips.open(t.b.id); else { openBoard(t.b.id); W.open(on ? undefined : 0); }
    if (!on) { const n = Math.round((t.r.start - now) / 864e5); toast(`${t.b.title}: ${n === 1 ? 'começa amanhã' : `faltam ${n} dias`}`); }
  }
  $('#tb-today').onclick = openToday;

  /* ---------- guardar offline ---------- */
  function refsOf(root) {
    const set = window.WanderShare.subtree(root), out = new Set();
    for (const it of Object.values(state.items)) if (set.has(it.boardId)) { if (it.img) out.add(it.img); if (it.fileId) out.add(it.fileId); }
    for (const id of set) if (state.boards[id]?.cover) out.add(state.boards[id].cover);
    return out;
  }
  async function saveOffline() {
    const dlg = $('#off-dlg'), msg = $('#off-msg'), fill = $('#off-bar i'), S = window.CadernoSync, title = state.boards[current].title;
    msg.textContent = 'A verificar…'; fill.style.width = '0'; if (!dlg.open) dlg.showModal();
    const refs = refsOf(current), have = new Set(await dbKeys('img')), need = [...refs].filter(id => !have.has(id)), n = refs.size;
    const what = n === 1 ? '1 imagem ou ficheiro' : `${n} imagens e ficheiros`;
    const ok = () => { fill.style.width = '100%'; msg.textContent = `"${title}" está completo neste aparelho${n ? ` (${what})` : ''}. Abre sem internet. Os mapas continuam a precisar de rede.`; };
    if (!need.length) return ok();
    const wait = `Faltam ${need.length} de ${n} imagens e ficheiros. `;
    if (!navigator.onLine) return msg.textContent = wait + 'Liga-te à internet e tenta outra vez.';
    if (!S?.drive.enabled() || !S.drive.haveToken()) return msg.textContent = wait + 'Toca primeiro em Sincronizar, no topo, e depois volta aqui.';
    try {
      const miss = await S.downloadImages(need, k => { fill.style.width = k / need.length * 100 + '%'; msg.textContent = `A guardar ${k} de ${need.length}… Deixa a app aberta.`; });
      if (miss) msg.textContent = `Ficaram a faltar ${miss} de ${n}, porque não estão no Drive ou a rede falhou. O resto está guardado.`; else ok();
      render();
    } catch { msg.textContent = wait + 'A ligação ao Google Drive expirou: toca em Sincronizar e tenta outra vez.'; }
  }
  $('#menu').addEventListener('click', e => {
    const a = e.target.dataset.act; if (!a?.startsWith('m-')) return;
    $('#menu').hidden = true;
    if (a === 'm-pick') startPicking(); if (a === 'm-offline') saveOffline();
  });

  window.WanderMobile = { startPicking, stopPicking, toggle, saveOffline, openToday };
})();
