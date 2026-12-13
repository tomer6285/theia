export const themes = ['Midnight', 'Paper', 'Evergreen', 'Golden', 'Glacier'];
const key = 'theia.theme';

export function applyTheme(name: string, save = true) {
  const root = document.documentElement;
  root.dataset.theme = themes.includes(name) ? name : themes[0];
  const color = getComputedStyle(root).getPropertyValue('--ink').trim();
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', color);
  if (save) {
    try { localStorage.setItem(key, root.dataset.theme); } catch { /* Storage may be blocked. */ }
  }
}

export function restoreTheme() {
  let saved: string | null = null;
  try { saved = localStorage.getItem(key); } catch { /* Use the default. */ }
  applyTheme(saved ?? themes[0], false);
}
