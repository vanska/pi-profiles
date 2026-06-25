# pi-profiles

Switchable tool profiles for pi. Each profile controls which tools the agent has, what context files are loaded, which skills are active, and optionally replaces the default system prompt entirely.

```
/profile              Open the profile manager
/profile Default      Quick-apply the Default profile
/profile Chat         Quick-apply a named profile
```

Active profile is shown in the status bar and persists across sessions.

## Features

- **Tool allowlists** — Each profile declares exactly which tools the agent can use. Toggle tools on/off or disable all tools for a chat-only mode.
- **Context filtering** — Per-profile control over `<project_context>`: global AGENTS.md, project AGENTS.md, project CLAUDE.md, and global CLAUDE.md.
- **Skills filtering** — Enable/disable skills per profile with an allowlist. Skills are auto-omitted when `read` is unavailable.
- **Custom system prompts** — Replace the default system prompt per profile with full context/tool/skills/footer support.
- **Prompt footer** — Toggle `Current date` / `Current working directory` footer lines per profile.
- **Interactive modal** — Full TUI editor with live system prompt preview. Create, rename, delete, and edit profiles without leaving pi.
- **Persistence** — Active profile saved globally (`settings.json`) and per-session (`appendEntry`). Restored automatically on `session_start` and tree navigation.

## Install

The repo is not yet published. When available:

```bash
cd ~/.pi/agent/extensions/
git clone git@github.com:vanska/pi-profiles.git
# Install extension dependencies
cd ~/.pi/agent/extensions/pi-profiles && npm install
```

Then run `/reload` in pi to pick up the extension.

## Profiles

Profile definitions live in `profiles.json` in the extension directory. Edit them directly or use `/profile` to manage them in the TUI.

| Field | Description |
|---|---|
| `name` | Unique profile name |
| `description` | Short label shown in the modal |
| `toolsEnabled` | Master toggle; when false all tools are disabled |
| `tools` | Tool allowlist (e.g. `["read", "write", "edit", "bash"]`) |
| `context` | Per-source context inclusion (`context`, `globalAgents`, `projectAgents`, `projectClaude`) |
| `skillsEnabled` | Master skills toggle |
| `skills` | Skills allowlist; `undefined` means all available |
| `customPromptEnabled` | When true, `customPrompt` replaces the default system prompt |
| `customPrompt` | Full custom system prompt text |
| `promptFooterEnabled` | Include date/cwd footer lines |

The **Default** profile ships with all four coding tools enabled and full context. It is re-inserted on load if missing.

## Commands

| Command | Description |
|---|---|
| `/profile` | Open the profile manager modal |
| `/profile <name>` | Quick-apply a named profile |

Tab completion is available for `/profile <prefix>`.

## Modal

The `/profile` modal provides:

- Profile list with apply (Enter), rename (r), and delete (Delete) actions
- Section panes for context, tools, skills, custom prompt, and prompt footer settings
- Live **System prompt** preview that updates on every toggle
- **+ Create new profile** with guided name/fields workflow
- Arrow key navigation between sections; PgUp/PgDn to scroll

Edits persist immediately — no reload or Enter required to apply changes to the active profile.

## File map

| File | Role |
|---|---|
| `profiles.ts` | Extension entry: command, apply/restore, session sync, status bar |
| `config.ts` | Load/save `profiles.json`; read/write `settings.json` active profile |
| `modal.ts` | TUI overlay: list, edit, rename, create, delete, navigation |
| `profile-prompt-preview.ts` | Build profile system prompt preview |
| `system-prompt-utils.ts` | Prompt filtering and transformation helpers |
| `profiles.json` | Profile definitions |
| `package.json` | Extension manifest |
