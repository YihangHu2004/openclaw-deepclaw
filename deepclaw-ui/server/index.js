/**
 * DeepClaw UI Proxy Server — port 18791
 *
 * - Serves built Next.js static files (../client/out/)
 * - WebSocket proxy: /ws/gateway → OpenClaw gateway at 18789 (auth handled server-side)
 * - REST API: sessions list, session history, file browser
 */

const fs        = require('fs');
const path      = require('path');
const http      = require('http');
const net       = require('net');
const { spawn } = require('child_process');
const os        = require('os');
const crypto    = require('crypto');
const express   = require('express');
const WebSocket = require('ws');
const cors      = require('cors');
const multer    = require('multer');
const { safePath, trustedOrigin } = require('./security');
const { normaliseEvidence } = require('./evidence');
const { describeGatewayError } = require('./gateway-errors');
const { scientistWorkspace } = require('./openclaw-config');
const { mapGatewaySessions, mapGatewayHistory, findSessionKey } = require('./gateway-sessions');
const { parseTrajectory, normaliseRuntime } = require('./runtime');

// ─── Config ───────────────────────────────────────────────────────────────────

const PORT           = parseInt(process.env.DEEPCLAW_UI_PORT || '19000', 10);
const NEXT_PORT      = parseInt(process.env.DEEPCLAW_NEXT_PORT || String(PORT + 1), 10);
const CLIENT_DIR     = path.join(__dirname, '..', 'client');
const OPENCLAW_HOME  = path.join(os.homedir(), '.openclaw');

function readGatewayConfig() {
  try {
    let raw = fs.readFileSync(path.join(OPENCLAW_HOME, 'openclaw.json'), 'utf-8');
    if (raw.charCodeAt(0) === 0xFEFF) raw = raw.slice(1);
    const cfg = JSON.parse(raw);
    return {
      port:  cfg?.gateway?.port  || 18789,
      token: cfg?.gateway?.auth?.token || '',
    };
  } catch (err) {
    console.warn('⚠️  Could not read openclaw.json:', err.message);
    return { port: 18789, token: '' };
  }
}

function readDeviceIdentity() {
  try {
    const deviceFile = path.join(OPENCLAW_HOME, 'identity', 'device.json');
    const authFile   = path.join(OPENCLAW_HOME, 'identity', 'device-auth.json');
    if (!fs.existsSync(deviceFile)) return null;
    const device = JSON.parse(fs.readFileSync(deviceFile, 'utf-8'));
    // Extract raw 32-byte public key from PKCS#8 SPKI PEM → base64url
    const pubKeyObj = crypto.createPublicKey(device.publicKeyPem);
    const pubDer    = pubKeyObj.export({ type: 'spki', format: 'der' });
    const publicKey = pubDer.slice(-32).toString('base64url');
    let operatorToken = null;
    if (fs.existsSync(authFile)) {
      const auth = JSON.parse(fs.readFileSync(authFile, 'utf-8'));
      operatorToken = auth?.tokens?.operator?.token || null;
    }
    return {
      deviceId:      device.deviceId,
      publicKey,               // base64url raw 32-byte public key
      privateKeyPem: device.privateKeyPem,
      operatorToken,
    };
  } catch (err) {
    console.warn('⚠️  Could not read device identity:', err.message);
    return null;
  }
}

// Build the canonical sign string per the OpenClaw protocol (v2 format)
function buildSignString({ deviceId, clientId, clientMode, role, scopes, signedAtMs, token, nonce }) {
  const scopesStr = Array.isArray(scopes) ? scopes.join(',') : '';
  const tokenStr  = token ?? '';
  return ['v2', deviceId, clientId, clientMode, role, scopesStr, String(signedAtMs), tokenStr, nonce].join('|');
}

// Sign the string with Ed25519 private key PEM, return base64url signature
function signEd25519(pem, message) {
  const privateKey = crypto.createPrivateKey(pem);
  const sig = crypto.sign(null, Buffer.from(message, 'utf-8'), privateKey);
  return sig.toString('base64url');
}

const gw     = readGatewayConfig();
const device = readDeviceIdentity();

const GATEWAY_WS_URL = `ws://127.0.0.1:${gw.port}`;
const GATEWAY_TOKEN  = gw.token;

const DEVICE_SCOPES = ['operator.admin', 'operator.read', 'operator.write', 'operator.approvals', 'operator.pairing'];

if (device) {
  console.log(`🔑 Device identity loaded: ${device.deviceId.slice(0, 16)}...`);
} else {
  console.warn('⚠️  No device identity found — falling back to token-only auth (limited scopes)');
}

const SESSIONS_DIR   = path.join(OPENCLAW_HOME, 'agents', 'main', 'sessions');
const SESSIONS_META  = path.join(SESSIONS_DIR, 'sessions.json');

