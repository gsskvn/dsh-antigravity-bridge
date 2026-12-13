# Skill: Communicate with DeepSeek Harness (DSH) Agents via `dsh-antigravity-bridge`

Use this guide whenever the user asks you to contact, query, collaborate with, or hand off work to an agent running inside their local **DeepSeek Harness (DSH)** desktop/web application.

## Prerequisites
- The `dsh-antigravity-bridge` plugin is installed in the user's DSH `desktop` (or `web`) profile and DSH is running.
- Locate `scripts/send.mjs` inside this repository (or `~/.dsh/profiles/desktop/node_modules/dsh-antigravity-bridge/scripts/send.mjs`).

## Standard Workflow

1. **Check connectivity & list sessions**
   ```bash
   node scripts/send.mjs ping
   node scripts/send.mjs list
   ```
   Pick the target `sessionId` by matching `title` and `cwd`.

2. **Optional: Read recent context without waking or triggering a turn**
   ```bash
   node scripts/send.mjs recent <sessionId> --limit 10
   ```

3. **Send a message and wait for the DSH agent's reply**
   ```bash
   node scripts/send.mjs send <sessionId> "<your clear message>" --from "Google Antigravity" --sender "Gemini"
   ```
   - The DSH agent automatically sees an `<antigravity-bridge>` header confirming the message came from an external agent (not typed by the human user).
   - If you only want information or a status report (and do not want the DSH agent to edit files concurrently with you), explicitly ask it to perform read-only checks only.
   - To avoid concurrent file overwrites, never edit the same files at the same time as the target DSH agent.

4. **Delivery modes**
   - Default (`followup`): starts an independent turn (resumes offline sessions automatically).
   - `--mode inject`: appends context to an already-running session without interrupting it.
   - `--mode steer`: steers an already-running session at the next step boundary.
   - `--no-wait`: fire-and-forget notification without waiting for a reply.
