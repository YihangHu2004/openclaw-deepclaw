// Maps gateway RPC payloads (sessions.list, chat.history) to the shapes the
// DeepClaw client already uses. OpenClaw 2026.11+ keeps sessions in SQLite, so
// these RPCs replace reading agents/*/sessions/*.jsonl directly.

function mapGatewaySessions(payload, agent) {
  const rows = Array.isArray(payload?.sessions) ? payload.sessions : [];
  const a = agent ? String(agent).toLowerCase() : null;
  return rows
    .filter(s => s && s.key && !s.archived)
    .filter(s => !a || String(s.agentId || '').toLowerCase() === a || s.key.toLowerCase().includes(a))
    .map(s => ({
      id:        s.sessionId || s.key,
      key:       s.key,
      updatedAt: s.updatedAt || s.lastActivityAt || s.createdAt,
      startedAt: s.startedAt || s.createdAt,
      channel:   s.channel || s.kind || 'gateway',
      label:     s.title || s.derivedTitle || s.label || s.displayName || (s.sessionId || s.key).slice(0, 8),
    }))
    .sort((x, y) => (y.updatedAt || 0) - (x.updatedAt || 0));
}

function findSessionKey(payload, id) {
  const rows = Array.isArray(payload?.sessions) ? payload.sessions : [];
  const row = rows.find(s => s && (s.sessionId === id || s.key === id));
  return row?.key || null;
}

function toBlocks(content) {
  if (Array.isArray(content)) return content;
  if (content == null) return [];
  return [{ type: 'text', text: typeof content === 'string' ? content : JSON.stringify(content) }];
}

function mapGatewayHistory(payload) {
  const messages = Array.isArray(payload?.messages) ? payload.messages : [];
  return messages
    .filter(m => m && (m.role === 'user' || m.role === 'assistant' || (m.role === 'custom' && m.display !== false)))
    .map((m, i) => ({
      id:        m.__openclaw?.id || m.id || `msg-${i}`,
      parentId:  m.__openclaw?.parentId || null,
      timestamp: m.timestamp,
      role:      m.role === 'user' ? 'user' : 'assistant',
      content:   toBlocks(m.content),
    }));
}

module.exports = { mapGatewaySessions, mapGatewayHistory, findSessionKey };
