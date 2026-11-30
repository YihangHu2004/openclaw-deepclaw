// Reads agent definitions from openclaw.json across OpenClaw config layouts.
// Up to 2026.10 agents lived in `agents.list` (an array of { id, workspace }).
// From 2026.11 they live in `agents.entries`, an object keyed by agent id.

const os = require('os');
const path = require('path');

function expandHome(p) {
  if (typeof p !== 'string' || !p) return p;
  if (p === '~') return os.homedir();
  if (p.startsWith('~/')) return path.join(os.homedir(), p.slice(2));
  return p;
}

function agentsFromConfig(cfg) {
  const agents = cfg?.agents || {};
  const out = [];
  if (agents.entries && typeof agents.entries === 'object' && !Array.isArray(agents.entries)) {
    for (const [id, entry] of Object.entries(agents.entries)) {
      if (entry && typeof entry === 'object') out.push({ ...entry, id: entry.id || id });
    }
  }
  if (Array.isArray(agents.list)) {
    for (const entry of agents.list) {
      if (entry && typeof entry === 'object' && !out.some(a => a.id === entry.id)) out.push(entry);
    }
  }
  return out.map(a => ({ ...a, workspace: expandHome(a.workspace) }));
}

function scientistWorkspace(cfg) {
  const agents = agentsFromConfig(cfg);
  const agent = agents.find(a => a.id === 'scientist') || agents.find(a => a.workspace);
  return agent?.workspace || null;
}

module.exports = { agentsFromConfig, scientistWorkspace, expandHome };
