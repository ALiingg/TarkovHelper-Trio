// Small helpers shared by every view

/** Messages to and from the desktop host (WebView2). Falls back to no-ops in a normal browser. */
const host = window.chrome?.webview;
const listeners = new Map();
let profile = null,
  generation = 0;
export const isCurrent = (d) => d.profile === profile && d.generation === generation;

export const bridge = {
  available: !!host,
  send(type, payload = {}) {
    if (host) host.postMessage({ type, ...payload, profile, generation });
  },
  on(type, fn) {
    if (!listeners.has(type)) listeners.set(type, []);
    listeners.get(type).push(fn);
  },
};

if (host) {
  host.addEventListener('message', (e) => {
    const msg = e.data;
    if (msg?.type === 'init') {
      profile = msg.data.profile;
      generation = msg.data.generation;
    }
    for (const fn of listeners.get(msg?.type) ?? []) {
      try {
        fn(msg.data);
      } catch (err) {
        console.error(err);
      }
    }
  });
}

/** Tiny event bus between views */
const bus = new Map();
export function emit(name, data) {
  for (const fn of bus.get(name) ?? []) fn(data);
}
export function on(name, fn) {
  if (!bus.has(name)) bus.set(name, []);
  bus.get(name).push(fn);
}

export function esc(value) {
  return String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
}

export function $(sel, root = document) {
  return root.querySelector(sel);
}

export function $$(sel, root = document) {
  return [...root.querySelectorAll(sel)];
}

export function debounce(fn, ms) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

export function money(n) {
  if (n == null || !isFinite(n) || n <= 0) return '—';
  return Math.round(n).toLocaleString('zh-CN') + ' ₽';
}

export function toast(text, kind = '') {
  const box = document.getElementById('toast');
  const t = document.createElement('div');
  t.className = 't ' + kind;
  t.textContent = text;
  box.appendChild(t);
  setTimeout(() => t.remove(), 3500);
}

/** Lower-case text with spaces removed, for forgiving search */
export function norm(s) {
  return String(s ?? '')
    .toLowerCase()
    .replace(/[\s\-_.·・]/g, '');
}
