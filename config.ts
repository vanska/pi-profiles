import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_CONTEXT_SETTINGS,
  normalizeContextSettings,
  resolveProfileContextSettings,
  type ProfileContextSettings,
} from "./system-prompt-utils.js";

export type { ProfileContextSettings } from "./system-prompt-utils.js";
export {
  DEFAULT_CONTEXT_SETTINGS,
  DISABLED_CONTEXT_SETTINGS,
  formatContextSummary,
  normalizeContextSettings,
  resolveProfileContextSettings,
} from "./system-prompt-utils.js";

export const DEFAULT_PROFILE_NAME = "Default";
export const DEFAULT_PROFILE_TOOLS = ["read", "write", "edit", "bash"] as const;

const CONFIG_PATH = join(dirname(fileURLToPath(import.meta.url)), "profiles.json");
const SETTINGS_PATH = join(getAgentDir(), "settings.json");

export interface Profile {
  name: string;
  description?: string;
  /** Master tools toggle; when false, `tools` is empty. */
  toolsEnabled?: boolean;
  tools: string[];
  /** Per-source context file inclusion in the system prompt. */
  context?: Required<ProfileContextSettings>;
  /** @deprecated Use `context.context` instead. */
  contextFiles?: boolean;
  /** Master toggle for replacing the default system prompt. */
  customPromptEnabled?: boolean;
  /** Replaces the default system prompt when enabled (buildSystemPrompt `customPrompt`). */
  customPrompt?: string;
  /** When false, omit `Current date` / `Current working directory` footer lines. Default: true. */
  promptFooterEnabled?: boolean;
  /** Master skills toggle; when false, no skills in the prompt. */
  skillsEnabled?: boolean;
  /** Enabled skill names; undefined means all available skills. */
  skills?: string[];
}

export function resolveProfileSkillsEnabled(
  profile: Pick<Profile, "skillsEnabled">,
): boolean {
  return profile.skillsEnabled !== false;
}

export function resolveProfileSelectedSkillNames(
  profile: Profile,
  availableSkillNames: readonly string[],
): string[] {
  if (!resolveProfileSkillsEnabled(profile)) {
    return [];
  }
  if (profile.skills === undefined) {
    return [...availableSkillNames];
  }
  const available = new Set(availableSkillNames);
  return profile.skills.filter((name) => available.has(name));
}

export function resolveProfileSelectedSkills<T extends { name: string; disableModelInvocation?: boolean }>(
  profile: Profile,
  availableSkills: readonly T[],
): T[] {
  const visible = availableSkills.filter((skill) => !skill.disableModelInvocation);
  const names = resolveProfileSelectedSkillNames(
    profile,
    visible.map((skill) => skill.name),
  );
  const allowed = new Set(names);
  return visible.filter((skill) => allowed.has(skill.name));
}

export function resolveProfilePromptFooterEnabled(
  profile: Pick<Profile, "promptFooterEnabled">,
): boolean {
  return profile.promptFooterEnabled !== false;
}

export function resolveProfileCustomPromptEnabled(
  profile: Pick<Profile, "customPromptEnabled" | "customPrompt">,
): boolean {
  if (profile.customPromptEnabled !== undefined) {
    return profile.customPromptEnabled;
  }
  return !!(profile.customPrompt?.trim());
}

export function resolveProfileCustomPrompt(profile: Profile): string | undefined {
  if (!resolveProfileCustomPromptEnabled(profile)) {
    return undefined;
  }
  const text = profile.customPrompt?.trim();
  return text || undefined;
}

export function resolveProfileToolsEnabled(
  profile: Pick<Profile, "toolsEnabled" | "tools">,
): boolean {
  if (profile.toolsEnabled !== undefined) {
    return profile.toolsEnabled;
  }
  return (profile.tools?.length ?? 0) > 0;
}

