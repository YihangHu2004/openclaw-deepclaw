# Contributing to DeepClaw

Thank you for helping improve DeepClaw. Keep changes focused, reviewable, and supported by reproducible evidence.

## Before opening a change

1. Search existing issues and pull requests.
2. Open an issue first for new pipeline stages, architecture changes, data-format changes, or external services.
3. Never include credentials, private research data, unpublished papers, or generated files from `state/`.

## Development checks

```bash
python3 -m unittest discover -s tests
npm test --prefix deepclaw-ui
NEXT_TELEMETRY_DISABLED=1 npm run build --prefix deepclaw-ui/client
```

For UI changes, include before/after screenshots and verify keyboard navigation. For pipeline changes, add a fixture or deterministic test that demonstrates the gate behavior.

## Pull requests

- Keep one pull request to one problem.
- Explain the user-facing impact and validation performed.
- Update documentation when behavior or configuration changes.
- Preserve compatibility for existing project artifacts when practical; otherwise document a migration.
- Treat agent-generated code and prose as untrusted until reviewed by a human contributor.

By contributing, you agree that your contribution is licensed under the repository's MIT License.
