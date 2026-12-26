const $ = id => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const ICONS = {
  all: 'M12 2 3 6.8v10.4L12 22l9-4.8V6.8zm0 2.4 5.9 3.1L12 10.7 6.1 7.5z',
  folders: 'M3 6a2 2 0 0 1 2-2h4.6l2.2 2.4H19a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  unsorted: 'M5 3h14l3 11v5a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-5zm1.6 2.4L4.5 13.5H9a3 3 0 0 0 6 0h4.5l-2.1-8.1z',
  hidden: 'M12 5C6.5 5 2.6 9.3 1.2 12c1.4 2.700 5.3 7 10.8 7s9.400-4.3 10.800-7C21.4 9.3 17.5 5 12 5zm0 11a4 4 0 1 1 0-8 4 4 0 0 1 0 8zM4 2.5 21.5 20 20 21.5 2.5 4z',
};
function icon(name) {
  const ns = 'http://www.w3.org/2000/svg', s = document.createElementNS(ns, 'svg'), p = document.createElementNS(ns, 'path');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true');
  p.setAttribute('d', ICONS[name]); p.setAttribute('fill-rule', 'evenodd');
  s.append(p); return s;
}
const S = { type: '', folders: [], assets: [], byId: new Map(), view: 'unsorted', list: [], sel: new Set(), anchor: null, cur: null, last: null, undo: [], connected: false };

async function api(path, body) {
  const r = await fetch(path, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j;
}
let toastTimer;
function toast(text) { $('toast').textContent = text; $('toast').hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('toast').hidden = true; }, 3500); }
const guard = fn => async (...a) => { try { return await fn(...a); } catch (e) { toast(e.message); } };

// ---------- folders ----------
const kids = id => S.folders.filter(f => f.parent_id === id);
const folder = id => S.folders.find(f => f.id === id);
function pathOf(id) { const p = []; for (let f = folder(id); f; f = folder(f.parent_id)) p.unshift(f.name); return p.join(' / '); }

function inView(a, view) {
  if (view === 'folders') return false;
  if (view === 'hidden') return !!a.hidden;
  if (a.hidden) return false;
  if (view === 'all') return true;
  if (view === 'unsorted') return a.folder_id === null;
  return a.folder_id === view; // direct assets only, not those in subfolders
}

function drawTree() {
  const direct = new Map();
  let all = 0, hidden = 0;
  for (const a of S.assets) {
    if (a.hidden) { hidden++; continue; }
    all++;
    direct.set(a.folder_id, (direct.get(a.folder_id) || 0) + 1);
  }
  const item = (view, name, count, depth = 0) => {
    const b = el('button', `f d${Math.min(depth, 4)}${S.view === view ? ' on' : ''}`);
    if (typeof view === 'number') {
      b.append(el('span', 'tw'));
      if (kids(view).length) b.setAttribute('aria-expanded', 'true');
    } else { const i = el('span', 'ic'); i.append(icon(view)); b.append(i); }
    b.append(el('span', 'nm', name), el('small', '', count.toLocaleString()));
    b.dataset.view = view;
    b.title = name;
    return b;
  };
  $('views').replaceChildren(item('all', 'All assets', all), item('unsorted', 'Unsorted', direct.get(null) || 0), item('folders', 'Folders', S.folders.length), item('hidden', 'Hidden', hidden));
  const out = [];
  const walk = (parent, depth) => {
    for (const f of kids(parent)) {
      const b = item(f.id, f.name, direct.get(f.id) || 0, depth);
      b.draggable = true;
      b.title = `${pathOf(f.id)}\nDouble-click: rename. Right-click: menu.`;
      out.push(b);
      walk(f.id, depth + 1);
    }
  };
  walk(null, 0);
  $('tree').replaceChildren(...out);
  applyClosed();
}

