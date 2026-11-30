# DeepClaw architecture

DeepClaw separates probabilistic agent work from deterministic project control. The language model searches, reads, synthesizes, plans, and drafts; local scripts create projects, register evidence, evaluate gates, preserve state, and recover interrupted sessions.

## Components

```mermaid
flowchart TB
    UI[Next.js workspace] -->|HTTP + WebSocket| PX[Local Node.js proxy]
    PX --> GW[OpenClaw Gateway]
    GW --> AG[Scientist agent]
    AG --> CT[Deterministic control scripts]
    CT <--> FS[(Local project artifacts)]
    AG --> EX[arXiv / Semantic Scholar / local tools]
    UI -->|artifact views| FS
```

### Agent protocol

`SCIENTIST.md` defines identity, startup checks, intent routing, tool boundaries, and lifecycle behavior. `pipelines/research.md` defines the stage dependency graph and evidence contract. Workflow specifications under `skills/` describe individual research operations.

### Deterministic control plane

Operations that should not depend only on model compliance are executable scripts:

- `init_project.py` creates a valid project before research starts;
- `ev_manager.py` owns evidence identifiers and audit state;
- `gate_check.py` computes and persists stage outcomes;
- `passport.py` records and checks artifact hashes;
- `trajectory_logger.py` writes append-only execution history;
- `session_restore.py` reconstructs a recovery card;
- `intent_router.py` selects a configured pipeline.

### Web workspace

The Next.js client communicates with a local Node.js proxy. The proxy holds gateway credentials, signs the OpenClaw device connection, and relays browser traffic. The client implements acknowledged sends, bounded reconnect backoff, partial-stream retention, and history reconciliation.

## State and recovery

`pipeline_state.json` records execution mode, current stage, stage outcomes, gate results, revision counts, and pending user decisions. `trajectory_memory.jsonl` is append-only and provides workflow context, but it is never accepted as scientific evidence. Claims must resolve to `evidence.json`.

Recovery combines:

1. project summaries for cross-session context;
2. pipeline state for the exact stage and pending action;
3. SHA-256 material passports for unexpected artifact drift.

## Security boundary

- UI and proxy listeners bind to loopback by default.
- Gateway tokens and device private keys remain server-side.
- Project paths are resolved against the workspace boundary.
- Generated report previews are sandboxed.
- User configuration, private papers, and generated projects are excluded from Git.

DeepClaw is a local single-user workspace, not a hardened multi-tenant service. See [`SECURITY.md`](../SECURITY.md).

## Failure behavior

External sources may rate-limit requests or expose only abstracts. The pipeline records degraded source types and follows documented fallback paths; abstract-only evidence cannot satisfy the full-text gate alone. A failed gate stops progression or requires an explicit degraded decision.

WebSocket interruptions preserve partial output and trigger bounded reconnection. Restored server history is authoritative when client and gateway state diverge.
