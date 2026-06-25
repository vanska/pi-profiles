# Profiles Extension

**Date:** 2026-06-23  
**Status:** Done  
**Location:** `agent/extensions/profiles/`

Named **profiles** — tool allowlists plus per-profile system-prompt controls (context files, custom prompt, skills, footer). Managed via `/profile`, stored in `profiles.json`, applied with `pi.setActiveTools()` and `before_agent_start` prompt filtering.

## Usage

```text
/profile              Open profile manager modal
/profile Default      Quick-apply Default profile
/profile Chat         Quick-apply Chat profile (if defined)
```

## Commands and persistence

- [x] `/profile` opens the modal; `/profile <name>` applies a named profile immediately
- [x] Profile config lives in `agent/extensions/profiles/profiles.json` (also written by the modal)
- [x] **Default** profile ships with `read`, `write`, `edit`, `bash`; re-inserted on load if missing
- [x] **Chat** profile ships as an example chat-only profile (`tools: []`, project context off)
- [x] Empty `tools: []` is valid (chat-only profile)
- [x] Unknown tool names in a profile are skipped with a warning; known tools still apply
- [x] Active profile shown in status bar as `profile: <name>`
- [x] Global persistence in `~/.pi/agent/settings.json` under `piProfiles.activeProfile`
- [x] Session persistence via `appendEntry("profile", …)` with name, resolved tools, context settings, custom prompt, prompt footer, and skills settings
- [x] Restored on `session_start` / `session_tree` when newer than the last ask-mode entry
- [x] Restore uses saved session tools/context/prompt settings (not just the profile name from `profiles.json`)
- [x] Opening a session without a profile entry seeds one from global setting → **Default** fallback
- [x] On restore: session entry → global setting → **Default** fallback
- [x] Ask-mode vs profile: whichever entry is later in the session branch wins
- [x] `getArgumentCompletions` for `/profile <prefix>` after a space
- [x] Editing the **active** profile in the modal live-syncs tools and session state on each toggle (`syncActiveProfileSession`); no Enter or Pi reload required for those changes to apply on the next message
- [x] **Esc** closes the modal without undoing edits already persisted during the session

## Tool allowlists

- [x] Each profile is an explicit tool allowlist intersected with `pi.getAllTools()` at apply time
- [x] `toolsEnabled` master toggle; when false, `tools` is empty and no tools are active
- [x] When `toolsEnabled` is omitted, inferred from whether `tools` is non-empty
- [x] `setActiveTools()` runs immediately on apply and when the active profile is edited in the modal; system prompt rebuilds on the next agent turn via `before_agent_start`
- [x] Extension status keys (`pi-exa`, `pi-agent-browser`) cleared when their tools are not in the active profile
- [x] pi-exa and agent-browser only show “disabled” warnings when their tools are in the active set

## Context filtering

- [x] Per-profile `context` settings filter the `<project_context>` block via `before_agent_start`
- [x] **context** — **Enable context** master toggle; off removes the entire `<project_context>` block and forces all sub-options off
- [x] **Global AGENTS.md** — `{agentDir}/AGENTS.md` (`<project_instructions>` under agent dir)
- [x] **Project AGENTS.md** — `AGENTS.md` in the project directory tree
- [x] **Project CLAUDE.md** — `CLAUDE.md` in the project directory tree
- [x] Global `CLAUDE.md` is always included when project context is on (no separate toggle)
- [x] Toggling **context** off disables individual sub-options; toggling on enables the section with all sub-options off
- [x] Legacy `projectContext` and `contextFiles: false` migrate to all context options disabled
- [x] Session state stores resolved `context` settings alongside tools

## Skills filtering

- [x] Per-profile skills allowlist via prompt filtering in `before_agent_start` (no upstream `setActiveSkills`)
- [x] **Enable skills** master toggle; when false, the `<available_skills>` block is omitted
- [x] `skills` omitted (`undefined`) means all available skills; an explicit array is an allowlist intersected with registered skills
- [x] Skills with `disableModelInvocation` are excluded from the modal list and from filtering
- [x] Skills block is only included when **Enable skills** is on **and** `read` is in the active tool set (matches Pi’s skills behaviour)
- [x] Session state stores `skillsEnabled` and `skills` alongside other profile fields

## Custom prompt

- [x] **Add custom prompt** master toggle per profile
- [x] When enabled, `customPrompt` replaces the default system prompt via `buildSystemPrompt({ customPrompt })`
- [x] Preview and runtime still apply context filters, tool-specific stripping, and prompt footer settings on top of the custom prompt
- [x] Legacy profiles with non-empty `customPrompt` but no `customPromptEnabled` field are treated as enabled
- [x] Session state stores `customPromptEnabled` and `customPrompt`

