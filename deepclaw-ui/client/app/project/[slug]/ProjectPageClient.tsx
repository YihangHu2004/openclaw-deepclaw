'use client';

import { useEffect, useState, useCallback } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import LobsterLogo from '@/components/LobsterLogo';
import BladeCursor from '@/components/BladeCursor';
import ChatPanel from '@/components/ChatPanel';
import WorkPanel from '@/components/WorkPanel';
import { fetchProjectMeta, fetchProjectEvidence, fetchProjectRuntime, fetchSessions, bindProjectSession, EvidenceData, EvidenceRecord, ProjectMeta, RuntimeData, SessionMeta } from '@/lib/api';

type PanelMode = 'split' | 'preview' | 'full';

const STATUS_COLOR: Record<string, string> = {
  planning: 'var(--nb-orange)',
  active:   'var(--nb-lime)',
  complete: 'var(--nb-cyan)',
  done:     'var(--nb-cyan)',
};

// ─── Session link dropdown ────────────────────────────────────────────────────

function SessionLinker({ sessions, onBind, onClose }: {
  sessions: SessionMeta[];
  onBind:   (key: string) => void;
  onClose:  () => void;
}) {
  return (
    <div className="flex items-center gap-2 px-4 py-2 border-b"
         style={{ borderColor: 'var(--border)', background: 'var(--bg-elevated)', flexWrap: 'wrap',
                  borderBottomWidth: 2 }}>
      <span style={{ fontSize: 11, color: 'var(--text-secondary)', fontFamily: 'var(--font-mono)',
                     textTransform: 'uppercase', letterSpacing: '0.08em', flexShrink: 0 }}>
        Link Session:
      </span>
      {sessions.length === 0 ? (
        <span style={{ fontSize: 11, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>NO SESSIONS</span>
      ) : (
        <div className="flex gap-1.5 flex-wrap">
          {sessions.map(s => (
            <button key={s.key} onClick={() => onBind(s.key)} className="dc-btn-sm">
              {s.label || s.id.slice(0, 10)}
              <span style={{ color: 'var(--text-muted)', marginLeft: 4 }}>
                {s.updatedAt ? new Date(s.updatedAt).toLocaleDateString('en-US', { month: 'numeric', day: 'numeric' }) : ''}
              </span>
            </button>
          ))}
        </div>
      )}
      <button onClick={onClose} className="dc-btn-ghost" style={{ marginLeft: 'auto' }}>✕</button>
    </div>
  );
}

function PipelineStatus({ project }: { project: ProjectMeta | null }) {
  const pipeline = project?.pipeline;
  if (!pipeline) return null;
  const latestGate = pipeline.gates[0];
  const blockers = latestGate?.blockers ?? [];
  return (
    <section aria-label="Research progress" className="flex items-center gap-3 px-4 py-2 shrink-0"
             style={{ background: 'rgba(255,255,255,0.018)', borderBottom: '1px solid var(--border)', flexWrap: 'wrap' }}>
      <span style={{ fontSize: 10, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)', letterSpacing: '0.1em' }}>
        PIPELINE · {pipeline.mode || 'UNKNOWN'}
      </span>
      <span style={{ fontSize: 12, color: 'var(--text-primary)', fontFamily: 'var(--font-mono)' }}>
        Current stage: S{pipeline.currentStage}
      </span>
      {latestGate ? (
        <span style={{ fontSize: 11, color: latestGate.passed ? 'var(--nb-lime)' : '#fb7185', fontFamily: 'var(--font-mono)' }}>
          S{latestGate.stage} {latestGate.passed ? 'Check passed' : 'Action required'}
        </span>
      ) : <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>No quality checks recorded</span>}
      {blockers.map(blocker => (
        <span key={blocker} style={{ fontSize: 12, color: '#fbbf24', overflowWrap: 'anywhere' }}>
          {blocker}
        </span>
      ))}
    </section>
  );
}

const AUDIT_STYLE: Record<string, { label: string; color: string }> = {
  faithful: { label: 'Faithful', color: 'var(--nb-lime)' },
  fixed: { label: 'Corrected', color: 'var(--nb-cyan)' },
  drifted: { label: 'Drifted', color: '#fbbf24' },
  unsupported: { label: 'Unsupported', color: '#fb7185' },
};

function EvidenceRow({ item }: { item: EvidenceRecord }) {
  const audit = item.auditResult ? AUDIT_STYLE[item.auditResult] : null;
  return (
    <details style={{ border: '1px solid var(--border)', borderRadius: 8, background: 'var(--bg-surface)' }}>
      <summary className="flex items-center gap-2 px-3 py-2 cursor-pointer" style={{ listStyle: 'none' }}>
        <span style={{ color: 'var(--nb-cyan)', fontSize: 11, fontFamily: 'var(--font-mono)', flexShrink: 0 }}>{item.evId}</span>
        <span className="truncate" style={{ color: 'var(--text-primary)', fontSize: 12, flex: 1 }}>{item.claimText || 'No claim recorded'}</span>
        {audit ? <span style={{ color: audit.color, fontSize: 10, fontFamily: 'var(--font-mono)', flexShrink: 0 }}>{audit.label}</span>
          : <span style={{ color: 'var(--text-muted)', fontSize: 10, flexShrink: 0 }}>Not audited</span>}
      </summary>
      <div className="px-3 pb-3" style={{ borderTop: '1px solid var(--border)' }}>
        <div style={{ paddingTop: 10, fontSize: 12, lineHeight: 1.65, overflowWrap: 'anywhere' }}>
          <span style={{ color: 'var(--text-muted)' }}>Claim</span><br />{item.claimText || 'No claim recorded'}
        </div>
        <div style={{ paddingTop: 10, fontSize: 10, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
          Paper {item.paperId || 'Not recorded'} · {item.sourceType} · {item.confidence} · S{item.stageAdded || '?'}
        </div>
        <div style={{ marginTop: 9, color: 'var(--text-secondary)', fontSize: 12, lineHeight: 1.65 }}>
          <span style={{ color: 'var(--text-muted)', fontSize: 10, fontFamily: 'var(--font-mono)' }}>Source excerpt</span><br />
          {item.originalText || 'No source excerpt recorded'}
        </div>
        {item.claimLocation && <div style={{ marginTop: 9, color: 'var(--text-muted)', fontSize: 11 }}>
          Claim location: {item.claimLocation}
        </div>}
      </div>
    </details>
  );
}

function EvidencePanel({ slug, onClose }: { slug: string; onClose: () => void }) {
  const [data, setData] = useState<EvidenceData | null>(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<'all' | 'needs-review' | 'issues'>('all');
  const load = useCallback(async () => {
    setError('');
    try { setData(await fetchProjectEvidence(slug)); }
    catch { setError('Could not load evidence. Try again.'); }
  }, [slug]);
  useEffect(() => { void load(); }, [load]);
  const items = data?.items.filter(item => {
    if (filter === 'needs-review') return !item.auditResult;
    if (filter === 'issues') return item.auditResult === 'drifted' || item.auditResult === 'unsupported';
    return true;
  }) ?? [];
  const summary = data?.summary;
  return (
    <section aria-label="Evidence panel" style={{ borderBottom: '1px solid var(--border)', background: 'var(--bg-base)', maxHeight: 390, display: 'flex', flexDirection: 'column' }}>
      <div className="flex items-center gap-3 px-4 py-3 shrink-0" style={{ borderBottom: '1px solid var(--border)' }}>
        <div><div style={{ color: 'var(--text-primary)', fontSize: 13, fontWeight: 600 }}>Evidence</div><div style={{ color: 'var(--text-muted)', fontSize: 10, marginTop: 2 }}>Compare recorded claims with their source excerpts and audit labels.</div></div>
        <div className="flex items-center gap-2 ml-auto">
          <button onClick={() => void load()} className="dc-btn-ghost" style={{ fontSize: 11 }}>Refresh</button>
          <button onClick={onClose} className="dc-btn-ghost" aria-label="Close evidence panel">✕</button>
        </div>
      </div>
      {error ? <div role="alert" className="dc-error">{error}<button onClick={() => void load()} className="dc-btn-ghost">Retry</button></div> : !summary ? <div style={{ padding: 20, color: 'var(--text-muted)', fontSize: 12 }}>Loading evidence…</div> : <>
        <div className="flex gap-2 px-4 py-2 shrink-0" style={{ flexWrap: 'wrap', borderBottom: '1px solid var(--border)' }}>
          <span style={{ fontSize: 11, color: 'var(--text-secondary)' }}>{summary.total} records</span>
          <span style={{ fontSize: 11, color: 'var(--nb-lime)' }}>Audited: {summary.audited}</span>
          <span style={{ fontSize: 11, color: '#fbbf24' }}>Unaudited {summary.total - summary.audited}</span>
          <span style={{ fontSize: 11, color: '#fb7185' }}>Issues {summary.auditCounts.drifted + summary.auditCounts.unsupported}</span>
          <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>Recorded locations: {summary.cited} (not checked against report)</span>
          {(['all', 'needs-review', 'issues'] as const).map(value => <button key={value} onClick={() => setFilter(value)} className="dc-btn-ghost" aria-pressed={filter === value} style={{ fontSize: 10, color: filter === value ? 'var(--nb-cyan)' : undefined }}>{({ all: 'All', 'needs-review': 'Unaudited', issues: 'Issues' })[value]}</button>)}
        </div>
        <div className="dc-scroll" style={{ overflowY: 'auto', padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
          {items.length ? items.map(item => <EvidenceRow key={item.evId} item={item} />) : <div style={{ padding: 14, color: 'var(--text-muted)', fontSize: 12 }}>No evidence matches this filter.</div>}
        </div>
      </>}
    </section>
  );
}

function RuntimePanel({ slug, onClose }: { slug: string; onClose: () => void }) {
  const [data, setData] = useState<RuntimeData | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    setError('');
    try { setData(await fetchProjectRuntime(slug)); }
    catch { setError('Could not load activity. Try again.'); }
  }, [slug]);
  useEffect(() => { void load(); }, [load]);
  return (
    <section aria-label="Activity panel" style={{ borderBottom: '1px solid var(--border)', background: 'var(--bg-base)', maxHeight: 390, display: 'flex', flexDirection: 'column' }}>
      <div className="flex items-center gap-3 px-4 py-3 shrink-0" style={{ borderBottom: '1px solid var(--border)' }}>
        <div><div style={{ color: 'var(--text-primary)', fontSize: 13, fontWeight: 600 }}>Activity</div><div style={{ color: 'var(--text-muted)', fontSize: 10, marginTop: 2 }}>Inspect recorded actions and stage status. Resuming runs is not yet available.</div></div>
        <div className="flex items-center gap-2 ml-auto"><button onClick={() => void load()} className="dc-btn-ghost" style={{ fontSize: 11 }}>Refresh</button><button onClick={onClose} className="dc-btn-ghost" aria-label="Close activity panel">✕</button></div>
      </div>
      {error ? <div role="alert" className="dc-error">{error}<button onClick={() => void load()} className="dc-btn-ghost">Retry</button></div> : !data ? <div style={{ padding: 20, color: 'var(--text-muted)', fontSize: 12 }}>Loading activity…</div> : <>
        <div className="flex gap-3 px-4 py-2 shrink-0" style={{ flexWrap: 'wrap', borderBottom: '1px solid var(--border)', fontSize: 11 }}>
          <span style={{ color: 'var(--text-secondary)' }}>Current stage: S{data.currentStage}</span>
          <span style={{ color: data.failedStages.length ? '#fb7185' : 'var(--nb-lime)' }}>{data.failedStages.length ? `Failed stages: S${data.failedStages.join('、S')}` : 'No stage failures recorded'}</span>
          {Boolean(data.pendingAction) && <span style={{ color: '#fbbf24', overflowWrap: 'anywhere' }}>Pending: {typeof data.pendingAction === 'string' ? data.pendingAction : JSON.stringify(data.pendingAction)}</span>}
          {Boolean(data.checkpoint) && <span style={{ color: 'var(--nb-cyan)', overflowWrap: 'anywhere' }}>Checkpoint: {typeof data.checkpoint === 'string' ? data.checkpoint : JSON.stringify(data.checkpoint)}</span>}
        </div>
        <div className="dc-scroll" style={{ overflowY: 'auto', padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
          {data.trajectory.length ? data.trajectory.map((event, index) => <div key={`${event.timestamp}-${index}`} style={{ border: '1px solid var(--border)', borderRadius: 8, padding: '9px 11px', background: 'var(--bg-surface)' }}>
            <div className="flex gap-2" style={{ alignItems: 'center' }}><span style={{ color: 'var(--nb-cyan)', fontSize: 10, fontFamily: 'var(--font-mono)' }}>{event.phase}#{event.step ?? '?'}</span><span style={{ color: 'var(--text-primary)', fontSize: 12 }}>{event.action || 'Action not recorded'}</span><span style={{ marginLeft: 'auto', color: 'var(--text-muted)', fontSize: 10, fontFamily: 'var(--font-mono)' }}>{event.timestamp || ''}</span></div>
            {(event.observation || event.reflection) && <div style={{ marginTop: 6, color: 'var(--text-secondary)', fontSize: 11, lineHeight: 1.5 }}>{event.observation || event.reflection}</div>}
          </div>) : <div style={{ padding: 14, color: 'var(--text-muted)', fontSize: 12 }}>No activity recorded yet. Logged actions will appear here as research progresses.</div>}
        </div>
      </>}
    </section>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function ProjectPageClient() {
  const params        = useParams<{ slug: string }>();
  const slug          = params.slug;
  const router        = useRouter();
  const searchParams  = useSearchParams();
  const initMessage   = searchParams.get('init') ?? undefined;

  const [project, setProject]         = useState<ProjectMeta | null>(null);
  const [sessions, setSessions]       = useState<SessionMeta[]>([]);
  const [loading, setLoading]         = useState(true);
  const [loadError, setLoadError] = useState('');
  const [showLink, setShowLink]       = useState(false);
  const [panelMode, setPanelMode]     = useState<PanelMode>('split');
  const [htmlPreview, setHtmlPreview] = useState<string | null>(null);
  const [mobilePane, setMobilePane] = useState<'chat' | 'files'>('chat');
  const [showEvidence, setShowEvidence] = useState(false);
  const [showRuntime, setShowRuntime] = useState(false);

  const handleHtmlPreview = useCallback((html: string) => {
    setHtmlPreview(html);
    setPanelMode(m => m === 'split' ? 'preview' : m);
  }, []);

  const load = useCallback(async () => {
    setLoading(true); setLoadError('');
    try {
      const [proj, sess] = await Promise.all([
        fetchProjectMeta(slug),
        fetchSessions('scientist'),
      ]);
      setProject(proj);
      setSessions(sess);
    } catch { setLoadError('Could not load the project or its sessions.'); }
    finally { setLoading(false); }
  }, [slug]);

   
  useEffect(() => { load(); }, [load]);

  const handleBind = async (sessionKey: string) => {
    if (!project) return;
    await bindProjectSession(slug, sessionKey);
    setProject({ ...project, sessionKey });
    setShowLink(false);
  };

  const handleSessionCreated = useCallback(async (newSessionId: string, newSessionKey: string) => {
    if (!project) return;
    setProject({ ...project, sessionKey: newSessionKey });
    try {
      const sess = await fetchSessions('scientist');
      setSessions(sess);
    } catch { /* keep existing list */ }
  }, [project]);

  const statusColor = STATUS_COLOR[project?.status?.toLowerCase() ?? ''] ?? '#555';
  const linkedSession = sessions.find(s => s.key === project?.sessionKey);
  const sessionId  = linkedSession?.id ?? project?.sessionKey?.split(':').pop() ?? null;
  const sessionKey = project?.sessionKey ?? null;
  const chatW = panelMode === 'split' ? '50%' : panelMode === 'preview' ? '32%' : '22%';

  if (loadError) return <div role="alert" className="dc-error">{loadError}<button className="dc-btn-ghost" onClick={load}>Retry</button></div>;
  if (loading) {
    return (
      <div className="flex h-full items-center justify-center" style={{ background: 'var(--bg-base)' }}>
        <div style={{
          fontFamily: 'var(--font-mono)', fontSize: 11,
          color: 'var(--text-muted)', letterSpacing: '0.1em',
          textTransform: 'uppercase',
          display: 'flex', alignItems: 'center', gap: 8,
        }}>
          <span className="pulse-dot inline-block"
                style={{ width: 6, height: 6, borderRadius: 0, background: 'var(--nb-cyan)', display: 'inline-block' }} />
          LOADING…
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full dc-blade-cursor" style={{ background: 'var(--bg-base)' }}>
      {/* Header */}
      <header className="dc-project-header flex items-center gap-3 px-4 shrink-0"
              style={{ background: 'var(--bg-surface)', borderBottom: '1px solid rgba(255,255,255,0.07)', minHeight: 46 }}>
        {/* Back */}
        <button onClick={() => router.push('/projects')} className="dc-btn-ghost flex items-center gap-1.5" style={{ flexShrink: 0 }}>
          <LobsterLogo size={17} />
          <span style={{ fontFamily: 'var(--font-brand)', fontSize: 14, letterSpacing: '0.06em' }}>DeepClaw</span>
        </button>

        <span style={{ color: 'var(--border)', fontSize: 14, fontFamily: 'var(--font-mono)' }}>/</span>

        {/* Project name */}
        <span style={{
          fontFamily: 'var(--font-brand)', fontSize: 15, letterSpacing: '0.08em',
          color: 'var(--text-primary)', overflowWrap: 'anywhere', minWidth: 0,
        }}>
          {slug.replace(/-/g, ' ')}
        </span>

        {/* Status */}
        {project?.status && (
          <span style={{
            fontFamily: 'var(--font-mono)', fontSize: 9, fontWeight: 700,
            letterSpacing: '0.12em', padding: '2px 8px',
            background: statusColor, color: '#000',
            textTransform: 'uppercase', flexShrink: 0,
          }}>
            {project.status.toUpperCase()}
          </span>
        )}

        {/* Topic */}
        {project?.topic && (
          <span className="truncate hidden sm:block"
                style={{ fontSize: 11, color: 'var(--text-muted)', flex: 1, fontFamily: 'var(--font-mono)' }}>
            {project.topic.slice(0, 60)}
          </span>
        )}

        {/* Session controls */}
        <div className="dc-project-controls flex items-center gap-2 ml-auto shrink-0">
          <button onClick={() => { setShowEvidence(open => !open); setShowRuntime(false); }} className="dc-btn-ghost" aria-pressed={showEvidence}>
            Evidence
          </button>
          <button onClick={() => { setShowRuntime(open => !open); setShowEvidence(false); }} className="dc-btn-ghost" aria-pressed={showRuntime}>
            Activity
          </button>
          {sessionKey ? (
            <>
              <span style={{ width: 6, height: 6, borderRadius: 0, background: 'var(--nb-lime)', display: 'inline-block' }} className="pulse-dot" />
              <span style={{ fontSize: 10, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)', letterSpacing: '0.06em' }}>
                {linkedSession?.label || sessionKey.split(':').pop()?.slice(0, 10)}
              </span>
              <button onClick={() => setShowLink(o => !o)} className="dc-btn-ghost" style={{ fontSize: 10 }}>
                Switch session
              </button>
            </>
          ) : (
            <button onClick={() => setShowLink(o => !o)} className="dc-btn dc-btn-primary" style={{ fontSize: 11, padding: '4px 10px' }}>
              Link session
            </button>
          )}
        </div>
      </header>

      {/* Session linker bar */}
      {showLink && (
        <SessionLinker sessions={sessions} onBind={handleBind} onClose={() => setShowLink(false)} />
      )}

      <PipelineStatus project={project} />
      {showEvidence && <EvidencePanel slug={slug} onClose={() => setShowEvidence(false)} />}
      {showRuntime && <RuntimePanel slug={slug} onClose={() => setShowRuntime(false)} />}

      {/* Main layout */}
      <nav className="dc-mobile-tabs" aria-label="Workspace view">
        <button className="dc-btn-ghost" aria-pressed={mobilePane === 'chat'} onClick={() => setMobilePane('chat')}>Chat</button>
        <button className="dc-btn-ghost" aria-pressed={mobilePane === 'files'} onClick={() => setMobilePane('files')}>Files & preview</button>
      </nav>
      <div className="flex flex-1 overflow-hidden dc-project-main" data-mobile={mobilePane}>
        <div className="dc-chat-column" style={{ width: chatW, flexShrink: 0, overflow: 'hidden', borderRight: '1px solid var(--border)' }}>
          <ChatPanel
            sessionId={sessionId}
            sessionKey={sessionKey}
            slug={slug}
            initialMessage={initMessage}
            compact={panelMode !== 'split'}
            onSessionCreated={handleSessionCreated}
            onHtmlPreview={handleHtmlPreview}
          />
        </div>
        <div className="flex-1 overflow-hidden dc-work-column" style={{ minWidth: 0 }}>
          <WorkPanel
            slug={slug}
            mode={panelMode}
            htmlPreview={htmlPreview}
            onFileOpen={() => { if (panelMode === 'split') setPanelMode('preview'); }}
            onExpand={() => setPanelMode('full')}
            onCollapse={() => setPanelMode('preview')}
            onClosePreview={() => setPanelMode('split')}
            onClearHtmlPreview={() => { setHtmlPreview(null); setPanelMode('split'); }}
          />
        </div>
      </div>
      <BladeCursor />
    </div>
  );
}
