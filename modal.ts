import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import type { SelectItem } from "@earendil-works/pi-tui";
import type { EditorTheme } from "@earendil-works/pi-tui";
import {
  Container,
  Editor,
  Input,
  SelectList,
  SettingsList,
  Spacer,
  Text,
  getKeybindings,
  matchesKey,
  truncateToWidth,
  visibleWidth,
} from "@earendil-works/pi-tui";
import {
  DISABLED_CONTEXT_SETTINGS,
  DEFAULT_PROFILE_NAME,
  DEFAULT_PROFILE_TOOLS,
  resolveProfileContextSettings,
  resolveProfileCustomPromptEnabled,
  resolveProfilePromptFooterEnabled,
  resolveProfileSelectedSkillNames,
  resolveProfileSkillsEnabled,
  resolveProfileToolsEnabled,
  snapshotProfilePromptConfig,
  type Profile,
  type ProfileContextSettings,
  saveProfilesConfig,
} from "./config.js";
import { applyContextSettingChange } from "./system-prompt-utils.js";

type RequiredContextSettings = Required<ProfileContextSettings>;

interface SettingsListIndexAccess {
  selectedIndex: number;
}

function getSettingsListIndex(list: SettingsList): number {
  return (list as unknown as SettingsListIndexAccess).selectedIndex;
}

function setSettingsListIndex(list: SettingsList, index: number): void {
  (list as unknown as SettingsListIndexAccess).selectedIndex = index;
}

type ModalMode = "main" | "create" | "rename";
type FocusPanel =
  | "profiles"
  | "context"
  | "tools"
  | "skills"
  | "customPrompt"
  | "promptFooter"
  | "systemPrompt"
  | "name"
  | "createContext"
  | "createCustomPrompt"
  | "createPromptFooter"
  | "create"
  | "renameName";

interface ProfileModalOptions {
  profiles: Profile[];
  activeProfileName?: string;
  allTools: string[];
  allSkills: string[];
  buildSystemPromptPreview: (profile: Profile) => string;
  onProfilesChange: (profiles: Profile[]) => void;
  onApply: (profile: Profile) => void;
  onActiveProfileRenamed?: (newName: string) => void;
  onActiveProfileConfigChange?: (profile: Profile) => void;
}

function cloneProfiles(profiles: Profile[]): Profile[] {
  return profiles.map((profile) => ({
    ...profile,
    toolsEnabled: resolveProfileToolsEnabled(profile),
    tools: [...profile.tools],
    context: { ...resolveProfileContextSettings(profile) },
    customPromptEnabled: resolveProfileCustomPromptEnabled(profile),
    customPrompt: profile.customPrompt ?? "",
    promptFooterEnabled: resolveProfilePromptFooterEnabled(profile),
    skillsEnabled: resolveProfileSkillsEnabled(profile),
    skills: profile.skills === undefined ? undefined : [...profile.skills],
  }));
}

const MAIN_FOOTER_HINT =
  "↑/↓/←/→: navigate · PgUp/PgDn/home/end: scroll · Enter: select · r: rename · Delete: remove · Esc: close";
const CREATE_FOOTER_HINT =
  "↑/↓/←/→: navigate · PgUp/PgDn/home/end: scroll · Enter: confirm · Esc: back";
const RENAME_FOOTER_HINT =
  "Enter: save · Esc: back";

const DEFAULT_TOOL_NAMES = new Set<string>(DEFAULT_PROFILE_TOOLS);
const TOOLS_MASTER_ID = "__tools__";
const SKILLS_MASTER_ID = "__skills__";
const CUSTOM_PROMPT_MASTER_ID = "__customPrompt__";
const PROMPT_FOOTER_MASTER_ID = "__promptFooter__";
const CONTEXT_MASTER_LABEL = "Enable context";
const TOOLS_MASTER_LABEL = "Enable tools";
const SKILLS_MASTER_LABEL = "Enable skills";
const CUSTOM_PROMPT_MASTER_LABEL = "Add custom prompt";
const PROMPT_FOOTER_LABEL = "Include date and cwd";
const MODAL_HEIGHT_RATIO = 0.92;
const MODAL_FIXED_TAIL_LINES = 2;
const MODAL_MOUSE_SCROLL_LINES = 3;

function toggleValue(enabled: boolean): string {
  return enabled ? "on" : "off";
}

function formatUncheckedBracketStyle(
  theme: ExtensionCommandContext["ui"]["theme"],
  text: string,
  options: { selected: boolean; isFocused: boolean; dimmed: boolean },
): string {
  if (options.dimmed) {
    return theme.fg("dim", text);
  }
  if (options.selected && options.isFocused) {
    return theme.fg("mdHeading", text);
  }
  return text;
}

function formatLeftBracket(
  theme: ExtensionCommandContext["ui"]["theme"],
  checked: boolean,
  options: { selected: boolean; isFocused: boolean; dimmed: boolean },
): string {
  const unchecked = "[ ]";
  const checkedDisplay = "[x]";

  if (options.dimmed) {
    return theme.fg("dim", checked ? checkedDisplay : unchecked);
  }
  if (checked) {
    return theme.fg("success", checkedDisplay);
  }
  return formatUncheckedBracketStyle(theme, unchecked, options);
}

interface SettingsListRenderAccess {
  items: Array<{ label: string; currentValue: string }>;
  filteredItems: Array<{ label: string; currentValue: string }>;
  selectedIndex: number;
  maxVisible: number;
  searchEnabled: boolean;
}

function getVisibleSettingsItems(list: SettingsList): {
  displayItems: Array<{ label: string; currentValue: string }>;
  startIndex: number;
} {
  const access = list as unknown as SettingsListRenderAccess;
  const displayItems = access.searchEnabled ? access.filteredItems : access.items;
  const startIndex = Math.max(
    0,
    Math.min(
      access.selectedIndex - Math.floor(access.maxVisible / 2),
      displayItems.length - access.maxVisible,
    ),
  );
  return { displayItems, startIndex };
}

function alignListLineWithHeading(line: string): string {
  if (line.trim() === "") {
    return line;
  }

  let rest = line.replace("→ ", "");
  let ansiPrefix = "";
  while (rest.startsWith("\u001B[")) {
    const end = rest.indexOf("m");
    if (end < 0) {
      break;
    }
    ansiPrefix += rest.slice(0, end + 1);
    rest = rest.slice(end + 1);
  }

  // Lists use a 2-space prefix; section headings use Text paddingX=1.
  if (rest.startsWith("  ")) {
    rest = rest.slice(1);
  } else if (!rest.startsWith(" ")) {
    rest = ` ${rest}`;
  }

  return ansiPrefix + rest;
}

class ProfileSettingsListView {
  constructor(
    public list: SettingsList,
    private uiTheme: ExtensionCommandContext["ui"]["theme"],
    private isFocused: () => boolean,
    private getSectionEnabled: () => boolean,
  ) {}

  invalidate(): void {
    this.list.invalidate();
  }

  render(width: number): string[] {
    let renderItemIndex = 0;
    let currentIsMaster = false;
    const sectionEnabled = this.getSectionEnabled();
    const listWithTheme = this.list as unknown as {
      theme: Record<string, (...args: never[]) => string>;
    };
    const baseTheme = listWithTheme.theme;
    const uiTheme = this.uiTheme;
    const isFocused = this.isFocused;
    const { displayItems, startIndex } = getVisibleSettingsItems(this.list);

    const wrappedTheme = {
      ...baseTheme,
      label: (text: string, selected: boolean) => {
        currentIsMaster = renderItemIndex === 0;
        const item = displayItems[startIndex + renderItemIndex];
        renderItemIndex++;
        const dimmed = !sectionEnabled && !currentIsMaster;
        const bracket = formatLeftBracket(uiTheme, item?.currentValue === "on", {
          selected,
          isFocused: isFocused(),
          dimmed,
        });
        let labelText = text;
        if (dimmed) {
          labelText = uiTheme.fg("dim", text);
        } else if (selected && isFocused()) {
          labelText = uiTheme.fg("mdHeading", text);
        }
        return `${bracket} ${labelText}`;
      },
      value: () => "",
    };

    const previousTheme = listWithTheme.theme;
    listWithTheme.theme = wrappedTheme;
    const lines = this.list.render(width).map(alignListLineWithHeading);
    listWithTheme.theme = previousTheme;

    while (lines.length > 0 && lines[lines.length - 1]?.trim() === "") {
      lines.pop();
    }
    return lines;
  }
}

class ProfileSelectListView {
  constructor(
    public list: SelectList,
    private uiTheme: ExtensionCommandContext["ui"]["theme"],
    private isFocused: () => boolean,
    private getActiveProfileName: () => string | undefined,
    private getProfiles: () => Profile[],
  ) {}

  invalidate(): void {
    this.list.invalidate();
  }