## System prompt footer

- [x] **Include date and cwd** toggle per profile (`promptFooterEnabled`; default on)
- [x] When off, strips `Current date:` and `Current working directory:` lines appended by `buildSystemPrompt`
- [x] Applied in `before_agent_start` and in the modal preview
- [x] Session state stores `promptFooterEnabled`

## Runtime prompt assembly

- [x] `before_agent_start` hook rebuilds or filters the system prompt each agent turn
- [x] Custom-prompt profiles: full rebuild through `buildProfileSystemPromptPreview`
- [x] Default-prompt profiles: `applyContextFilters` → `stripToolSpecificPromptSections` → `applySkillsFilter` → `applyPromptFooterSetting`
- [x] Tool-specific stripping removes the available-tools block, file-path guidelines, and Pi docs section when tools are off or `read` is unavailable
- [x] Changes affect the **next** message only; prior turns are not retroactively updated

## Modal — layout and styling

- [x] Overlay via `ctx.ui.custom()` with full box border (`╭─╮` / `│ │` / `╰─╯`) using `border` theme token; centered, ~80% width, min 56 cols
- [x] Bold section headings in main view: **Profiles**, **Add custom prompt**, **System prompt footer**, **System prompt**; context, tools, and skills lists have no separate sub-headings (master toggle is the first row)
- [x] Create sub-view headings: **Create profile**, **Name**, **Context**, **Add custom prompt**, **System prompt footer**
- [x] List rows align with section headings: `ArrowlessSelectList` / `ProfileSettingsListView` strip `→` cursors and normalize the built-in 2-space list prefix down to 1 space via `alignListLineWithHeading()`
- [x] Footer hint uses the same `Text` padding as headings (no extra leading spaces in the hint string)
- [x] No per-profile “Settings for …” subheading
- [x] Context, tools, and skills sections have no per-item descriptions
- [x] Context, tools, skills, and prompt-footer sections have no inline keyboard hint footers (`showHints: false`, empty settings `cursor`)
- [x] All keyboard guidance shown once in the modal footer
- [x] Only the focused section’s selected row uses `mdHeading`; other rows are default, `dim`, or `muted`
- [x] Profile rows: left `[x]` / `[ ]` bracket (`success` when checked) marks the **applied** profile; list cursor row appends `(editing)` in `mdHeading`
- [x] Context/tools/skills rows: left `[x]` / `[ ]` bracket on the label (`success` when on); master row stays selectable when the section is off; individual rows are `dim` while the master toggle is off
- [x] Default tools (`read`, `write`, `edit`, `bash`) labelled with ` (default)` in the per-tool rows
- [x] Custom prompt editor renders nothing when the toggle is off (no placeholder text)
- [x] Edits persist to `profiles.json` immediately on toggle; active profile edits also sync the session entry

## Modal — navigation

- [x] **↑/↓/←/→** navigate within and between sections (single “navigate” hint in footer; **Space** not shown)
- [x] Main footer: `↑/↓/←/→: navigate · PgUp/PgDn/home/end: scroll · Enter: select · r: rename · Delete: remove · Esc: close`
- [x] Create footer: `↑/↓/←/→: navigate · PgUp/PgDn/home/end: scroll · Enter: confirm · Esc: back`
- [x] Rename footer: `Enter: save · Esc: back`
- [x] Main section order: profiles → context → tools → skills → custom prompt → prompt footer → system prompt
- [x] Create section order: name → context → tools → skills → custom prompt → prompt footer → create action
- [x] **←** from create name field returns to main profiles view
- [x] **Enter** on a profile applies it and closes the modal
- [x] **Enter** toggles settings in context, tools, skills, custom prompt, and prompt footer sections
- [x] **Esc** closes modal (main) or returns to main view (create)
- [x] **Delete** on profiles list deletes the highlighted profile (**Default** and “Create new” are protected)
- [x] **r** on profiles list renames the highlighted profile (**Default** and “Create new” are protected); only available while the profiles section is focused

## Modal — system prompt section