export function resolveProfileSelectedTools(
  profile: Profile,
  registeredToolNames: readonly string[],
): string[] {
  if (!resolveProfileToolsEnabled(profile)) {
    return [];
  }
  const registered = new Set(registeredToolNames);
  return profile.tools.filter((tool) => registered.has(tool));
}

/** Stable key for comparing profile settings that affect the system prompt. */
export function snapshotProfilePromptConfig(profile: Profile): string {
  return JSON.stringify({
    toolsEnabled: resolveProfileToolsEnabled(profile),
    tools: [...profile.tools].sort(),
    context: resolveProfileContextSettings(profile),
    customPromptEnabled: resolveProfileCustomPromptEnabled(profile),
    customPrompt: profile.customPrompt ?? "",
    promptFooterEnabled: resolveProfilePromptFooterEnabled(profile),
    skillsEnabled: resolveProfileSkillsEnabled(profile),
    skills: profile.skills === undefined ? undefined : [...profile.skills].sort(),
  });
}

interface ProfilesConfig {
  profiles: Profile[];
}

interface PiProfilesSettings {
  activeProfile?: string;
}

export function getConfigPath(): string {
  return CONFIG_PATH;
}

export function loadProfilesConfig(): Profile[] {
  try {
    const raw = readFileSync(CONFIG_PATH, "utf8");
    const config = JSON.parse(raw) as ProfilesConfig;
    return normalizeProfiles(config.profiles ?? []);
  } catch {
    return [createDefaultProfile()];
  }
}

export function saveProfilesConfig(profiles: Profile[]): void {
  writeFileSync(
    CONFIG_PATH,
    `${JSON.stringify({ profiles: normalizeProfiles(profiles) }, null, 2)}\n`,
  );
}

function readSettings(): Record<string, unknown> {
  try {
    return JSON.parse(readFileSync(SETTINGS_PATH, "utf8")) as Record<string, unknown>;
  } catch {
    return {};
  }
}

export function getActiveProfileName(): string | undefined {
  const settings = readSettings();
  const piProfiles = settings.piProfiles as PiProfilesSettings | undefined;
  return piProfiles?.activeProfile;
}

export function setActiveProfileName(name: string): void {
  const settings = readSettings();
  const piProfiles = (settings.piProfiles as PiProfilesSettings | undefined) ?? {};
  settings.piProfiles = { ...piProfiles, activeProfile: name };
  mkdirSync(getAgentDir(), { recursive: true });
  writeFileSync(SETTINGS_PATH, `${JSON.stringify(settings, null, 2)}\n`);
}

export function createDefaultProfile(): Profile {
  return {
    name: DEFAULT_PROFILE_NAME,
    description: "Default coding tools",
    toolsEnabled: true,
    tools: [...DEFAULT_PROFILE_TOOLS],
    context: { ...DEFAULT_CONTEXT_SETTINGS },
  };
}

function normalizeProfiles(profiles: Profile[]): Profile[] {
  const seen = new Set<string>();
  const normalized: Profile[] = [];

  for (const profile of profiles) {
    const name = profile.name?.trim();
    if (!name || seen.has(name)) {
      continue;
    }
    seen.add(name);
    const tools = [...new Set(profile.tools ?? [])];
    const toolsEnabled = resolveProfileToolsEnabled(profile);
    normalized.push({
      name,
      description: profile.description?.trim() || undefined,
      toolsEnabled,
      tools: toolsEnabled ? tools : [],
      context: normalizeContextSettings(profile.context, profile.contextFiles),
      customPromptEnabled: resolveProfileCustomPromptEnabled(profile),
      customPrompt: profile.customPrompt ?? "",
      promptFooterEnabled: resolveProfilePromptFooterEnabled(profile),
      skillsEnabled: resolveProfileSkillsEnabled(profile),
      skills: profile.skills === undefined ? undefined : [...profile.skills],
    });
  }

  if (!normalized.some((profile) => profile.name === DEFAULT_PROFILE_NAME)) {
    normalized.unshift(createDefaultProfile());
  }

  return normalized;
}
