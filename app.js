'use strict';

const STORAGE_KEY = 'webbingComparison.custom.v1';
const STATE_KEY = 'webbingComparison.state.v1';
const SLOT_COUNT = 8;
const DASHES = [[], [8, 4], [2, 3], [10, 3, 2, 3]]; // secondary encoding once colors run out

let builtIn = [];
let custom = [];
let selected = new Set();
const slotOf = new Map(); // id -> slot index; color follows the webbing, not its rank
let sort = { key: 'name', dir: 1 };
let chart;

const $ = (id) => document.getElementById(id);

// ---------- interpolation ----------

/** Sorted, deduplicated points, optionally anchored at (0,0). */
function prepPoints(points, anchor) {
  const map = new Map();
  for (const [x, y] of points) map.set(+x, +y);
  if (anchor && !map.has(0)) map.set(0, 0);
  return [...map.entries()].sort((a, b) => a[0] - b[0]);
}

/**
 * Elongation at force x.
 * Returns { y, kind } with kind = 'measured' | 'interpolated' | 'extrapolated', or null.
 */
function valueAt(pts, x, allowExtrapolate) {
  if (!pts.length) return null;
  const exact = pts.find((p) => p[0] === x);
  if (exact) return { y: exact[1], kind: 'measured' };
  if (pts.length === 1) return null;
  const first = pts[0], last = pts[pts.length - 1];
  let a, b, kind;
  if (x < first[0]) {
    if (!allowExtrapolate) return null;
    [a, b, kind] = [pts[0], pts[1], 'extrapolated'];
  } else if (x > last[0]) {
    if (!allowExtrapolate) return null;
    [a, b, kind] = [pts[pts.length - 2], pts[pts.length - 1], 'extrapolated'];
  } else {
    const i = pts.findIndex((p) => p[0] > x);
    [a, b, kind] = [pts[i - 1], pts[i], 'interpolated'];
  }
  const t = (x - a[0]) / (b[0] - a[0]);
  return { y: Math.max(0, a[1] + t * (b[1] - a[1])), kind };
}

function curveFor(w, xMin, xMax, opts) {
  const pts = prepPoints(w.points, opts.anchor);
  const isMeasured = new Set(w.points.map((p) => +p[0]));
  const xs = new Set();
  const step = 0.5;
  for (let x = xMin; x <= xMax + 1e-9; x += step) xs.add(+x.toFixed(4));
  for (const [x] of pts) if (x >= xMin && x <= xMax) xs.add(x);
  const data = [];
  for (const x of [...xs].sort((a, b) => a - b)) {
    const v = valueAt(pts, x, opts.extrapolate);
    if (!v) continue;
    const kind = isMeasured.has(x) ? 'measured' : v.kind === 'measured' ? 'interpolated' : v.kind;
    data.push({ x, y: +v.y.toFixed(3), kind });
  }
  return data;
}

function estimate(w, x) {
  const v = valueAt(prepPoints(w.points, opts().anchor), x, opts().extrapolate);
  if (!v) return null;
  const measured = w.points.some((p) => +p[0] === x);
  return { y: v.y, est: !measured };
}

// ---------- state ----------

const allWebbings = () => [...builtIn, ...custom];
const opts = () => ({ extrapolate: $('extrapolate').checked, anchor: $('originAnchor').checked });

function loadCustom() {
  try { custom = JSON.parse(localStorage.getItem(STORAGE_KEY)) || []; } catch { custom = []; }
}
function saveCustom() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(custom)); } catch {}
}
function saveState() {
  try {
    localStorage.setItem(STATE_KEY, JSON.stringify({
      selected: [...selected], xMin: $('xMin').value, xMax: $('xMax').value,
      extrapolate: $('extrapolate').checked, anchor: $('originAnchor').checked,
      search: $('search').value, supplier: $('supplierFilter').value,
      availableOnly: $('availableOnly').checked, selectedOnly: $('selectedOnly').checked,
    }));
  } catch {}
}
function loadState() {
  try {
    const s = JSON.parse(localStorage.getItem(STATE_KEY));
    if (!s) return false;
    $('xMin').value = s.xMin; $('xMax').value = s.xMax;
    $('extrapolate').checked = s.extrapolate; $('originAnchor').checked = s.anchor;
    $('search').value = s.search || '';
    $('availableOnly').checked = !!s.availableOnly; $('selectedOnly').checked = !!s.selectedOnly;
    renderSupplierOptions();
    $('supplierFilter').value = s.supplier || '';
    if ($('supplierFilter').selectedIndex < 0) $('supplierFilter').value = '';
    s.selected.forEach(select);
    return true;
  } catch { return false; }
}