  render(width: number): string[] {
    const listAccess = this.list as unknown as {
      filteredItems: SelectItem[];
      selectedIndex: number;
      maxVisible: number;
      theme: ReturnType<typeof makeSelectListTheme>;
    };
    const { filteredItems, selectedIndex, maxVisible, theme: listTheme } = listAccess;
    const lines: string[] = [];
    const focused = this.isFocused();
    const activeProfileName = this.getActiveProfileName();
    const profiles = this.getProfiles();

    if (filteredItems.length === 0) {
      lines.push(listTheme.noMatch("  No matching commands"));
      return lines.map(alignListLineWithHeading);
    }

    const startIndex = Math.max(
      0,
      Math.min(
        selectedIndex - Math.floor(maxVisible / 2),
        filteredItems.length - maxVisible,
      ),
    );
    const endIndex = Math.min(startIndex + maxVisible, filteredItems.length);

    for (let i = startIndex; i < endIndex; i++) {
      const item = filteredItems[i]!;
      const isSelected = i === selectedIndex;
      const profile = item.value !== "__create__" ? profiles[Number(item.value)] : undefined;
      const isActive = profile?.name === activeProfileName;
      const showBracket = item.value !== "__create__";
      const bracket = showBracket
        ? formatLeftBracket(this.uiTheme, isActive, {
            selected: isSelected,
            isFocused: focused,
            dimmed: false,
          })
        : "   ";
      const label = profile?.name ?? item.label;
      let labelText = label;
      if (profile && isSelected) {
        labelText = `${label} ${this.uiTheme.fg("mdHeading", "(editing)")}`;
      } else if (isSelected && focused) {
        labelText = this.uiTheme.fg("mdHeading", label);
      }
      lines.push(truncateToWidth(`  ${bracket} ${labelText}`, width));
    }

    if (startIndex > 0 || endIndex < filteredItems.length) {
      const scrollText = `  (${selectedIndex + 1}/${filteredItems.length})`;
      lines.push(listTheme.scrollInfo(truncateToWidth(scrollText, width - 2, "")));
    }

    return lines.map(alignListLineWithHeading);
  }
}

class ArrowlessSelectList {
  constructor(public list: SelectList) {}

  invalidate(): void {
    this.list.invalidate();
  }

  render(width: number): string[] {
    return this.list.render(width).map(alignListLineWithHeading);
  }
}

function makeSelectListTheme(
  theme: ExtensionCommandContext["ui"]["theme"],
  isFocused: () => boolean,
) {
  return {
    selectedPrefix: (text: string) => text,
    selectedText: (text: string) =>
      isFocused() ? theme.fg("mdHeading", text) : theme.fg("dim", text),
    description: (text: string) => theme.fg("dim", text),
    scrollInfo: (text: string) => theme.fg("dim", text),
    noMatch: (text: string) => theme.fg("warning", text),
  };
}

function makeEditorTheme(
  theme: ExtensionCommandContext["ui"]["theme"],
): EditorTheme {
  return {
    borderColor: (text: string) => theme.fg("border", text),
    selectList: makeSelectListTheme(theme, () => true),
  };
}

function makeSettingsListTheme(
  theme: ExtensionCommandContext["ui"]["theme"],
  isFocused: () => boolean,
  options: { showHints?: boolean } = {},
) {
  return {
    label: (text: string, selected: boolean) =>
      selected && isFocused() ? theme.fg("mdHeading", text) : text,
    value: (text: string, selected: boolean) =>
      selected && isFocused()
        ? theme.fg("mdHeading", text)
        : theme.fg("muted", text),
    description: (text: string) => theme.fg("dim", text),
    cursor: "",
    hint: (text: string) =>
      options.showHints === false ? "" : theme.fg("dim", text),
  };
}

function buildProfileItems(profiles: Profile[]): SelectItem[] {
  const items = profiles.map((profile, index) => ({
    value: String(index),
    label: profile.name,
  }));

  items.push({
    value: "__create__",
    label: "+ Create new profile",
  });

  return items;
}

function buildContextFileItems(
  settings: RequiredContextSettings,
): Array<{
  id: string;
  label: string;
  currentValue: string;
  values: string[];
}> {
  return [
    {
      id: "context",
      label: CONTEXT_MASTER_LABEL,
      currentValue: settings.context ? "on" : "off",
      values: ["on", "off"],
    },
    {
      id: "globalAgents",
      label: "Global AGENTS.md",
      currentValue: settings.globalAgents ? "on" : "off",
      values: ["on", "off"],
    },
    {
      id: "projectAgents",
      label: "Project AGENTS.md",
      currentValue: settings.projectAgents ? "on" : "off",
      values: ["on", "off"],
    },
    {
      id: "projectClaude",
      label: "Project CLAUDE.md",
      currentValue: settings.projectClaude ? "on" : "off",
      values: ["on", "off"],
    },
  ];
}

function contextValue(enabled: boolean): string {
  return toggleValue(enabled);
}

function clampToolsListSelection(list: SettingsList, toolsEnabled: boolean): void {
  if (!toolsEnabled) {
    setSettingsListIndex(list, 0);
  }
}

function handleToolsListInput(
  list: SettingsList,
  toolsEnabled: boolean,
  data: string,
): void {
  list.handleInput(data);
  clampToolsListSelection(list, toolsEnabled);
}

function syncToolsListValues(
  list: SettingsList,
  allTools: string[],
  toolsEnabled: boolean,
  selectedTools: Set<string>,
): void {
  list.updateValue(TOOLS_MASTER_ID, toggleValue(toolsEnabled));
  for (const tool of allTools) {
    list.updateValue(tool, toggleValue(toolsEnabled && selectedTools.has(tool)));
  }
  clampToolsListSelection(list, toolsEnabled);
}

function setToolEnabled(tools: string[], tool: string, enabled: boolean): string[] {
  const next = new Set(tools);
  if (enabled) {
    next.add(tool);
  } else {
    next.delete(tool);
  }
  return [...next];
}

function applyProfileToolChange(profile: Profile, id: string, value: string): void {
  if (id === TOOLS_MASTER_ID) {
    profile.toolsEnabled = value === "on";
    if (!profile.toolsEnabled) {
      profile.tools = [];
    }
    return;
  }
  if (!resolveProfileToolsEnabled(profile)) {
    return;
  }
  profile.toolsEnabled = true;
  profile.tools = setToolEnabled(profile.tools, id, value === "on");
}

function getProfileSelectedSkillsSet(profile: Profile, allSkills: string[]): Set<string> {
  return new Set(resolveProfileSelectedSkillNames(profile, allSkills));
}

function clampSkillsListSelection(list: SettingsList, skillsEnabled: boolean): void {
  if (!skillsEnabled) {
    setSettingsListIndex(list, 0);
  }
}

function handleSkillsListInput(
  list: SettingsList,
  skillsEnabled: boolean,
  data: string,
): void {
  list.handleInput(data);
  clampSkillsListSelection(list, skillsEnabled);
}

function syncSkillsListValues(
  list: SettingsList,
  allSkills: string[],
  skillsEnabled: boolean,
  selectedSkills: Set<string>,
): void {
  list.updateValue(SKILLS_MASTER_ID, toggleValue(skillsEnabled));
  for (const skill of allSkills) {
    list.updateValue(skill, toggleValue(skillsEnabled && selectedSkills.has(skill)));
  }
  clampSkillsListSelection(list, skillsEnabled);
}

function setSkillEnabled(
  profile: Profile,
  allSkills: string[],
  skill: string,
  enabled: boolean,
): string[] {
  const selected = getProfileSelectedSkillsSet(profile, allSkills);
  if (enabled) {
    selected.add(skill);
  } else {
    selected.delete(skill);
  }
  return [...selected];
}

function applyProfileSkillChange(
  profile: Profile,
  allSkills: string[],
  id: string,
  value: string,
): void {
  if (id === SKILLS_MASTER_ID) {
    profile.skillsEnabled = value === "on";
    if (!profile.skillsEnabled) {
      profile.skills = [];
    }
    return;
  }
  if (!resolveProfileSkillsEnabled(profile)) {
    return;
  }
  profile.skillsEnabled = true;
  profile.skills = setSkillEnabled(profile, allSkills, id, value === "on");
}

function applyCreateSkillChange(
  state: { createSkillsEnabled: boolean; createSkills: Set<string> },
  id: string,
  value: string,
): void {
  if (id === SKILLS_MASTER_ID) {
    state.createSkillsEnabled = value === "on";
    if (!state.createSkillsEnabled) {
      state.createSkills.clear();
    }
    return;
  }
  if (!state.createSkillsEnabled) {
    return;
  }
  if (value === "on") {
    state.createSkills.add(id);
  } else {
    state.createSkills.delete(id);
  }
}