// Closed folders. Rows are only hidden, not rebuilt, so that a drag in progress continues.
let closed = new Set();
try { closed = new Set(JSON.parse(localStorage.closed || '[]')); } catch { /* start with all folders open */ }
function applyClosed() {
  const parents = S.folders.filter(f => kids(f.id).length);
  const covers = new Set(); // closed folders that hide the open view
  if (typeof S.view === 'number') for (let f = folder(folder(S.view)?.parent_id); f; f = folder(f.parent_id)) if (closed.has(f.id)) covers.add(f.id);
  for (const b of $('tree').children) {
    const id = viewOf(b);
    let hidden = false;
    for (let f = folder(folder(id)?.parent_id); f; f = folder(f.parent_id)) if (closed.has(f.id)) hidden = true;
    b.hidden = hidden;
    if (b.hasAttribute('aria-expanded')) b.setAttribute('aria-expanded', String(!closed.has(id)));
    b.classList.toggle('has', covers.has(id));
  }
  $('toggleAll').hidden = !parents.length;
  $('toggleAll').textContent = parents.some(f => !closed.has(f.id)) ? 'Collapse all' : 'Expand all';
}
function setClosed(ids, shut) {
  for (const id of ids) shut ? closed.add(id) : closed.delete(id);
  localStorage.closed = JSON.stringify([...closed].filter(id => folder(id)));
  applyClosed();
}
function reveal(id) { const up = []; for (let f = folder(folder(id)?.parent_id); f; f = folder(f.parent_id)) up.push(f.id); setClosed(up, false); }
$('toggleAll').onclick = () => {
  const parents = S.folders.filter(f => kids(f.id).length).map(f => f.id);
  setClosed(parents, parents.some(id => !closed.has(id)));
};

function ask(text, value) {
  return new Promise(done => {
    $('askText').textContent = text;
    $('askInput').hidden = value === undefined;
    $('askInput').value = value ?? '';
    const d = $('ask');
    d.returnValue = '';
    d.onclose = () => done(d.returnValue !== 'ok' ? null : value === undefined ? true : $('askInput').value.trim() || null);
    d.showModal();
    (value === undefined ? $('askYes') : $('askInput')).focus();
    $('askInput').select();
  });
}
$('askNo').onclick = () => $('ask').close('');

const newFolder = guard(async (parent = typeof S.view === 'number' ? S.view : null) => {
  const name = await ask(parent ? `New folder in ${pathOf(parent)}` : 'New folder', '');
  if (!name) return;
  const made = await api('/api/folders', { name, parent_id: parent });
  await load();
  reveal(made.id);
});
$('newFolder').onclick = () => newFolder();

const viewOf = b => { const v = b.dataset.view; return /^\d+$/.test(v) ? Number(v) : v; };
document.querySelector('aside').addEventListener('click', e => {
  const b = e.target.closest('.f');
  if (b?.hasAttribute('aria-expanded') && e.target.closest('.tw')) return setClosed([viewOf(b)], !closed.has(viewOf(b)));
  if (!b || viewOf(b) === S.view) return; // keep the node, so that a double-click works
  S.view = viewOf(b); S.sel.clear(); S.cur = S.anchor = null; draw(true);
});
const rename = guard(async id => {
  const name = await ask('Rename folder', folder(id).name);
  if (name) { await api('/api/folders/update', { id, name }); await load(); }
});
const remove = guard(async id => {
  if (!await ask(`Delete folder "${folder(id).name}"? Its contents go up one level. No assets are deleted.`)) return;
  await api('/api/folders/delete', { id });
  if (S.view === id) S.view = 'unsorted';
  if (S.last === id) S.last = null;
  S.undo = [];
  await load();
});
const moveFolder = guard(async (id, parent) => {
  if (folder(id).parent_id === parent) return;
  await api('/api/folders/update', { id, parent_id: parent });
  await load();
  reveal(id);
  toast(`Moved to ${parent === null ? 'the top level' : pathOf(parent)}`);
});
$('tree').addEventListener('dblclick', e => { const b = e.target.closest('.f'); if (b && !e.target.closest('.tw')) rename(viewOf(b)); });

