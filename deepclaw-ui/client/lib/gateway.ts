'use client';

import { useState, useEffect, useLayoutEffect, useCallback, useRef } from 'react';
import { sendAcknowledged } from './send';
import { eventMatchesActiveSession } from './session';


// ─── Types ────────────────────────────────────────────────────────────────────

export type GatewayStatus = 'disconnected' | 'connecting' | 'connected' | 'error';

/** Actionable description of why the gateway refused or dropped the connection. */
export interface GatewayErrorDetail {
  code:    string;
  message: string;
  hint:    string;
  detail?: string;
}

export interface ContentBlock {
  type:     'text' | 'thinking' | 'toolCall' | 'toolResult';
  text?:    string;
  thinking?: string;
  id?:      string;
  name?:    string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  arguments?: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  result?:  any;
}

export interface ChatMessage {
  id:        string;
  role:      'user' | 'assistant';
  content:   ContentBlock[];
  timestamp: number;
  streaming?: boolean;
}

interface UseGatewayOptions {
  sessionId:  string | null;
  sessionKey: string | null;
  onMessage?: (msg: ChatMessage) => void;
}

// ─── useGateway hook ──────────────────────────────────────────────────────────

export function useGateway({ sessionId, sessionKey, onMessage }: UseGatewayOptions) {
  const [status, setStatus]               = useState<GatewayStatus>('disconnected');
  const [streamingText, setStreamingText] = useState('');
  const [isGenerating, setIsGenerating]   = useState(false);
  const [agentActivity, setAgentActivity] = useState<string | null>(null);
  const [recoveryNeeded, setRecoveryNeeded] = useState(false);
  const [errorDetail, setErrorDetail]     = useState<GatewayErrorDetail | null>(null);

  const wsRef            = useRef<WebSocket | null>(null);
  const pendingSend = useRef(false);
  const retryRequest = useRef<{ text: string; key: string; id: string } | null>(null);
  const reconnectRef     = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectAttemptRef = useRef(0);
  const generatingRef      = useRef(false);
  const streamingTextRef   = useRef('');
  const onMessageRef       = useRef<UseGatewayOptions['onMessage']>(undefined);
  const mountedRef       = useRef(true);
  const sessionRef       = useRef(sessionId);
  const sessionKeyRef    = useRef(sessionKey);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const eventHandlerRef  = useRef<(msg: any) => void>(() => {});
  const connectRef       = useRef<() => void>(() => {});

  useEffect(() => { sessionRef.current = sessionId; }, [sessionId]);
  useEffect(() => { sessionKeyRef.current = sessionKey; }, [sessionKey]);
  useEffect(() => { generatingRef.current = isGenerating; }, [isGenerating]);
  useEffect(() => { streamingTextRef.current = streamingText; }, [streamingText]);
  useEffect(() => { onMessageRef.current = onMessage; }, [onMessage]);
  useEffect(() => { mountedRef.current = true; return () => { mountedRef.current = false; }; }, []);

  const connect = useCallback(() => {
    if (!mountedRef.current) return;
    if (wsRef.current?.readyState === WebSocket.OPEN) return;

    setStatus('connecting');
    const base = window.location.origin;
    const ws = new WebSocket(base.replace(/^http/, 'ws') + '/ws/gateway');
    wsRef.current = ws;

    ws.onopen = () => {
      // wait for proxy 'connected' event from server
    };

    ws.onmessage = (ev) => {
      if (!mountedRef.current) return;
      try {
        const msg = JSON.parse(ev.data);

        if (msg.type === 'proxy') {
          if (msg.event === 'connected') {
            reconnectAttemptRef.current = 0;
            setErrorDetail(null);
            setStatus('connected');
          }
          else if (msg.event === 'disconnected' || msg.event === 'error') {
            if (msg.error) setErrorDetail(msg.error as GatewayErrorDetail);
            setStatus('error');
          }
          return;
        }

        if (msg.type === 'event') eventHandlerRef.current(msg);
      } catch { /* ignore non-JSON */ }
    };

    ws.onerror = () => { if (mountedRef.current) setStatus('error'); };

    ws.onclose = () => {
      if (!mountedRef.current) return;
      const partialText = streamingTextRef.current;
      if (generatingRef.current) {
        // Keep any text already received. The gateway may still have completed
        // the response while the browser socket was unavailable.
        if (partialText) {
          onMessageRef.current?.({
            id: `interrupted-${Date.now()}`,
            role: 'assistant',
            content: [{ type: 'text', text: `${partialText}\n\n[Stream interrupted — reconnecting to recover the final response.]` }],
            timestamp: Date.now(),
          });
        }
        setRecoveryNeeded(true);
      }
      setStatus('disconnected');
      setIsGenerating(false);
      setAgentActivity(null);
      setStreamingText('');
      wsRef.current = null;
      if (reconnectRef.current) clearTimeout(reconnectRef.current);
      const attempt = reconnectAttemptRef.current++;
      const delay = Math.min(15000, 1000 * (2 ** Math.min(attempt, 4)));
      reconnectRef.current = setTimeout(() => {
        if (mountedRef.current) connectRef.current();
      }, delay);
    };
  }, []);

  const streamRef = useRef<ChatMessage | null>(null);

  const handleGatewayEvent = useCallback((msg: {
    type: string; event: string;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    payload?: any;
  }) => {
    const { event, payload } = msg;
    if (!eventMatchesActiveSession(payload, sessionRef.current, sessionKeyRef.current)) return;

    // Agent activity events — extract current tool/state label
    if (event === 'agent') {
      const state = payload?.state ?? payload?.status ?? '';
      const tool  = payload?.tool ?? payload?.name ?? payload?.toolName ?? null;
      if (state === 'idle' || state === 'done' || state === 'complete') {
        setAgentActivity(null);
      } else if (tool) {
        setAgentActivity(String(tool));
      } else if (state) {
        setAgentActivity(String(state));
      }
      return;
    }

    // session.operation — tool call in progress
    if (event === 'session.operation') {
      const op   = payload?.op ?? '';
      const name = payload?.name ?? payload?.tool ?? null;
      if (op === 'tool_call' || op === 'tool_start') {
        setAgentActivity(name ? String(name) : 'tool call');
      } else if (op === 'tool_end' || op === 'done') {
        setAgentActivity(null);
      }
      return;
    }

    if (event === 'chat') {
      if (payload?.state === 'delta' && payload?.replace) {
        // The gateway restarts the visible stream (e.g. after a retry).
        setIsGenerating(true);
        setStreamingText(String(payload.deltaText ?? ''));
      } else if (payload?.state === 'delta' && payload?.deltaText) {
        setIsGenerating(true);
        setStreamingText(prev => prev + payload.deltaText);
      } else if (payload?.state === 'error' || payload?.state === 'aborted') {
        // A failed run never sends `final`; without this the UI stays "working".
        const partial = streamingTextRef.current;
        const reason = payload?.state === 'aborted' ? 'Run stopped.' : `Run failed: ${payload?.errorMessage || 'unknown error'}`;
        streamRef.current = null;
        setStreamingText('');
        setIsGenerating(false);
        setAgentActivity(null);
        onMessage?.({
          id:        `chat-${payload?.sessionKey}-${payload?.seq || Date.now()}-${payload?.state}`,
          role:      'assistant',
          content:   [{ type: 'text', text: partial ? `${partial}\n\n[${reason}]` : `⚠️ ${reason}` }],
          timestamp: Date.now(),
        });
      } else if (payload?.state === 'final' && payload?.message) {
        const m = payload.message;
        const chatMsg: ChatMessage = {
          id:        `chat-${payload.sessionKey}-${payload.seq || Date.now()}`,
          role:      m.role,
          content:   normaliseContent(m.content),
          timestamp: m.timestamp || Date.now(),
        };
        streamRef.current = null;
        setStreamingText('');
        setIsGenerating(false);
        setAgentActivity(null);
        setRecoveryNeeded(false);
        onMessage?.(chatMsg);
      }
      return;
    }

    if (event === 'session.message' && payload?.message) {
      const m = payload.message;
      const chatMsg: ChatMessage = {
        id:        payload.id || String(Date.now()),
        role:      m.role,
        content:   normaliseContent(m.content),
        timestamp: m.timestamp || Date.now(),
      };
      streamRef.current = null;
      setStreamingText('');
      setIsGenerating(false);
      setAgentActivity(null);
      setRecoveryNeeded(false);
      onMessage?.(chatMsg);
    }
  }, [onMessage]);

  // Keep refs up-to-date so closures defined before don't go stale
  useLayoutEffect(() => {
    eventHandlerRef.current = handleGatewayEvent;
    connectRef.current      = connect;
  });

  useEffect(() => {
    connect();
    return () => {
      mountedRef.current = false;
      if (reconnectRef.current) clearTimeout(reconnectRef.current);
      wsRef.current?.close();
    };
  }, [connect]);

  const sendMessage = useCallback(async (text: string) => {
    if (pendingSend.current) return false;
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return false;
    const key = sessionKeyRef.current || sessionRef.current;
    if (!key) return false;

    setIsGenerating(true);
    setAgentActivity(null);

    pendingSend.current = true;
    let last = retryRequest.current;
    try { last = JSON.parse(sessionStorage.getItem(`pending-send-${key}`) || 'null') || last; } catch {}
    const reqId = last?.text === text && last.key === key ? last.id : `send-${crypto.randomUUID()}`;
    retryRequest.current = { text, key, id: reqId };
    try { sessionStorage.setItem(`pending-send-${key}`, JSON.stringify(retryRequest.current)); } catch {}
    const accepted = await sendAcknowledged(wsRef.current, {
      type:   'req',
      id:     reqId,
      method: 'sessions.send',
      params: { key, message: text, idempotencyKey: reqId },
    });
    pendingSend.current = false;
    if (accepted) {
      retryRequest.current = null;
      try { sessionStorage.removeItem(`pending-send-${key}`); } catch {}
    }
    else if (mountedRef.current) { setIsGenerating(false); setAgentActivity(null); }
    return accepted;
  }, []);

  const sendInterrupt = useCallback(() => {
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return false;
    const key = sessionKeyRef.current || sessionRef.current;
    if (!key) return false;

    const reqId = `interrupt-${Date.now()}`;
    wsRef.current.send(JSON.stringify({
      type:   'req',
      id:     reqId,
      method: 'sessions.interrupt',
      params: { key },
    }));
    setIsGenerating(false);
    setAgentActivity(null);
    setStreamingText('');
    return true;
  }, []);

  return { status, errorDetail, streamingText, isGenerating, agentActivity, recoveryNeeded, sendMessage, sendInterrupt };
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function normaliseContent(raw: unknown): ContentBlock[] {
  if (!Array.isArray(raw)) {
    return [{ type: 'text', text: String(raw ?? '') }];
  }
  return raw.map((block: { type?: string; text?: string; thinking?: string; id?: string; name?: string; input?: unknown; content?: unknown }) => {
    switch (block.type) {
      case 'text':
        return { type: 'text' as const, text: block.text ?? '' };
      case 'thinking':
        return { type: 'thinking' as const, thinking: block.thinking ?? '' };
      case 'tool_use':
      case 'toolCall':
        return { type: 'toolCall' as const, id: block.id, name: block.name, arguments: (block as {arguments?: unknown}).arguments ?? block.input };
      case 'tool_result':
      case 'toolResult':
        return { type: 'toolResult' as const, id: block.id, result: block.content ?? (block as {result?: unknown}).result };
      default:
        return { type: 'text' as const, text: JSON.stringify(block) };
    }
  });
}
