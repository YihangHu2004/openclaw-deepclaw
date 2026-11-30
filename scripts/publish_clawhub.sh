#!/usr/bin/env bash
# Publish DeepClaw's research workflow skills to ClawHub (https://clawhub.ai).
# Usage:
#   npx clawhub login                         # once, signs in with GitHub
#   scripts/publish_clawhub.sh --dry-run      # preview
#   scripts/publish_clawhub.sh                # publish
# Slugs carry a deepclaw- prefix because generic names (paper-reader,
# arxiv-search, ...) are already taken by other publishers.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CLAWHUB="${CLAWHUB:-npx --yes clawhub@0.27.0}"
DRY_RUN=""
[ "${1:-}" = "--dry-run" ] && DRY_RUN="--dry-run"

SKILLS=(
  arxiv-search semantic-scholar paper-reader literature-synthesis
  research-planner report-writer claim-auditor paper-reviewer
  science-slides math-analysis trajectory-memory
)

COMMIT="$(git -C "$ROOT" rev-parse HEAD)"
for skill in "${SKILLS[@]}"; do
  echo "→ deepclaw-${skill}"
  if [ -n "$DRY_RUN" ]; then
    $CLAWHUB skill publish "$ROOT/skills/$skill" --slug "deepclaw-${skill}" \
      --categories research --topics "research,evidence,literature-review" --dry-run
  else
    $CLAWHUB skill publish "$ROOT/skills/$skill" --slug "deepclaw-${skill}" \
      --categories research --topics "research,evidence,literature-review" \
      --source-repo YihangHu2004/openclaw-deepclaw --source-commit "$COMMIT" \
      --source-ref main --source-path "skills/$skill"
  fi
done
