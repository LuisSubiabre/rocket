/* Rocket · lógica de la interfaz */
'use strict';

// ------------------------------------------------------------------ puente con Tauri
const TAURI = window.__TAURI__;
const invoke = TAURI ? TAURI.core.invoke : mockInvoke;
const listen = TAURI ? TAURI.event.listen : async () => () => {};

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];

const ALL = '__all__';
const THEMES = [
  { id: 'nebulosa', name: 'nebulosa', color: '#a9b8ff' },
  { id: 'abismo', name: 'abismo', color: '#7cc6ff' },
  { id: 'aurora', name: 'aurora austral', color: '#73f5c6' },
  { id: 'eclipse', name: 'eclipse', color: '#f1f1f1' },
];
const DEFAULTS = {
  schema: 1,
  items: [],
  groups: [],
  activeGroup: ALL,
  modo: 'ventana',
  borde: 'abajo',
  tema: 'nebulosa',
  orden: 'manual',
  mostrarNombres: true,
  animarEstrellas: true,
  animacionDespegue: true,
  cerrarAlLanzar: true,
  bandeja: true,
  atajo: 'Alt+Space',
  nivel: 'auto',
  ventanaPos: null,
  ventanaSize: null,
  buscarActualizaciones: true,
};

let cfg = structuredClone(DEFAULTS);
let info = { version: '0.0.0', started_hidden: false };
let query = '';
let selIndex = -1;
let view = [];            // elementos visibles en orden
let settingsOpen = false;
let expanded = false;     // la barra creció para mostrar un formulario
let raisedTemp = false;   // «siempre detrás» traído al frente un momento
let grown = 0;            // px que creció la barra para mostrar un menú
let applyingUntil = 0;    // ignorar movimientos/tamaños que provoca la propia app
let editingId = null;
let saveTimer = null;

// ------------------------------------------------------------------ utilidades
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
const isUrl = (t) => /^[a-z][a-z0-9+.-]*:\/\//i.test(t) || /^www\./i.test(t);
const normTarget = (t) => { t = t.trim().replace(/^"(.*)"$/, '$1'); return /^www\./i.test(t) ? 'https://' + t : t; };
const baseName = (p) => {
  const n = p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || p;
  return n.replace(/\.(lnk|exe|url|appref-ms|bat|cmd)$/i, '');
};
function hostOf(u) { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } }

function hue(str) { let h = 0; for (const c of str) h = (h * 31 + c.charCodeAt(0)) % 360; return h; }

function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => invoke('save_config', { data: JSON.stringify(cfg, null, 2) }).catch(e => toast('no se pudo guardar: ' + e)), 250);
}

