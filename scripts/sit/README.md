# SIT Chat Contract Probe

Runs the desktop app's real HTTP and chat code (`BackendHttpClient`, `fetchProjects`, `fetchModelCatalog`, `ChatClient`) against the real SIT backend for `POST /api/v2/chat/responses`, plus raw negative contract checks.

## Prerequisites

- `BACKEND_HOST` set in `.env` (or in your shell environment).
- `SIT_USERNAME` and `SIT_PASSWORD` set in your shell environment (never commit or store credentials in the repo).

## Run

### PowerShell

```powershell
$env:SIT_USERNAME = "<your-sit-username>"
$env:SIT_PASSWORD = "<your-sit-password>"
bun scripts/sit/chat-contract-probe.ts
```

### Bash / Zsh

```bash
SIT_USERNAME="<your-sit-username>" SIT_PASSWORD="<your-sit-password>" bun scripts/sit/chat-contract-probe.ts
```

## Output

- Prints one line per case: `PASS|FAIL|SKIP <case> — <short detail>`.
- Writes structured JSON (with passwords, access tokens, and refresh tokens redacted as `***`) to `.agents/tasks/chat-contract-v2/sit-probe-result.json`.
- Exits with code `1` if any case has status `FAIL`, or `0` otherwise.

## Cases

1. `login` — `POST /api/v2/auth/login` obtains access/refresh tokens.
2. `projects` — `GET /api/v2/projects?source=desktop-app` via `fetchProjects`; picks the first active assigned project `id`.
3. `model_catalog` — `GET /api/v2/model-catalog` via `fetchModelCatalog`; selects models for text, `tool_call`, `reasoning`, and `attachment`.
4. `text_chat` — `ChatClient.stream` with `"Xin chào, trả lời 1 câu"`.
5. `tool_loop` — `ChatClient.stream` with `get_app_version`, replays output items + `function_call_output: "2.4.1"`.
6. `reasoning` — `ChatClient.stream` with `reasoningEffort: "medium"` (skipped if no reasoning model).
7. `image` — `ChatClient.stream` with 1-pixel PNG data URL (skipped if no attachment model).
8. `system_role` — `ChatClient.stream` with leading `role: "system"` in `input[]` (verifies wire adapter hoists it to `instructions`).
9. Raw negative probes (`negative_unknown_field`, `negative_invalid_model_id`, `negative_unassigned_project`).
