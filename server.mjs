// Higgskeeper: local folders for Higgsfield assets. Metadata only: no media files are stored.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { UnauthorizedError } from '@modelcontextprotocol/sdk/client/auth.js';
import { decode } from '@toon-format/toon';

const PORT = Number(process.env.PORT || 4455);
const MCP_URL = new URL(process.env.HF_MCP_URL || 'https://mcp.higgsfield.ai/mcp');
const ROOT = import.meta.dirname;
const DATA = process.env.DATA_DIR || path.join(ROOT, 'data');
const REDIRECT = `http://localhost:${PORT}/oauth/callback`;
fs.mkdirSync(DATA, { recursive: true, mode: 0o700 });

// ---------- database ----------
const db = new DatabaseSync(path.join(DATA, 'organizer.db'));
db.exec(`
PRAGMA journal_mode=WAL;
PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS folders(
  id INTEGER PRIMARY KEY, parent_id INTEGER REFERENCES folders(id),
  name TEXT NOT NULL, remote_id TEXT UNIQUE);
CREATE TABLE IF NOT EXISTS assets(
  id TEXT PRIMARY KEY, source TEXT NOT NULL, type TEXT, status TEXT, model TEXT, url TEXT,
  file_name TEXT, title TEXT, created_at REAL,
  folder_id INTEGER REFERENCES folders(id), hidden INTEGER NOT NULL DEFAULT 0,
  placed INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS assets_created ON assets(created_at DESC);
CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT);
`);
const q = {
  known: db.prepare('SELECT status FROM assets WHERE id=?'),
  upsert: db.prepare(`INSERT INTO assets(id,source,type,status,model,url,file_name,created_at)
    VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
    type=excluded.type,status=excluded.status,model=excluded.model,
    url=COALESCE(excluded.url,url),file_name=COALESCE(excluded.file_name,file_name)`),
  getMeta: db.prepare('SELECT value FROM meta WHERE key=?'),
  setMeta: db.prepare('INSERT INTO meta VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value'),
  folder: db.prepare('SELECT * FROM folders WHERE id=?'),
};
function tx(fn) {
  db.exec('BEGIN');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}

// ---------- OAuth + MCP ----------
const AUTH_FILE = path.join(DATA, 'auth.json');
let auth = {};
try { auth = JSON.parse(fs.readFileSync(AUTH_FILE, 'utf8')); } catch { /* first run */ }
function saveAuth() {
  fs.writeFileSync(AUTH_FILE, JSON.stringify(auth), { mode: 0o600 });
}
const flow = { verifier: null, state: null, url: null, transport: null };
const provider = {
  get redirectUrl() { return REDIRECT; },
  get clientMetadata() {
    return {
      client_name: 'Higgskeeper (local)', redirect_uris: [REDIRECT],
      grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'],
      token_endpoint_auth_method: 'none', scope: 'openid email offline_access',
    };
  },
  state() { return (flow.state = randomUUID()); },
  clientInformation() { return auth.redirect === REDIRECT ? auth.client : undefined; },
  saveClientInformation(c) { auth.client = c; auth.redirect = REDIRECT; saveAuth(); },
  tokens() { return auth.tokens; },
  saveTokens(t) { auth.tokens = t; saveAuth(); },
  redirectToAuthorization(u) { flow.url = u.toString(); },
  saveCodeVerifier(v) { flow.verifier = v; },
  codeVerifier() { return flow.verifier; },
  invalidateCredentials(scope) {
    if (scope === 'all' || scope === 'client') delete auth.client;
    if (scope === 'all' || scope === 'tokens') delete auth.tokens;
    saveAuth();
  },
};

let client = null;
async function connect() {
  if (client) return client;
  const transport = new StreamableHTTPClientTransport(MCP_URL, { authProvider: provider });
  const c = new Client({ name: 'higgskeeper', version: '1.0.0' });
  flow.transport = transport;
  await c.connect(transport);
  c.onclose = () => { if (client === c) client = null; };
  return (client = c);
}