let toastTimer;
function toast(text, actionLabel, action) {
  $('#toastText').textContent = text;
  const btn = $('#toastAction');
  btn.hidden = !actionLabel;
  if (actionLabel) { btn.textContent = actionLabel; btn.onclick = () => { $('#toast').hidden = true; action(); }; }
  $('#toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('#toast').hidden = true; }, actionLabel ? 6000 : 3500);
}

// ------------------------------------------------------------------ íconos
const iconMem = new Map();
function iconKey(it) { return 'ic2:' + it.target.toLowerCase(); }

async function loadIcon(it) {
  const k = iconKey(it);
  if (iconMem.has(k)) return iconMem.get(k);
  let src = null;
  try { src = localStorage.getItem(k); } catch {}
  if (!src) {
    if (isUrl(it.target)) {
      const h = hostOf(it.target);
      src = h ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(h)}&sz=64` : null;
    } else {
      src = await invoke('get_icon', { path: it.target, size: 64 }).catch(() => null);
      if (src) { try { localStorage.setItem(k, src); } catch {} }
    }
  }
  iconMem.set(k, src);
  return src;
}

function letterIcon(it) {
  const d = document.createElement('div');
  d.className = 'letter';
  const h = hue(it.name);
  d.style.background = `linear-gradient(135deg, hsl(${h} 60% 55%), hsl(${(h + 50) % 360} 70% 40%))`;
  d.textContent = (it.name.trim()[0] || '?').toUpperCase();
  return d;
}

// ------------------------------------------------------------------ vista
function computeView() {
  let list = cfg.items.slice();
  const q = query.trim().toLowerCase();
  if (q) {
    list = list.filter(it => it.name.toLowerCase().includes(q));
    list.sort((a, b) => (a.name.toLowerCase().startsWith(q) ? 0 : 1) - (b.name.toLowerCase().startsWith(q) ? 0 : 1) || (b.uses || 0) - (a.uses || 0));
    return list;
  }
  if (cfg.activeGroup !== ALL) list = list.filter(it => it.group === cfg.activeGroup);
  if (cfg.orden === 'uso') list.sort((a, b) => (b.uses || 0) - (a.uses || 0) || (b.last || 0) - (a.last || 0));
  return list;
}

function renderTabs() {
  const nav = $('#tabs');
  nav.innerHTML = '';
  const mk = (id, label, count) => {
    const b = document.createElement('button');
    b.className = 'tab' + (cfg.activeGroup === id && !query ? ' active' : '');
    b.dataset.group = id;
    b.innerHTML = `<span class="tl"></span><span class="count">${count}</span>`;
    b.firstChild.textContent = label;
    if (id !== ALL) b.title = 'arrastra para reordenar · clic derecho para renombrar o eliminar';
    nav.appendChild(b);
  };
  mk(ALL, 'todos', cfg.items.length);
  for (const g of cfg.groups) mk(g, g, cfg.items.filter(i => i.group === g).length);
  const add = document.createElement('button');
  add.className = 'tab tab-add';
  add.title = 'nuevo grupo';
  add.innerHTML = '<svg><use href="#i-plus"/></svg>';
  add.onclick = startAddGroupInline;
  nav.appendChild(add);

  const chip = $('#barGroup');
  chip.hidden = !(cfg.modo === 'barra' && !expanded && cfg.groups.length > 0);
  chip.querySelector('.bg-name').textContent = cfg.activeGroup === ALL ? 'todos' : cfg.activeGroup;
}

function setGroup(id) {
  cfg.activeGroup = id;
  query = '';
  selIndex = -1;
  save();
  applyMode();
}

// crear un grupo directamente en la barra de pestañas
function startAddGroupInline() {
  const add = $('#tabs .tab-add');
  if (!add) return;
  const inp = document.createElement('input');
  inp.className = 'tab-input';
  inp.placeholder = 'nuevo grupo';
  inp.maxLength = 24;
  add.replaceWith(inp);
  inp.focus();
  let done = false;
  const finish = (ok) => {
    if (done) return;
    done = true;
    const v = inp.value.trim();
    if (ok && v && addGroup(v)) setGroup(v);
    else render();
  };
  inp.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') finish(true);
    if (e.key === 'Escape') finish(false);
  });
  inp.addEventListener('blur', () => finish(true));
}

function startRenameInline(g) {
  const tab = $$('#tabs .tab').find(t => t.dataset.group === g);
  if (!tab) return;
  const inp = document.createElement('input');
  inp.className = 'tab-input';
  inp.value = g;
  inp.maxLength = 24;
  tab.replaceWith(inp);
  inp.focus();
  inp.select();
  let done = false;
  const finish = (ok) => {
    if (done) return;
    done = true;
    if (ok) renameGroup(g, inp.value.trim()); else render();
  };
  inp.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') finish(true);
    if (e.key === 'Escape') finish(false);
  });
  inp.addEventListener('blur', () => finish(true));
}

// pestañas: clic para elegir, arrastrar para reordenar
let tabDrag = null;
$('#tabs').addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  const tab = e.target.closest('.tab');
  if (!tab || !tab.dataset.group) return;
  tabDrag = { tab, g: tab.dataset.group, x: e.clientX, active: false, target: null, after: false };
  tab.setPointerCapture(e.pointerId);
});
$('#tabs').addEventListener('pointermove', (e) => {
  const d = tabDrag;
  if (!d) return;
  const dx = e.clientX - d.x;
  if (!d.active) {
    if (Math.abs(dx) < 5 || d.g === ALL) return;
    d.active = true;
    d.tab.classList.add('dragging');
  }
  d.tab.style.transform = `translateX(${dx}px)`;
  $$('#tabs .drop-before, #tabs .drop-after').forEach(t => t.classList.remove('drop-before', 'drop-after'));
  d.target = null;
  const el = document.elementFromPoint(e.clientX, e.clientY);
  const over = el && el.closest('.tab');
  if (over && over !== d.tab && over.dataset.group && over.dataset.group !== ALL) {
    const r = over.getBoundingClientRect();
    d.after = e.clientX > r.left + r.width / 2;
    d.target = over.dataset.group;
    over.classList.add(d.after ? 'drop-after' : 'drop-before');
  }
});
function endTabDrag(cancelled) {
  const d = tabDrag;
  tabDrag = null;
  if (!d) return;
  if (!d.active) { if (!cancelled) setGroup(d.g); return; }
  if (!cancelled && d.target) {
    cfg.groups = cfg.groups.filter(g => g !== d.g);
    let i = cfg.groups.indexOf(d.target);
    if (d.after) i += 1;
    cfg.groups.splice(i, 0, d.g);
    save();
  }
  render();
}
$('#tabs').addEventListener('pointerup', () => endTabDrag(false));
$('#tabs').addEventListener('pointercancel', () => endTabDrag(true));
$('#tabs').addEventListener('contextmenu', (e) => {
  const tab = e.target.closest('.tab');
  if (!tab || !tab.dataset.group || tab.dataset.group === ALL) return;
  e.preventDefault();
  groupMenu(tab.dataset.group, e.clientX, e.clientY);
});

// selector de grupo en modo barra
const isVerticalBar = () => cfg.modo === 'barra' && (cfg.borde === 'izquierda' || cfg.borde === 'derecha');
const BAR = 84;
$('#barGroup').addEventListener('click', async () => {
  const entries = [{ label: 'todos', checked: cfg.activeGroup === ALL, run: () => setGroup(ALL) }];
  for (const g of cfg.groups) entries.push({ label: g, checked: cfg.activeGroup === g, run: () => setGroup(g) });
  entries.push('-', { label: 'nuevo grupo…', run: () => openPrompt() });
  const h = (entries.length - 1) * 32 + 30;
  grown = isVerticalBar() ? 230 : Math.min(440, h + 12);
  await applyMode();
  await new Promise(r => setTimeout(r, 90));
  const chip = $('#barGroup').getBoundingClientRect();
  showMenu(entries, chip.left, chip.top);
  const m = $('#menu');
  const W = window.innerWidth, H = window.innerHeight;
  switch (cfg.borde) {
    case 'arriba': m.style.left = chip.left + 'px'; m.style.top = BAR + 6 + 'px'; break;
    case 'izquierda': m.style.left = BAR + 6 + 'px'; m.style.top = Math.min(chip.top, H - m.offsetHeight - 6) + 'px'; break;
    case 'derecha': m.style.left = W - BAR - 6 - m.offsetWidth + 'px'; m.style.top = Math.min(chip.top, H - m.offsetHeight - 6) + 'px'; break;
    default: m.style.left = chip.left + 'px'; m.style.top = Math.max(6, H - BAR - 6 - m.offsetHeight) + 'px';
  }
});
let wheelAt = 0;
function wheelGroups(e) {
  if (cfg.modo !== 'barra' || !cfg.groups.length) return;
  const g = $('#grid');
  const scrollable = g.scrollWidth > g.clientWidth + 2 || g.scrollHeight > g.clientHeight + 2;
  if (scrollable && !e.target.closest('#barGroup')) return;
  e.preventDefault();
  const now = Date.now();
  if (now - wheelAt < 180) return;
  wheelAt = now;
  cycleGroup(e.deltaY > 0 ? 1 : -1);
}
$('#barGroup').addEventListener('wheel', wheelGroups, { passive: false });
$('#grid').addEventListener('wheel', wheelGroups, { passive: false });

// pequeño formulario para crear un grupo (lo usa la barra)
function openPrompt() {
  closeMenu();
  $('#promptInput').value = '';
  $('#prompt').hidden = false;
  if (cfg.modo === 'barra' && !expanded) { expanded = true; $('#prompt').dataset.fromBar = '1'; applyMode(); }
  setTimeout(() => $('#promptInput').focus(), 40);
}
function closePrompt() {
  $('#prompt').hidden = true;
  if ($('#prompt').dataset.fromBar) {
    delete $('#prompt').dataset.fromBar;
    if (!settingsOpen && $('#modal').hidden) { expanded = false; applyMode(); }
  }
}
$('#promptCancel').onclick = closePrompt;
$('#prompt').addEventListener('mousedown', (e) => { if (e.target.id === 'prompt') closePrompt(); });
$('#promptForm').onsubmit = (e) => {
  e.preventDefault();
  const v = $('#promptInput').value.trim();
  if (v && addGroup(v)) { cfg.activeGroup = v; save(); }
  closePrompt();
  render();
};

function render() {
  document.body.dataset.theme = cfg.tema;
  document.body.dataset.mode = expanded ? 'ventana' : cfg.modo;
  document.body.dataset.edge = cfg.borde;
  document.body.classList.toggle('no-names', !cfg.mostrarNombres);
  document.body.classList.toggle('grown', grown > 0 && cfg.modo === 'barra' && !expanded);
  document.body.classList.toggle('resizable', cfg.modo === 'ventana' && !expanded);

  renderTabs();
  view = computeView();
  if (selIndex >= view.length) selIndex = view.length - 1;

  const grid = $('#grid');
  grid.innerHTML = '';
  view.forEach((it, i) => {
    const t = document.createElement('div');
    t.className = 'tile' + (i === selIndex ? ' sel' : '');
    t.dataset.id = it.id;
    t.title = cfg.mostrarNombres && cfg.modo !== 'barra' ? it.target : it.name;
    const ic = document.createElement('div');
    ic.className = 'ic';
    ic.appendChild(letterIcon(it));
    t.appendChild(ic);
    const nm = document.createElement('div');
    nm.className = 'name';
    nm.textContent = it.name;
    t.appendChild(nm);
    if (isUrl(it.target)) t.insertAdjacentHTML('beforeend', '<svg class="badge"><use href="#i-globe"/></svg>');
    grid.appendChild(t);
    loadIcon(it).then(src => {
      if (!src) return;
      const img = new Image();
      img.draggable = false;
      img.onload = () => { ic.innerHTML = ''; ic.appendChild(img); };
      img.src = src;
    });
  });

  $('#empty').hidden = cfg.items.length > 0;
  $('#noresults').hidden = !(query && view.length === 0);
  $('#nrq').textContent = query;
  updateClock();
}

// ------------------------------------------------------------------ reloj / búsqueda
const fmt = new Intl.DateTimeFormat('es-CL', { weekday: 'long', day: 'numeric', month: 'short' });
function updateClock() {
  const el = $('#clock');
  if (query) { el.textContent = 'buscar:  ' + query; el.classList.add('searching'); return; }
  el.classList.remove('searching');
  const d = new Date();
  el.textContent = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}  ·  ${fmt.format(d).replace('.', '')}`;
}
setInterval(() => { if (!query) updateClock(); }, 5000);

function setQuery(q) {
  query = q;
  selIndex = q ? 0 : -1;
  render();
}

// ------------------------------------------------------------------ modos de ventana
async function applyMode() {
  render();
  const count = cfg.activeGroup === ALL ? cfg.items.length : cfg.items.filter(i => i.group === cfg.activeGroup).length;
  applyingUntil = Date.now() + 500;
  try {
    await invoke('set_mode', {
      mode: expanded ? 'barra-expandida' : cfg.modo,
      edge: cfg.borde,
      count,
      level: cfg.nivel,
      pos: Array.isArray(cfg.ventanaPos) ? cfg.ventanaPos : null,
      lead: cfg.modo === 'barra' && cfg.groups.length ? (isVerticalBar() ? 46 : 124) : 0,
      grow: cfg.modo === 'barra' && !expanded ? grown : 0,
      size: Array.isArray(cfg.ventanaSize) ? cfg.ventanaSize : null,
    });
  } catch (e) { console.warn(e); }
  setTimeout(resizeStars, 60);
}

// ------------------------------------------------------------------ lanzar
async function launch(it, tile) {
  try {
    await invoke('launch', { target: it.target });
  } catch (e) {
    toast(`no se pudo abrir «${it.name}»: ${e}`);
    return;
  }
  it.uses = (it.uses || 0) + 1;
  it.last = Date.now();
  save();
  if (tile) { tile.classList.add('launching'); setTimeout(() => tile.classList.remove('launching'), 500); }
  if (cfg.animacionDespegue && tile) await liftoff(tile);
  const hide = cfg.cerrarAlLanzar && cfg.modo !== 'barra';
  if (query) { query = ''; selIndex = -1; }
  if (hide) await invoke('hide_main').catch(() => {});
  render();
}

function liftoff(tile) {
  const r = tile.getBoundingClientRect();
  const el = document.createElement('div');
  el.className = 'liftoff';
  el.innerHTML = '<svg><use href="#i-rocket"/></svg>';
  el.style.left = r.left + r.width / 2 - 15 + 'px';
  el.style.top = r.top + r.height / 2 - 15 + 'px';
  document.body.appendChild(el);
  const anim = el.animate([
    { transform: 'translate(0,0) rotate(40deg) scale(.6)', opacity: 0 },
    { transform: 'translate(6px,-10px) rotate(40deg) scale(1)', opacity: 1, offset: .2 },
    { transform: 'translate(160px,-200px) rotate(40deg) scale(.5)', opacity: 0 },
  ], { duration: 520, easing: 'cubic-bezier(.5,0,.8,.4)' });
  return anim.finished.then(() => el.remove()).catch(() => el.remove());
}

// ------------------------------------------------------------------ agregar / editar
function addPaths(paths, group) {
  const added = [];
  for (let p of paths) {
    p = normTarget(p);
    if (!p) continue;
    if (cfg.items.some(i => i.target.toLowerCase() === p.toLowerCase())) continue;
    const it = { id: uid(), name: isUrl(p) ? hostOf(p) || p : baseName(p), target: p, group: group ?? (cfg.activeGroup === ALL ? null : cfg.activeGroup), uses: 0, last: 0 };
    cfg.items.push(it);
    added.push(it);
  }
  if (added.length) {
    save();
    applyMode();
    toast(added.length === 1 ? `«${added[0].name}» agregado` : `${added.length} elementos agregados`);
  } else if (paths.length) {
    toast('ya estaba en rocket');
  }
}

function fillGroupSelect(sel, value) {
  sel.innerHTML = '';
  const o = new Option('sin grupo', '');
  sel.appendChild(o);
  for (const g of cfg.groups) sel.appendChild(new Option(g, g));
  sel.value = value || '';
}

function openModal(it) {
  closeMenu();
  editingId = it ? it.id : null;
  $('#modalTitle').textContent = it ? 'editar' : 'agregar';
  $('#fName').value = it ? it.name : '';
  $('#fTarget').value = it ? it.target : '';
  fillGroupSelect($('#fGroup'), it ? it.group : (cfg.activeGroup === ALL ? '' : cfg.activeGroup));
  $('#modal').hidden = false;
  if (cfg.modo === 'barra' && !expanded) { expanded = true; $('#modal').dataset.fromBar = '1'; applyMode(); }
  setTimeout(() => (it ? $('#fName') : $('#fTarget')).focus(), 30);
}

function closeModal() {
  $('#modal').hidden = true;
  editingId = null;
  if ($('#modal').dataset.fromBar) {
    delete $('#modal').dataset.fromBar;
    if (!settingsOpen) { expanded = false; applyMode(); }
  }
}

$('#fTarget').addEventListener('input', () => {
  const t = normTarget($('#fTarget').value);
  if (!editingId && t && !$('#fName').dataset.touched) $('#fName').value = isUrl(t) ? hostOf(t) : baseName(t);
});
$('#fName').addEventListener('input', () => { $('#fName').dataset.touched = $('#fName').value ? '1' : ''; });
$('#fPick').onclick = async () => {
  const p = await invoke('pick_file').catch(() => null);
  if (p) { $('#fTarget').value = p; $('#fTarget').dispatchEvent(new Event('input')); }
};
$('#fCancel').onclick = closeModal;
$('#itemForm').onsubmit = (e) => {
  e.preventDefault();
  const name = $('#fName').value.trim();
  const target = normTarget($('#fTarget').value);
  if (!name || !target) return;
  const group = $('#fGroup').value || null;
  if (editingId) {
    const it = cfg.items.find(i => i.id === editingId);
    if (it) {
      if (it.target !== target) { iconMem.delete(iconKey(it)); }
      Object.assign(it, { name, target, group });
    }
  } else {
    if (cfg.items.some(i => i.target.toLowerCase() === target.toLowerCase())) { toast('ya estaba en rocket'); return; }
    cfg.items.push({ id: uid(), name, target, group, uses: 0, last: 0 });
  }
  delete $('#fName').dataset.touched;
  save();
  closeModal();
  applyMode();
};

function removeItem(it) {
  const idx = cfg.items.indexOf(it);
  if (idx < 0) return;
  cfg.items.splice(idx, 1);
  save();
  applyMode();
  toast(`«${it.name}» quitado`, 'deshacer', () => { cfg.items.splice(idx, 0, it); save(); applyMode(); });
}

// ------------------------------------------------------------------ menú contextual
function closeMenu() {
  $('#menu').hidden = true;
  if (grown) { grown = 0; applyMode(); }
}

function showMenu(entries, x, y) {
  const m = $('#menu');
  m.innerHTML = '';
  for (const e of entries) {
    if (e === '-') { m.appendChild(document.createElement('hr')); continue; }
    if (e.title) { const d = document.createElement('div'); d.className = 'sub-title'; d.textContent = e.title; m.appendChild(d); continue; }
    const b = document.createElement('button');
    b.textContent = e.label;
    if (e.danger) b.className = 'danger';
    if (e.checked) b.insertAdjacentHTML('beforeend', '<span class="check">●</span>');
    b.onclick = () => { closeMenu(); e.run(); };
    m.appendChild(b);
  }
  m.hidden = false;
  const W = window.innerWidth, H = window.innerHeight;
  const r = m.getBoundingClientRect();
  m.style.left = Math.max(6, Math.min(x, W - r.width - 6)) + 'px';
  m.style.top = Math.max(6, Math.min(y, H - r.height - 6)) + 'px';
}

function itemMenu(it, x, y) {
  const entries = [
    { label: 'abrir', run: () => launch(it, $(`.tile[data-id="${it.id}"]`)) },
    { label: 'editar…', run: () => openModal(it) },
  ];
  if (!isUrl(it.target)) entries.push({ label: 'mostrar en carpeta', run: () => invoke('reveal', { path: it.target }).catch(e => toast(String(e))) });
  if (cfg.groups.length) {
    entries.push('-', { title: 'mover a' });
    entries.push({ label: 'sin grupo', checked: !it.group, run: () => { it.group = null; save(); applyMode(); } });
    for (const g of cfg.groups) entries.push({ label: g, checked: it.group === g, run: () => { it.group = g; save(); applyMode(); } });
  }
  entries.push('-', { label: 'quitar de rocket', danger: true, run: () => removeItem(it) });
  showMenu(entries, x, y);
}

function groupMenu(g, x, y) {
  showMenu([
    { label: 'renombrar', run: () => startRenameInline(g) },
    { label: 'eliminar grupo', danger: true, run: () => deleteGroup(g) },
  ], x, y);
}

$('#grid').addEventListener('contextmenu', (e) => {
  e.preventDefault();
  const t = e.target.closest('.tile');
  if (t) {
    const it = cfg.items.find(i => i.id === t.dataset.id);
    if (it) itemMenu(it, e.clientX, e.clientY);
  } else {
    const entries = [
      { label: 'agregar…', run: () => openModal(null) },
      { label: 'configuración', run: () => openSettings() },
    ];
    if (cfg.modo === 'ventana' && (cfg.ventanaSize || cfg.ventanaPos)) {
      entries.push('-', { label: 'restablecer tamaño y posición', run: () => { cfg.ventanaSize = null; cfg.ventanaPos = null; save(); applyMode(); } });
    }
    showMenu(entries, e.clientX, e.clientY);
  }
});
document.addEventListener('contextmenu', (e) => { if (!e.target.closest('input')) e.preventDefault(); });
document.addEventListener('pointerdown', (e) => { if (!e.target.closest('#menu')) closeMenu(); }, true);

// ------------------------------------------------------------------ arrastrar para ordenar / mover
let drag = null;

$('#grid').addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  const tile = e.target.closest('.tile');
  if (!tile) return;
  drag = { tile, id: tile.dataset.id, x: e.clientX, y: e.clientY, active: false, target: null, after: false, tab: null };
  tile.setPointerCapture(e.pointerId);
});

