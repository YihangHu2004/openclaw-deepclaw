# Security policy

## Supported versions

DeepClaw is currently pre-release software. Security fixes are applied to the latest commit on `main`; older snapshots are not maintained as separate release lines.

## Reporting a vulnerability

Do not open a public issue containing credentials, private research data, exploit details, or a working proof of concept. Contact the repository owner through GitHub's private vulnerability-reporting feature. Include the affected version, reproduction steps, impact, and a minimal sanitized example.

## Security boundary

DeepClaw is designed for a single-user, local workstation. Its HTTP and WebSocket listeners bind to loopback by default. It is not designed to be exposed directly to the public internet or used as a multi-tenant service.

Secrets belong in local OpenClaw configuration and files excluded by `.gitignore`. Never commit `openclaw.json`, gateway tokens, device keys, API keys, unpublished papers, or generated project state.