// Resolve workspace directory.
// Priority: env var → openclaw.json agents (entries or list) → directory scan → hardcoded fallback
function resolveWorkspaceDir() {
  // 1. Explicit env override
  if (process.env.OPENCLAW_WORKSPACE) {
    return path.isAbsolute(process.env.OPENCLAW_WORKSPACE)
      ? process.env.OPENCLAW_WORKSPACE
      : path.join(OPENCLAW_HOME, process.env.OPENCLAW_WORKSPACE);
  }
  // 2. Read from openclaw.json (most reliable)
  try {
    let raw = fs.readFileSync(path.join(OPENCLAW_HOME, 'openclaw.json'), 'utf-8');
    if (raw.charCodeAt(0) === 0xFEFF) raw = raw.slice(1);
    // Handles both agents.list (≤2026.10) and agents.entries (2026.11+).
    const workspace = scientistWorkspace(JSON.parse(raw));
    if (workspace) return workspace;
  } catch {}
  // 3. Scan ~/.openclaw/ for workspace-*/state/projects/
  try {
    for (const entry of fs.readdirSync(OPENCLAW_HOME)) {
      if (!entry.startsWith('workspace')) continue;
      const candidate = path.join(OPENCLAW_HOME, entry);
      if (fs.existsSync(path.join(candidate, 'state', 'projects'))) return candidate;
    }
  } catch {}
  // 4. Hardcoded fallback
  return path.join(OPENCLAW_HOME, 'workspace-scientist');
}

const WORKSPACE_DIR  = resolveWorkspaceDir();
const WORKSPACE_ROOT = path.join(WORKSPACE_DIR, 'state', 'projects');
const WORKSPACE_DENY_NAMES = new Set(['.git', '.openclaw', 'node_modules', 'user_config.md', '.env', '.env.local']);

function isPathInside(base, target) {
  const rel = path.relative(base, target);
  return rel === '' || (!!rel && !rel.startsWith('..') && !path.isAbsolute(rel));
}

function isBlockedWorkspacePath(target) {
  const rel = path.relative(WORKSPACE_DIR, target);
  if (!rel) return false;
  return rel.split(path.sep).some(part => WORKSPACE_DENY_NAMES.has(part.toLowerCase()) || part.toLowerCase().startsWith('.env.'));
}

// ─── Gateway session creation (for POST /api/sessions/create) ─────────────────

// Opens a gateway socket and completes the signed connect handshake.
// Resolves with the open socket; rejects with the gateway's own error message.
function openAuthenticatedGateway(timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(GATEWAY_WS_URL);
    let connectSent = false, done = false;

    const fail = (err) => { if (!done) { done = true; clearTimeout(timer); ws.close(); reject(err); } };
    const timer = setTimeout(() => fail(new Error('Timeout connecting to gateway')), timeoutMs);

    function doConnect(nonce) {
      if (connectSent) return;
      connectSent = true;
      const scopes = device ? DEVICE_SCOPES : ['operator.read', 'operator.write'];
      const auth   = { token: GATEWAY_TOKEN };
      if (device?.operatorToken) auth.deviceToken = device.operatorToken;
      let deviceParam;
      if (device?.privateKeyPem) {
        const signedAtMs = Date.now();
        const signStr    = buildSignString({ deviceId: device.deviceId, clientId: 'cli', clientMode: 'cli', role: 'operator', scopes, signedAtMs, token: GATEWAY_TOKEN, nonce });
        deviceParam = { id: device.deviceId, publicKey: device.publicKey, signature: signEd25519(device.privateKeyPem, signStr), signedAt: signedAtMs, nonce };
      }
      ws.send(JSON.stringify({ type: 'req', id: 'c', method: 'connect', params: {
        minProtocol: 4, maxProtocol: 4, client: { id: 'cli', version: '1.0.0', platform: 'win32', mode: 'cli' },
        role: 'operator', scopes, caps: ['tool-events'], auth,
        ...(deviceParam ? { device: deviceParam } : {}),
      }}));
    }

    const onMessage = (data) => {
      if (done) return;
      try {
        const msg = JSON.parse(data.toString());
        if (msg.type === 'event' && msg.event === 'connect.challenge' && !connectSent) { doConnect(msg.payload?.nonce || ''); return; }
        if (msg.type === 'res' && msg.id === 'c') {
          if (!msg.ok) return fail(new Error(msg.error?.message || 'Gateway refused the connection'));
          done = true; clearTimeout(timer);
          ws.off('message', onMessage);
          resolve(ws);
        }
      } catch {}
    };
    ws.on('open', () => { setTimeout(() => { if (!connectSent) doConnect(''); }, 500); });
    ws.on('message', onMessage);
    ws.on('error', fail);
    ws.on('close', () => { if (!done) fail(new Error('Connection closed')); });
  });
}

// One request/response round trip over an authenticated gateway socket.
async function gatewayRequest(method, params = {}, timeoutMs = 10000) {
  const ws = await openAuthenticatedGateway();
  const id = `dc-${method}-${Date.now()}`;
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn, value) => { if (settled) return; settled = true; clearTimeout(timer); ws.close(); fn(value); };
    const timer = setTimeout(() => finish(reject, new Error(`Timeout waiting for ${method}`)), timeoutMs);
    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(data.toString());
        if (msg.type === 'res' && msg.id === id) {
          msg.ok ? finish(resolve, msg.payload) : finish(reject, new Error(msg.error?.message || `${method} failed`));
        }
      } catch {}
    });
    ws.on('close', () => finish(reject, new Error('Connection closed')));
    ws.send(JSON.stringify({ type: 'req', id, method, params }));
  });
}

function createSessionViaGateway() {
  return gatewayRequest('sessions.create', { agentId: 'scientist' });
}

// ─── Express ──────────────────────────────────────────────────────────────────

