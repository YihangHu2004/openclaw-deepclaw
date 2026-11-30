function parseTrajectory(text, limit = 50) {
  if (!text) return [];
  const records = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const value = JSON.parse(line);
      if (value && typeof value === 'object') {
        records.push({
          timestamp: typeof value.timestamp === 'string' ? value.timestamp : null,
          phase: typeof value.phase === 'string' ? value.phase : 'unknown',
          step: Number(value.step) || null,
          action: String(value.action?.tool_name || ''),
          observation: String(value.observation || ''),
          reflection: String(value.reflection || ''),
        });
      }
    } catch { /* skip incomplete writes and malformed legacy lines */ }
  }
  return records.slice(-limit).reverse();
}

function normaliseRuntime(state, trajectory) {
  const stageStatus = state?.stage_status && typeof state.stage_status === 'object' ? state.stage_status : {};
  const failedStages = Object.entries(stageStatus)
    .filter(([, status]) => status === 'failed')
    .map(([stage]) => Number(stage))
    .filter(Number.isFinite)
    .sort((a, b) => a - b);
  return {
    currentStage: Number(state?.current_stage || 1),
    mode: state?.mode || null,
    lastUpdated: state?.last_updated || null,
    pendingAction: state?.pending_action || null,
    checkpoint: state?.interactive_checkpoint || null,
    failedStages,
    trajectory,
  };
}

module.exports = { parseTrajectory, normaliseRuntime };