$('#grid').addEventListener('pointermove', (e) => {
  if (!drag) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  if (!drag.active) {
    if (Math.hypot(dx, dy) < 6) return;
    drag.active = true;
    drag.tile.classList.add('dragging');
  }
  drag.tile.style.transform = `translate(${dx}px, ${dy}px) scale(1.05)`;
  clearDropMarks();
  const el = document.elementFromPoint(e.clientX, e.clientY);
  const tab = el && el.closest('.tab');
  const over = el && el.closest('.tile');
  drag.target = null; drag.tab = null;
  if (tab && tab.dataset.group) {
    drag.tab = tab.dataset.group;
    tab.classList.add('drop-target');
  } else if (over && over !== drag.tile && canReorder()) {
    const r = over.getBoundingClientRect();
    const vertical = cfg.modo === 'barra' && (cfg.borde === 'izquierda' || cfg.borde === 'derecha');
    drag.after = vertical ? e.clientY > r.top + r.height / 2 : e.clientX > r.left + r.width / 2;
    drag.target = over.dataset.id;
    over.classList.add(drag.after ? 'drop-after' : 'drop-before');
  }
});

function canReorder() { return !query && cfg.orden === 'manual'; }
function clearDropMarks() { $$('.drop-before,.drop-after,.drop-target').forEach(el => el.classList.remove('drop-before', 'drop-after', 'drop-target')); }