function select(id) {
  if (!allWebbings().some((w) => w.id === id)) return;
  selected.add(id);
  if (!slotOf.has(id)) {
    const used = new Set(slotOf.values());
    let slot = 0;
    while (used.has(slot)) slot++;
    slotOf.set(id, slot);
  }
}
function deselect(id) { selected.delete(id); slotOf.delete(id); }

function styleFor(id) {
  const slot = slotOf.get(id) ?? 0;
  const color = getComputedStyle(document.documentElement).getPropertyValue(`--s${(slot % SLOT_COUNT) + 1}`).trim();
  const dash = DASHES[Math.floor(slot / SLOT_COUNT) % DASHES.length];
  return { color, dash };
}

// ---------- chart ----------

function css(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }

function renderChart() {
  let xMin = parseFloat($('xMin').value), xMax = parseFloat($('xMax').value);
  if (!(xMax > xMin)) { xMin = 1; xMax = 10; }
  const o = opts();
  const surface = css('--surface');

  const datasets = allWebbings().filter((w) => selected.has(w.id)).map((w) => {
    const { color, dash } = styleFor(w.id);
    const data = curveFor(w, xMin, xMax, o);
    return {
      label: w.name,
      data,
      borderColor: color,
      backgroundColor: color,
      borderWidth: 2,
      borderDash: dash,
      tension: 0,
      pointRadius: data.map((d) => (d.kind === 'measured' ? 4 : 0)),
      pointHoverRadius: 6,
      pointBorderColor: surface,
      pointBorderWidth: 2,
      segment: {
        borderDash: (ctx) => {
          const a = data[ctx.p0DataIndex], b = data[ctx.p1DataIndex];
          return a.kind === 'extrapolated' || b.kind === 'extrapolated' ? [5, 5] : dash.length ? dash : undefined;
        },
      },
    };
  });

  $('emptyMsg').hidden = datasets.length > 0;

  const grid = css('--grid'), muted = css('--muted'), ink2 = css('--ink-2');
  const config = {
    type: 'line',
    data: { datasets },
    options: {
      maintainAspectRatio: false,
      animation: false,
      parsing: false,
      interaction: { mode: 'x', intersect: false },
      scales: {
        x: {
          type: 'linear', min: xMin, max: xMax,
          title: { display: true, text: 'Force (kN)', color: ink2 },
          grid: { color: grid }, ticks: { color: muted, stepSize: 1 }, border: { color: css('--axis') },
        },
        y: {
          beginAtZero: true,
          title: { display: true, text: 'Elongation (%)', color: ink2 },
          grid: { color: grid }, ticks: { color: muted }, border: { color: css('--axis') },
        },
      },
      plugins: {
        legend: {
          position: 'bottom',
          labels: { color: ink2, usePointStyle: true, pointStyle: 'line', boxWidth: 24 },
        },
        tooltip: {
          filter: (item) => Number.isInteger(item.raw.x * 2), // grid points only, avoid duplicates
          itemSort: (a, b) => b.raw.y - a.raw.y,
          callbacks: {
            title: (items) => items.length ? `${items[0].raw.x} kN` : '',
            label: (item) => {
              const k = item.raw.kind;
              const tag = k === 'measured' ? '' : k === 'interpolated' ? ' (interp.)' : ' (extrap.)';
              return ` ${item.dataset.label}: ${item.raw.y.toFixed(2)} %${tag}`;
            },
          },
        },
      },
    },
  };

  if (chart) { chart.data = config.data; chart.options = config.options; chart.update(); }
  else chart = new Chart($('chart'), config);
}

