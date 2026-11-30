# Evidence and quality protocol

DeepClaw stores research evidence separately from generated prose so a report claim remains reviewable after its original agent session.

## Evidence record

| Field | Meaning |
|---|---|
| `paper_id` | Stable identifier for the source paper |
| `original_text` | Verbatim passage, never a model rewrite |
| `source_type` | Full text, truncated full text, or abstract only |
| `claim_text` | Complete report sentence derived from the passage |
| `claim_location` | Report section and paragraph |
| `verified` | Whether the source was actually retrieved |
| `confidence` | High, medium, or low |
| `audit_result` | Faithful, drifted, unsupported, or pending |

Evidence IDs are allocated by `scripts/ev_manager.py`; manually editing the item array can create broken identifiers.

## Common operations

```bash
python scripts/ev_manager.py <slug> add \
  --paper-id 2310.08560 \
  --original "Verbatim source passage" \
  --confidence high \
  --source-type full_text \
  --claim "The complete report claim [EV-001]"

python scripts/ev_manager.py <slug> coverage state/projects/<slug>/report.md
python scripts/ev_manager.py <slug> verify-report state/projects/<slug>/report.md
python scripts/ev_manager.py <slug> audit EV-001 faithful
```

## Five audit layers

1. **Conflict detection** identifies contradictory evidence relationships.
2. **Coverage analysis** measures literature claims carrying evidence IDs.
3. **Fidelity review** compares each claim with its stored passage.
4. **Sentence reconciliation** detects missing, empty, or ghost evidence IDs.
5. **Hypothesis support review** labels evidence green, yellow, or red and preserves correction history.

## Default acceptance policy

| Stage | Minimum acceptance policy |
|---|---|
| Search | Seminal, recent, methodological, and challenge literature represented; triage complete |
| Reading | Multiple full texts, structured notes, and evidence records; abstracts alone are insufficient |
| Synthesis | Substantive related work, at least three evidence-backed gaps, and a comparison table |
| Planning | Falsifiable hypothesis plus explicit dataset, baseline, metric, and feasibility checks |
| Reporting | Required sections present, at least 80% evidence coverage, and bounded material gaps |
| Audit | High-confidence evidence reviewed and at least 90% faithful after correction |
| Review | Four reviews plus Devil's Advocate; critical items handled or documented |
| Slides | Optional deck contains required sections and at least 12 slides |

These thresholds are workflow checks, not scientific performance claims. A PASS result does not establish that a paper is correct, novel, reproducible, or publication-ready.

## Missing evidence

Unavailable or unverifiable support is marked `[MATERIAL GAP]`. DeepClaw does not silently infer missing results. Abstract-only excerpts retain their source type but do not count as full-text evidence.

## Adversarial review

The Devil's Advocate searches for logical breaks, alternative explanations, leakage, weak controls, infeasible experiments, and claims that exceed the evidence. Critical findings route the work back to the relevant earlier stage instead of remaining only in a review appendix.