function endDrag(e, cancelled) {
  if (!drag) return;
  const d = drag;
  drag = null;
  clearDropMarks();
  if (!d.active) {
    if (!cancelled) {
      const it = cfg.items.find(i => i.id === d.id);
      if (it) launch(it, d.tile);
    }
    return;
  }
  d.tile.classList.remove('dragging');
  d.tile.style.transform = '';
  if (cancelled) return;
  const it = cfg.items.find(i => i.id === d.id);
  if (!it) return;
  if (d.tab) {
    const g = d.tab === ALL ? null : d.tab;
    if (it.group !== g) { it.group = g; toast(g ? `movido a «${g}»` : 'quitado del grupo'); }
  } else if (d.target) {
    const from = cfg.items.indexOf(it);
    cfg.items.splice(from, 1);
    let to = cfg.items.findIndex(i => i.id === d.target);
    if (d.after) to += 1;
    cfg.items.splice(to, 0, it);
  } else {
    return render();
  }
  save();
  applyMode();
}
$('#grid').addEventListener('pointerup', (e) => endDrag(e, false));
$('#grid').addEventListener('pointercancel', (e) => endDrag(e, true));

// ------------------------------------------------------------------ teclado
function moveSel(dx, dy) {
  const tiles = $$('#grid .tile');
  if (!tiles.length) return;
  if (selIndex < 0) { selIndex = 0; return render(); }
  if (dy === 0) {
    selIndex = Math.max(0, Math.min(tiles.length - 1, selIndex + dx));
  } else {
    const cur = tiles[selIndex].getBoundingClientRect();
    const cx = cur.left + cur.width / 2;
    let best = -1, bestScore = Infinity;
    tiles.forEach((t, i) => {
      const r = t.getBoundingClientRect();
      const ry = r.top + r.height / 2, cy = cur.top + cur.height / 2;
      if (dy > 0 ? ry <= cy + 4 : ry >= cy - 4) return;
      const score = Math.abs(ry - cy) * 3 + Math.abs(r.left + r.width / 2 - cx);
      if (score < bestScore) { bestScore = score; best = i; }
    });
    if (best >= 0) selIndex = best;
  }
  render();
  const t = $$('#grid .tile')[selIndex];
  if (t) t.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

function cycleGroup(step) {
  const ids = [ALL, ...cfg.groups];
  const i = ids.indexOf(cfg.activeGroup);
  cfg.activeGroup = ids[(i + step + ids.length) % ids.length];
  query = ''; selIndex = -1;
  save();
  applyMode();
}

document.addEventListener('keydown', (e) => {
  const inField = e.target.closest('input, select, textarea');
  if (e.target.id === 'hotkey') return;

  if (e.key === 'Escape') {
    e.preventDefault();
    if (!$('#menu').hidden) return closeMenu();
    if (!$('#prompt').hidden) return closePrompt();
    if (!$('#modal').hidden) return closeModal();
    if (settingsOpen) return closeSettings();
    if (query) return setQuery('');
    if (cfg.modo !== 'barra') invoke('hide_main');
    return;
  }
  if (!$('#modal').hidden || !$('#prompt').hidden || inField) return;
  if (e.ctrlKey && e.key === ',') { e.preventDefault(); return settingsOpen ? closeSettings() : openSettings(); }
  if (settingsOpen) return;
  if (e.ctrlKey && (e.key === 'n' || e.key === 'N')) { e.preventDefault(); return openModal(null); }
  if (e.ctrlKey && e.key === 'Tab') { e.preventDefault(); return cycleGroup(e.shiftKey ? -1 : 1); }

  const vertical = cfg.modo === 'barra' && (cfg.borde === 'izquierda' || cfg.borde === 'derecha');
  const horizontalBar = cfg.modo === 'barra' && !vertical;
  switch (e.key) {
    case 'ArrowRight': e.preventDefault(); return moveSel(1, 0);
    case 'ArrowLeft': e.preventDefault(); return moveSel(-1, 0);
    case 'ArrowDown': e.preventDefault(); return vertical ? moveSel(1, 0) : horizontalBar ? null : moveSel(0, 1);
    case 'ArrowUp': e.preventDefault(); return vertical ? moveSel(-1, 0) : horizontalBar ? null : moveSel(0, -1);
    case 'Enter': {
      e.preventDefault();
      const idx = selIndex >= 0 ? selIndex : 0;
      const it = view[idx];
      if (it) launch(it, $$('#grid .tile')[idx]);
      return;
    }
    case 'Backspace': e.preventDefault(); if (query) setQuery(query.slice(0, -1)); return;
    case 'Delete': {
      const it = view[selIndex];
      if (it) removeItem(it);
      return;
    }
  }
  if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) {
    if (e.key === ' ' && !query) return;
    e.preventDefault();
    setQuery(query + e.key);
  }
});

