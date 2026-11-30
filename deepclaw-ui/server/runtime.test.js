const test = require('node:test');
const assert = require('node:assert/strict');
const { parseTrajectory, normaliseRuntime } = require('./runtime');

test('runtime view ignores malformed trajectory lines and surfaces failures', () => {
  const trajectory = parseTrajectory('{"timestamp":"2026-01-01","phase":"S3","step":2,"action":{"tool_name":"read"},"observation":"done"}\ninvalid');
  const result = normaliseRuntime({ current_stage: 4, stage_status: { 3: 'failed', 4: 'pending' }, pending_action: 'repair evidence' }, trajectory);
  assert.equal(result.trajectory.length, 1);
  assert.deepEqual(result.failedStages, [3]);
  assert.equal(result.pendingAction, 'repair evidence');
});
