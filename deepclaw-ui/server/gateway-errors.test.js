const test = require('node:test');
const assert = require('node:assert/strict');
const { describeGatewayError } = require('./gateway-errors');

test('pairing errors explain how to approve the device', () => {
  const result = describeGatewayError('pairing required: device identity changed and must be re-approved');
  assert.equal(result.code, 'pairing_required');
  assert.match(result.hint, /openclaw devices approve/);
  assert.match(result.detail, /re-approved/);
});

test('connection failures are reported as unreachable', () => {
  assert.equal(describeGatewayError('connect ECONNREFUSED 127.0.0.1:18789').code, 'unreachable');
});

test('unknown errors keep the original message', () => {
  const result = describeGatewayError('something odd');
  assert.equal(result.code, 'gateway_error');
  assert.equal(result.message, 'something odd');
});

test('missing device identity is treated as a pairing problem', () => {
  assert.equal(describeGatewayError('device identity required').code, 'pairing_required');
});