// ------------------------------------------------------------------ configuración
function openSettings(focus) {
  closeMenu();
  settingsOpen = true;
  syncSettings();
  $('#settings').hidden = false;
  if (cfg.modo === 'barra' && !expanded) { expanded = true; applyMode(); }
  if (focus === 'groups') setTimeout(() => $('#newGroup').scrollIntoView({ block: 'center' }), 50);
}

function closeSettings() {
  settingsOpen = false;
  $('#settings').hidden = true;
  expanded = false;
  save();
  applyMode();
}

function syncSettings() {
  const tp = $('#themePills');
  tp.innerHTML = '';
  for (const t of THEMES) {
    const b = document.createElement('button');
    b.dataset.val = t.id;
    b.innerHTML = `<span class="swatch" style="background:${t.color}"></span>`;
    b.append(t.name);
    tp.appendChild(b);
  }
  tp.dataset.key = 'tema';
  $$('.pills[data-key]').forEach(p => {
    p.querySelectorAll('button').forEach(b => b.classList.toggle('on', cfg[p.dataset.key] === b.dataset.val));
  });
  $('[data-key="borde"]').classList.toggle('disabled', cfg.modo !== 'barra');
  $('#nivelHint').textContent = {
    auto: 'la barra y la pantalla completa quedan al frente; la ventana mediana, normal',
    frente: 'rocket queda encima de todas las aplicaciones',
    normal: 'rocket se comporta como cualquier ventana',
    detras: 'rocket queda detrás de todo, como parte del escritorio; el atajo lo trae al frente un momento',
  }[cfg.nivel] || '';
  $$('.toggle input[data-key]').forEach(i => { i.checked = !!cfg[i.dataset.key]; });
  $('#hotkey').value = prettyAccel(cfg.atajo);
  $('#ver').textContent = 'v' + info.version;
  invoke('get_autostart').then(v => { $('#autostart').checked = !!v; }).catch(() => {});
  renderGroupList();
}