// right-click menu
const menu = $('menu');
function closeMenu() { menu.hidden = true; document.querySelector('.f.menu')?.classList.remove('menu'); }
document.addEventListener('contextmenu', e => {
  const b = e.target.closest('#tree .f, .card'); if (!b) return;
  e.preventDefault();
  closeMenu();
  const id = viewOf(b);
  menu.replaceChildren(...[
    ['Rename', () => rename(id)],
    ['New subfolder', () => newFolder(id)],
    ['Move to another folder', () => palette(id)],
    ['Delete', () => remove(id)],
  ].map(([text, run]) => { const i = el('button', '', text); i.setAttribute('role', 'menuitem'); i.onclick = () => { closeMenu(); run(); }; return i; }));
  b.classList.add('menu');
  menu.hidden = false;
  const at = e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : { x: b.getBoundingClientRect().left + 20, y: b.getBoundingClientRect().bottom };
  menu.style.left = `${Math.min(at.x, innerWidth - menu.offsetWidth - 8)}px`;
  menu.style.top = `${Math.min(at.y, innerHeight - menu.offsetHeight - 8)}px`;
  menu.firstChild.focus();
});
addEventListener('pointerdown', e => { if (!menu.contains(e.target)) closeMenu(); });
addEventListener('blur', closeMenu);
$('tree').addEventListener('scroll', closeMenu);

// ---------- grid ----------
const dayKey = a => new Date((a.created_at || 0) * 1000).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const label = a => a.title || a.file_name || a.id;
function thumbs(a) {
  const own = a.url.match(/^(https:\/\/[^/]+)(\/user_[^/]+\/hf_[^/?]+)\.(\w+)$/);
  if (a.type === 'image') return own ? [`${own[1]}${own[2]}_min.webp`, a.url] : [a.url];
  if (a.type === 'video' && own) return [`https://cdn.higgsfield.ai${own[2]}_thumbnail.webp`];
  return [];
}
function cell(a) {
  const c = el('div', 'c');
  c.dataset.id = a.id; c.draggable = true; c.title = `${label(a)}\n${a.model || a.source}`;
  const tries = thumbs(a);
  const none = () => c.prepend(el('span', 'none', label(a)));
  if (tries.length) {
    const img = el('img'); img.loading = 'lazy'; img.decoding = 'async'; img.alt = '';
    img.onerror = () => { const next = tries.shift(); if (next) img.src = next; else { img.remove(); none(); } };
    img.src = tries.shift();
    c.append(img);
  } else none();
  if (a.type !== 'image') c.append(el('em', '', a.type || 'file'));
  if (S.sel.has(a.id)) c.classList.add('sel');
  if (S.cur === a.id) c.classList.add('cur');
  return c;
}

let shown = 0, lastDay = null, cells = null;
const grid = $('grid');
function more(n = 200) {
  const end = Math.min(S.list.length, shown + n);
  for (; shown < end; shown++) {
    const a = S.list[shown], day = dayKey(a);
    if (day !== lastDay) {
      const h = el('h3', 'day', day), b = el('button', '', 'Select day');
      b.dataset.day = day; h.append(b);
      cells = el('div', 'cells'); grid.append(h, cells); lastDay = day;
    }
    cells.append(cell(a));
  }
}
grid.addEventListener('scroll', () => { if (grid.scrollTop + grid.clientHeight > grid.scrollHeight - 1500) more(); }, { passive: true });