function buildSkillItems(
  allSkills: string[],
  skillsEnabled: boolean,
  selectedSkills: Set<string>,
): Array<{
  id: string;
  label: string;
  currentValue: string;
  values: string[];
}> {
  return [
    {
      id: SKILLS_MASTER_ID,
      label: SKILLS_MASTER_LABEL,
      currentValue: toggleValue(skillsEnabled),
      values: ["on", "off"],
    },
    ...allSkills.map((skill) => ({
      id: skill,
      label: skill,
      currentValue: toggleValue(skillsEnabled && selectedSkills.has(skill)),
      values: ["on", "off"],
    })),
  ];
}

function applyCreateToolChange(
  state: { createToolsEnabled: boolean; createTools: Set<string> },
  id: string,
  value: string,
): void {
  if (id === TOOLS_MASTER_ID) {
    state.createToolsEnabled = value === "on";
    if (!state.createToolsEnabled) {
      state.createTools.clear();
    }
    return;
  }
  if (!state.createToolsEnabled) {
    return;
  }
  if (value === "on") {
    state.createTools.add(id);
  } else {
    state.createTools.delete(id);
  }
}

function buildToolItems(
  allTools: string[],
  toolsEnabled: boolean,
  selectedTools: Set<string>,
): Array<{
  id: string;
  label: string;
  currentValue: string;
  values: string[];
}> {
  return [
    {
      id: TOOLS_MASTER_ID,
      label: TOOLS_MASTER_LABEL,
      currentValue: toggleValue(toolsEnabled),
      values: ["on", "off"],
    },
    ...allTools.map((tool) => ({
      id: tool,
      label: DEFAULT_TOOL_NAMES.has(tool) ? `${tool} (default)` : tool,
      currentValue: toggleValue(toolsEnabled && selectedTools.has(tool)),
      values: ["on", "off"],
    })),
  ];
}

function buildCustomPromptItems(customPromptEnabled: boolean): Array<{
  id: string;
  label: string;
  currentValue: string;
  values: string[];
}> {
  return [
    {
      id: CUSTOM_PROMPT_MASTER_ID,
      label: CUSTOM_PROMPT_MASTER_LABEL,
      currentValue: toggleValue(customPromptEnabled),
      values: ["on", "off"],
    },
  ];
}

function applyProfileCustomPromptChange(profile: Profile, id: string, value: string): void {
  if (id === CUSTOM_PROMPT_MASTER_ID) {
    profile.customPromptEnabled = value === "on";
  }
}

function applyCreateCustomPromptChange(
  state: { createCustomPromptEnabled: boolean },
  id: string,
  value: string,
): void {
  if (id === CUSTOM_PROMPT_MASTER_ID) {
    state.createCustomPromptEnabled = value === "on";
  }
}

function buildPromptFooterItems(promptFooterEnabled: boolean): Array<{
  id: string;
  label: string;
  currentValue: string;
  values: string[];
}> {
  return [
    {
      id: PROMPT_FOOTER_MASTER_ID,
      label: PROMPT_FOOTER_LABEL,
      currentValue: toggleValue(promptFooterEnabled),
      values: ["on", "off"],
    },
  ];
}

function applyProfilePromptFooterChange(profile: Profile, id: string, value: string): void {
  if (id === PROMPT_FOOTER_MASTER_ID) {
    profile.promptFooterEnabled = value === "on";
  }
}

function applyCreatePromptFooterChange(
  state: { createPromptFooterEnabled: boolean },
  id: string,
  value: string,
): void {
  if (id === PROMPT_FOOTER_MASTER_ID) {
    state.createPromptFooterEnabled = value === "on";
  }
}

class CustomPromptEditorView {
  constructor(
    public editor: Editor,
    private uiTheme: ExtensionCommandContext["ui"]["theme"],
    private isEnabled: () => boolean,
    private isActive: () => boolean,
  ) {}

  invalidate(): void {
    this.editor.invalidate();
  }

  render(width: number): string[] {
    if (!this.isEnabled()) {
      return [];
    }
    const lines = this.editor.render(width);
    if (!this.isActive()) {
      return lines.map((line) => this.uiTheme.fg("dim", line));
    }
    return lines;
  }
}

function isCustomPromptToggleKey(
  data: string,
  kb: ReturnType<typeof getKeybindings>,
): boolean {
  return (
    kb.matches(data, "tui.select.confirm") ||
    kb.matches(data, "tui.select.up") ||
    matchesKey(data, "up") ||
    data === " "
  );
}

function handleCustomPromptSectionInput(options: {
  kb: ReturnType<typeof getKeybindings>;
  data: string;
  enabled: boolean;
  area: 0 | 1;
  setArea: (area: 0 | 1) => void;
  list: SettingsList;
  editor: Editor;
  syncEditor: () => void;
}): void {
  const { kb, data, enabled, area, setArea, list, editor, syncEditor } = options;

  if (
    enabled &&
    area === 0 &&
    (kb.matches(data, "tui.select.down") || matchesKey(data, "down"))
  ) {
    setArea(1);
    syncEditor();
    return;
  }

  if (area === 0) {
    if (
      enabled &&
      !isCustomPromptToggleKey(data, kb) &&
      !(kb.matches(data, "tui.select.down") || matchesKey(data, "down"))
    ) {
      setArea(1);
      syncEditor();
      editor.handleInput(data);
      return;
    }
    list.handleInput(data);
    return;
  }

  if (kb.matches(data, "tui.select.up") || matchesKey(data, "up")) {
    const cursor = editor.getCursor();
    if (cursor.line === 0 && cursor.col === 0) {
      setArea(0);
      syncEditor();
      return;
    }
  }

  editor.handleInput(data);
}

function clampContextListSelection(
  list: SettingsList,
  settings: RequiredContextSettings,
): void {
  if (!settings.context) {
    setSettingsListIndex(list, 0);
  }
}

function handleContextListInput(
  list: SettingsList,
  settings: RequiredContextSettings,
  data: string,
): void {
  list.handleInput(data);
  clampContextListSelection(list, settings);
}

function syncContextListValues(
  list: SettingsList,
  settings: RequiredContextSettings,
): void {
  list.updateValue("context", contextValue(settings.context));
  list.updateValue("globalAgents", contextValue(settings.globalAgents));
  list.updateValue("projectAgents", contextValue(settings.projectAgents));
  list.updateValue("projectClaude", contextValue(settings.projectClaude));
  clampContextListSelection(list, settings);
}

function wrapWithBorder(
  theme: ExtensionCommandContext["ui"]["theme"],
  width: number,
  lines: string[],
): string[] {
  const innerW = Math.max(1, width - 2);
  const pad = (content: string) => {
    const vis = visibleWidth(content);
    return content + " ".repeat(Math.max(0, innerW - vis));
  };
  const row = (content: string) =>
    theme.fg("border", "│") + pad(content) + theme.fg("border", "│");

  return [
    theme.fg("border", `╭${"─".repeat(innerW)}╮`),
    ...lines.map(row),
    theme.fg("border", `╰${"─".repeat(innerW)}╯`),
  ];
}

function enableModalMouse(): void {
  process.stdout.write("\x1b[?1000h");
  process.stdout.write("\x1b[?1006h");
}

function disableModalMouse(): void {
  process.stdout.write("\x1b[?1006l");
  process.stdout.write("\x1b[?1000l");
}

function parseSgrMouse(data: string): { wheelUp: number; wheelDown: number } | null {
  if (!data.startsWith("\x1b[<") || !data.endsWith("M")) {
    return null;
  }

  const inner = data.slice(3, -1);
  const parts = inner.split(";");
  if (parts.length !== 3) {
    return null;
  }

  const btn = parseInt(parts[0]!, 10);
  if (Number.isNaN(btn)) {
    return null;
  }
  if (btn === 64) {
    return { wheelUp: MODAL_MOUSE_SCROLL_LINES, wheelDown: 0 };
  }
  if (btn === 65) {
    return { wheelUp: 0, wheelDown: MODAL_MOUSE_SCROLL_LINES };
  }
  return null;
}

