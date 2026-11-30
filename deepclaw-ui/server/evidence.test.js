const test = require('node:test');
const assert = require('node:assert/strict');
const { normaliseEvidence } = require('./evidence');

test('evidence API view excludes paper metadata and computes audit summary', () => {
  const result = normaliseEvidence({ items: [
    { type: 'source-paper', title: 'metadata only' },
    { ev_id: 'EV-001', original_text: 'source', claim_text: 'claim', verified: true, audit_result: 'faithful' },
    { ev_id: 'EV-002', original_text: 'source', audit_result: 'drifted' },
  ] });
  assert.equal(result.summary.total, 2);
  assert.equal(result.summary.audited, 2);
  assert.equal(result.summary.verified, 1);
  assert.equal(result.summary.auditCounts.faithful, 1);
  assert.equal(result.summary.auditCounts.drifted, 1);
});

test('older records fall back to the cited report sentence', () => {
  const result = normaliseEvidence({ items: [
    { ev_id: 'EV-001', original_text: 'source', claim_text: '', report_sentence: 'Sentence citing it [EV-001].' },
  ] });
  assert.equal(result.items[0].claimText, 'Sentence citing it [EV-001].');
  assert.equal(result.items[0].claimLocation, 'report.md');
  assert.equal(result.summary.cited, 1);
});