function draw(top) {
  const text = $('search').value.trim().toLowerCase(), type = S.type, model = $('model').value, source = $('source').value;
  S.list = S.assets.filter(a => inView(a, S.view) && (!type || a.type === type) && (!model || a.model === model) && (!source || a.source === source)
    && (!text || `${a.title || ''} ${a.file_name || ''} ${a.model || ''}`.toLowerCase().includes(text)));
  const visible = new Set(S.list.map(a => a.id));
  for (const id of S.sel) if (!visible.has(id)) S.sel.delete(id);
  if (!visible.has(S.cur)) S.cur = null;
  if (!visible.has(S.anchor)) S.anchor = null;
  const y = top ? 0 : grid.scrollTop, want = top ? 200 : Math.max(200, shown);
  shown = 0; lastDay = null; cells = null;
  grid.replaceChildren();
  $('title').textContent = typeof S.view === 'number' ? pathOf(S.view) : { all: 'All assets', unsorted: 'Unsorted', folders: 'Folders', hidden: 'Hidden' }[S.view];
  const cards = S.view === 'folders';
  for (const id of ['model', 'source']) $(id).hidden = cards;
  document.querySelector('.tabs').hidden = cards;
  if (cards) drawCards(text);
  else if (S.list.length) more(want);
  else grid.append(el('p', 'empty', !S.assets.length ? (S.connected ? 'No assets yet. Select "Sync new assets".' : 'Connect your Higgsfield account to load your assets.')
    : S.view === 'unsorted' && !text && !type && !model && !source ? 'All assets are in folders.'
    : typeof S.view === 'number' && !text && !type && !model && !source ? 'No assets directly in this folder.' : 'No assets match this view.'));
  grid.scrollTop = y;
  drawTree(); marks();
}
// Folder cards. The preview uses only assets that are directly in the folder.
function drawCards(text) {
  const list = S.folders.filter(f => (text ? pathOf(f.id).toLowerCase().includes(text) : f.parent_id === null));
  if (!list.length) return grid.append(el('p', 'empty', text ? 'No folders match this search.' : 'No folders yet. Press N to create one.'));
  const inside = new Map();
  for (const a of S.assets) if (!a.hidden && a.folder_id !== null) inside.has(a.folder_id) ? inside.get(a.folder_id).push(a) : inside.set(a.folder_id, [a]);
  const wrap = el('div', 'cards');
  for (const f of list) {
    const all = inside.get(f.id) || [], pics = all.filter(a => thumbs(a).length).slice(0, 3), subs = kids(f.id).length;
    const c = el('button', 'card'), m = el('div', `mosaic n${pics.length}`), row = el('div', 'row');
    c.dataset.view = f.id; c.title = pathOf(f.id);
    if (!pics.length) { const s = el('span'); s.append(icon('folders')); m.append(s); }
    for (const a of pics) {
      const s = el('span'), img = el('img'), tries = thumbs(a);
      img.loading = 'lazy'; img.alt = '';
      img.onerror = () => { const next = tries.shift(); if (next) img.src = next; else img.remove(); };
      img.src = tries.shift();
      s.append(img); m.append(s);
    }
    row.append(el('b', '', text ? pathOf(f.id) : f.name), el('span', '', `${all.length.toLocaleString()}${subs ? ` + ${subs} subfolder${subs > 1 ? 's' : ''}` : ''}`));
    c.append(m, row); wrap.append(c);
  }
  grid.append(wrap);
}
function marks() {
  for (const c of grid.querySelectorAll('.c')) { c.classList.toggle('sel', S.sel.has(c.dataset.id)); c.classList.toggle('cur', c.dataset.id === S.cur); }
  $('bar').hidden = !S.sel.size;
  $('selCount').textContent = `${S.sel.size.toLocaleString()} selected`;
  $('again').hidden = !folder(S.last);
  $('again').firstChild.textContent = S.last ? `To ${folder(S.last)?.name} ` : '';
  $('hide').firstChild.textContent = S.view === 'hidden' ? 'Show ' : 'Hide ';
}
const indexOf = id => S.list.findIndex(a => a.id === id);
function range(from, to) { const [i, j] = [indexOf(from), indexOf(to)].sort((x, y) => x - y); for (let k = Math.max(i, 0); k <= j; k++) S.sel.add(S.list[k].id); }

