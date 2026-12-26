/* Aspeto claro, escuro ou automático. Corre antes de a página aparecer, para não piscar. A escolha é de cada aparelho. */
'use strict';
(function () {
  const KEY = 'wanderboard.theme', mq = matchMedia('(prefers-color-scheme: dark)');
  const get = () => { const v = localStorage.getItem(KEY); return v === 'dark' || v === 'auto' ? v : 'light'; };
  function paint() {
    const dark = get() === 'dark' || (get() === 'auto' && mq.matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    const m = document.querySelector('meta[name=theme-color]'); if (m) m.content = dark ? '#1d2125' : '#ffffff';
  }
  mq.addEventListener('change', paint); paint();
  const NAMES = { light: 'desligado', dark: 'ligado', auto: 'automático' };
  window.WanderTheme = {
    label: () => 'Modo escuro: ' + NAMES[get()],
    next() { localStorage.setItem(KEY, { light: 'dark', dark: 'auto', auto: 'light' }[get()]); paint(); return this.label(); }
  };
})();
