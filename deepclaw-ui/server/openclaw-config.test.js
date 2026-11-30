const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const path = require('path');
const { scientistWorkspace } = require('./openclaw-config');

test('reads the legacy agents.list layout', () => {
  const cfg = { agents: { list: [{ id: 'main', workspace: '/w/main' }, { id: 'scientist', workspace: '/w/sci' }] } };
  assert.equal(scientistWorkspace(cfg), '/w/sci');
});

test('reads the keyed agents.entries layout (OpenClaw 2026.11+)', () => {
  const cfg = { agents: { entries: { main: { workspace: '/w/main' }, scientist: { workspace: '~/.openclaw/workspace-scientist' } } } };
  assert.equal(scientistWorkspace(cfg), path.join(os.homedir(), '.openclaw/workspace-scientist'));
});

test('falls back to the first agent with a workspace', () => {
  assert.equal(scientistWorkspace({ agents: { entries: { main: { workspace: '/w/main' } } } }), '/w/main');
  assert.equal(scientistWorkspace({}), null);
});