grid.addEventListener('click', e => {
  const card = e.target.closest('.card');
  if (card) { S.view = viewOf(card); reveal(S.view); return draw(true); }
  const d = e.target.closest('[data-day]');
  if (d) { for (const a of S.list) if (dayKey(a) === d.dataset.day) S.sel.add(a.id); return marks(); }
  const c = e.target.closest('.c');
  if (!c) return;
  const id = c.dataset.id;
  if (e.shiftKey && S.anchor) range(S.anchor, id);
  else { S.sel.has(id) ? S.sel.delete(id) : S.sel.add(id); S.anchor = id; }
  S.cur = id; marks();
});
grid.addEventListener('dblclick', e => { const c = e.target.closest('.c'); if (c) view(c.dataset.id); });

// ---------- actions ----------
async function change(ids, patch, text) {
  if (!ids.length) return;
  const before = ids.map(id => { const a = S.byId.get(id); return { id, folder_id: a.folder_id, hidden: a.hidden }; });
  const first = Math.min(...ids.map(indexOf).filter(i => i >= 0));
  await api('/api/assets', { items: ids.map(id => ({ id, ...patch })) });
  S.undo.push(before); if (S.undo.length > 50) S.undo.shift();
  for (const id of ids) Object.assign(S.byId.get(id), patch);
  S.sel.clear(); draw();
  if (Number.isFinite(first) && S.list.length) { S.cur = S.anchor = S.list[Math.min(first, S.list.length - 1)].id; marks(); }
  toast(`${text}. Ctrl+Z: undo`);
}
const move = guard(async (id, ids = [...S.sel]) => { if (id !== null) S.last = id; await change(ids, { folder_id: id }, `Moved ${ids.length} to ${id === null ? 'Unsorted' : pathOf(id)}`); });
const hide = guard(async () => { const show = S.view === 'hidden', ids = [...S.sel]; await change(ids, { hidden: show ? 0 : 1 }, `${show ? 'Restored' : 'Hid'} ${ids.length}`); });
const undo = guard(async () => {
  const items = S.undo.at(-1);
  if (!items) return toast('Nothing to undo');
  await api('/api/assets', { items });
  S.undo.pop();
  for (const i of items) Object.assign(S.byId.get(i.id), i);
  draw(); toast('Undone');
});
const acts = { move: () => palette(), again: () => S.sel.size && folder(S.last) && move(S.last), unsort: () => move(null), hide, clear: () => { S.sel.clear(); marks(); } };
$('bar').addEventListener('click', e => { const b = e.target.closest('[data-act]'); if (b) acts[b.dataset.act](); });

// drag assets or folders to a folder
let drag = null, hoverRow = null, hoverTimer;
document.addEventListener('dragstart', e => {
  const c = e.target.closest?.('.c'), f = e.target.closest?.('#tree .f');
  if (c) {
    if (!S.sel.has(c.dataset.id)) { S.sel.clear(); S.sel.add(c.dataset.id); marks(); }
    drag = { ids: [...S.sel] };
  } else if (f) drag = { folder: viewOf(f) };
  else return;
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', 'organizer');
});
const target = e => { const f = e.target.closest?.('.f'); return drag && f && !['all', 'folders', 'hidden'].includes(f.dataset.view) ? f : null; };
function hover(row) { // hold a drag over a closed folder to open it
  if (row === hoverRow) return;
  clearTimeout(hoverTimer); hoverRow = row;
  if (row?.getAttribute('aria-expanded') === 'false') hoverTimer = setTimeout(() => setClosed([viewOf(row)], false), 600);
}
const clearDrop = () => document.querySelectorAll('.drop').forEach(x => x.classList.remove('drop'));
document.addEventListener('dragover', e => { clearDrop(); const f = target(e); hover(f); if (f) { e.preventDefault(); f.classList.add('drop'); } });
document.addEventListener('dragend', () => { drag = null; hover(null); clearDrop(); });
document.addEventListener('drop', guard(async e => {
  const f = target(e), d = drag; clearDrop(); hover(null); drag = null;
  if (!f) return;
  e.preventDefault();
  const id = viewOf(f) === 'unsorted' ? null : viewOf(f);
  if (d.ids) return move(id, d.ids);
  if (d.folder !== id) await moveFolder(d.folder, id);
}));