- [x] **System prompt** section shows the full live preview rebuilt from `buildSystemPrompt()` + profile tools/context/skills/custom prompt/footer
- [x] Preview omits tool-specific sections (available-tools block, read/edit/write guidelines, pi docs) when tools are disabled or `read` is unavailable
- [x] Preview updates when profile selection, tools, context, skills, custom prompt, or footer settings change
- [x] For the active profile, the **System prompt** heading shows `(modified)` in warning color when any prompt-affecting setting changed since the modal opened (`snapshotProfilePromptConfig`)
- [x] Unfocused system prompt preview text is `dim`; focused preview uses default colour
- [x] **←/→** move between sections (including system prompt); modal scroll covers the full prompt
- [x] **PgUp/PgDn/home/end** and mouse wheel scroll the modal when content exceeds the viewport
- [x] Overlay uses `maxHeight: 92%` with a fixed-height viewport and pinned footer row

## Modal — tools section

- [x] **Enable tools** master toggle is the first row in the tools settings list (no separate **Tools** heading)
- [x] When **Enable tools** is off, selection stays on that row; individual tools cannot be selected or changed
- [x] Individual tool rows are `dim` while **Enable tools** is off
- [x] Toggling **Enable tools** off clears the allowlist and disables individual toggles; toggling on enables the section with all individual tools off
- [x] Toggling an individual tool keeps list selection on the current row

## Modal — skills section

- [x] **Enable skills** master toggle is the first row in the skills settings list (no separate **Skills** heading)
- [x] Same master/sub-toggle behaviour and `[x]` / `[ ]` styling as the tools section
- [x] Skill names come from `systemPromptOptions.skills` (excluding `disableModelInvocation`)
- [x] When **Enable skills** is off, selection stays on the master row; individual skills cannot be changed
- [x] Toggling **Enable skills** off clears the allowlist; toggling on enables the section with all individual skills off
- [x] Preview omits skills when `read` is not in the profile’s tool set

## Modal — context section

- [x] **Enable context** master toggle is the first row in the context settings list
- [x] When **Enable context** is off, selection stays on that row; sub-options cannot be selected or changed
- [x] Individual context rows are `dim` while **Enable context** is off
- [x] Toggling **Enable context** on enables the section with all sub-options off (same as **Enable tools**)
- [x] Toggling a context option keeps list selection on the current row (no jump to first item)

## Modal — custom prompt section

- [x] **Add custom prompt** bold heading with a single master toggle row beneath it
- [x] When enabled, a text editor appears below the toggle for the custom prompt body
- [x] **↓** from the toggle (or typing a printable character while on the toggle) moves focus into the editor
- [x] **↑** at the start of the editor returns focus to the toggle
- [x] **←/→** do not leave the editor while it is active (panel navigation is suppressed)
- [x] Editor changes persist immediately and update the system prompt preview
- [x] When disabled, the editor area is empty (no `(disabled)` placeholder)

## Modal — prompt footer section

- [x] **System prompt footer** bold heading with **Include date and cwd** toggle row
- [x] Default on for new profiles; toggling updates preview immediately

## Modal — create and delete

- [x] **+ Create new profile** opens a sub-view: name → context → tools → skills → custom prompt → prompt footer → **Create profile** action
- [x] New profiles start with context off, tools off, skills on (all available), custom prompt off, prompt footer on
- [x] Name field supports any characters (no single-key shortcuts); **Enter** in name field moves focus to context
- [x] Validates non-empty, non-duplicate name before save
- [x] Returns to main view with the new profile selected after create (does not auto-apply)
- [x] **Delete** removes custom profiles; **Default** cannot be deleted

## Modal — rename

- [x] **r** (profiles section only) opens rename sub-view for the highlighted profile
- [x] Rename sub-view: name field prefilled with current name; **Enter** saves, **Esc** returns to main view
- [x] Validates non-empty, non-duplicate name; no-op if unchanged
- [x] Renaming the active profile updates status bar, global setting, and session entry

## File map

| File | Role |
|---|---|
| `profiles.ts` | Extension entry: command, apply/restore, session sync, status bar, `before_agent_start` hook |
| `config.ts` | Load/save `profiles.json`; read/write `settings.json` active profile; profile field resolvers |
| `profile-prompt-preview.ts` | Build profile system prompt preview |
| `system-prompt-utils.ts` | Context filtering, tool-specific prompt stripping, skills block filtering, prompt footer stripping |
| `modal.ts` | Overlay UI: list, edit, rename, create, delete, navigation |
| `profiles.json` | Profile definitions |
| `package.json` | Extension manifest |

## Related changes outside `profiles/`

| File | Change |
|---|---|
| `agent/extensions/pi-exa/src/index.ts` | Hide disabled status when no Exa tools active |
| `agent/extensions/pi-agent-browser/extensions/agent-browser.ts` | Hide disabled status when browser tool not active |

## Deferred

- [ ] Profile descriptions editable in modal
- [ ] Autocomplete for `/profile` without trailing space
