'use client';

import { useRef, useState } from 'react';
import { ProjectMeta } from '@/lib/api';

interface Props {
  project: ProjectMeta;
  index: number;
  onClick: () => void;
  onDelete?: (slug: string) => Promise<void>;
}

export default function ProjectCard({ project, index, onClick, onDelete }: Props) {
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');
  const busy = useRef(false);
  const remove = async () => {
    if (!onDelete || busy.current) return;
    busy.current = true; setDeleting(true); setError('');
    try { await onDelete(project.slug); }
    catch { setError('Could not delete the project. Try again.'); }
    finally { busy.current = false; setDeleting(false); }
  };
  return <article className="dc-project-row">
    <button className="dc-project-open" onClick={onClick} disabled={deleting || confirming}>
      <span className="dc-project-index">{String(index + 1).padStart(2, '0')}</span>
      <span className="dc-project-copy">
        <span className="dc-project-row-title">{project.title || project.slug}</span>
        {project.topic && <span className="dc-project-row-topic">{project.topic}</span>}
        <span className="dc-project-row-tags">{project.tags.slice(0, 4).join(' · ')}</span>
      </span>
      <span className="dc-project-row-meta">
        <span>{project.status === 'unknown' ? 'Stage not recorded' : project.status}</span>
        <span>{project.sessionKey ? 'Session linked' : 'No linked session'}</span>
        <time>{project.updatedAt ? new Date(project.updatedAt).toLocaleDateString('en-US') : 'No activity recorded'}</time>
      </span>
    </button>
    {onDelete && !confirming && <button className="dc-btn-ghost dc-project-delete" onClick={() => setConfirming(true)} aria-label={`Delete project ${project.slug}`}>Delete</button>}
    {confirming && <div className="dc-project-confirm">
      <span>Delete “{project.slug}” and its workspace files? This cannot be undone.</span>
      <button className="dc-btn-ghost" onClick={() => setConfirming(false)} disabled={deleting}>Cancel</button>
      <button className="dc-btn-ghost" onClick={remove} disabled={deleting}>{deleting ? 'Deleting…' : 'Delete permanently'}</button>
    </div>}
    {error && <p role="alert" className="dc-error">{error}</p>}
  </article>;
}