// ---------- move palette ----------
let options = [], pick = 0, moving = null; // moving: the folder to move, or null to move the selected assets
const inside = (id, top) => { for (let f = folder(id); f; f = folder(f.parent_id)) if (f.id === top) return true; return false; };
function palette(folderId = null) {
  if (folderId === null && !S.sel.size) return;
  moving = folderId;
  $('ptitle').textContent = moving === null ? `Move ${S.sel.size.toLocaleString()} selected` : `Move folder "${folder(moving).name}" to`;
  $('pq').placeholder = moving === null ? 'Folder name. Use / for a subfolder' : 'Search for the new parent folder';
  $('pq').value = ''; fill(); $('palette').showModal(); $('pq').focus();
}
function fill() {
  const text = $('pq').value.trim(), low = text.toLowerCase();
  const list = S.folders.filter(f => moving === null || (!inside(f.id, moving) && f.id !== folder(moving).parent_id)).map(f => ({ id: f.id, name: pathOf(f.id) })).filter(o => low.split(/\s+/).every(w => o.name.toLowerCase().includes(w)));
  const rank = o => (o.id === S.last && !low ? 0 : folder(o.id).name.toLowerCase().startsWith(low) ? 1 : 2);
  list.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  options = list;
  if (moving !== null) {
    if (folder(moving).parent_id !== null && 'top level'.includes(low)) options.unshift({ id: null, name: 'Top level' });
    pick = 0; return paint();
  }
  const norm = s => s.toLowerCase().split('/').map(x => x.trim()).filter(Boolean).join('/');
  if (norm(text) && !S.folders.some(f => norm(pathOf(f.id)) === norm(text))) options.push({ create: text, name: `Create "${text}"` });
  pick = 0; paint();
}
function paint() {
  $('plist').replaceChildren(...options.map((o, i) => { const li = el('li', i === pick ? 'on' : '', o.name); li.onclick = () => choose(i); return li; }));
  $('plist').children[pick]?.scrollIntoView({ block: 'nearest' });
}
const choose = guard(async i => {
  const o = options[i]; if (!o) return;
  $('palette').close();
  if (moving !== null) return moveFolder(moving, o.id);
  let id = o.id;
  if (o.create) {
    id = null;
    for (const name of o.create.split('/').map(s => s.trim()).filter(Boolean)) {
      const old = kids(id).find(f => f.name.toLowerCase() === name.toLowerCase());
      if (old) { id = old.id; continue; }
      const made = await api('/api/folders', { name, parent_id: id });
      S.folders.push({ id: made.id, parent_id: id, name });
      id = made.id;
    }
    S.folders.sort((a, b) => a.name.localeCompare(b.name));
  }
  await move(id);
});
$('pq').oninput = fill;
$('pq').onkeydown = e => {
  if (e.key === 'Enter') { e.preventDefault(); choose(pick); }
  const d = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (d && options.length) { e.preventDefault(); pick = (pick + d + options.length) % options.length; paint(); }
};

