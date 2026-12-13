# Changelog

All notable changes to `dsh-antigravity-bridge` are documented in this file.

## [1.0.1] - 2026-12-14

### Added
- Custom vector plugin icon (`icon.svg`) exported via `./icon` for DSH Plugin Manager.
- Vector hero banner (`docs/assets/banner.svg`) and UI relay card preview (`docs/assets/card-preview.svg`).
- Full English documentation (`README.en.md`) and expanded Chinese `README.md` with comparison matrix, Mermaid architecture diagram, copy-paste prompts for major external agents, full JSON protocol reference, and FAQ.
- GitHub Actions CI workflow (`.github/workflows/test.yml`) running `npm test` on Node.js 22 and 24.
- GitHub Issue templates for bug reports and feature requests.

## [1.0.0] - 2026-12-14

### Added
- Initial release of `dsh-antigravity-bridge`: zero-dependency local mailbox bridge between external AI agents and DeepSeek Harness (DSH 0.3+).
- Host plugin (`lib/index.js`) supporting `ping`, `list_sessions`, `send_message` (`followup` / `inject` / `steer`), `read_recent`, online delivery, offline session resume, and automatic reply waiting.
- Client UI plugin (`lib/client.js`) stripping `<antigravity-bridge>` protocol headers and rendering styled external agent relay cards.
- Standalone zero-dependency CLI (`scripts/send.mjs`) and universal `AGENT_SKILL.md`.
- Automated unit tests (`test/bridge.test.mjs`).