export async function showProfileModal(
  ctx: ExtensionCommandContext,
  options: ProfileModalOptions,
): Promise<void> {
  if (!ctx.hasUI) {
    ctx.ui.notify("Profile manager requires the interactive UI", "warning");
    return;
  }

  await ctx.ui.custom<void>((tui, theme, _kb, done) => {
    const activeProfileNameRef = { current: options.activeProfileName };

    const state = {
      mode: "main" as ModalMode,
      focus: "profiles" as FocusPanel,
      profiles: cloneProfiles(options.profiles),
      selectedProfileIndex: (() => {
        const index = options.profiles.findIndex(
          (profile) => profile.name === activeProfileNameRef.current,
        );
        return index >= 0 ? index : 0;
      })(),
      createToolsEnabled: false,
      createTools: new Set<string>(),
      createSkillsEnabled: true,
      createSkills: new Set<string>(options.allSkills),
      createContext: { ...DISABLED_CONTEXT_SETTINGS } satisfies RequiredContextSettings,
      createCustomPromptEnabled: false,
      createCustomPrompt: "",
      createPromptFooterEnabled: true,
      customPromptArea: 0 as 0 | 1,
      createCustomPromptArea: 0 as 0 | 1,
      modalScroll: 0,
    };

    let modalContentHeight = 0;

    enableModalMouse();

    function getTerminalRows(): number {
      const tuiWithHeight = tui as typeof tui & { height?: number };
      const rows = tuiWithHeight.height ?? tui.terminal?.rows ?? 0;
      return rows > 0 ? rows : 30;
    }

    function getOverlayHeight(): number {
      return Math.max(8, Math.floor(getTerminalRows() * MODAL_HEIGHT_RATIO));
    }

    function getScrollViewport(): number {
      return Math.max(1, getOverlayHeight() - 2 - MODAL_FIXED_TAIL_LINES);
    }

    function clampModalScroll(): void {
      const maxScroll = Math.max(0, modalContentHeight - getScrollViewport());
      state.modalScroll = Math.min(state.modalScroll, maxScroll);
    }

    function scrollModalBy(delta: number): void {
      clampModalScroll();
      const maxScroll = Math.max(0, modalContentHeight - getScrollViewport());
      state.modalScroll = Math.max(0, Math.min(maxScroll, state.modalScroll + delta));
    }

    function modalIsScrollable(): boolean {
      return modalContentHeight > getScrollViewport();
    }

    function handleModalScrollInput(data: string): boolean {
      const viewport = getScrollViewport();
      const maxScroll = Math.max(0, modalContentHeight - viewport);

      const mouse = parseSgrMouse(data);
      if (mouse) {
        if (!modalIsScrollable()) {
          return true;
        }
        if (mouse.wheelUp > 0) {
          scrollModalBy(-mouse.wheelUp);
        }
        if (mouse.wheelDown > 0) {
          scrollModalBy(mouse.wheelDown);
        }
        updateChrome();
        return true;
      }

      if (matchesKey(data, "pageUp")) {
        if (!modalIsScrollable()) {
          return false;
        }
        scrollModalBy(-viewport);
        updateChrome();
        return true;
      }
      if (matchesKey(data, "pageDown")) {
        if (!modalIsScrollable()) {
          return false;
        }
        scrollModalBy(viewport);
        updateChrome();
        return true;
      }
      if (matchesKey(data, "home")) {
        if (!modalIsScrollable()) {
          return false;
        }
        state.modalScroll = 0;
        updateChrome();
        return true;
      }
      if (matchesKey(data, "end")) {
        if (!modalIsScrollable()) {
          return false;
        }
        state.modalScroll = maxScroll;
        updateChrome();
        return true;
      }

      return false;
    }

    function modalScrollHint(): string {
      if (!modalIsScrollable()) {
        return "";
      }
      const viewport = getScrollViewport();
      const end = Math.min(state.modalScroll + viewport, modalContentHeight);
      return ` · ${state.modalScroll + 1}-${end}/${modalContentHeight}`;
    }

    const activeProfileAtOpen = state.profiles.find(
      (profile) => profile.name === activeProfileNameRef.current,
    );
    const initialActiveProfileConfigKey = activeProfileAtOpen
      ? snapshotProfilePromptConfig(activeProfileAtOpen)
      : null;

    const container = new Container();

    const profileHeader = new Text(theme.bold("Profiles"), 1, 0);
    container.addChild(profileHeader);

    container.addChild(new Spacer(1));

    let profileList = new SelectList(
      buildProfileItems(state.profiles),
      6,
      makeSelectListTheme(theme, () => state.mode === "main" && state.focus === "profiles"),
    );
    profileList.setSelectedIndex(state.selectedProfileIndex);
    const profileListView = new ProfileSelectListView(
      profileList,
      theme,
      () => state.mode === "main" && state.focus === "profiles",
      () => activeProfileNameRef.current,
      () => state.profiles,
    );
    container.addChild(profileListView);

    container.addChild(new Spacer(1));

    let contextList = new SettingsList(
      [],
      1,
      makeSettingsListTheme(
        theme,
        () => state.mode === "main" && state.focus === "context",
        { showHints: false },
      ),
      () => {},
      () => {},
    );
    const contextListView = new ProfileSettingsListView(
      contextList,
      theme,
      () => state.mode === "main" && state.focus === "context",
      () => {
        const profile = state.profiles[state.selectedProfileIndex];
        return profile ? resolveProfileContextSettings(profile).context : false;
      },
    );
    container.addChild(contextListView);

    container.addChild(new Spacer(1));

    let toolsList = new SettingsList(
      [],
      10,
      makeSettingsListTheme(
        theme,
        () => state.mode === "main" && state.focus === "tools",
        { showHints: false },
      ),
      () => {},
      () => {},
    );
    const toolsListView = new ProfileSettingsListView(
      toolsList,
      theme,
      () => state.mode === "main" && state.focus === "tools",
      () => {
        const profile = state.profiles[state.selectedProfileIndex];
        return profile ? resolveProfileToolsEnabled(profile) : false;
      },
    );
    container.addChild(toolsListView);

    container.addChild(new Spacer(1));

    let skillsList = new SettingsList(
      [],
      10,
      makeSettingsListTheme(
        theme,
        () => state.mode === "main" && state.focus === "skills",
        { showHints: false },
      ),
      () => {},
      () => {},
    );
    const skillsListView = new ProfileSettingsListView(
      skillsList,
      theme,
      () => state.mode === "main" && state.focus === "skills",
      () => {
        const profile = state.profiles[state.selectedProfileIndex];
        return profile ? resolveProfileSkillsEnabled(profile) : false;
      },
    );
    container.addChild(skillsListView);

    container.addChild(new Spacer(1));

    const customPromptHeader = new Text(theme.bold("Add custom prompt"), 1, 0);
    container.addChild(customPromptHeader);

    let customPromptList = new SettingsList(
      [],
      1,
      makeSettingsListTheme(
        theme,
        () =>
          state.mode === "main" &&
          state.focus === "customPrompt" &&
          state.customPromptArea === 0,
        { showHints: false },
      ),
      () => {},
      () => {},
    );
    const customPromptListView = new ProfileSettingsListView(
      customPromptList,
      theme,
      () =>
        state.mode === "main" &&
        state.focus === "customPrompt" &&
        state.customPromptArea === 0,
      () => {
        const profile = state.profiles[state.selectedProfileIndex];
        return profile ? resolveProfileCustomPromptEnabled(profile) : false;
      },
    );
    container.addChild(customPromptListView);

    const customPromptEditor = new Editor(tui, makeEditorTheme(theme), { paddingX: 1 });
    customPromptEditor.disableSubmit = true;
    const customPromptEditorView = new CustomPromptEditorView(
      customPromptEditor,
      theme,
      () => {
        const profile = state.profiles[state.selectedProfileIndex];
        return profile ? resolveProfileCustomPromptEnabled(profile) : false;
      },
      () =>
        state.mode === "main" &&
        state.focus === "customPrompt" &&
        state.customPromptArea === 1 &&
        (() => {
          const profile = state.profiles[state.selectedProfileIndex];
          return profile ? resolveProfileCustomPromptEnabled(profile) : false;
        })(),
    );
    container.addChild(customPromptEditorView);

    container.addChild(new Spacer(1));

    const promptFooterHeader = new Text(theme.bold("System prompt footer"), 1, 0);
    container.addChild(promptFooterHeader);

    let promptFooterList = new SettingsList(
      [],
      1,
      makeSettingsListTheme(
        theme,
        () => state.mode === "main" && state.focus === "promptFooter",
        { showHints: false },
      ),
      () => {},
      () => {},
    );
    const promptFooterListView = new ProfileSettingsListView(
      promptFooterList,
      theme,
      () => state.mode === "main" && state.focus === "promptFooter",
      () => true,
    );
    container.addChild(promptFooterListView);

    container.addChild(new Spacer(1));

    const systemPromptHeader = new Text(theme.bold("System prompt"), 1, 0);
    container.addChild(systemPromptHeader);

    const systemPromptPreview = new Text("", 1, 0);
    container.addChild(systemPromptPreview);

    const createPanel = new Container();
    const createTitle = new Text(theme.bold("Create profile"), 1, 0);
    const createNameLabel = new Text(theme.bold("Name"), 1, 0);
    const createNameInput = new Input();
    const createContextHeader = new Text(theme.bold("Context"), 1, 0);
    let createContextList = new SettingsList(
      [],
      1,
      makeSettingsListTheme(
        theme,
        () => state.mode === "create" && state.focus === "createContext",
        { showHints: false },
      ),
      () => {},
      () => {},
    );
    const createContextListView = new ProfileSettingsListView(
      createContextList,
      theme,
      () => state.mode === "create" && state.focus === "createContext",
      () => state.createContext.context,
    );
    let createToolsList = new SettingsList(
      [],
      10,
      makeSettingsListTheme(
        theme,
        () => state.mode === "create" && state.focus === "tools",
        { showHints: false },
      ),
      () => {},
      () => {},
    );
    const createToolsListView = new ProfileSettingsListView(
      createToolsList,
      theme,
      () => state.mode === "create" && state.focus === "tools",
      () => state.createToolsEnabled,
    );
    createPanel.addChild(createTitle);
    createPanel.addChild(new Spacer(1));
    createPanel.addChild(createNameLabel);
    createPanel.addChild(createNameInput);
    createPanel.addChild(new Spacer(1));
    createPanel.addChild(createContextHeader);
    createPanel.addChild(createContextListView);
    createPanel.addChild(new Spacer(1));
    createPanel.addChild(createToolsListView);
    createPanel.addChild(new Spacer(1));
    let createSkillsList = new SettingsList(
      [],
      10,
      makeSettingsListTheme(
        theme,
        () => state.mode === "create" && state.focus === "skills",
        { showHints: false },
      ),
      () => {},
      () => {},
    );
    const createSkillsListView = new ProfileSettingsListView(
      createSkillsList,
      theme,
      () => state.mode === "create" && state.focus === "skills",
      () => state.createSkillsEnabled,
    );
    createPanel.addChild(createSkillsListView);
    createPanel.addChild(new Spacer(1));
    const createCustomPromptHeader = new Text(theme.bold("Add custom prompt"), 1, 0);
    createPanel.addChild(createCustomPromptHeader);
    let createCustomPromptList = new SettingsList(
      [],
      1,
      makeSettingsListTheme(
        theme,
        () =>
          state.mode === "create" &&
          state.focus === "createCustomPrompt" &&
          state.createCustomPromptArea === 0,
        { showHints: false },
      ),
      () => {},
      () => {},
    );
    const createCustomPromptListView = new ProfileSettingsListView(
      createCustomPromptList,
      theme,
      () =>
        state.mode === "create" &&
        state.focus === "createCustomPrompt" &&
        state.createCustomPromptArea === 0,
      () => state.createCustomPromptEnabled,
    );
    createPanel.addChild(createCustomPromptListView);
    const createCustomPromptEditor = new Editor(tui, makeEditorTheme(theme), { paddingX: 1 });
    createCustomPromptEditor.disableSubmit = true;
    const createCustomPromptEditorView = new CustomPromptEditorView(
      createCustomPromptEditor,
      theme,
      () => state.createCustomPromptEnabled,
      () =>
        state.mode === "create" &&
        state.focus === "createCustomPrompt" &&
        state.createCustomPromptArea === 1 &&
        state.createCustomPromptEnabled,
    );
    createPanel.addChild(createCustomPromptEditorView);
    createPanel.addChild(new Spacer(1));
    const createPromptFooterHeader = new Text(theme.bold("System prompt footer"), 1, 0);
    createPanel.addChild(createPromptFooterHeader);
    let createPromptFooterList = new SettingsList(
      [],
      1,
      makeSettingsListTheme(
        theme,
        () => state.mode === "create" && state.focus === "createPromptFooter",
        { showHints: false },
      ),
      () => {},
      () => {},
    );
    const createPromptFooterListView = new ProfileSettingsListView(
      createPromptFooterList,
      theme,
      () => state.mode === "create" && state.focus === "createPromptFooter",
      () => true,
    );
    createPanel.addChild(createPromptFooterListView);
    const createActionList = new SelectList(
      [{ value: "save", label: "Create profile", description: "Save name and selected tools" }],
      1,
      makeSelectListTheme(theme, () => state.mode === "create" && state.focus === "create"),
    );
    const createActionListView = new ArrowlessSelectList(createActionList);
    createActionList.onSelect = () => {
      tryCreateProfile();
      tui.requestRender();
    };
    createPanel.addChild(new Spacer(1));
    createPanel.addChild(createActionListView);
    const createFooter = new Text("", 1, 0);
    createPanel.addChild(new Spacer(1));
    createPanel.addChild(createFooter);

    const renamePanel = new Container();
    const renameTitle = new Text(theme.bold("Rename profile"), 1, 0);
    const renameNameLabel = new Text(theme.bold("Name"), 1, 0);
    const renameNameInput = new Input();
    const renameFooter = new Text("", 1, 0);
    renamePanel.addChild(renameTitle);
    renamePanel.addChild(new Spacer(1));
    renamePanel.addChild(renameNameLabel);
    renamePanel.addChild(renameNameInput);
    renamePanel.addChild(new Spacer(1));
    renamePanel.addChild(renameFooter);

    const footer = new Text("", 1, 0);
    container.addChild(new Spacer(1));
    container.addChild(footer);

    function renderScrollablePanel(panel: Container, width: number): string[] {
      const innerWidth = Math.max(1, width - 2);
      const contentLines = panel.render(innerWidth);
      const tailLines = contentLines.slice(-MODAL_FIXED_TAIL_LINES);
      const scrollLines = contentLines.slice(
        0,
        Math.max(0, contentLines.length - MODAL_FIXED_TAIL_LINES),
      );

      modalContentHeight = scrollLines.length;
      clampModalScroll();

      const scrollViewport = getScrollViewport();
      const end = Math.min(state.modalScroll + scrollViewport, scrollLines.length);
      const visibleScroll: string[] = [];
      for (let i = state.modalScroll; i < end; i++) {
        visibleScroll.push(scrollLines[i]!);
      }
      while (visibleScroll.length < scrollViewport) {
        visibleScroll.push("");
      }

      return wrapWithBorder(theme, width, [...visibleScroll, ...tailLines]);
    }

    function selectedProfile(): Profile | undefined {
      return state.profiles[state.selectedProfileIndex];
    }

    function refreshEditorPanels(): void {
      replaceContextList();
      replaceToolsList();
      replaceSkillsList();
      replaceCustomPromptList();
      syncCustomPromptEditor();
      replacePromptFooterList();
      replaceSystemPromptPreview();
    }

    function syncCustomPromptEditor(): void {
      const profile = selectedProfile();
      customPromptEditor.setText(profile?.customPrompt ?? "");
      customPromptEditor.focused =
        state.mode === "main" &&
        state.focus === "customPrompt" &&
        state.customPromptArea === 1 &&
        !!profile &&
        resolveProfileCustomPromptEnabled(profile);
    }

    function replaceSystemPromptPreview(): void {
      const profile = selectedProfile();
      if (!profile) {
        systemPromptHeader.setText(theme.bold("System prompt"));
        systemPromptPreview.setText("");
        return;
      }

      const preview = options.buildSystemPromptPreview(profile);
      const focused = state.mode === "main" && state.focus === "systemPrompt";
      const isActiveProfile = profile.name === activeProfileNameRef.current;
      const isModified =
        isActiveProfile &&
        initialActiveProfileConfigKey !== null &&
        snapshotProfilePromptConfig(profile) !== initialActiveProfileConfigKey;

      systemPromptHeader.setText(
        isModified
          ? theme.bold("System prompt") + theme.fg("warning", " (modified)")
          : theme.bold("System prompt"),
      );
      systemPromptPreview.setText(
        focused ? preview : theme.fg("dim", preview),
      );
    }

    function persistProfiles(): void {
      saveProfilesConfig(state.profiles);
      options.onProfilesChange(cloneProfiles(state.profiles));
      const profile = selectedProfile();
      if (profile && profile.name === activeProfileNameRef.current) {
        options.onActiveProfileConfigChange?.({
          ...profile,
          tools: [...profile.tools],
          context: { ...resolveProfileContextSettings(profile) },
          customPromptEnabled: resolveProfileCustomPromptEnabled(profile),
          customPrompt: profile.customPrompt ?? "",
          promptFooterEnabled: resolveProfilePromptFooterEnabled(profile),
          skillsEnabled: resolveProfileSkillsEnabled(profile),
          skills: profile.skills === undefined ? undefined : [...profile.skills],
        });
      }
    }

    function replaceContextList(selectedIndex = getSettingsListIndex(contextList)): void {
      const profile = selectedProfile();
      if (!profile) {
        return;
      }

      const index = container.children.indexOf(contextListView);
      const items = buildContextFileItems(resolveProfileContextSettings(profile));
      contextList = new SettingsList(
        items,
        4,
        makeSettingsListTheme(
          theme,
          () => state.mode === "main" && state.focus === "context",
          { showHints: false },
        ),
        (id, value) => {
          profile.context = { ...resolveProfileContextSettings(profile) };
          applyContextSettingChange(profile.context, id as keyof ProfileContextSettings, value);
          if (id === "context") {
            syncContextListValues(contextList, profile.context);
          }
          persistProfiles();
          replaceProfileList();
          replaceSystemPromptPreview();
          tui.requestRender();
        },
        () => {},
      );
      contextListView.list = contextList;
      setSettingsListIndex(
        contextList,
        !resolveProfileContextSettings(profile).context
          ? 0
          : Math.min(
              Math.max(0, selectedIndex),
              Math.max(0, items.length - 1),
            ),
      );
      container.children[index] = contextListView;
    }

    function replaceCreateContextList(
      selectedIndex = getSettingsListIndex(createContextList),
    ): void {
      const index = createPanel.children.indexOf(createContextListView);
      const items = buildContextFileItems(state.createContext);
      createContextList = new SettingsList(
        items,
        4,
        makeSettingsListTheme(
          theme,
          () => state.mode === "create" && state.focus === "createContext",
          { showHints: false },
        ),
        (id, value) => {
          applyContextSettingChange(state.createContext, id as keyof ProfileContextSettings, value);
          if (id === "context") {
            syncContextListValues(createContextList, state.createContext);
          }
          tui.requestRender();
        },
        () => {},
      );
      createContextListView.list = createContextList;
      setSettingsListIndex(
        createContextList,
        !state.createContext.context
          ? 0
          : Math.min(
              Math.max(0, selectedIndex),
              Math.max(0, items.length - 1),
            ),
      );
      createPanel.children[index] = createContextListView;
    }

    function replaceToolsList(selectedIndex = getSettingsListIndex(toolsList)): void {
      const profile = selectedProfile();
      if (!profile) {
        return;
      }

      const index = container.children.indexOf(toolsListView);
      const toolsEnabled = resolveProfileToolsEnabled(profile);
      const selectedTools = new Set(profile.tools);
      const items = buildToolItems(options.allTools, toolsEnabled, selectedTools);
      toolsList = new SettingsList(
        items,
        Math.min(Math.max(items.length, 5), 13),
        makeSettingsListTheme(
          theme,
          () => state.mode === "main" && state.focus === "tools",
          { showHints: false },
        ),
        (id, value) => {
          applyProfileToolChange(profile, id, value);
          if (id === TOOLS_MASTER_ID) {
            syncToolsListValues(
              toolsList,
              options.allTools,
              resolveProfileToolsEnabled(profile),
              new Set(profile.tools),
            );
          }
          persistProfiles();
          replaceProfileList();
          replaceSystemPromptPreview();
          tui.requestRender();
        },
        () => {},
      );
      toolsListView.list = toolsList;
      setSettingsListIndex(
        toolsList,
        !resolveProfileToolsEnabled(profile)
          ? 0
          : Math.min(
              Math.max(0, selectedIndex),
              Math.max(0, items.length - 1),
            ),
      );
      container.children[index] = toolsListView;
    }

    function replaceCreateToolsList(
      selectedIndex = getSettingsListIndex(createToolsList),
    ): void {
      const index = createPanel.children.indexOf(createToolsListView);
      const items = buildToolItems(
        options.allTools,
        state.createToolsEnabled,
        state.createTools,
      );
      createToolsList = new SettingsList(
        items,
        Math.min(Math.max(items.length, 5), 13),
        makeSettingsListTheme(
          theme,
          () => state.mode === "create" && state.focus === "tools",
          { showHints: false },
        ),
        (id, value) => {
          applyCreateToolChange(state, id, value);
          if (id === TOOLS_MASTER_ID) {
            syncToolsListValues(
              createToolsList,
              options.allTools,
              state.createToolsEnabled,
              state.createTools,
            );
          }
          tui.requestRender();
        },
        () => {},
      );
      createToolsListView.list = createToolsList;
      setSettingsListIndex(
        createToolsList,
        !state.createToolsEnabled
          ? 0
          : Math.min(
              Math.max(0, selectedIndex),
              Math.max(0, items.length - 1),
            ),
      );
      createPanel.children[index] = createToolsListView;
    }

    function replaceSkillsList(selectedIndex = getSettingsListIndex(skillsList)): void {
      const profile = selectedProfile();
      if (!profile) {
        return;
      }

      const index = container.children.indexOf(skillsListView);
      const skillsEnabled = resolveProfileSkillsEnabled(profile);
      const selectedSkills = getProfileSelectedSkillsSet(profile, options.allSkills);
      const items = buildSkillItems(options.allSkills, skillsEnabled, selectedSkills);
      skillsList = new SettingsList(
        items,
        Math.min(Math.max(items.length, 5), 13),
        makeSettingsListTheme(
          theme,
          () => state.mode === "main" && state.focus === "skills",
          { showHints: false },
        ),
        (id, value) => {
          applyProfileSkillChange(profile, options.allSkills, id, value);
          if (id === SKILLS_MASTER_ID) {
            syncSkillsListValues(
              skillsList,
              options.allSkills,
              resolveProfileSkillsEnabled(profile),
              getProfileSelectedSkillsSet(profile, options.allSkills),
            );
          }
          persistProfiles();
          replaceProfileList();
          replaceSystemPromptPreview();
          tui.requestRender();
        },
        () => {},
      );
      skillsListView.list = skillsList;
      setSettingsListIndex(
        skillsList,
        !resolveProfileSkillsEnabled(profile)
          ? 0
          : Math.min(
              Math.max(0, selectedIndex),
              Math.max(0, items.length - 1),
            ),
      );
      container.children[index] = skillsListView;
    }

    function replaceCreateSkillsList(
      selectedIndex = getSettingsListIndex(createSkillsList),
    ): void {
      const index = createPanel.children.indexOf(createSkillsListView);
      const items = buildSkillItems(
        options.allSkills,
        state.createSkillsEnabled,
        state.createSkills,
      );
      createSkillsList = new SettingsList(
        items,
        Math.min(Math.max(items.length, 5), 13),
        makeSettingsListTheme(
          theme,
          () => state.mode === "create" && state.focus === "skills",
          { showHints: false },
        ),
        (id, value) => {
          applyCreateSkillChange(state, id, value);
          if (id === SKILLS_MASTER_ID) {
            syncSkillsListValues(
              createSkillsList,
              options.allSkills,
              state.createSkillsEnabled,
              state.createSkills,
            );
          }
          tui.requestRender();
        },
        () => {},
      );
      createSkillsListView.list = createSkillsList;
      setSettingsListIndex(
        createSkillsList,
        !state.createSkillsEnabled
          ? 0
          : Math.min(
              Math.max(0, selectedIndex),
              Math.max(0, items.length - 1),
            ),
      );
      createPanel.children[index] = createSkillsListView;
    }

    function replaceCustomPromptList(
      selectedIndex = getSettingsListIndex(customPromptList),
    ): void {
      const profile = selectedProfile();
      if (!profile) {
        return;
      }

      const index = container.children.indexOf(customPromptListView);
      const customPromptEnabled = resolveProfileCustomPromptEnabled(profile);
      const items = buildCustomPromptItems(customPromptEnabled);
      customPromptList = new SettingsList(
        items,
        1,
        makeSettingsListTheme(
          theme,
          () =>
            state.mode === "main" &&
            state.focus === "customPrompt" &&
            state.customPromptArea === 0,
          { showHints: false },
        ),
        (id, value) => {
          applyProfileCustomPromptChange(profile, id, value);
          if (id === CUSTOM_PROMPT_MASTER_ID) {
            if (value === "on") {
              state.customPromptArea = 1;
            } else {
              state.customPromptArea = 0;
            }
          }
          persistProfiles();
          replaceCustomPromptList();
          syncCustomPromptEditor();
          replaceSystemPromptPreview();
          tui.requestRender();
        },
        () => {},
      );
      customPromptListView.list = customPromptList;
      setSettingsListIndex(
        customPromptList,
        Math.min(Math.max(0, selectedIndex), Math.max(0, items.length - 1)),
      );
      container.children[index] = customPromptListView;
    }

    function replaceCreateCustomPromptList(
      selectedIndex = getSettingsListIndex(createCustomPromptList),
    ): void {
      const index = createPanel.children.indexOf(createCustomPromptListView);
      const items = buildCustomPromptItems(state.createCustomPromptEnabled);
      createCustomPromptList = new SettingsList(
        items,
        1,
        makeSettingsListTheme(
          theme,
          () =>
            state.mode === "create" &&
            state.focus === "createCustomPrompt" &&
            state.createCustomPromptArea === 0,
          { showHints: false },
        ),
        (id, value) => {
          applyCreateCustomPromptChange(state, id, value);
          if (id === CUSTOM_PROMPT_MASTER_ID) {
            state.createCustomPromptArea = value === "on" ? 1 : 0;
          }
          replaceCreateCustomPromptList();
          createCustomPromptEditor.focused =
            state.createCustomPromptArea === 1 && state.createCustomPromptEnabled;
          tui.requestRender();
        },
        () => {},
      );
      createCustomPromptListView.list = createCustomPromptList;
      setSettingsListIndex(
        createCustomPromptList,
        Math.min(Math.max(0, selectedIndex), Math.max(0, items.length - 1)),
      );
      createPanel.children[index] = createCustomPromptListView;
    }

    function replacePromptFooterList(
      selectedIndex = getSettingsListIndex(promptFooterList),
    ): void {
      const profile = selectedProfile();
      if (!profile) {
        return;
      }

      const index = container.children.indexOf(promptFooterListView);
      const items = buildPromptFooterItems(resolveProfilePromptFooterEnabled(profile));
      promptFooterList = new SettingsList(
        items,
        1,
        makeSettingsListTheme(
          theme,
          () => state.mode === "main" && state.focus === "promptFooter",
          { showHints: false },
        ),
        (id, value) => {
          applyProfilePromptFooterChange(profile, id, value);
          persistProfiles();
          replacePromptFooterList();
          replaceSystemPromptPreview();
          tui.requestRender();
        },
        () => {},
      );
      promptFooterListView.list = promptFooterList;
      setSettingsListIndex(
        promptFooterList,
        Math.min(Math.max(0, selectedIndex), Math.max(0, items.length - 1)),
      );
      container.children[index] = promptFooterListView;
    }

    function replaceCreatePromptFooterList(
      selectedIndex = getSettingsListIndex(createPromptFooterList),
    ): void {
      const index = createPanel.children.indexOf(createPromptFooterListView);
      const items = buildPromptFooterItems(state.createPromptFooterEnabled);
      createPromptFooterList = new SettingsList(
        items,
        1,
        makeSettingsListTheme(
          theme,
          () => state.mode === "create" && state.focus === "createPromptFooter",
          { showHints: false },
        ),
        (id, value) => {
          applyCreatePromptFooterChange(state, id, value);
          replaceCreatePromptFooterList();
          tui.requestRender();
        },
        () => {},
      );
      createPromptFooterListView.list = createPromptFooterList;
      setSettingsListIndex(
        createPromptFooterList,
        Math.min(Math.max(0, selectedIndex), Math.max(0, items.length - 1)),
      );
      createPanel.children[index] = createPromptFooterListView;
    }

    function replaceProfileList(): void {
      const index = container.children.indexOf(profileListView);
      profileList = new SelectList(
        buildProfileItems(state.profiles),
        6,
        makeSelectListTheme(theme, () => state.mode === "main" && state.focus === "profiles"),
      );
      profileList.setSelectedIndex(state.selectedProfileIndex);
      profileListView.list = profileList;
      profileList.onSelectionChange = (item) => {
        if (item.value === "__create__") {
          return;
        }
        state.selectedProfileIndex = Number(item.value);
        state.customPromptArea = 0;
        state.modalScroll = 0;
        replaceProfileList();
        refreshEditorPanels();
        updateChrome();
        tui.requestRender();
      };
      profileList.onSelect = (item) => {
        if (item.value === "__create__") {
          state.mode = "create";
          state.focus = "name";
          state.modalScroll = 0;
          state.createToolsEnabled = false;
          state.createTools = new Set<string>();
          state.createSkillsEnabled = true;
          state.createSkills = new Set<string>(options.allSkills);
          state.createContext = { ...DISABLED_CONTEXT_SETTINGS };
          state.createCustomPromptEnabled = false;
          state.createCustomPrompt = "";
          state.createCustomPromptArea = 0;
          state.createPromptFooterEnabled = true;
          createNameInput.setValue("");
          createCustomPromptEditor.setText("");
          replaceCreateContextList();
          replaceCreateToolsList();
          replaceCreateSkillsList();
          replaceCreateCustomPromptList();
          replaceCreatePromptFooterList();
          updateChrome();
          tui.requestRender();
          return;
        }

        state.selectedProfileIndex = Number(item.value);
        state.customPromptArea = 0;
        const profile = selectedProfile();
        if (!profile) {
          return;
        }
        persistProfiles();
        options.onApply({
          ...profile,
          tools: [...profile.tools],
          context: { ...resolveProfileContextSettings(profile) },
          customPromptEnabled: resolveProfileCustomPromptEnabled(profile),
          customPrompt: profile.customPrompt ?? "",
          promptFooterEnabled: resolveProfilePromptFooterEnabled(profile),
          skillsEnabled: resolveProfileSkillsEnabled(profile),
          skills: profile.skills === undefined ? undefined : [...profile.skills],
        });
        done(undefined);
      };
      profileList.onCancel = () => done(undefined);
      container.children[index] = profileListView;
    }

    const MAIN_FOCUS_ORDER: FocusPanel[] = [
      "profiles",
      "context",
      "tools",
      "skills",
      "customPrompt",
      "promptFooter",
      "systemPrompt",
    ];
    const CREATE_FOCUS_ORDER: FocusPanel[] = [
      "name",
      "createContext",
      "tools",
      "skills",
      "createCustomPrompt",
      "createPromptFooter",
      "create",
    ];

    function focusNextPanel(): void {
      const order = state.mode === "create" ? CREATE_FOCUS_ORDER : MAIN_FOCUS_ORDER;
      const index = order.indexOf(state.focus);
      if (index >= 0 && index < order.length - 1) {
        state.focus = order[index + 1]!;
      }
    }

    function focusPrevPanel(): void {
      const order = state.mode === "create" ? CREATE_FOCUS_ORDER : MAIN_FOCUS_ORDER;
      const index = order.indexOf(state.focus);
      if (index > 0) {
        state.focus = order[index - 1]!;
        return;
      }
      if (state.mode === "create" && index === 0) {
        state.mode = "main";
        state.focus = "profiles";
        updateChrome();
      }
    }

    function isPanelNavKey(data: string, kb: ReturnType<typeof getKeybindings>): boolean {
      return (
        matchesKey(data, "left") ||
        matchesKey(data, "right") ||
        kb.matches(data, "tui.editor.cursorLeft") ||
        kb.matches(data, "tui.editor.cursorRight")
      );
    }

    function isCustomPromptEditorActive(): boolean {
      if (state.mode === "main" && state.focus === "customPrompt") {
        const profile = selectedProfile();
        return (
          state.customPromptArea === 1 &&
          !!profile &&
          resolveProfileCustomPromptEnabled(profile)
        );
      }
      return (
        state.mode === "create" &&
        state.focus === "createCustomPrompt" &&
        state.createCustomPromptArea === 1 &&
        state.createCustomPromptEnabled
      );
    }

    function handlePanelNav(data: string, kb: ReturnType<typeof getKeybindings>): boolean {
      if (!isPanelNavKey(data, kb)) {
        return false;
      }
      if (isCustomPromptEditorActive()) {
        return false;
      }
      if (
        matchesKey(data, "right") ||
        kb.matches(data, "tui.editor.cursorRight")
      ) {
        focusNextPanel();
      } else {
        focusPrevPanel();
      }
      if (state.focus === "context") {
        const profile = selectedProfile();
        if (profile) {
          clampContextListSelection(
            contextList,
            resolveProfileContextSettings(profile),
          );
        }
      } else if (state.focus === "createContext") {
        clampContextListSelection(createContextList, state.createContext);
      } else if (state.focus === "tools") {
        if (state.mode === "create") {
          clampToolsListSelection(createToolsList, state.createToolsEnabled);
        } else {
          const profile = selectedProfile();
          if (profile) {
            clampToolsListSelection(toolsList, resolveProfileToolsEnabled(profile));
          }
        }
      } else if (state.focus === "skills") {
        if (state.mode === "create") {
          clampSkillsListSelection(createSkillsList, state.createSkillsEnabled);
        } else {
          const profile = selectedProfile();
          if (profile) {
            clampSkillsListSelection(skillsList, resolveProfileSkillsEnabled(profile));
          }
        }
      } else if (state.focus === "customPrompt") {
        const profile = selectedProfile();
        state.customPromptArea =
          profile && resolveProfileCustomPromptEnabled(profile) ? 1 : 0;
        syncCustomPromptEditor();
      } else if (state.focus === "createCustomPrompt") {
        state.createCustomPromptArea = state.createCustomPromptEnabled ? 1 : 0;
        createCustomPromptEditor.focused =
          state.createCustomPromptArea === 1 && state.createCustomPromptEnabled;
      }
      return true;
    }

    function deleteSelectedProfile(): void {
      const selected = profileList.getSelectedItem();
      if (!selected || selected.value === "__create__") {
        return;
      }

      const profile = selectedProfile();
      if (!profile) {
        return;
      }

      if (profile.name === DEFAULT_PROFILE_NAME) {
        ctx.ui.notify(`Cannot delete the built-in "${DEFAULT_PROFILE_NAME}" profile`, "warning");
        return;
      }

      state.profiles.splice(state.selectedProfileIndex, 1);
      state.selectedProfileIndex = Math.min(
        state.selectedProfileIndex,
        Math.max(0, state.profiles.length - 1),
      );
      persistProfiles();
      replaceProfileList();
      refreshEditorPanels();
      updateChrome();
      ctx.ui.notify(`Deleted profile "${profile.name}"`, "info");
      tui.requestRender();
    }

    function updateChrome(): void {
      if (state.mode === "rename") {
        renameFooter.setText(theme.fg("dim", RENAME_FOOTER_HINT));
        return;
      }

      const footerHint =
        state.mode === "create" ? CREATE_FOOTER_HINT : MAIN_FOOTER_HINT;
      const scrollHint = modalScrollHint();
      if (state.mode === "create") {
        createFooter.setText(theme.fg("dim", footerHint + scrollHint));
        return;
      }

      footer.setText(theme.fg("dim", footerHint + scrollHint));
    }

    function startRenameProfile(): void {
      const selected = profileList.getSelectedItem();
      if (!selected || selected.value === "__create__") {
        return;
      }

      const profile = selectedProfile();
      if (!profile) {
        return;
      }

      if (profile.name === DEFAULT_PROFILE_NAME) {
        ctx.ui.notify(`Cannot rename the built-in "${DEFAULT_PROFILE_NAME}" profile`, "warning");
        return;
      }

      state.mode = "rename";
      state.focus = "renameName";
      state.modalScroll = 0;
      renameNameInput.setValue(profile.name);
      updateChrome();
      tui.requestRender();
    }

    function tryRenameProfile(): void {
      const profile = selectedProfile();
      if (!profile) {
        return;
      }

      const name = renameNameInput.getValue().trim();
      if (!name) {
        ctx.ui.notify("Profile name is required", "warning");
        return;
      }

      const oldName = profile.name;
      if (name === oldName) {
        state.mode = "main";
        state.focus = "profiles";
        updateChrome();
        tui.requestRender();
        return;
      }

      if (state.profiles.some((item) => item.name === name)) {
        ctx.ui.notify(`Profile "${name}" already exists`, "warning");
        return;
      }

      profile.name = name;
      const wasActive = activeProfileNameRef.current === oldName;
      if (wasActive) {
        activeProfileNameRef.current = name;
      }

      persistProfiles();

      if (wasActive) {
        options.onActiveProfileRenamed?.(name);
      }
      state.mode = "main";
      state.focus = "profiles";
      replaceProfileList();
      refreshEditorPanels();
      updateChrome();
      ctx.ui.notify(`Renamed profile "${oldName}" to "${name}"`, "info");
      tui.requestRender();
    }

    function tryCreateProfile(): void {
      const name = createNameInput.getValue().trim();
      if (!name) {
        ctx.ui.notify("Profile name is required", "warning");
        return;
      }
      if (state.profiles.some((profile) => profile.name === name)) {
        ctx.ui.notify(`Profile "${name}" already exists`, "warning");
        return;
      }

      const profile: Profile = {
        name,
        toolsEnabled: state.createToolsEnabled,
        tools: [...state.createTools],
        context: { ...state.createContext },
        customPromptEnabled: state.createCustomPromptEnabled,
        customPrompt: state.createCustomPrompt,
        promptFooterEnabled: state.createPromptFooterEnabled,
        skillsEnabled: state.createSkillsEnabled,
        skills: !state.createSkillsEnabled
          ? []
          : state.createSkills.size === options.allSkills.length
            ? undefined
            : [...state.createSkills],
      };
      state.profiles.push(profile);
      state.selectedProfileIndex = state.profiles.length - 1;
      state.mode = "main";
      state.focus = "profiles";
      persistProfiles();
      replaceProfileList();
      refreshEditorPanels();
      updateChrome();
      tui.requestRender();
    }

    createNameInput.onSubmit = () => {
      if (state.mode !== "create" || state.focus !== "name") {
        return;
      }
      state.focus = "createContext";
      tui.requestRender();
    };

    renameNameInput.onSubmit = () => {
      if (state.mode !== "rename" || state.focus !== "renameName") {
        return;
      }
      tryRenameProfile();
    };

    customPromptEditor.onChange = (text) => {
      const profile = selectedProfile();
      if (!profile) {
        return;
      }
      profile.customPrompt = text;
      persistProfiles();
      replaceSystemPromptPreview();
      tui.requestRender();
    };

    createCustomPromptEditor.onChange = (text) => {
      state.createCustomPrompt = text;
      tui.requestRender();
    };

    replaceProfileList();
    refreshEditorPanels();
    replaceCreateContextList();
    replaceCreateToolsList();
    replaceCreateSkillsList();
    replaceCreateCustomPromptList();
    replaceCreatePromptFooterList();
    updateChrome();

    return {
      render(width: number): string[] {
        if (state.mode === "create") {
          return renderScrollablePanel(createPanel, width);
        }
        if (state.mode === "rename") {
          return renderScrollablePanel(renamePanel, width);
        }
        return renderScrollablePanel(container, width);
      },
      invalidate(): void {
        container.invalidate();
        createPanel.invalidate();
        renamePanel.invalidate();
        customPromptEditorView.invalidate();
        createCustomPromptEditorView.invalidate();
        systemPromptPreview.invalidate();
      },
      dispose(): void {
        disableModalMouse();
      },
      handleInput(data: string): void {
        const kb = getKeybindings();

        if (state.mode === "create") {
          if (matchesKey(data, "escape") || kb.matches(data, "tui.select.cancel")) {
            state.mode = "main";
            state.focus = "profiles";
            state.modalScroll = 0;
            updateChrome();
            tui.requestRender();
            return;
          }

          if (handleModalScrollInput(data)) {
            tui.requestRender();
            return;
          }

          if (handlePanelNav(data, kb)) {
            tui.requestRender();
            return;
          }

          if (state.focus === "name") {
            createNameInput.handleInput(data);
          } else if (state.focus === "createContext") {
            handleContextListInput(createContextList, state.createContext, data);
          } else if (state.focus === "tools") {
            handleToolsListInput(createToolsList, state.createToolsEnabled, data);
          } else if (state.focus === "skills") {
            handleSkillsListInput(createSkillsList, state.createSkillsEnabled, data);
          } else if (state.focus === "createCustomPrompt") {
            handleCustomPromptSectionInput({
              kb,
              data,
              enabled: state.createCustomPromptEnabled,
              area: state.createCustomPromptArea,
              setArea: (area) => {
                state.createCustomPromptArea = area;
              },
              list: createCustomPromptList,
              editor: createCustomPromptEditor,
              syncEditor: () => {
                createCustomPromptEditor.focused =
                  state.mode === "create" &&
                  state.focus === "createCustomPrompt" &&
                  state.createCustomPromptArea === 1 &&
                  state.createCustomPromptEnabled;
              },
            });
          } else if (state.focus === "createPromptFooter") {
            createPromptFooterList.handleInput(data);
          } else {
            createActionList.handleInput(data);
          }

          tui.requestRender();
          return;
        }

        if (state.mode === "rename") {
          if (matchesKey(data, "escape") || kb.matches(data, "tui.select.cancel")) {
            state.mode = "main";
            state.focus = "profiles";
            state.modalScroll = 0;
            updateChrome();
            tui.requestRender();
            return;
          }

          if (handleModalScrollInput(data)) {
            tui.requestRender();
            return;
          }

          renameNameInput.handleInput(data);
          tui.requestRender();
          return;
        }

        if (matchesKey(data, "escape") || kb.matches(data, "tui.select.cancel")) {
          done(undefined);
          return;
        }

        if (handlePanelNav(data, kb)) {
          tui.requestRender();
          return;
        }

        if (handleModalScrollInput(data)) {
          tui.requestRender();
          return;
        }

        if (
          state.focus === "profiles" &&
          (matchesKey(data, "delete") || kb.matches(data, "tui.editor.deleteCharForward"))
        ) {
          deleteSelectedProfile();
          return;
        }

        if (state.focus === "profiles" && matchesKey(data, "r")) {
          startRenameProfile();
          return;
        }

        if (state.focus === "profiles") {
          profileList.handleInput(data);
        } else if (state.focus === "context") {
          const profile = selectedProfile();
          if (profile) {
            handleContextListInput(
              contextList,
              resolveProfileContextSettings(profile),
              data,
            );
            replaceSystemPromptPreview();
          }
        } else if (state.focus === "tools") {
          const profile = selectedProfile();
          if (profile) {
            handleToolsListInput(toolsList, resolveProfileToolsEnabled(profile), data);
            replaceSystemPromptPreview();
          }
        } else if (state.focus === "skills") {
          const profile = selectedProfile();
          if (profile) {
            handleSkillsListInput(skillsList, resolveProfileSkillsEnabled(profile), data);
            replaceSystemPromptPreview();
          }
        } else if (state.focus === "customPrompt") {
          const profile = selectedProfile();
          if (profile) {
            handleCustomPromptSectionInput({
              kb,
              data,
              enabled: resolveProfileCustomPromptEnabled(profile),
              area: state.customPromptArea,
              setArea: (area) => {
                state.customPromptArea = area;
              },
              list: customPromptList,
              editor: customPromptEditor,
              syncEditor: syncCustomPromptEditor,
            });
          }
        } else if (state.focus === "promptFooter") {
          promptFooterList.handleInput(data);
          replaceSystemPromptPreview();
        }

        tui.requestRender();
      },
    };
  }, {
    overlay: true,
    overlayOptions: {
      anchor: "center",
      width: "80%",
      minWidth: 56,
      maxHeight: "92%",
      margin: 0,
    },
  });
}