// The server answers some tools in JSON and others in TOON. Accept both, plus structuredContent.
function parseResult(result, key) {
  const seen = [];
  for (const block of result.content ?? []) {
    if (block.type !== 'text') continue;
    const text = block.text.trim();
    for (const parse of [JSON.parse, decode]) {
      try { seen.push(parse(text)); break; } catch { /* try the next format */ }
    }
  }
  seen.push(result.structuredContent);
  const hit = seen.find(v => v && typeof v === 'object' && Array.isArray(v[key]));
  if (hit) return hit;
  const raw = (result.content ?? []).map(b => b.text ?? '').join(' ').slice(0, 200);
  throw new Error(`Unexpected response format (no "${key}" list): ${raw}`);
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function call(name, args, key = 'items') {
  for (let attempt = 0; ; attempt++) {
    try {
      const c = await connect();
      const r = await c.callTool({ name, arguments: args }, undefined, { timeout: 120_000 });
      if (r.isError) {
        const e = new Error(`${name}: ${(r.content ?? []).map(b => b.text ?? '').join(' ').slice(0, 300)}`);
        e.tool = true;
        throw e;
      }
      return parseResult(r, key);
    } catch (e) {
      if (e instanceof UnauthorizedError) { client = null; throw e; }
      const limited = /rate|too many|429/i.test(e.message);
      if (attempt >= 3 || (e.tool && !limited) || e.message.startsWith('Unexpected response')) throw e;
      client = null;
      await sleep(1000 * 2 ** attempt);
    }
  }
}

// ---------- sync ----------
const sync = { running: false, step: '', count: 0, added: 0, error: null, needsAuth: false };
const FINAL = /^(completed|failed|nsfw|cancel|error)/i;

function savePage(items, source) {
  let allKnown = true;
  tx(() => {
    for (const i of items) {
      const old = q.known.get(i.id);
      if (!old) sync.added++;
      if (!old || !FINAL.test(old.status ?? '')) allKnown = false;
      q.upsert.run(i.id, source, i.type ?? null, i.status ?? 'completed', i.model ?? null,
        i.url ?? null, i.file_name ?? i.filename ?? null, Number(i.createdAt ?? i.created_at) || null);
      sync.count++;
    }
  });
  return allKnown;
}

async function pull(tool, args, source, metaKey, full) {
  const done = q.getMeta.get(metaKey) && !full;
  // Look again at recent jobs that were not finished during the last sync.
  const pending = db.prepare(`SELECT MIN(created_at) t FROM assets WHERE source=? AND created_at>?
    AND status NOT IN ('completed','failed','nsfw','canceled','cancelled','error')`)
    .get(source, Date.now() / 1000 - 7 * 86400).t;
  let cursor = null;
  for (;;) {
    const page = await call(tool, { ...args, size: 100, ...(cursor == null ? {} : { cursor }) });
    const allKnown = savePage(page.items, source);
    const next = page.next_cursor ?? null;
    if (next == null || next === cursor || !page.items.length) break;
    if (done && allKnown && !(pending && pending < Number(next))) break;
    cursor = next;
  }
  q.setMeta.run(metaKey, new Date().toISOString());
}

async function pages(tool, args) {
  const out = [];
  let cursor;
  do {
    const page = await call(tool, { ...args, size: 50, ...(cursor ? { cursor } : {}) });
    out.push(...page.items);
    cursor = page.has_more ? page.cursor : null;
  } while (cursor);
  return out;
}

function importFolder(remoteId, name, parentId) {
  const old = db.prepare('SELECT id FROM folders WHERE remote_id=?').get(remoteId);
  if (old) return old.id;
  return Number(db.prepare('INSERT INTO folders(parent_id,name,remote_id) VALUES(?,?,?)')
    .run(parentId, name, remoteId).lastInsertRowid);
}

async function importProjects() {
  sync.step = 'Reading projects';
  const { workspaces } = await call('list_workspaces', {}, 'workspaces');
  const projects = new Map();
  for (const w of workspaces)
    for (const p of await pages('list_projects', { workspace_id: w.id })) projects.set(p.project_id, p);
  for (const p of projects.values()) {
    sync.step = `Importing project ${p.name}`;
    const scope = { workspace_id: p.workspace_id, project_id: p.project_id };
    const assets = await pages('list_project_assets', scope);
    const used = new Set(assets.map(a => a.folder_id));
    const tree = [];
    const walk = async parent => {
      for (const f of await pages('list_folders', { ...scope, ...(parent ? { parent_folder_id: parent } : {}) })) {
        tree.push(f);
        if (f.has_subfolders) await walk(f.folder_id);
      }
    };
    if (p.has_subfolders) await walk(null);
    // Skip empty subfolders, but keep the parents of folders that have assets.
    for (const f of [...tree].reverse()) if (used.has(f.folder_id)) used.add(f.parent_folder_id);
    tx(() => {
      const ids = new Map([[p.default_folder_id, importFolder(p.default_folder_id, p.name, null)]]);
      for (const f of tree) {
        if (used.has(f.folder_id))
          ids.set(f.folder_id, importFolder(f.folder_id, f.name, ids.get(f.parent_folder_id) ?? ids.get(p.default_folder_id)));
      }
      const place = db.prepare('UPDATE assets SET folder_id=?, title=COALESCE(?,title) WHERE id=? AND placed=0');
      for (const a of assets) place.run(ids.get(a.folder_id) ?? ids.get(p.default_folder_id), a.name ?? null, a.item_id);
    });
  }
}

async function runSync({ full = false, projects = false }) {
  if (sync.running) return;
  Object.assign(sync, { running: true, step: 'Connecting', count: 0, added: 0, error: null, needsAuth: false });
  try {
    sync.step = 'Reading generations';
    await pull('show_generations', {}, 'generation', 'generations', full);
    for (const type of ['image', 'video', 'audio']) {
      sync.step = `Reading uploads (${type})`;
      await pull('show_medias', { type }, 'upload', `uploads_${type}`, full);
    }
    if (projects) await importProjects();
    sync.step = 'Done';
  } catch (e) {
    if (e instanceof UnauthorizedError) sync.needsAuth = true;
    else { console.error(e); sync.error = e.message; }
  } finally { sync.running = false; }
}

// ---------- HTTP ----------
class Bad extends Error {}
const folderId = v => {
  if (v === null) return null;
  if (!Number.isInteger(v) || !q.folder.get(v)) throw new Bad('Unknown folder');
  return v;
};
const folderName = v => {
  const n = String(v ?? '').trim().slice(0, 100);
  if (!n) throw new Bad('A folder name is necessary');
  return n;
};
const routes = {
  'GET /api/state': () => ({
    connected: !!auth.tokens, sync,
    folders: db.prepare('SELECT id,parent_id,name FROM folders ORDER BY name COLLATE NOCASE').all(),
    assets: db.prepare(`SELECT id,source,type,status,model,url,file_name,title,created_at,folder_id,hidden
      FROM assets WHERE url IS NOT NULL ORDER BY created_at DESC`).all(),
  }),
  'GET /api/sync': () => sync,
  'POST /api/connect': async () => {
    flow.url = null;
    client = null;
    try { await connect(); return { ok: true }; } catch (e) {
      if (e instanceof UnauthorizedError && flow.url) return { url: flow.url };
      throw e;
    }
  },
  'POST /api/sync': body => {
    void runSync({ full: !!body.full, projects: !!body.projects });
    return sync;
  },
  'POST /api/assets': body => {
    if (!Array.isArray(body.items)) throw new Bad('items must be a list');
    const move = db.prepare('UPDATE assets SET folder_id=?, placed=1 WHERE id=?');
    const hide = db.prepare('UPDATE assets SET hidden=? WHERE id=?');
    tx(() => {
      for (const i of body.items) {
        if (i.folder_id !== undefined) move.run(folderId(i.folder_id), String(i.id));
        if (i.hidden !== undefined) hide.run(i.hidden ? 1 : 0, String(i.id));
      }
    });
    return { ok: true };
  },
  'POST /api/folders': body => {
    const r = db.prepare('INSERT INTO folders(name,parent_id) VALUES(?,?)')
      .run(folderName(body.name), folderId(body.parent_id ?? null));
    return { id: Number(r.lastInsertRowid) };
  },
  'POST /api/folders/update': body => {
    const id = folderId(body.id);
    if (id === null) throw new Bad('Unknown folder');
    if (body.name !== undefined) db.prepare('UPDATE folders SET name=? WHERE id=?').run(folderName(body.name), id);
    if (body.parent_id !== undefined) {
      const parent = folderId(body.parent_id);
      for (let p = parent; p !== null; p = q.folder.get(p).parent_id)
        if (p === id) throw new Bad('A folder cannot go inside itself');
      db.prepare('UPDATE folders SET parent_id=? WHERE id=?').run(parent, id);
    }
    return { ok: true };
  },
  'POST /api/folders/delete': body => {
    const f = q.folder.get(folderId(body.id));
    if (!f) throw new Bad('Unknown folder');
    tx(() => { // contents go up one level; nothing is deleted
      db.prepare('UPDATE assets SET folder_id=?, placed=1 WHERE folder_id=?').run(f.parent_id, f.id);
      db.prepare('UPDATE folders SET parent_id=? WHERE parent_id=?').run(f.parent_id, f.id);
      db.prepare('DELETE FROM folders WHERE id=?').run(f.id);
    });
    return { ok: true };
  },
};

const STATIC = { '/': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/style.css': ['style.css', 'text/css'], '/inter.woff2': ['inter.woff2', 'font/woff2'] };
const HOSTS = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`]);
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src https: data:; media-src https:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

async function readBody(req) {
  let size = 0;
  const parts = [];
  for await (const c of req) {
    if ((size += c.length) > 20e6) throw new Bad('Request is too large');
    parts.push(c);
  }
  try { return JSON.parse(Buffer.concat(parts).toString() || '{}'); } catch { throw new Bad('Invalid JSON'); }
}

http.createServer(async (req, res) => {
  const send = (code, body, type = 'application/json') => {
    res.writeHead(code, {
      'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff', 'content-security-policy': CSP,
    });
    res.end(type === 'application/json' ? JSON.stringify(body) : body);
  };
  try {
    // Block DNS rebinding and cross-site requests.
    if (!HOSTS.has(req.headers.host)) return send(403, { error: 'Forbidden host' });
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (req.method === 'POST' && (req.headers.origin !== url.origin || !/^application\/json/.test(req.headers['content-type'] ?? '')))
      return send(403, { error: 'Forbidden origin' });

    if (req.method === 'GET' && url.pathname === '/oauth/callback') {
      const code = url.searchParams.get('code');
      if (!code || !flow.state || url.searchParams.get('state') !== flow.state)
        return send(400, 'Sign-in failed. Close this tab and connect again from the app.', 'text/plain');
      flow.state = null;
      await flow.transport.finishAuth(code);
      client = null;
      res.writeHead(302, { location: `http://localhost:${PORT}/` });
      return res.end();
    }
    if (req.method === 'GET' && STATIC[url.pathname]) {
      const [file, type] = STATIC[url.pathname];
      return send(200, fs.readFileSync(path.join(ROOT, 'public', file)), type);
    }
    const route = routes[`${req.method} ${url.pathname}`];
    if (!route) return send(404, { error: 'Not found' });
    send(200, await route(req.method === 'POST' ? await readBody(req) : {}));
  } catch (e) {
    if (!(e instanceof Bad)) console.error(e);
    if (!res.headersSent) send(e instanceof Bad ? 400 : 500, { error: e.message });
  }
}).listen(PORT, '127.0.0.1', () => console.log(`Higgskeeper: http://localhost:${PORT}`));
