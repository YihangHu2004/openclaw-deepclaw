import test from 'node:test';
import assert from 'node:assert/strict';
import { eventMatchesActiveSession } from '../client/lib/session.ts';

test('gateway events from another session are ignored', () => {
  assert.equal(eventMatchesActiveSession({ sessionKey: 'agent:other' }, 'current-id', 'agent:current'), false);
  assert.equal(eventMatchesActiveSession({ sessionId: 'other-id' }, 'current-id', 'agent:current'), false);
});

test('only attributable active-session events are accepted', () => {
  assert.equal(eventMatchesActiveSession({ sessionKey: 'agent:current' }, 'current-id', 'agent:current'), true);
  assert.equal(eventMatchesActiveSession({ message: { sessionId: 'current-id' } }, 'current-id', 'agent:current'), true);
  assert.equal(eventMatchesActiveSession({ state: 'connected' }, 'current-id', 'agent:current'), false);
});