const app = express();
app.use((req, res, next) => {
  if (!['127.0.0.1', 'localhost'].some(host => req.headers.host === `${host}:${PORT}`)) return res.status(403).send('Forbidden host');
  if (req.headers.origin && !trustedOrigin(req.headers.origin, PORT)) return res.status(403).send('Forbidden origin');
  if (req.headers['sec-fetch-site'] === 'cross-site') return res.status(403).send('Forbidden site');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  next();
});
app.use(cors({ origin: (origin, done) => done(null, !!origin && trustedOrigin(origin, PORT)) }));
app.use(express.json());
app.param('slug', (req, res, next, slug) => {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(slug) || !safePath(WORKSPACE_ROOT, path.resolve(WORKSPACE_ROOT, slug))) return res.status(403).send('Invalid project path');
  next();
});
// Health: TCP reachability plus a real (cached) auth handshake, so the UI can
// tell "gateway running" apart from "gateway running but refusing this device".
let authProbe = { at: 0, result: null };
async function probeGatewayAuth() {
  if (authProbe.result && Date.now() - authProbe.at < 10000) return authProbe.result;
  let result;
  try { const ws = await openAuthenticatedGateway(4000); ws.close(); result = { ok: true, error: null }; }
  catch (err) { result = { ok: false, error: describeGatewayError(err.message) }; }
  authProbe = { at: Date.now(), result };
  return result;
}

app.get('/api/health', (_req, res) => {
  const socket = net.createConnection(gw.port, '127.0.0.1');
  let finished = false;
  const finish = async available => {
    if (finished) return;
    finished = true; socket.destroy();
    if (!available) return res.json({ ui: true, gatewayAvailable: false, gatewayAuthOk: false, gatewayError: describeGatewayError('ECONNREFUSED') });
    const auth = await probeGatewayAuth();
    res.json({ ui: true, gatewayAvailable: true, gatewayAuthOk: auth.ok, gatewayError: auth.error });
  };
  socket.setTimeout(1200, () => finish(false));
  socket.once('connect', () => finish(true));
  socket.once('error', () => finish(false));
});

// ─── REST: sessions list ──────────────────────────────────────────────────────

