import { formatSkillsForPrompt, getAgentDir, type Skill } from "@earendil-works/pi-coding-agent";
import { basename, dirname, resolve } from "node:path";

export interface ProfileContextSettings {
  /** When false, the entire `<project_context>` block is omitted. */
  context?: boolean;
  /** When false, agent-directory AGENTS.md is omitted. */
  globalAgents?: boolean;
  /** When false, project-directory AGENTS.md is omitted. */
  projectAgents?: boolean;
  /** When false, project-directory CLAUDE.md is omitted. */
  projectClaude?: boolean;
}

type LegacyProfileContextSettings = ProfileContextSettings & {
  /** @deprecated Renamed to `context`. */
  projectContext?: boolean;
};

function isMasterContextEnabled(settings?: ProfileContextSettings): boolean {
  const legacy = settings as LegacyProfileContextSettings | undefined;
  if (legacy?.context === false || legacy?.projectContext === false) {
    return false;
  }
  return true;
}

export const DEFAULT_CONTEXT_SETTINGS: Required<ProfileContextSettings> = {
  context: true,
  globalAgents: true,
  projectAgents: true,
  projectClaude: true,
};

export const DISABLED_CONTEXT_SETTINGS: Required<ProfileContextSettings> = {
  context: false,
  globalAgents: false,
  projectAgents: false,
  projectClaude: false,
};

const PROJECT_CONTEXT_PATTERN = /\n\n<project_context>[\s\S]*?<\/project_context>\n/;
const PROJECT_INSTRUCTIONS_PATTERN =
  /<project_instructions path="([^"]*)">[\s\S]*?<\/project_instructions>\n\n?/g;

type ContextFileKind = "agents" | "claude";

function getContextFileKind(filePath: string): ContextFileKind | null {
  const base = basename(filePath).toLowerCase();
  if (base === "agents.md") {
    return "agents";
  }
  if (base === "claude.md") {
    return "claude";
  }
  return null;
}

function isGlobalContextPath(filePath: string, agentDir: string): boolean {
  const resolved = resolve(filePath);
  const resolvedAgentDir = resolve(agentDir);
  return dirname(resolved) === resolvedAgentDir && getContextFileKind(resolved) !== null;
}

function isProjectContextPath(filePath: string, agentDir: string): boolean {
  return getContextFileKind(filePath) !== null && !isGlobalContextPath(filePath, agentDir);
}

function allContextSourcesEnabled(settings: Required<ProfileContextSettings>): boolean {
  return settings.globalAgents && settings.projectAgents && settings.projectClaude;
}

function resolveContextField(
  explicit: boolean | undefined,
  legacyCombined: boolean | undefined,
): boolean {
  if (explicit !== undefined) {
    return explicit !== false;
  }
  return legacyCombined !== false;
}

export function resolveProfileContextSettings(
  profile: { context?: ProfileContextSettings; contextFiles?: boolean },
): Required<ProfileContextSettings> {
  return normalizeContextSettings(profile.context, profile.contextFiles);
}

export function applyContextSettingChange(
  context: Required<ProfileContextSettings>,
  id: keyof ProfileContextSettings,
  value: string,
): void {
  const enabled = value === "on";
  if (id === "context") {
    context.context = enabled;
    if (!enabled) {
      context.globalAgents = false;
      context.projectAgents = false;
      context.projectClaude = false;
    }
    return;
  }
  if (!context.context) {
    return;
  }
  if (id === "globalAgents") {
    context.globalAgents = enabled;
    return;
  }
  if (id === "projectAgents") {
    context.projectAgents = enabled;
    return;
  }
  if (id === "projectClaude") {
    context.projectClaude = enabled;
  }
}

export function normalizeContextSettings(
  context?: ProfileContextSettings,
  legacyContextFiles?: boolean,
): Required<ProfileContextSettings> {
  if (legacyContextFiles === false) {
    return {
      context: false,
      globalAgents: false,
      projectAgents: false,
      projectClaude: false,
    };
  }

  if (!isMasterContextEnabled(context)) {
    return {
      context: false,
      globalAgents: false,
      projectAgents: false,
      projectClaude: false,
    };
  }

  return {
    context: true,
    globalAgents: context?.globalAgents !== false,
    projectAgents: context?.projectAgents !== false,
    projectClaude: resolveContextField(context?.projectClaude, context?.projectAgents),
  };
}

