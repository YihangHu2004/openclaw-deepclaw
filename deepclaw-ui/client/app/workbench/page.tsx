'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import LobsterLogo from '@/components/LobsterLogo';
import LaunchDialog from '@/components/LaunchDialog';
import { fetchProjects, ProjectMeta } from '@/lib/api';

export default function LandingPage() {
  const [projects, setProjects] = useState<ProjectMeta[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [health, setHealth] = useState<'checking' | 'available' | 'refused' | 'offline' | 'error'>('checking');
  const [healthHint, setHealthHint] = useState('');
  const load = useCallback(async () => {
    setLoading(true); setError('');
    try { setProjects(await fetchProjects()); }
    catch { setError('Projects could not be loaded. Your files have not been changed.'); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    let cancelled = false;
    const check = async () => {
      try {
        const response = await fetch('/api/health');
        if (!response.ok) throw new Error();
        const data = await response.json();
        if (cancelled) return;
        setHealth(!data.gatewayAvailable ? 'offline' : data.gatewayAuthOk === false ? 'refused' : 'available');
        setHealthHint(data.gatewayError ? [data.gatewayError.message, data.gatewayError.hint].filter(Boolean).join(' ') : '');
      } catch { if (!cancelled) setHealth('error'); }
    };
    void check();
    const timer = setInterval(check, 15000);
    return () => { cancelled = true; clearInterval(timer); };
  }, []);
  const recent = [...projects].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 5);
  return <div className="dc-home">
    <header className="dc-home-header">
      <Link href="/" className="dc-home-brand"><LobsterLogo size={30} /><span>DeepClaw</span></Link>
      <div className="dc-home-tools">
        <span role="status" className={`dc-health dc-health-${health}`} title={healthHint || undefined}>
          <span aria-hidden="true">●</span> {{ checking: 'Checking gateway', available: 'Gateway connected', refused: 'Gateway needs approval', offline: 'Gateway offline', error: 'Health check failed' }[health]}
        </span>
        <Link href="/projects" className="dc-btn-ghost">Projects →</Link>
      </div>
    </header>
    {health === 'refused' && healthHint && <div role="alert" className="dc-health-banner">{healthHint}</div>}
    <main className="dc-home-main">
      <div className="dc-home-intro">
        <p className="dc-home-eyebrow">RESEARCH WORKSPACE</p>
        <h1>Research with context.{' '}<br />Review with evidence.</h1>
        <p>Search literature, organize evidence, and develop your report.{' '}<br className="dc-desktop-break" />Keep source material, decisions, and progress in one place.</p>
      </div>
      <section className="dc-home-launch" aria-label="Start research">
        <LaunchDialog open inline onClose={() => {}} />
        {health === 'offline' && <p className="dc-home-notice" role="status">Start the OpenClaw gateway to begin a conversation.</p>}
      </section>
      <section className="dc-home-recent" aria-labelledby="recent-heading">
        <div className="dc-section-heading"><h2 id="recent-heading">Recent projects</h2><Link href="/projects">View all →</Link></div>
        {loading ? <p role="status" className="dc-home-empty">Loading projects…</p>
          : error ? <div role="alert" className="dc-error">{error} <button onClick={load} className="dc-btn-ghost">Retry</button></div>
          : recent.length === 0 ? <div className="dc-home-empty">No projects yet. Start with a question or attach a paper above.</div>
          : <ul className="dc-recent-list">{recent.map(project => <li key={project.slug}>
              <Link href={`/project/${encodeURIComponent(project.slug)}`}>
                <div><h3>{project.topic || project.title || project.slug}</h3><span>{project.slug}</span></div>
                <div className="dc-recent-meta"><span>{project.status === 'unknown' ? 'Stage not recorded' : project.status}</span><time>{project.updatedAt ? new Date(project.updatedAt).toLocaleDateString('en-US') : 'No activity recorded'}</time></div>
                <span className="dc-recent-arrow" aria-label="Continue">↗</span>
              </Link>
            </li>)}</ul>}
      </section>
    </main>
    <footer className="dc-home-footer">DeepClaw <span>Powered by OpenClaw · Local workspace</span></footer>
  </div>;
}
