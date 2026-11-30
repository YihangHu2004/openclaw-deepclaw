function normaliseEvidence(raw) {
  const items = Array.isArray(raw?.items) ? raw.items.filter(item => item?.type !== 'source-paper' && item?.ev_id) : [];
  const records = items.map(item => ({
    evId: String(item.ev_id),
    paperId: String(item.paper_id || ''),
    originalText: String(item.original_text || ''),
    claimText: String(item.claim_text || ''),
    claimLocation: String(item.claim_location || ''),
    sourceType: String(item.source_type || 'unknown'),
    confidence: String(item.confidence || 'unknown'),
    auditResult: item.audit_result ? String(item.audit_result) : null,
    verified: item.verified === true,
    stageAdded: Number(item.stage_added || 0) || null,
  }));
  const audited = records.filter(item => item.auditResult);
  const auditCounts = { faithful: 0, fixed: 0, drifted: 0, unsupported: 0 };
  for (const item of audited) {
    if (Object.hasOwn(auditCounts, item.auditResult)) auditCounts[item.auditResult] += 1;
  }
  return {
    summary: {
      total: records.length,
      audited: audited.length,
      verified: records.filter(item => item.verified).length,
      cited: records.filter(item => item.claimLocation).length,
      auditCounts,
    },
    items: records,
  };
}

module.exports = { normaliseEvidence };