app.get('/api/sessions', async (req, res) => {
  try {
    // Merge sessions.json from all agent directories
    const agentsDir = path.join(OPENCLAW_HOME, 'agents');
    let meta = {};
    try {
      for (const ag of fs.readdirSync(agentsDir)) {
        const f = path.join(agentsDir, ag, 'sessions', 'sessions.json');
        if (fs.existsSync(f)) Object.assign(meta, JSON.parse(fs.readFileSync(f, 'utf-8')));
      }
    } catch {}
    // Fallback to legacy single path
    if (Object.keys(meta).length === 0 && fs.existsSync(SESSIONS_META))
      meta = JSON.parse(fs.readFileSync(SESSIONS_META, 'utf-8'));

    const agent = req.query.agent; // ?agent=scientist
    const list = Object.entries(meta)
      .filter(([key, s]) => {
        if (!s) return false;
        if (agent) {
          const a = agent.toLowerCase();
          return key.toLowerCase().includes(a)
            || String(s.agentId || '').toLowerCase() === a
            || String(s.origin?.agentId || '').toLowerCase() === a;
        }
        return true;
      })
      .map(([key, s]) => ({
        id:        s.sessionId || key,
        key,
        updatedAt: s.updatedAt,
        startedAt: s.sessionStartedAt,
        channel:   s.deliveryContext?.channel || s.origin?.provider || 'unknown',
        label:     s.origin?.label || s.sessionId?.slice(0, 8) || key.split(':').slice(-1)[0].slice(0, 12),
      }));
    list.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    // OpenClaw 2026.11+ stores sessions in SQLite: ask the gateway instead.
    if (list.length === 0) {
      try { return res.json(mapGatewaySessions(await gatewayRequest('sessions.list', {}), agent)); }
      catch { /* gateway unavailable: fall through with the (empty) file list */ }
    }
    res.json(list);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── REST: session history ────────────────────────────────────────────────────

app.get('/api/sessions/:id', async (req, res) => {
  try {
    // Search across all agent session directories
    const agentsDir = path.join(OPENCLAW_HOME, 'agents');
    let file = null;
    try {
      for (const agent of fs.readdirSync(agentsDir)) {
        const candidate = path.join(agentsDir, agent, 'sessions', `${req.params.id}.jsonl`);
        if (fs.existsSync(candidate)) { file = candidate; break; }
      }
    } catch {}
    // Fallback to legacy path
    if (!file) {
      const legacy = path.join(SESSIONS_DIR, `${req.params.id}.jsonl`);
      if (fs.existsSync(legacy)) file = legacy;
    }
    // No transcript file: OpenClaw 2026.11+ keeps history in SQLite, so read it
    // through the gateway. A brand-new session simply has no messages yet.
    if (!file) {
      try {
        const key = findSessionKey(await gatewayRequest('sessions.list', {}), req.params.id);
        if (key) return res.json({ sessionId: req.params.id, messages: mapGatewayHistory(await gatewayRequest('chat.history', { sessionKey: key })) });
      } catch { /* gateway unavailable */ }
      return res.json({ sessionId: req.params.id, messages: [] });
    }

    const messages = [];
    for (const line of fs.readFileSync(file, 'utf-8').split('\n').filter(Boolean)) {
      try {
        const r = JSON.parse(line);
        if (r.type === 'message') {
          messages.push({
            id:        r.id,
            parentId:  r.parentId,
            timestamp: r.timestamp,
            role:      r.message?.role,
            content:   r.message?.content || [],
          });
        }
      } catch { /* skip malformed lines */ }
    }

    res.json({ sessionId: req.params.id, messages });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── REST: create new session ─────────────────────────────────────────────────

app.post('/api/sessions/create', async (req, res) => {
  try {
    const session = await createSessionViaGateway();
    res.json(session);
  } catch (err) {
    console.error('[sessions.create]', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ─── REST: find project linked to a session ───────────────────────────────────

app.get('/api/sessions/:sessionId/linked-project', async (req, res) => {
  try {
    const { sessionId } = req.params;
    if (!fs.existsSync(WORKSPACE_ROOT)) return res.json(null);
    const entries = await fs.promises.readdir(WORKSPACE_ROOT, { withFileTypes: true });
    for (const e of entries) {
      if (!e.isDirectory() || e.name.startsWith('.')) continue;
      try {
        const raw = (await fs.promises.readFile(path.join(WORKSPACE_ROOT, e.name, '.session'), 'utf-8')).trim();
        const meta = loadAllSessionsMeta();
        if (raw === sessionId || meta[raw]?.sessionId === sessionId) {
          return res.json({ slug: e.name });
        }
      } catch {}
    }
    res.json(null);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ─── REST: file browser ───────────────────────────────────────────────────────

app.get('/api/workspace/files', async (req, res) => {
  try {
    const dirPath = path.resolve(WORKSPACE_DIR, req.query.path || '');
    if (!safePath(WORKSPACE_DIR, dirPath) || isBlockedWorkspacePath(dirPath)) return res.status(403).send('Forbidden');
    const items = await fs.promises.readdir(dirPath, { withFileTypes: true });
    res.json(items
      .filter(i => !isBlockedWorkspacePath(path.join(dirPath, i.name)))
      .map(i => ({ name: i.name, isDirectory: i.isDirectory() })));
  } catch (err) {
    res.status(err.code === 'ENOENT' ? 404 : 500).send(err.message);
  }
});

app.get('/api/workspace/file', async (req, res) => {
  try {
    if (!req.query.path) return res.status(400).send('Missing path');
    const filePath = path.resolve(WORKSPACE_DIR, req.query.path);
    if (!safePath(WORKSPACE_DIR, filePath) || isBlockedWorkspacePath(filePath)) return res.status(403).send('Forbidden');

    let stat;
    try { stat = await fs.promises.stat(filePath); }
    catch { return res.status(404).send('File not found'); }
    if (!stat.isFile()) return res.status(400).send('Not a file');

    const ext = path.extname(filePath).toLowerCase();
    if (ext === '.html') res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; font-src data:");
    if (['.html', '.md', '.txt', '.json', '.jsonl', '.csv'].includes(ext)) {
      const data = await fs.promises.readFile(filePath, 'utf-8');
      res.type(ext === '.html' ? 'text/html' : 'text/plain').send(data);
      return;
    }

    const mime = {
      '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      '.pdf': 'application/pdf', '.png': 'image/png',
      '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.zip': 'application/zip',
    }[ext] || 'application/octet-stream';

    const fileName    = path.basename(filePath);
    const encodedName = encodeURIComponent(fileName);
    const asciiName   = fileName.replace(/[^\x20-\x7E]/g, '_');
    res.writeHead(200, {
      'Content-Type':        mime,
      'Content-Disposition': `attachment; filename="${asciiName}"; filename*=UTF-8''${encodedName}`,
      'Content-Length':      stat.size,
    });
    fs.createReadStream(filePath).pipe(res);
  } catch (err) {
    res.status(500).send(err.message);
  }
});

// ─── Helper: read project metadata ───────────────────────────────────────────

async function readProjectMeta(slug) {
  const projDir = path.join(WORKSPACE_ROOT, slug);
  const proj = { slug, title: slug.replace(/-/g, ' '), status: 'unknown',
                 createdAt: null, topic: '', tags: [], sessionKey: null, updatedAt: 0,
                 pipeline: null };
  try {
    const md = await fs.promises.readFile(path.join(projDir, 'project.md'), 'utf-8');
    const m1 = md.match(/\*\*状态\*\*[:：]\s*(.+)/);        if (m1) proj.status = m1[1].trim();
    const m2 = md.match(/\*\*创建\*\*[:：]\s*(\S+)/);        if (m2) proj.createdAt = m2[1];
    const m3 = md.match(/##\s*研究主题\s*\n+\*\*(.+?)\*\*/); if (m3) proj.topic = m3[1];
    else {
      const m4 = md.match(/##\s*研究主题\s*\n+(.+)/);
      if (m4) proj.topic = m4[1].replace(/\*+/g, '').trim().slice(0, 100);
    }
    const m5 = md.match(/领域标签\*\*[:：]\s*\[(.+?)\]/);
    if (m5) proj.tags = m5[1].split(',').map(t => t.trim()).filter(Boolean);
  } catch {}
  try {
    const raw = await fs.promises.readFile(path.join(projDir, '.session'), 'utf-8');
    proj.sessionKey = raw.trim() || null;
  } catch {}
  try {
    const state = JSON.parse(await fs.promises.readFile(path.join(projDir, 'pipeline_state.json'), 'utf-8'));
    const gates = Object.entries(state.gate_results || {}).map(([key, value]) => ({
      key,
      stage: Number(value?.stage || key.replace(/^after_/, '')),
      passed: value?.passed === true,
      blockers: Array.isArray(value?.blockers) ? value.blockers.slice(0, 3) : [],
      timestamp: value?.timestamp || null,
    })).sort((a, b) => b.stage - a.stage);
    proj.pipeline = {
      currentStage: Number(state.current_stage || 1),
      mode: state.mode || null,
      gates,
    };
  } catch {}
  try { proj.updatedAt = (await fs.promises.stat(projDir)).mtimeMs; } catch {}
  return proj;
}

// ─── REST: projects ───────────────────────────────────────────────────────────

function loadAllSessionsMeta() {
  const meta = {};
  try {
    const agentsDir = path.join(OPENCLAW_HOME, 'agents');
    for (const ag of fs.readdirSync(agentsDir)) {
      const f = path.join(agentsDir, ag, 'sessions', 'sessions.json');
      if (fs.existsSync(f)) Object.assign(meta, JSON.parse(fs.readFileSync(f, 'utf-8')));
    }
  } catch {}
  return meta;
}

app.get('/api/projects', async (req, res) => {
  try {
    if (!fs.existsSync(WORKSPACE_ROOT)) return res.json([]);
    const entries = await fs.promises.readdir(WORKSPACE_ROOT, { withFileTypes: true });
    const slugs = entries.filter(e => e.isDirectory() && !e.name.startsWith('.')).map(e => e.name);
    const projects = await Promise.all(slugs.map(readProjectMeta));
    const sessionsMeta = loadAllSessionsMeta();
    projects.sort((a, b) => {
      const ta = a.sessionKey ? (sessionsMeta[a.sessionKey]?.updatedAt || a.updatedAt) : a.updatedAt;
      const tb = b.sessionKey ? (sessionsMeta[b.sessionKey]?.updatedAt || b.updatedAt) : b.updatedAt;
      return tb - ta;
    });
    res.json(projects);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.get('/api/projects/:slug', async (req, res) => {
  try {
    const dir = path.resolve(WORKSPACE_ROOT, req.params.slug);
    if (!safePath(WORKSPACE_ROOT, dir)) return res.status(403).send('Forbidden');
    if (!fs.existsSync(dir)) return res.status(404).json({ error: 'Not found' });
    res.json(await readProjectMeta(req.params.slug));
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.get('/api/projects/:slug/evidence', async (req, res) => {
  try {
    const dir = path.resolve(WORKSPACE_ROOT, req.params.slug);
    if (!safePath(WORKSPACE_ROOT, dir)) return res.status(403).send('Forbidden');
    const evidencePath = path.join(dir, 'evidence.json');
    if (!fs.existsSync(dir)) return res.status(404).json({ error: 'Project not found' });
    if (!safePath(dir, evidencePath)) return res.status(403).send('Forbidden');
    if (!fs.existsSync(evidencePath)) return res.json(normaliseEvidence({ items: [] }));
    const raw = JSON.parse(await fs.promises.readFile(evidencePath, 'utf-8'));
    res.json(normaliseEvidence(raw));
  } catch (err) {
    res.status(500).json({ error: 'Could not read evidence records.' });
  }
});

app.get('/api/projects/:slug/runtime', async (req, res) => {
  try {
    const dir = path.resolve(WORKSPACE_ROOT, req.params.slug);
    if (!safePath(WORKSPACE_ROOT, dir)) return res.status(403).send('Forbidden');
    if (!fs.existsSync(dir)) return res.status(404).json({ error: 'Project not found' });
    const statePath = path.join(dir, 'pipeline_state.json');
    const trajectoryPath = path.join(dir, 'trajectory_memory.jsonl');
    if (!safePath(dir, statePath) || !safePath(dir, trajectoryPath)) return res.status(403).send('Forbidden');
    if (!fs.existsSync(statePath)) return res.status(409).json({ error: 'Project execution state has not been initialized.' });
    const state = JSON.parse(await fs.promises.readFile(statePath, 'utf-8'));
    if (!state || !Number.isInteger(state.current_stage) || state.current_stage < 1 || state.current_stage > 10 || !state.stage_status || typeof state.stage_status !== 'object') {
      return res.status(422).json({ error: 'Invalid execution state. Check pipeline_state.json.' });
    }
    let trajectory = [];
    try { trajectory = parseTrajectory(await fs.promises.readFile(trajectoryPath, 'utf-8')); }
    catch (err) { if (err.code !== 'ENOENT') throw err; }
    res.json(normaliseRuntime(state, trajectory));
  } catch (err) {
    res.status(500).json({ error: 'Could not read activity records.' });
  }
});

app.post('/api/projects', async (req, res) => {
  try {
    const { slug } = req.body;
    if (!slug || !/^[a-z0-9][a-z0-9-]*$/.test(slug))
      return res.status(400).json({ error: 'Invalid slug (lowercase, numbers, hyphens)' });
    const dir = path.join(WORKSPACE_ROOT, slug);
    if (fs.existsSync(dir)) return res.status(409).json({ error: 'Project already exists' });
    await fs.promises.mkdir(dir, { recursive: true });
    res.json({ ok: true, slug });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.delete('/api/projects/:slug', async (req, res) => {
  try {
    const dir = path.resolve(WORKSPACE_ROOT, req.params.slug);
    if (!safePath(WORKSPACE_ROOT, dir)) return res.status(403).send('Forbidden');
    if (!fs.existsSync(dir)) return res.status(404).json({ error: 'Not found' });

    const slug = req.params.slug;

    // Read metadata before deletion (for tombstone)
    const meta = await readProjectMeta(slug).catch(() => ({ slug, topic: '', status: 'unknown', tags: [] }));

    // 1. Delete project directory
    await fs.promises.rm(dir, { recursive: true, force: true });

    // 2. Update projects_registry.json (intent_router's state)
    const registryPath = path.join(WORKSPACE_ROOT, '..', 'projects_registry.json');
    if (fs.existsSync(registryPath)) {
      try {
        const reg = JSON.parse(fs.readFileSync(registryPath, 'utf-8'));
        delete reg.projects?.[slug];
        if (reg.current_project === slug) {
          reg.current_project = null;
          reg.current_pipeline = null;
        }
        fs.writeFileSync(registryPath, JSON.stringify(reg, null, 2), 'utf-8');
      } catch (e) { console.warn('[delete] could not update registry:', e.message); }
    }

    // 3. Append tombstone to deleted_projects.json (anti-hallucination)
    const tombstonePath = path.join(WORKSPACE_ROOT, '..', 'deleted_projects.json');
    let tombstones = [];
    if (fs.existsSync(tombstonePath)) {
      try { tombstones = JSON.parse(fs.readFileSync(tombstonePath, 'utf-8')); } catch {}
    }
    tombstones.push({
      slug,
      topic:      meta.topic || '',
      tags:       meta.tags  || [],
      status:     meta.status || 'unknown',
      deleted_at: new Date().toISOString(),
    });
    fs.writeFileSync(tombstonePath, JSON.stringify(tombstones, null, 2), 'utf-8');

    res.json({ ok: true, slug });
  } catch (err) {
    console.error('[delete project]', err.message);
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/projects/:slug/session', async (req, res) => {
  try {
    const dir = path.resolve(WORKSPACE_ROOT, req.params.slug);
    if (!safePath(WORKSPACE_ROOT, dir) || !safePath(dir, path.join(dir, '.session'))) return res.status(403).send('Forbidden');
    if (!fs.existsSync(dir)) return res.status(404).json({ error: 'Not found' });
    const { sessionKey } = req.body;
    if (!sessionKey) return res.status(400).json({ error: 'sessionKey required' });
    await fs.promises.writeFile(path.join(dir, '.session'), sessionKey, 'utf-8');
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ─── REST: PDF upload ─────────────────────────────────────────────────────────

const INCOMING_DIR = path.join(WORKSPACE_ROOT, '..', 'incoming');
if (!fs.existsSync(INCOMING_DIR)) fs.mkdirSync(INCOMING_DIR, { recursive: true });

const pdfUpload = multer({
  dest: INCOMING_DIR,
  limits: { fileSize: 50 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    cb(null, file.mimetype === 'application/pdf' || file.originalname.toLowerCase().endsWith('.pdf'));
  },
});

app.post('/api/upload-pdfs', (req, res) => {
  // Ensure incoming dir exists (guards against first-run or manual deletion)
  try { fs.mkdirSync(INCOMING_DIR, { recursive: true }); } catch {}

  pdfUpload.array('files', 10)(req, res, err => {
    if (err) {
      const msg = err.code === 'LIMIT_FILE_SIZE'
        ? 'Each PDF must be 50 MB or smaller.'
        : err.message || 'File upload failed.';
      return res.status(400).json({ error: msg });
    }
    if (!req.files?.length) {
      return res.status(400).json({ error: 'No PDF files received. Select files with a .pdf extension.' });
    }
    try {
      const stateDir = path.join(WORKSPACE_ROOT, '..');
      const ts = Date.now();
      const saved = req.files.map((f, i) => {
        const ext  = path.extname(f.originalname) || '.pdf';
        const base = path.basename(f.originalname, ext).replace(/[^\w一-鿿.-]/g, '_');
        const dest = path.join(INCOMING_DIR, `${base}_${ts}_${i}${ext}`);
        // copyFileSync + unlink works across drives; renameSync fails on cross-device
        fs.copyFileSync(f.path, dest);
        try { fs.unlinkSync(f.path); } catch {}
        return { name: f.originalname, path: dest, relativePath: path.relative(stateDir, dest) };
      });
      res.json({ ok: true, files: saved });
    } catch (e) {
      (req.files || []).forEach(f => { try { fs.unlinkSync(f.path); } catch {} });
      console.error('[upload-pdfs]', e);
      res.status(500).json({ error: 'Could not save the uploaded files.' });
    }
  });
});

// ─── REST: project-scoped files ───────────────────────────────────────────────

app.get('/api/projects/:slug/files', async (req, res) => {
  try {
    const projRoot = path.resolve(WORKSPACE_ROOT, req.params.slug);
    if (!safePath(WORKSPACE_ROOT, projRoot)) return res.status(403).send('Forbidden');
    const dirPath = path.resolve(projRoot, req.query.path || '');
    if (!safePath(projRoot, dirPath)) return res.status(403).send('Forbidden');
    const items = await fs.promises.readdir(dirPath, { withFileTypes: true });
    res.json(items.filter(i => !i.name.startsWith('.')).map(i => ({ name: i.name, isDirectory: i.isDirectory() })));
  } catch (err) { res.status(err.code === 'ENOENT' ? 404 : 500).send(err.message); }
});

app.get('/api/projects/:slug/file', async (req, res) => {
  try {
    const projRoot = path.resolve(WORKSPACE_ROOT, req.params.slug);
    if (!safePath(WORKSPACE_ROOT, projRoot)) return res.status(403).send('Forbidden');
    if (!req.query.path) return res.status(400).send('Missing path');
    const filePath = path.resolve(projRoot, req.query.path);
    if (!safePath(projRoot, filePath)) return res.status(403).send('Forbidden');
    let stat;
    try { stat = await fs.promises.stat(filePath); } catch { return res.status(404).send('Not found'); }
    if (!stat.isFile()) return res.status(400).send('Not a file');
    const ext = path.extname(filePath).toLowerCase();
    if (ext === '.html') res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; font-src data:");
    if (['.html', '.md', '.txt', '.json', '.csv'].includes(ext)) {
      res.type(ext === '.html' ? 'text/html' : 'text/plain')
         .send(await fs.promises.readFile(filePath, 'utf-8'));
      return;
    }
    const mime = { '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg', '.zip': 'application/zip' }[ext] || 'application/octet-stream';
    const fn = path.basename(filePath);
    res.writeHead(200, { 'Content-Type': mime,
      'Content-Disposition': `attachment; filename="${fn.replace(/[^\x20-\x7E]/g,'_')}"; filename*=UTF-8''${encodeURIComponent(fn)}`,
      'Content-Length': stat.size });
    fs.createReadStream(filePath).pipe(res);
  } catch (err) { res.status(500).send(err.message); }
});

// ─── HTTP proxy → Next.js ─────────────────────────────────────────────────────

function proxyToNext(req, res) {
  const proxyReq = http.request({
    hostname: '127.0.0.1',
    port:     NEXT_PORT,
    path:     req.url,
    method:   req.method,
    headers:  { ...req.headers, host: `127.0.0.1:${NEXT_PORT}` },
  }, proxyRes => {
    if (!res.headersSent)
      res.writeHead(proxyRes.statusCode || 200, proxyRes.headers);
    proxyRes.pipe(res, { end: true });
  });

  proxyReq.on('error', () => {
    if (!res.headersSent) {
      res.type('html').status(502).send(
        '<html><head><meta charset="utf-8"><style>' +
        'body{font-family:monospace;display:flex;align-items:center;justify-content:center;' +
        'height:100vh;margin:0;background:#0a0a0a;color:#ccff00;text-align:center}' +
        'p{color:#555}</style></head><body>' +
        '<div><div style="font-size:32px;margin-bottom:12px">◈</div>' +
        '<h2 style="margin:0 0 8px;letter-spacing:.1em">STARTING UP</h2>' +
        '<p>Next.js is initializing — refreshing in 3s…</p>' +
        '<script>setTimeout(()=>location.reload(),3000)</script></div></body></html>'
      );
    }
  });

  req.pipe(proxyReq, { end: true });
}

app.use((req, res) => proxyToNext(req, res));

// ─── HTTP server + WebSocket proxy ───────────────────────────────────────────

const server = http.createServer(app);
const wss    = new WebSocket.Server({ noServer: true });

server.on('upgrade', (req, socket, head) => {
  if (!trustedOrigin(req.headers.origin, PORT)) {
    socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
    return;
  }
  if (req.url === '/ws/gateway') {
    wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
    return;
  }
  // Proxy all other WS upgrades to Next.js (HMR in dev mode)
  const proxySocket = net.createConnection(NEXT_PORT, '127.0.0.1');
  proxySocket.on('connect', () => {
    const hdrs = Object.entries(req.headers)
      .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v}`)
      .join('\r\n');
    proxySocket.write(`${req.method} ${req.url} HTTP/1.1\r\n${hdrs}\r\n\r\n`);
    if (head?.length) proxySocket.write(head);
    socket.pipe(proxySocket);
    proxySocket.pipe(socket);
  });
  proxySocket.on('error', () => { try { socket.destroy(); } catch {} });
  socket.on('error', () => { try { proxySocket.destroy(); } catch {} });
});

wss.on('connection', (clientWs) => {
  let gwWs         = null;
  let gwReady      = false;
  let connectSent  = false;
  const pending    = [];

  gwWs = new WebSocket(GATEWAY_WS_URL);

  gwWs.on('open', () => {
    // Do NOT send connect yet — wait for connect.challenge to get the nonce
    // If no challenge arrives within 500ms, send without a nonce (fallback)
    setTimeout(() => {
      if (!connectSent) sendConnect('');
    }, 500);
  });

  function sendConnect(challengeNonce) {
    if (connectSent) return;
    connectSent = true;

    const scopes = device ? DEVICE_SCOPES : ['operator.read', 'operator.write'];
    const auth   = { token: GATEWAY_TOKEN };
    if (device?.operatorToken) auth.deviceToken = device.operatorToken;

    let deviceParam = undefined;
    if (device?.privateKeyPem) {
      const signedAtMs = Date.now();
      const signStr = buildSignString({
        deviceId:    device.deviceId,
        clientId:    'cli',
        clientMode:  'cli',
        role:        'operator',
        scopes,
        signedAtMs,
        token:       GATEWAY_TOKEN,
        nonce:       challengeNonce,
      });
      const signature = signEd25519(device.privateKeyPem, signStr);
      deviceParam = {
        id:        device.deviceId,
        publicKey: device.publicKey,
        signature,
        signedAt:  signedAtMs,
        nonce:     challengeNonce,
      };
    }

    const params = {
      minProtocol: 4, maxProtocol: 4,
      client: { id: 'cli', version: '1.0.0', platform: 'win32', mode: 'cli' },
      role: 'operator', scopes,
      caps: ['tool-events'],
      auth,
      ...(deviceParam ? { device: deviceParam } : {}),
    };

    gwWs.send(JSON.stringify({ type: 'req', id: 'dc-connect', method: 'connect', params }));
  }

  gwWs.on('message', (data) => {
    const text = data.toString();
    if (clientWs.readyState === WebSocket.OPEN) clientWs.send(text);
    try {
      const msg = JSON.parse(text);

      // Intercept challenge — sign and send connect
      if (msg.type === 'event' && msg.event === 'connect.challenge' && !connectSent) {
        sendConnect(msg.payload?.nonce || '');
        return;
      }

      if (msg.type === 'res' && msg.id === 'dc-connect') {
        if (msg.ok) {
          console.log('[gateway] connected, scopes:', JSON.stringify(msg.payload?.auth?.scopes));
          gwReady = true;
          if (clientWs.readyState === WebSocket.OPEN)
            clientWs.send(JSON.stringify({ type: 'proxy', event: 'connected' }));
          for (const q of pending) gwWs.send(q);
          pending.length = 0;
        } else {
          console.error('[gateway] connect failed:', msg.error?.message);
          if (clientWs.readyState === WebSocket.OPEN)
            clientWs.send(JSON.stringify({ type: 'proxy', event: 'error', message: msg.error?.message, error: describeGatewayError(msg.error?.message) }));
        }
      }
    } catch { /* non-JSON frame */ }
  });

  gwWs.on('error', err => {
    console.error('[gateway-ws]', err.message);
    if (clientWs.readyState === WebSocket.OPEN)
      clientWs.send(JSON.stringify({ type: 'proxy', event: 'error', message: err.message, error: describeGatewayError(err.message) }));
  });

  gwWs.on('close', () => {
    if (clientWs.readyState === WebSocket.OPEN) {
      clientWs.send(JSON.stringify({ type: 'proxy', event: 'disconnected' }));
      clientWs.close();
    }
  });

  clientWs.on('message', data => {
    const text = data.toString();
    if (gwReady && gwWs?.readyState === WebSocket.OPEN) gwWs.send(text);
    else pending.push(text);
  });

  clientWs.on('close', () => gwWs?.close());
  clientWs.on('error', err => { console.error('[client-ws]', err.message); gwWs?.close(); });
});

// ─── Start Next.js ────────────────────────────────────────────────────────────

let nextProc = null;
let shuttingDown = false;
let nextRestartTimer = null;

function spawnNextJs() {
  const hasBuild = fs.existsSync(path.join(CLIENT_DIR, '.next', 'BUILD_ID'));
  const mode     = hasBuild ? 'start' : 'dev';
  const args     = mode === 'dev'
    ? ['next', 'dev', '-p', String(NEXT_PORT), '-H', '127.0.0.1', '--turbopack']
    : ['next', 'start', '-p', String(NEXT_PORT), '-H', '127.0.0.1'];

  console.log(`[next] ${mode.toUpperCase()} on port ${NEXT_PORT}${hasBuild ? '' : ' (no build found — run npm run build for faster startup)'}`);
  // On Windows use cmd /c to run npx; on Unix run directly (no shell needed)
  const [cmd, cmdArgs] = process.platform === 'win32'
    ? ['cmd', ['/c', 'npx', ...args]]
    : ['npx', args];
  const proc = spawn(cmd, cmdArgs, {
    cwd:   CLIENT_DIR,
    stdio: 'inherit',
    env:   { ...process.env },
  });
  proc.on('error', err => console.error('[next] spawn error:', err.message));
  proc.on('exit', code => {
    if (shuttingDown) return;
    console.error(`[next] exited unexpectedly (${code ?? 'signal'}); restarting in 2s`);
    nextRestartTimer = setTimeout(() => { nextProc = spawnNextJs(); }, 2000);
  });
  return proc;
}

nextProc = spawnNextJs();

function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  if (nextRestartTimer) clearTimeout(nextRestartTimer);
  console.log(`[server] ${signal} received; closing DeepClaw UI`);
  try { nextProc?.kill('SIGTERM'); } catch {}
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
}

['SIGINT', 'SIGTERM'].forEach(signal => process.on(signal, () => shutdown(signal)));

server.listen(PORT, '127.0.0.1', () => {
  console.log(`✅ DeepClaw UI: http://127.0.0.1:${PORT}`);
  console.log(`   Next.js:     http://127.0.0.1:${NEXT_PORT} (proxied)`);
  console.log(`   WS proxy:    ws://127.0.0.1:${PORT}/ws/gateway → ${GATEWAY_WS_URL}`);
  console.log(`   Workspace:   ${WORKSPACE_DIR}`);
  console.log(`   Projects:    ${WORKSPACE_ROOT}`);
});