$('#settings').addEventListener('click', (e) => {
  const b = e.target.closest('.pills[data-key] button');
  if (!b) return;
  const key = b.parentElement.dataset.key;
  cfg[key] = b.dataset.val;
  if (key === 'nivel') invoke('set_level', { level: cfg.nivel, mode: cfg.modo }).catch(() => {});
  syncSettings();
  render();
  save();
});

$$('.toggle input[data-key]').forEach(i => i.addEventListener('change', () => {
  cfg[i.dataset.key] = i.checked;
  if (i.dataset.key === 'bandeja') invoke('set_keep_in_tray', { enabled: i.checked });
  if (i.dataset.key === 'animarEstrellas') resizeStars();
  render();
  save();
}));

$('#autostart').addEventListener('change', async (e) => {
  try { await invoke('set_autostart', { enabled: e.target.checked }); }
  catch (err) { e.target.checked = !e.target.checked; toast('no se pudo cambiar el inicio con Windows: ' + err); }
});

$('#setDone').onclick = closeSettings;
$('#settings').addEventListener('mousedown', (e) => { if (e.target.id === 'settings') closeSettings(); });
$('#modal').addEventListener('mousedown', (e) => { if (e.target.id === 'modal') closeModal(); });
const canDrag = () => cfg.modo === 'ventana' && !expanded;
$('#setDrag').addEventListener('mousedown', (e) => { if (e.button === 0 && canDrag() && !e.target.closest('button')) invoke('start_drag').catch(() => {}); });
$('#dragzone').addEventListener('mousedown', (e) => { if (e.button === 0 && canDrag()) invoke('start_drag').catch(() => {}); });

// grupos
function renderGroupList() {
  const ul = $('#groupList');
  ul.innerHTML = '';
  if (!cfg.groups.length) { ul.innerHTML = '<li class="empty">sin grupos todavía · crea uno, por ejemplo «trabajo» o «música»</li>'; return; }
  for (const g of cfg.groups) {
    const li = document.createElement('li');
    const name = document.createElement('span');
    name.className = 'gname';
    name.textContent = g;
    const count = document.createElement('span');
    count.className = 'gcount';
    count.textContent = cfg.items.filter(i => i.group === g).length;
    const ren = document.createElement('button');
    ren.className = 'icon-btn'; ren.title = 'renombrar';
    ren.innerHTML = '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z" stroke="currentColor" stroke-width="1.5" fill="none" stroke-linejoin="round"/></svg>';
    ren.onclick = () => {
      const inp = document.createElement('input');
      inp.value = g; inp.maxLength = 24;
      li.replaceChild(inp, name);
      inp.focus(); inp.select();
      const done = () => { renameGroup(g, inp.value.trim()); };
      inp.onkeydown = (ev) => { if (ev.key === 'Enter') done(); if (ev.key === 'Escape') { ev.stopPropagation(); renderGroupList(); } };
      inp.onblur = done;
    };
    const del = document.createElement('button');
    del.className = 'icon-btn'; del.title = 'eliminar';
    del.innerHTML = '<svg><use href="#i-close"/></svg>';
    del.onclick = () => deleteGroup(g);
    li.append(name, count, ren, del);
    ul.appendChild(li);
  }
}

function addGroup(name) {
  name = name.trim();
  if (!name) return false;
  if (cfg.groups.some(g => g.toLowerCase() === name.toLowerCase())) { toast('ese grupo ya existe'); return false; }
  cfg.groups.push(name);
  save(); renderGroupList(); render();
  return true;
}
function renameGroup(oldName, newName) {
  if (!newName || newName === oldName) return renderGroupList();
  if (cfg.groups.some(g => g.toLowerCase() === newName.toLowerCase())) { toast('ese grupo ya existe'); return renderGroupList(); }
  cfg.groups = cfg.groups.map(g => (g === oldName ? newName : g));
  cfg.items.forEach(i => { if (i.group === oldName) i.group = newName; });
  if (cfg.activeGroup === oldName) cfg.activeGroup = newName;
  save(); renderGroupList(); render();
}
function deleteGroup(name) {
  const affected = cfg.items.filter(i => i.group === name);
  const pos = cfg.groups.indexOf(name);
  cfg.groups = cfg.groups.filter(g => g !== name);
  affected.forEach(i => { i.group = null; });
  if (cfg.activeGroup === name) cfg.activeGroup = ALL;
  save(); renderGroupList(); render();
  toast(`grupo «${name}» eliminado`, 'deshacer', () => {
    cfg.groups.splice(pos, 0, name);
    affected.forEach(i => { i.group = name; });
    save(); renderGroupList(); render();
  });
}
$('#addGroup').onclick = () => { addGroup($('#newGroup').value); $('#newGroup').value = ''; };
$('#newGroup').addEventListener('keydown', (e) => { if (e.key === 'Enter') { addGroup(e.target.value); e.target.value = ''; } });

