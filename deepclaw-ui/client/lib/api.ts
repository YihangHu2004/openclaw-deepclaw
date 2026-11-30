const BASE = '';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface ProjectMeta {
  slug:       string;
  title:      string;
  status:     string;
  createdAt:  string | null;
  topic:      string;
  tags:       string[];
  sessionKey: string | null;
  updatedAt:  number;
  pipeline: {
    currentStage: number;
    mode: string | null;
    gates: Array<{
      key: string;
      stage: number;
      passed: boolean;
      blockers: string[];
      timestamp: string | null;
    }>;
  } | null;
}

export interface SessionMeta {
  id:        string;
  key:       string;
  updatedAt: number;
  startedAt: number;
  channel:   string;
  label:     string;
}

export interface SessionHistory {
  sessionId: string;
  messages:  HistoryMessage[];
}

export interface HistoryMessage {
  id:        string;
  parentId?: string;
  timestamp: number;
  role:      'user' | 'assistant';
  content:   unknown[];
}

export interface FileItem {
  name:        string;
  isDirectory: boolean;
}

export interface EvidenceRecord {
  evId: string;
  paperId: string;
  originalText: string;
  claimText: string;
  claimLocation: string;
  sourceType: string;
  confidence: string;
  auditResult: 'faithful' | 'fixed' | 'drifted' | 'unsupported' | null;
  verified: boolean;
  stageAdded: number | null;
}

export interface EvidenceData {
  summary: {
    total: number;
    audited: number;
    verified: number;
    cited: number;
    auditCounts: Record<'faithful' | 'fixed' | 'drifted' | 'unsupported', number>;
  };
  items: EvidenceRecord[];
}

export interface RuntimeEvent {
  timestamp: string | null;
  phase: string;
  step: number | null;
  action: string;
  observation: string;
  reflection: string;
}

export interface RuntimeData {
  currentStage: number;
  mode: string | null;
  lastUpdated: string | null;
  pendingAction: unknown;
  checkpoint: unknown;
  failedStages: number[];
  trajectory: RuntimeEvent[];
}

// ─── Projects ─────────────────────────────────────────────────────────────────

export async function fetchProjects(): Promise<ProjectMeta[]> {
  const res = await fetch(`${BASE}/api/projects`);
  if (!res.ok) throw new Error(`projects: ${res.status}`);
  return res.json();
}

export async function fetchProjectMeta(slug: string): Promise<ProjectMeta> {
  const res = await fetch(`${BASE}/api/projects/${encodeURIComponent(slug)}`);
  if (!res.ok) throw new Error(`project: ${res.status}`);
  return res.json();
}

export async function fetchProjectEvidence(slug: string): Promise<EvidenceData> {
  const res = await fetch(`${BASE}/api/projects/${encodeURIComponent(slug)}/evidence`);
  if (!res.ok) throw new Error(`evidence: ${res.status}`);
  return res.json();
}

export async function fetchProjectRuntime(slug: string): Promise<RuntimeData> {
  const res = await fetch(`${BASE}/api/projects/${encodeURIComponent(slug)}/runtime`);
  if (!res.ok) throw new Error(`runtime: ${res.status}`);
  return res.json();
}

export async function createProject(slug: string): Promise<{ ok: boolean; slug: string }> {
  const res = await fetch(`${BASE}/api/projects`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ slug }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `create: ${res.status}`);
  return data;
}

export async function deleteProject(slug: string): Promise<void> {
  const res = await fetch(`${BASE}/api/projects/${encodeURIComponent(slug)}`, { method: 'DELETE' });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `delete: ${res.status}`);
}

export async function bindProjectSession(slug: string, sessionKey: string): Promise<void> {
  const res = await fetch(`${BASE}/api/projects/${encodeURIComponent(slug)}/session`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionKey }),
  });
  if (!res.ok) throw new Error(`bind: ${res.status}`);
}

// ─── Sessions ─────────────────────────────────────────────────────────────────

export async function createSession(): Promise<{ sessionId: string; sessionKey: string }> {
  const res = await fetch(`${BASE}/api/sessions/create`, { method: 'POST' });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `create session: ${res.status}`);
  // Gateway returns { sessionId, key } — normalize to { sessionId, sessionKey }
  return { sessionId: data.sessionId, sessionKey: data.key ?? data.sessionKey };
}

export async function getSessionLinkedProject(sessionId: string): Promise<string | null> {
  const res = await fetch(`${BASE}/api/sessions/${encodeURIComponent(sessionId)}/linked-project`);
  if (!res.ok) throw new Error('Could not load the linked project. Try again.');
  const data = await res.json();
  return data?.slug ?? null;
}

export async function fetchSessions(agent?: string): Promise<SessionMeta[]> {
  const url = `${BASE}/api/sessions${agent ? `?agent=${encodeURIComponent(agent)}` : ''}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`sessions: ${res.status}`);
  return res.json();
}

export async function fetchSessionHistory(id: string): Promise<SessionHistory> {
  const res = await fetch(`${BASE}/api/sessions/${encodeURIComponent(id)}`);
  if (!res.ok) throw new Error(`session history: ${res.status}`);
  return res.json();
}

// ─── Project-scoped files ─────────────────────────────────────────────────────

export async function fetchProjectFiles(slug: string, dirPath = ''): Promise<FileItem[]> {
  const res = await fetch(`${BASE}/api/projects/${encodeURIComponent(slug)}/files?path=${encodeURIComponent(dirPath)}`);
  if (!res.ok) throw new Error(`project files: ${res.status}`);
  return res.json();
}

export function projectFileUrl(slug: string, filePath: string): string {
  return `${BASE}/api/projects/${encodeURIComponent(slug)}/file?path=${encodeURIComponent(filePath)}`;
}

export async function fetchProjectFileText(slug: string, filePath: string): Promise<string> {
  const res = await fetch(projectFileUrl(slug, filePath));
  if (!res.ok) throw new Error(`file: ${res.status}`);
  return res.text();
}

// ─── PDF upload ───────────────────────────────────────────────────────────────

export interface UploadedPdf {
  name: string;
  path: string;
  relativePath: string;
}

export async function uploadPdfs(files: File[]): Promise<UploadedPdf[]> {
  const form = new FormData();
  files.forEach(f => form.append('files', f));
  const res = await fetch(`${BASE}/api/upload-pdfs`, { method: 'POST', body: form });
  const text = await res.text();
  let data: Record<string, unknown>;
  try { data = JSON.parse(text); } catch {
    throw new Error(`PDF upload failed (HTTP ${res.status})`);
  }
  if (!res.ok) throw new Error((data.error as string) || 'PDF upload failed');
  return (data.files as UploadedPdf[]);
}

// ─── Legacy workspace file browser (kept for compatibility) ───────────────────

export async function fetchFiles(dirPath = ''): Promise<FileItem[]> {
  const res = await fetch(`${BASE}/api/workspace/files?path=${encodeURIComponent(dirPath)}`);
  if (!res.ok) throw new Error(`files: ${res.status}`);
  return res.json();
}

export function fileUrl(filePath: string): string {
  return `${BASE}/api/workspace/file?path=${encodeURIComponent(filePath)}`;
}