// ---------- viewer ----------
function view(id) {
  const a = S.byId.get(id); if (!a) return;
  S.cur = id;
  const m = a.type === 'video' ? el('video') : a.type === 'audio' ? el('audio') : a.type === 'image' ? el('img') : el('p', '', 'No preview for this type.');
  if (m.tagName !== 'P') m.src = a.url;
  if (/VIDEO|AUDIO/.test(m.tagName)) { m.controls = true; m.autoplay = true; }
  $('media').replaceChildren(m);
  $('caption').textContent = [label(a), a.model, a.folder_id ? pathOf(a.folder_id) : 'Unsorted'].filter(Boolean).join('  |  ');
  if (a.url.startsWith('https://')) $('open').href = a.url;
  if (!$('viewer').open) $('viewer').showModal();
  marks();
}
$('viewer').addEventListener('close', () => $('media').replaceChildren());
$('viewer').addEventListener('click', e => { if (e.target === $('viewer')) $('viewer').close(); });

// ---------- keyboard ----------
function step(key, extend) {
  if (!S.list.length) return;
  const first = grid.querySelector('.cells');
  const cols = first ? getComputedStyle(first).gridTemplateColumns.split(' ').length : 1;
  const i = S.cur ? indexOf(S.cur) : -1;
  const d = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -cols, ArrowDown: cols }[key];
  const next = Math.max(0, Math.min(S.list.length - 1, i < 0 ? 0 : i + d));
  if (next >= shown) more(next - shown + 200);
  const from = S.cur; S.cur = S.list[next].id;
  if (extend) { S.anchor ??= from ?? S.cur; range(S.anchor, S.cur); } else S.anchor = S.cur;
  marks();
  grid.querySelector('.cur')?.scrollIntoView({ block: 'nearest' });
}
addEventListener('keydown', e => {
  if (!menu.hidden) {
    const items = [...menu.children], i = items.indexOf(document.activeElement), d = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (d) items[(i + d + items.length) % items.length].focus();
    else if (e.key === 'Escape' || e.key === 'Tab') closeMenu();
    if (e.key !== 'Enter' && e.key !== ' ') e.preventDefault();
    return;
  }
  if ($('viewer').open) {
    if (e.key.startsWith('Arrow') && !/VIDEO|AUDIO/.test(e.target.tagName)) { e.preventDefault(); step(e.key); view(S.cur); }
    if (e.key === ' ' && !/VIDEO|AUDIO/.test(e.target.tagName)) { e.preventDefault(); $('viewer').close(); }
    return;
  }
  if (document.querySelector('dialog[open]') || /INPUT|SELECT/.test(e.target.tagName)) { if (e.key === 'Escape') e.target.blur(); return; }
  const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
  if (mod && k === 'z') { e.preventDefault(); return undo(); }
  if (mod && k === 'a') { e.preventDefault(); for (const a of S.list) S.sel.add(a.id); return marks(); }
  if (mod || e.altKey) return;
  const row = e.target.closest?.('#tree .f[aria-expanded]');
  if (row && /^Arrow(Left|Right)$/.test(e.key)) { e.preventDefault(); return setClosed([viewOf(row)], e.key === 'ArrowLeft'); }
  if (e.key.startsWith('Arrow')) { e.preventDefault(); return step(e.key, e.shiftKey); }
  if (e.target.tagName === 'BUTTON' && (e.key === ' ' || e.key === 'Enter')) return;
  const run = {
    ' ': () => S.cur && view(S.cur), enter: () => S.cur && view(S.cur),
    x: () => { if (S.cur) { S.sel.has(S.cur) ? S.sel.delete(S.cur) : S.sel.add(S.cur); marks(); } },
    m: () => palette(), r: acts.again, u: acts.unsort, h: hide, n: () => newFolder(), '/': () => $('search').focus(), escape: acts.clear,
  }[k];
  if (run) { e.preventDefault(); run(); }
});

