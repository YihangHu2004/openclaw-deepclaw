// Turns raw OpenClaw gateway connect errors into something a user can act on.

const PAIRING_HINT = 'Approve this device in a terminal: run `openclaw devices list`, then `openclaw devices approve <request-id>`.';

function describeGatewayError(message) {
  const text = String(message || '').trim();
  const lower = text.toLowerCase();
  if (lower.includes('pairing required') || lower.includes('must be re-approved') || lower.includes('not paired') || lower.includes('device identity')) {
    return { code: 'pairing_required', message: 'This device needs to be approved by the OpenClaw gateway.', hint: PAIRING_HINT, detail: text };
  }
  if (lower.includes('token') && (lower.includes('invalid') || lower.includes('mismatch') || lower.includes('unauthorized'))) {
    return { code: 'auth_failed', message: 'The gateway rejected the configured token.', hint: 'Check the gateway token in ~/.openclaw/openclaw.json, then restart DeepClaw UI.', detail: text };
  }
  if (lower.includes('econnrefused') || lower.includes('connection closed') || lower.includes('timeout')) {
    return { code: 'unreachable', message: 'The OpenClaw gateway is not reachable.', hint: 'Start the gateway with `openclaw gateway`, then reload this page.', detail: text };
  }
  return { code: 'gateway_error', message: text || 'The gateway refused the connection.', hint: '', detail: text };
}

module.exports = { describeGatewayError };