export function formatContextSummary(settings: Required<ProfileContextSettings>): string {
  if (!settings.context) {
    return "context off";
  }

  const disabled: string[] = [];
  if (!settings.globalAgents) {
    disabled.push("global AGENTS");
  }
  if (!settings.projectAgents) {
    disabled.push("project AGENTS");
  }
  if (!settings.projectClaude) {
    disabled.push("project CLAUDE");
  }

  return disabled.length === 0 ? "context on" : disabled.join(", ");
}

export function applyContextFilters(
  systemPrompt: string,
  settings: Required<ProfileContextSettings>,
): string {
  if (!settings.context) {
    return systemPrompt.replace(PROJECT_CONTEXT_PATTERN, "\n");
  }

  if (allContextSourcesEnabled(settings)) {
    return systemPrompt;
  }

  const agentDir = getAgentDir();
  const match = systemPrompt.match(PROJECT_CONTEXT_PATTERN);
  if (!match) {
    return systemPrompt;
  }

  let instructions = match[0];
  instructions = instructions.replace(PROJECT_INSTRUCTIONS_PATTERN, (block, filePath: string) => {
    const kind = getContextFileKind(filePath);
    if (!kind) {
      return block;
    }

    if (isGlobalContextPath(filePath, agentDir)) {
      if (kind === "agents" && !settings.globalAgents) {
        return "";
      }
      return block;
    }

    if (isProjectContextPath(filePath, agentDir)) {
      if (kind === "agents" && !settings.projectAgents) {
        return "";
      }
      if (kind === "claude" && !settings.projectClaude) {
        return "";
      }
    }

    return block;
  });

  const hasInstructions = /<project_instructions path="/.test(instructions);
  if (!hasInstructions) {
    return systemPrompt.replace(PROJECT_CONTEXT_PATTERN, "\n");
  }

  return systemPrompt.replace(PROJECT_CONTEXT_PATTERN, instructions);
}

export function getAgentDirPath(): string {
  return getAgentDir();
}

const DEFAULT_TOOL_INTRO =
  "You are an expert coding assistant operating inside pi, a coding agent harness. You help users by reading files, executing commands, editing code, and writing new files.";
const NO_TOOLS_INTRO =
  "You are an expert assistant operating inside pi, a coding agent harness.";
const AVAILABLE_TOOLS_SECTION =
  /Available tools:\n[\s\S]*?\n\nIn addition to the tools above, you may have access to other custom tools depending on the project\.\n\n/;
const PI_DOCUMENTATION_SECTION =
  /\n\nPi documentation \(read only when the user asks about pi itself, its SDK, extensions, themes, skills, or TUI\):[\s\S]*?(?=\n\n<project_context>|\nCurrent date:|$)/;
const FILE_PATHS_GUIDELINE = /^- Show file paths clearly when working with files\n/m;

const SKILLS_SECTION_PATTERN =
  /\n\nThe following skills provide specialized instructions[\s\S]*?<\/available_skills>/;

export function applySkillsFilter(
  systemPrompt: string,
  options: { selectedSkills: readonly Skill[]; include: boolean },
): string {
  let prompt = systemPrompt.replace(SKILLS_SECTION_PATTERN, "");
  if (options.include && options.selectedSkills.length > 0) {
    prompt += formatSkillsForPrompt([...options.selectedSkills]);
  }
  return prompt;
}

const PROMPT_FOOTER_PATTERN =
  /\nCurrent date: [^\n]*\nCurrent working directory: [^\n]*$/;

/** Omit or keep the date/cwd lines appended by buildSystemPrompt. */
export function applyPromptFooterSetting(
  systemPrompt: string,
  includeFooter: boolean,
): string {
  if (includeFooter) {
    return systemPrompt;
  }
  return systemPrompt.replace(PROMPT_FOOTER_PATTERN, "").replace(/\n{3,}$/, "\n\n");
}

/** Remove default-prompt sections that reference unavailable tools. */
export function stripToolSpecificPromptSections(
  systemPrompt: string,
  options: { selectedTools: readonly string[] },
): string {
  const hasTools = options.selectedTools.length > 0;
  const hasRead = options.selectedTools.includes("read");
  let prompt = systemPrompt;

  if (!hasTools) {
    prompt = prompt.replace(DEFAULT_TOOL_INTRO, NO_TOOLS_INTRO);
    prompt = prompt.replace(AVAILABLE_TOOLS_SECTION, "");
    prompt = prompt.replace(FILE_PATHS_GUIDELINE, "");
  }

  if (!hasRead) {
    prompt = prompt.replace(PI_DOCUMENTATION_SECTION, "");
  }

  return prompt.replace(/\n{3,}/g, "\n\n");
}