// atajo global
const KEY_NAMES = { Space: 'Espacio', Control: 'Ctrl', Super: 'Win', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Enter: 'Enter', Backquote: '`' };
function prettyAccel(a) {
  if (!a) return '';
  return a.split('+').map(p => KEY_NAMES[p] || p.replace(/^Key/, '').replace(/^Digit/, '')).join(' + ');
}
$('#hotkey').addEventListener('keydown', async (e) => {
  e.preventDefault();
  e.stopPropagation();
  if (e.key === 'Escape') { e.target.blur(); return; }
  if (['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) return;
  const mods = [];
  if (e.ctrlKey) mods.push('Control');
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey) mods.push('Shift');
  if (e.metaKey) mods.push('Super');
  const isF = /^F\d{1,2}$/.test(e.code);
  if (!mods.length && !isF) { toast('usa al menos Ctrl, Alt, Shift o Win'); return; }
  const accel = [...mods, e.code].join('+');
  const prev = cfg.atajo;
  try {
    await invoke('set_hotkey', { accel });
    cfg.atajo = accel;
    save();
    e.target.value = prettyAccel(accel);
    e.target.blur();
    toast('atajo guardado: ' + prettyAccel(accel));
  } catch (err) {
    toast(String(err));
    invoke('set_hotkey', { accel: prev }).catch(() => {});
  }
});
$('#hotkeyClear').onclick = async () => {
  await invoke('set_hotkey', { accel: '' }).catch(() => {});
  cfg.atajo = '';
  $('#hotkey').value = '';
  save();
};

// datos
$('#btnExport').onclick = async () => {
  const data = JSON.stringify({ ...cfg, exportedFrom: 'Rocket ' + info.version, exportedAt: new Date().toISOString() }, null, 2);
  try { if (await invoke('export_config', { data })) toast('configuración exportada'); }
  catch (e) { toast('no se pudo exportar: ' + e); }
};
$('#btnImport').onclick = async () => {
  try {
    const raw = await invoke('import_config');
    if (!raw) return;
    const data = JSON.parse(raw);
    if (!Array.isArray(data.items)) throw new Error('el archivo no es una configuración de rocket');
    const before = cfg;
    cfg = mergeConfig(data);
    await applySystemSettings();
    save(); syncSettings(); applyMode();
    toast(`importados ${cfg.items.length} elementos`, 'deshacer', async () => { cfg = before; await applySystemSettings(); save(); syncSettings(); applyMode(); });
  } catch (e) { toast('no se pudo importar: ' + (e.message || e)); }
};

// actualizaciones
async function checkUpdates(manual) {
  const st = $('#updStatus');
  if (manual) st.textContent = 'buscando…';
  try {
    const u = await invoke('check_update');
    if (u) {
      const btn = $('#update');
      btn.textContent = `rocket ${u.version} disponible · actualizar`;
      btn.hidden = false;
      if (manual) st.textContent = `versión ${u.version} disponible`;
    } else if (manual) st.textContent = 'tienes la última versión';
  } catch (e) {
    if (manual) st.textContent = 'no se pudo comprobar';
    console.warn(e);
  }
}
$('#btnCheck').onclick = () => checkUpdates(true);
$('#btnRepo').onclick = () => invoke('launch', { target: 'https://github.com/LuisSubiabre/rocket' });
$('#update').onclick = async () => {
  const btn = $('#update');
  btn.textContent = 'descargando actualización…';
  btn.disabled = true;
  try { await invoke('install_update'); }
  catch (e) { btn.disabled = false; btn.textContent = 'reintentar actualización'; toast('no se pudo actualizar: ' + e); }
};

// ------------------------------------------------------------------ redimensionar (ventana mediana)
$$('.rz').forEach(el => el.addEventListener('mousedown', (e) => {
  if (e.button !== 0) return;
  e.preventDefault();
  invoke('start_resize', { dir: el.dataset.dir }).catch(() => {});
}));

// ------------------------------------------------------------------ botones
$('#btnAdd').onclick = () => openModal(null);
$('#emptyAdd').onclick = () => openModal(null);
$('#btnSettings').onclick = () => openSettings();
$('#barSettings').onclick = () => openSettings();
const closeWin = () => (cfg.bandeja ? invoke('hide_main') : invoke('quit'));
$('#btnClose').onclick = closeWin;
$('#barClose').onclick = closeWin;

// ------------------------------------------------------------------ estrellas
const canvas = $('#stars');
const ctx = canvas.getContext('2d');
let stars = [], shooting = [], lastFrame = 0, rafId = 0;

function resizeStars() {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const n = Math.min(380, Math.round((w * h) / 2300));
  stars = Array.from({ length: n }, () => {
    const r = Math.random();
    return {
      x: Math.random() * w, y: Math.random() * h,
      r: r > 0.97 ? 1.35 : r > 0.85 ? 0.95 : 0.6,
      base: 0.2 + Math.random() * 0.65,
      tw: Math.random() < 0.45 ? 0.6 + Math.random() * 1.6 : 0,
      ph: Math.random() * Math.PI * 2,
      tint: Math.random() < 0.15,
    };
  });
  drawStars(performance.now());
  if (cfg.animarEstrellas && !rafId) rafId = requestAnimationFrame(loop);
}

function drawStars(t) {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  ctx.clearRect(0, 0, w, h);
  const accent = getComputedStyle(document.body).getPropertyValue('--accent').trim() || '#a9b8ff';
  for (const s of stars) {
    let a = s.base;
    if (cfg.animarEstrellas && s.tw) a = s.base * (0.55 + 0.45 * Math.sin(t / 1000 * s.tw + s.ph));
    ctx.globalAlpha = Math.max(0.05, a);
    ctx.fillStyle = s.tint ? accent : '#fff';
    ctx.beginPath();
    ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  for (const m of shooting) {
    const p = (t - m.start) / m.dur;
    if (p > 1) continue;
    const x = m.x + m.dx * p, y = m.y + m.dy * p;
    const g = ctx.createLinearGradient(x - m.dx * 0.25, y - m.dy * 0.25, x, y);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(1, `rgba(255,255,255,${0.9 * (1 - p)})`);
    ctx.strokeStyle = g;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(x - m.dx * 0.25, y - m.dy * 0.25);
    ctx.lineTo(x, y);
    ctx.stroke();
  }
  shooting = shooting.filter(m => t - m.start < m.dur);
}

function loop(t) {
  rafId = 0;
  if (!cfg.animarEstrellas) { drawStars(t); return; }
  if (!document.hidden && t - lastFrame > 33) {
    lastFrame = t;
    if (Math.random() < 0.0025 && canvas.clientWidth > 300) {
      const w = canvas.clientWidth, h = canvas.clientHeight;
      shooting.push({ x: Math.random() * w * 0.6, y: Math.random() * h * 0.35, dx: 260 + Math.random() * 120, dy: 110 + Math.random() * 60, start: t, dur: 1000 });
    }
    drawStars(t);
  }
  rafId = requestAnimationFrame(loop);
}
let starsTimer;
window.addEventListener('resize', () => { clearTimeout(starsTimer); starsTimer = setTimeout(resizeStars, 120); });

// ------------------------------------------------------------------ inicio
function mergeConfig(data) {
  const c = structuredClone(DEFAULTS);
  for (const k of Object.keys(DEFAULTS)) if (data && data[k] !== undefined) c[k] = data[k];
  c.items = (c.items || []).filter(i => i && i.target).map(i => ({ id: i.id || uid(), name: String(i.name || baseName(i.target)), target: String(i.target), group: i.group || null, uses: i.uses || 0, last: i.last || 0 }));
  c.groups = (c.groups || []).filter(g => typeof g === 'string');
  if (c.activeGroup !== ALL && !c.groups.includes(c.activeGroup)) c.activeGroup = ALL;
  if (!THEMES.some(t => t.id === c.tema)) c.tema = DEFAULTS.tema;
  if (!['auto', 'frente', 'normal', 'detras'].includes(c.nivel)) c.nivel = 'auto';
  if (!(Array.isArray(c.ventanaPos) && c.ventanaPos.length === 2 && c.ventanaPos.every(Number.isFinite))) c.ventanaPos = null;
  if (!(Array.isArray(c.ventanaSize) && c.ventanaSize.length === 2 && c.ventanaSize.every(v => Number.isFinite(v) && v > 0))) c.ventanaSize = null;
  return c;
}

async function applySystemSettings() {
  invoke('set_keep_in_tray', { enabled: !!cfg.bandeja }).catch(() => {});
  try { await invoke('set_hotkey', { accel: cfg.atajo || '' }); }
  catch (e) { toast(String(e)); }
}

async function init() {
  try { info = await invoke('app_info'); } catch {}
  try {
    const raw = await invoke('load_config');
    cfg = mergeConfig(raw ? JSON.parse(raw) : {});
  } catch (e) {
    cfg = structuredClone(DEFAULTS);
    toast('la configuración estaba dañada; se empezó de cero');
  }
  render();
  await applyMode();
  await applySystemSettings();

  await listen('rocket-show', async () => {
    closeMenu();
    if (!settingsOpen && $('#modal').hidden) { query = ''; selIndex = -1; }
    await applyMode();
    if (cfg.nivel === 'detras') {
      raisedTemp = true;
      invoke('set_level', { level: 'frente', mode: cfg.modo }).catch(() => {});
    }
  });
  await listen('tauri://blur', () => {
    if (!raisedTemp) return;
    raisedTemp = false;
    invoke('set_level', { level: cfg.nivel, mode: cfg.modo }).catch(() => {});
  });
  // Recordar dónde dejaste la ventana mediana.
  await listen('tauri://move', (ev) => {
    const p = ev.payload;
    if (cfg.modo !== 'ventana' || expanded || !p || Date.now() < applyingUntil) return;
    const pos = [Math.round(p.x), Math.round(p.y)];
    if (cfg.ventanaPos && cfg.ventanaPos[0] === pos[0] && cfg.ventanaPos[1] === pos[1]) return;
    cfg.ventanaPos = pos;
    save();
  });
  // Recordar el tamaño que le diste a la ventana mediana.
  await listen('tauri://resize', (ev) => {
    const p = ev.payload;
    if (cfg.modo !== 'ventana' || expanded || !p || !p.width || Date.now() < applyingUntil) return;
    cfg.ventanaSize = [Math.round(p.width), Math.round(p.height)];
    save();
  });
  await listen('rocket-settings', () => openSettings());
  await listen('tauri://drag-enter', () => { $('#drop').hidden = false; });
  await listen('tauri://drag-leave', () => { $('#drop').hidden = true; });
  await listen('tauri://drag-drop', (ev) => {
    $('#drop').hidden = true;
    const paths = (ev.payload && ev.payload.paths) || [];
    let group;
    const pos = ev.payload && ev.payload.position;
    if (pos) {
      const dpr = window.devicePixelRatio || 1;
      const el = document.elementFromPoint(pos.x / dpr, pos.y / dpr);
      const tab = el && el.closest('.tab');
      if (tab) group = tab.dataset.group === ALL ? null : tab.dataset.group;
    }
    addPaths(paths, group);
  });

  document.body.classList.remove('boot');
  if (!info.started_hidden) await invoke('show_main').catch(() => {});
  if (cfg.buscarActualizaciones) setTimeout(() => checkUpdates(false), 5000);
}

// ------------------------------------------------------------------ vista previa en navegador (sin Tauri)
function mockInvoke(cmd, args) {
  const demo = {
    schema: 1, groups: ['trabajo', 'liceo', 'música'], activeGroup: '__all__',
    items: ['Blender 5.2', 'Cursor', 'Visual Studio Code', 'ELEGOO SatelLite', 'Liceo - Brave', 'Luis S. - Brave', 'Onda', 'Orbita Profesor', 'Visor', 'rekordbox 7']
      .map((n, i) => ({ id: 'd' + i, name: n, target: 'C:\\demo\\' + n + '.lnk', group: [null, 'trabajo', 'trabajo', null, 'liceo', null, 'música', 'liceo', 'liceo', 'música'][i], uses: 10 - i }))
      .concat([{ id: 'w1', name: 'github.com', target: 'https://github.com', group: 'trabajo', uses: 3 }]),
  };
  const q = new URLSearchParams(location.search);
  if (q.get('modo')) demo.modo = q.get('modo');
  if (q.get('borde')) demo.borde = q.get('borde');
  if (q.get('tema')) demo.tema = q.get('tema');
  if (q.get('vacio')) demo.items = [];
  switch (cmd) {
    case 'app_info': return Promise.resolve({ version: '0.1.0', started_hidden: false });
    case 'load_config': return Promise.resolve(JSON.stringify(demo));
    case 'get_icon': return Promise.resolve(null);
    case 'get_autostart': return Promise.resolve(false);
    case 'check_update': return Promise.resolve(null);
    default: console.log('[mock]', cmd, args); return Promise.resolve(null);
  }
}

init();
if (!TAURI && new URLSearchParams(location.search).get('ajustes')) setTimeout(() => openSettings(), 300);