// ---------- table ----------

const NO_SUPPLIER = '__none__';
const supplierOf = (w) => w.supplier || '';

function renderSupplierOptions() {
  const sel = $('supplierFilter');
  const current = sel.value;
  const counts = new Map();
  for (const w of allWebbings()) {
    const k = supplierOf(w) || NO_SUPPLIER;
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  const names = [...counts.keys()].filter((k) => k !== NO_SUPPLIER).sort((a, b) => a.localeCompare(b));
  sel.innerHTML = '';
  sel.add(new Option(`All suppliers (${allWebbings().length})`, ''));
  for (const n of names) sel.add(new Option(`${n} (${counts.get(n)})`, n));
  if (counts.has(NO_SUPPLIER)) sel.add(new Option(`Unknown supplier (${counts.get(NO_SUPPLIER)})`, NO_SUPPLIER));
  sel.value = [...sel.options].some((o) => o.value === current) ? current : '';

  const dl = $('supplierList');
  dl.innerHTML = '';
  for (const n of names) dl.appendChild(new Option(n));
}

function matchesFilters(w) {
  const q = $('search').value.trim().toLowerCase();
  if (q) {
    const hay = `${w.name} ${supplierOf(w)} ${w.note || ''}`.toLowerCase();
    if (!q.split(/\s+/).every((t) => hay.includes(t))) return false;
  }
  const sup = $('supplierFilter').value;
  if (sup === NO_SUPPLIER ? supplierOf(w) : sup && supplierOf(w) !== sup) return false;
  if ($('availableOnly').checked && w.available !== true && !w.custom) return false;
  if ($('selectedOnly').checked && !selected.has(w.id)) return false;
  return true;
}

function fmt(n, d = 1) { return n == null || n === '' || Number.isNaN(n) ? '–' : (+n).toFixed(d).replace(/\.0+$/, ''); }

function renderTable() {
  const visible = allWebbings().filter(matchesFilters);
  const rows = visible.map((w) => ({
    w, name: w.name.toLowerCase(), supplier: supplierOf(w).toLowerCase() || '\uffff', weight: w.weight ?? -1, mbs: w.mbs ?? -1, n: w.points.length,
    e5v: estimate(w, 5), e10v: estimate(w, 10),
  }));
  rows.forEach((r) => { r.e5 = r.e5v ? r.e5v.y : Infinity; r.e10 = r.e10v ? r.e10v.y : Infinity; });
  rows.sort((a, b) => ((a[sort.key] < b[sort.key] ? -1 : a[sort.key] > b[sort.key] ? 1 : 0) * sort.dir) || a.name.localeCompare(b.name));

  $('count').textContent = `${visible.length} of ${allWebbings().length} shown · ${selected.size} selected`;
  $('noMatch').hidden = visible.length > 0;

  document.querySelectorAll('th[data-sort]').forEach((th) => {
    th.classList.toggle('sorted', th.dataset.sort === sort.key);
    th.classList.toggle('desc', th.dataset.sort === sort.key && sort.dir < 0);
  });

  const tb = document.querySelector('#table tbody');
  tb.innerHTML = '';
  for (const r of rows) {
    const w = r.w, on = selected.has(w.id);
    const tr = document.createElement('tr');
    const cell = (v, cls = '') => { const td = document.createElement('td'); td.className = cls; td.textContent = v; return td; };
    const estCell = (e) => cell(e ? fmt(e.y, 2) : '–', 'num' + (e && e.est ? ' est' : ''));

    const cb = document.createElement('td');
    const input = document.createElement('input');
    input.type = 'checkbox'; input.checked = on; input.setAttribute('aria-label', `Show ${w.name}`);
    cb.appendChild(input);
    if (on) {
      const { color, dash } = styleFor(w.id);
      const sw = document.createElement('span');
      sw.className = 'swatch';
      sw.style.borderTopColor = color;
      if (dash.length) sw.style.borderTopStyle = 'dashed';
      cb.appendChild(sw);
    }

    const name = cell(w.name);
    if (w.custom) name.insertAdjacentHTML('beforeend', '<span class="tag">custom</span>');
    if (w.note) { const t = document.createElement('span'); t.className = 'tag'; t.textContent = w.note; name.appendChild(t); }

    if (w.available === false) {
      tr.classList.add('unavail');
      const t = document.createElement('span'); t.className = 'tag'; t.textContent = 'unavailable'; name.appendChild(t);
    }

    const sup = document.createElement('td');
    if (w.url) {
      const a = document.createElement('a');
      a.href = w.url; a.target = '_blank'; a.rel = 'noopener';
      a.textContent = supplierOf(w) || 'Shop';
      a.title = 'Open product page';
      a.addEventListener('click', (e) => e.stopPropagation());
      sup.appendChild(a);
    } else sup.textContent = supplierOf(w) || '–';

    const actions = document.createElement('td');
    if (w.custom) {
      for (const [label, fn] of [['Edit', () => startEdit(w)], ['Delete', (btn) => removeCustom(w.id, btn)]]) {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'link'; b.textContent = label;
        b.addEventListener('click', (e) => { e.stopPropagation(); fn(b); });
        actions.appendChild(b);
      }
    }

    tr.append(cb, name, sup, cell(fmt(w.weight), 'num'), cell(fmt(w.mbs), 'num'), cell(w.points.length, 'num'),
      estCell(r.e5v), estCell(r.e10v), actions);
    tr.addEventListener('click', () => toggle(w.id));
    tb.appendChild(tr);
  }
}

function toggle(id) {
  selected.has(id) ? deselect(id) : select(id);
  refresh();
}

function refresh() { renderSupplierOptions(); renderTable(); renderChart(); saveState(); }

// ---------- custom webbings ----------

function parsePoints(text) {
  const pts = [];
  const lines = text.split(/\n/).map((l) => l.trim()).filter(Boolean);
  for (const [i, line] of lines.entries()) {
    const nums = line.split(/[\s,;\t]+/).filter(Boolean).map((s) => parseFloat(s.replace(/'/g, '')));
    if (nums.length !== 2 || nums.some((n) => !Number.isFinite(n))) throw new Error(`Line ${i + 1}: expected "kN, %" but got "${line}"`);
    if (nums[0] < 0 || nums[1] < 0) throw new Error(`Line ${i + 1}: values must not be negative`);
    pts.push(nums);
  }
  if (!pts.length) throw new Error('Enter at least one data point.');
  const xs = pts.map((p) => p[0]);
  if (new Set(xs).size !== xs.length) throw new Error('Each force value (kN) may appear only once.');
  return pts.sort((a, b) => a[0] - b[0]);
}

function numOrNull(v) { const n = parseFloat(v); return Number.isFinite(n) ? n : null; }

function onSubmit(e) {
  e.preventDefault();
  const err = $('formErr');
  err.hidden = true;
  let points;
  try { points = parsePoints($('fPoints').value); } catch (ex) { err.textContent = ex.message; err.hidden = false; return; }
  if (points.length === 1 && !opts().anchor) {
    err.textContent = 'With only one point, keep "Assume 0 % at 0 kN" on, or add more points.';
    err.hidden = false;
  }
  const editId = $('editId').value;
  const w = {
    id: editId || `custom-${Date.now().toString(36)}`,
    name: $('fName').value.trim(),
    supplier: $('fSupplier').value.trim() || null,
    weight: numOrNull($('fWeight').value),
    mbs: numOrNull($('fMbs').value),
    points,
    custom: true,
  };
  if (editId) custom = custom.map((c) => (c.id === editId ? w : c));
  else custom.push(w);
  saveCustom();
  select(w.id);
  resetForm();
  refresh();
}

function startEdit(w) {
  $('editId').value = w.id;
  $('fName').value = w.name;
  $('fSupplier').value = w.supplier || '';
  $('fWeight').value = w.weight ?? '';
  $('fMbs').value = w.mbs ?? '';
  $('fPoints').value = w.points.map((p) => p.join(', ')).join('\n');
  $('formTitle').textContent = `Edit "${w.name}"`;
  $('submitBtn').textContent = 'Save changes';
  $('cancelEdit').hidden = false;
  $('form').scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function resetForm() {
  $('form').reset();
  $('editId').value = '';
  $('formTitle').textContent = 'Add your own webbing';
  $('submitBtn').textContent = 'Add webbing';
  $('cancelEdit').hidden = true;
}

function removeCustom(id, btn) {
  const w = custom.find((c) => c.id === id);
  // two-step confirm without dialogs
  if (btn && btn.dataset.confirm !== '1') {
    btn.dataset.confirm = '1';
    btn.textContent = `Delete ${w.name}?`;
    setTimeout(() => { if (btn.isConnected) { btn.dataset.confirm = ''; btn.textContent = 'Delete'; } }, 3000);
    return;
  }
  custom = custom.filter((c) => c.id !== id);
  deselect(id);
  saveCustom();
  if ($('editId').value === id) resetForm();
  refresh();
}

function exportCustom() {
  const blob = new Blob([JSON.stringify({ webbings: custom.map(({ custom: _, ...w }) => w) }, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'my-webbings.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function importCustom(file) {
  const err = $('formErr');
  err.hidden = true;
  try {
    const json = JSON.parse(await file.text());
    const list = Array.isArray(json) ? json : json.webbings;
    if (!Array.isArray(list)) throw new Error('Expected { "webbings": [...] }');
    for (const w of list) {
      if (!w.name || !Array.isArray(w.points)) throw new Error('Each webbing needs "name" and "points".');
      const item = {
        id: `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        name: String(w.name), supplier: w.supplier ? String(w.supplier) : null, weight: numOrNull(w.weight), mbs: numOrNull(w.mbs),
        points: parsePoints(w.points.map((p) => p.join(',')).join('\n')), custom: true,
      };
      custom.push(item);
      select(item.id);
    }
    saveCustom();
    refresh();
  } catch (ex) {
    err.textContent = `Import failed: ${ex.message}`;
    err.hidden = false;
  }
}

// ---------- boot ----------

async function init() {
  loadCustom();
  try {
    const res = await fetch('data/webbings.json', { cache: 'no-store' });
    builtIn = (await res.json()).webbings;
  } catch (ex) {
    $('emptyMsg').hidden = false;
    $('emptyMsg').textContent = 'Could not load data/webbings.json. Serve this folder over HTTP (e.g. "python3 -m http.server") instead of opening the file directly.';
    console.error(ex);
  }

  renderSupplierOptions();
  if (!loadState()) ['jelly-pro', 'green', 'heavy', 'bc-pharao'].forEach(select);

  document.querySelectorAll('th[data-sort]').forEach((th) => th.addEventListener('click', () => {
    const k = th.dataset.sort;
    sort = { key: k, dir: sort.key === k ? -sort.dir : 1 };
    renderTable();
  }));
  $('selAll').addEventListener('click', () => { allWebbings().filter(matchesFilters).forEach((w) => select(w.id)); refresh(); });
  $('selNone').addEventListener('click', () => { [...selected].forEach(deselect); refresh(); });
  $('search').addEventListener('input', () => { renderTable(); saveState(); });
  ['supplierFilter', 'availableOnly', 'selectedOnly'].forEach((id) => $(id).addEventListener('change', () => { renderTable(); saveState(); }));
  ['xMin', 'xMax'].forEach((id) => $(id).addEventListener('change', refresh));
  ['extrapolate', 'originAnchor'].forEach((id) => $(id).addEventListener('change', refresh));
  $('form').addEventListener('submit', onSubmit);
  $('cancelEdit').addEventListener('click', resetForm);
  $('exportBtn').addEventListener('click', exportCustom);
  $('importFile').addEventListener('change', (e) => { if (e.target.files[0]) importCustom(e.target.files[0]); e.target.value = ''; });

  refresh();
}

init();
