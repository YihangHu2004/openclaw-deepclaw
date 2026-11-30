const test = require('node:test');
const assert = require('node:assert/strict');
const { mapGatewaySessions, mapGatewayHistory, findSessionKey } = require('./gateway-sessions');

const list = { sessions: [
  { key: 'agent:scientist:dashboard:a', sessionId: 's1', agentId: 'scientist', displayName: 'calm-shrimp', createdAt: 1, updatedAt: 5 },
  { key: 'agent:main:main', sessionId: 's2', agentId: 'main', updatedAt: 9 },
  { key: 'agent:scientist:old', sessionId: 's3', agentId: 'scientist', archived: true, updatedAt: 7 },
] };

test('maps and filters gateway session rows', () => {
  const out = mapGatewaySessions(list, 'scientist');
  assert.equal(out.length, 1);
  assert.deepEqual(out[0], { id: 's1', key: 'agent:scientist:dashboard:a', updatedAt: 5, startedAt: 1, channel: 'gateway', label: 'calm-shrimp' });
  assert.equal(mapGatewaySessions(list).length, 2);
});

test('finds a session key by id or key', () => {
  assert.equal(findSessionKey(list, 's1'), 'agent:scientist:dashboard:a');
  assert.equal(findSessionKey(list, 'agent:main:main'), 'agent:main:main');
  assert.equal(findSessionKey(list, 'nope'), null);
});

test('maps chat.history messages to content blocks', () => {
  const out = mapGatewayHistory({ messages: [
    { role: 'user', content: 'hello', timestamp: 1, __openclaw: { id: 'u1' } },
    { role: 'assistant', content: [{ type: 'text', text: 'hi' }], timestamp: 2 },
    { role: 'custom', content: 'Model not found', timestamp: 3 },
    { role: 'system', content: 'hidden', timestamp: 4 },
  ] });
  assert.equal(out.length, 3);
  assert.deepEqual(out[0], { id: 'u1', parentId: null, timestamp: 1, role: 'user', content: [{ type: 'text', text: 'hello' }] });
  assert.equal(out[2].role, 'assistant');
});