// ---------- side menu width ----------
const handle = $('resize'), side = document.querySelector('aside');
function setSide(w, save = true) {
  const root = document.documentElement.style;
  if (w === null) { root.removeProperty('--sidew'); delete localStorage.side; }
  else {
    w = Math.round(Math.max(180, Math.min(600, innerWidth * 0.7, w)));
    root.setProperty('--sidew', `${w}px`);
    if (save) localStorage.side = w;
  }
  handle.setAttribute('aria-valuenow', Math.round(side.offsetWidth));
}
handle.addEventListener('pointerdown', e => { if (e.button) return; e.preventDefault(); handle.setPointerCapture(e.pointerId); handle.classList.add('on'); });
handle.addEventListener('pointermove', e => { if (handle.hasPointerCapture(e.pointerId)) setSide(e.clientX - side.getBoundingClientRect().left); });
handle.addEventListener('lostpointercapture', () => handle.classList.remove('on'));
handle.addEventListener('dblclick', () => setSide(null));
handle.addEventListener('keydown', e => {
  const d = { ArrowLeft: -20, ArrowRight: 20 }[e.key];
  if (d) { e.preventDefault(); e.stopPropagation(); setSide(side.offsetWidth + d); }
});
setSide(Number(localStorage.side) || null, false);

// ---------- data ----------
function fillSelect(id, first, values) {
  const old = $(id).value;
  $(id).replaceChildren(new Option(first, ''), ...values.map(v => new Option(v, v)));
  $(id).value = values.includes(old) ? old : '';
}
async function load() {
  const s = await api('/api/state');
  Object.assign(S, { folders: s.folders, assets: s.assets, byId: new Map(s.assets.map(a => [a.id, a])), connected: s.connected });
  const uniq = k => [...new Set(S.assets.map(a => a[k]).filter(Boolean))].sort();
  const types = uniq('type');
  if (!types.includes(S.type)) S.type = '';
  $('types').replaceChildren(...['', ...types].map(t => {
    const b = el('button', t === S.type ? 'on' : '', t || 'All');
    b.setAttribute('aria-pressed', String(t === S.type));
    b.onclick = () => {
      S.type = t;
      for (const x of $('types').children) { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', String(x === b)); }
      draw(true); grid.focus();
    };
    return b;
  }));
  fillSelect('model', 'All models', uniq('model'));
  if (typeof S.view === 'number' && !folder(S.view)) S.view = 'unsorted';
  status(s.sync); draw();
  return s;
}
function status(s) {
  const auth = !S.connected || s.needsAuth;
  $('connect').hidden = !auth;
  for (const id of ['sync', 'import', 'full']) { $(id).hidden = auth; $(id).disabled = s.running; }
  $('status').textContent = s.running ? `${s.step}: ${s.count.toLocaleString()} read` : s.error ? `Sync failed. ${s.error}` : s.needsAuth ? 'Sign in again.' : s.step === 'Done' ? `Synced. ${s.added.toLocaleString()} new.` : '';
}
let watching = false;
const start = guard(async opts => {
  status(await api('/api/sync', opts));
  if (watching) return;
  watching = true;
  try {
    let s;
    do { await new Promise(r => setTimeout(r, 700)); s = await api('/api/sync'); status(s); } while (s.running);
    await load();
  } finally { watching = false; }
});
$('sync').onclick = () => start({});
$('full').onclick = () => start({ full: true });
$('import').onclick = () => start({ projects: true });
$('connect').onclick = guard(async () => { const r = await api('/api/connect', {}); if (r.url) location.href = r.url; else start({}); });
for (const id of ['model', 'source']) $(id).onchange = () => { draw(true); grid.focus(); };
let typing; $('search').oninput = () => { clearTimeout(typing); typing = setTimeout(() => draw(true), 120); };
const zoom = v => document.documentElement.style.setProperty('--thumb', `${v}px`);
$('zoom').oninput = e => { zoom(e.target.value); localStorage.zoom = e.target.value; };
if (localStorage.zoom) { $('zoom').value = localStorage.zoom; zoom(localStorage.zoom); }

guard(async () => { const s = await load(); grid.focus(); if (s.connected) start({}); })();
