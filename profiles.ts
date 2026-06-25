/**
 * Profiles Extension
 *
 *   /profile          - Open profile manager
 *   /profile <name>   - Quick-apply a named profile
 *
 * Profiles are stored in profiles.json beside this extension.
 * Each profile can allowlist tools and optionally disable parts of the
 * project context block (global/project AGENTS.md and CLAUDE.md, etc.).
 */

import type {
  BuildSystemPromptOptions,
  ExtensionAPI,
  ExtensionCommandContext,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import {
  DEFAULT_PROFILE_NAME,
  getActiveProfileName,
  loadProfilesConfig,
  normalizeContextSettings,
  resolveProfileContextSettings,
  resolveProfileCustomPrompt,
  resolveProfileCustomPromptEnabled,
  resolveProfilePromptFooterEnabled,
  resolveProfileSelectedSkills,
  resolveProfileSkillsEnabled,
  resolveProfileSelectedTools,
  resolveProfileToolsEnabled,
  setActiveProfileName,
  type Profile,
  type ProfileContextSettings,
} from "./config.js";
import { showProfileModal } from "./modal.js";
import { buildProfileSystemPromptPreview } from "./profile-prompt-preview.js";
import { applyContextFilters, applyPromptFooterSetting, applySkillsFilter, stripToolSpecificPromptSections } from "./system-prompt-utils.js";

const STATUS_KEY = "profile";
const ENTRY_TYPE = "profile";

interface ProfileState {
  name: string;
  toolsEnabled?: boolean;
  tools: string[];
  context: Required<ProfileContextSettings>;
  customPromptEnabled?: boolean;
  customPrompt?: string;
  promptFooterEnabled?: boolean;
  skillsEnabled?: boolean;
  skills?: string[];
  /** @deprecated */
  contextFiles?: boolean;
}

function resolveSavedContext(saved: ProfileState): Required<ProfileContextSettings> {
  if (saved.context) {
    return normalizeContextSettings(saved.context);
  }
  if (saved.contextFiles === false) {
    return {
      context: false,
      globalAgents: false,
      projectAgents: false,
      projectClaude: false,
    };
  }
  return {
    context: true,
    globalAgents: true,
    projectAgents: true,
    projectClaude: true,
  };
}

function profilesByName(profiles: Profile[]): Map<string, Profile> {
  return new Map(profiles.map((profile) => [profile.name, profile]));
}

function resolveSystemPromptOptions(
  ctx: ExtensionContext,
  eventOptions?: BuildSystemPromptOptions,
): BuildSystemPromptOptions {
  if (eventOptions) {
    return eventOptions;
  }

  const getOptions = (ctx as ExtensionCommandContext).getSystemPromptOptions;
  if (typeof getOptions === "function") {
    return getOptions.call(ctx);
  }

  return { cwd: ctx.cwd };
}

export default function (pi: ExtensionAPI) {
  let profiles = loadProfilesConfig();
  let profileMap = profilesByName(profiles);
  let activeProfile: string | undefined;
  let activeContextSettings: Required<ProfileContextSettings> = {
    context: true,
    globalAgents: true,
    projectAgents: true,
    projectClaude: true,
  };

  function reloadProfiles(): void {
    profiles = loadProfilesConfig();
    profileMap = profilesByName(profiles);
  }

  function getProfileCompletionItems(prefix = ""): Array<{ value: string; label: string }> {
    reloadProfiles();
    return profiles
      .filter((profile) => profile.name.startsWith(prefix))
      .map((profile) => ({
        value: profile.name,
        label: profile.description
          ? `${profile.name} — ${profile.description}`
          : profile.name,
      }));
  }

  function updateStatusBar(ctx: ExtensionContext): void {
    if (activeProfile) {
      ctx.ui.setStatus(
        STATUS_KEY,
        ctx.ui.theme.fg("accent", `profile: ${activeProfile}`),
      );
      return;
    }
    ctx.ui.setStatus(STATUS_KEY, undefined);
  }

  function saveState(ctx: ExtensionContext, state: ProfileState): void {
    pi.appendEntry<ProfileState>(ENTRY_TYPE, state);
  }

  function syncActiveProfileSession(
    ctx: ExtensionContext,
    profile: Profile,
    options: { notify?: boolean } = {},
  ): void {
    if (!activeProfile || profile.name !== activeProfile) {
      return;
    }

    const registeredToolNames = new Set(pi.getAllTools().map((tool) => tool.name));
    const tools = resolveProfileSelectedTools(profile, [...registeredToolNames]);
    const skipped = profile.tools.filter((name) => !registeredToolNames.has(name));

    pi.setActiveTools(tools);
    activeContextSettings = resolveProfileContextSettings(profile);
    saveState(ctx, {
      name: profile.name,
      toolsEnabled: resolveProfileToolsEnabled(profile),
      tools,
      context: activeContextSettings,
      customPromptEnabled: resolveProfileCustomPromptEnabled(profile),
      customPrompt: profile.customPrompt ?? "",
      promptFooterEnabled: resolveProfilePromptFooterEnabled(profile),
      skillsEnabled: resolveProfileSkillsEnabled(profile),
      skills: profile.skills === undefined ? undefined : [...profile.skills],
    });
    setActiveProfileName(profile.name);
    updateStatusBar(ctx);

    if (options.notify && skipped.length > 0) {
      ctx.ui.notify(
        `Active profile updated. Skipped unknown tools: ${skipped.join(", ")}`,
        "warning",
      );
    }
  }

  function getSavedProfileState(ctx: ExtensionContext): ProfileState | undefined {
    const branch = ctx.sessionManager.getBranch();
    let saved: ProfileState | undefined;

    for (const entry of branch) {
      if (entry.type === "custom" && entry.customType === ENTRY_TYPE) {
        saved = entry.data as ProfileState | undefined;
      }
    }

    return saved;
  }

  function applyProfile(
    piApi: ExtensionAPI,
    profile: Profile,
    ctx: ExtensionContext,
    options: {
      persist?: boolean;
      notify?: boolean;
      context?: Required<ProfileContextSettings>;
    } = {},
  ): void {
    const { persist = true, notify = true, context } = options;
    const registeredToolNames = new Set(piApi.getAllTools().map((tool) => tool.name));
    const tools = resolveProfileSelectedTools(profile, [...registeredToolNames]);
    const skipped = profile.tools.filter((name) => !registeredToolNames.has(name));

    piApi.setActiveTools(tools);
    activeProfile = profile.name;
    activeContextSettings = context ?? resolveProfileContextSettings(profile);

    if (persist) {
      saveState(ctx, {
        name: profile.name,
        toolsEnabled: resolveProfileToolsEnabled(profile),
        tools,
        context: activeContextSettings,
        customPromptEnabled: resolveProfileCustomPromptEnabled(profile),
        customPrompt: profile.customPrompt ?? "",
        promptFooterEnabled: resolveProfilePromptFooterEnabled(profile),
        skillsEnabled: resolveProfileSkillsEnabled(profile),
        skills: profile.skills === undefined ? undefined : [...profile.skills],
      });
      setActiveProfileName(profile.name);
    }

    updateStatusBar(ctx);

    if (notify) {
      if (skipped.length > 0) {
        ctx.ui.notify(
          `Profile "${profile.name}" applied. Skipped unknown tools: ${skipped.join(", ")}`,
          "warning",
        );
      } else {
        ctx.ui.notify(`Profile "${profile.name}" applied (${tools.length} tools)`, "info");
      }
    }
  }

  function restoreState(ctx: ExtensionContext): void {
    reloadProfiles();
    activeProfile = undefined;
    activeContextSettings = {
      context: true,
      globalAgents: true,
      projectAgents: true,
      projectClaude: true,
    };

    const saved = getSavedProfileState(ctx);
    if (saved?.name) {
      const profile = profileMap.get(saved.name);
      if (profile) {
        const restoredProfile: Profile = {
          ...profile,
          toolsEnabled: saved.toolsEnabled ?? profile.toolsEnabled,
          tools: saved.tools !== undefined ? [...saved.tools] : profile.tools,
          customPromptEnabled: saved.customPromptEnabled ?? profile.customPromptEnabled,
          customPrompt: saved.customPrompt ?? profile.customPrompt,
          promptFooterEnabled: saved.promptFooterEnabled ?? profile.promptFooterEnabled,
          skillsEnabled: saved.skillsEnabled ?? profile.skillsEnabled,
          skills: saved.skills !== undefined ? [...saved.skills] : profile.skills,
        };
        applyProfile(pi, restoredProfile, ctx, {
          persist: false,
          notify: false,
          context: resolveSavedContext(saved),
        });
        return;
      }

      ctx.ui.notify(
        `Saved profile "${saved.name}" is not in profiles.json; run /profile to pick a profile`,
        "warning",
      );
    }

    const profileName = getActiveProfileName() ?? DEFAULT_PROFILE_NAME;
    const profile = profileMap.get(profileName);
    if (profile) {
      applyProfile(pi, profile, ctx, { persist: true, notify: false });
      return;
    }

    updateStatusBar(ctx);
  }

  pi.on("session_start", async (_event, ctx) => {
    restoreState(ctx);
  });

  pi.on("session_tree", async (_event, ctx) => {
    restoreState(ctx);
  });

  pi.on("before_agent_start", async (event) => {
    const profile = activeProfile ? profileMap.get(activeProfile) : undefined;
    const customPrompt = profile ? resolveProfileCustomPrompt(profile) : undefined;
    const includePromptFooter = profile
      ? resolveProfilePromptFooterEnabled(profile)
      : true;

    if (profile && customPrompt) {
      const systemPrompt = buildProfileSystemPromptPreview(
        event.systemPromptOptions,
        profile,
        pi.getAllTools(),
      );
      if (systemPrompt !== event.systemPrompt) {
        return { systemPrompt };
      }
      return;
    }

    const activeTools = pi.getActiveTools();
    let systemPrompt = applyContextFilters(event.systemPrompt, activeContextSettings);
    systemPrompt = stripToolSpecificPromptSections(systemPrompt, {
      selectedTools: activeTools,
    });
    if (profile) {
      systemPrompt = applySkillsFilter(systemPrompt, {
        selectedSkills: resolveProfileSelectedSkills(
          profile,
          event.systemPromptOptions.skills ?? [],
        ),
        include:
          resolveProfileSkillsEnabled(profile) && activeTools.includes("read"),
      });
    }
    systemPrompt = applyPromptFooterSetting(systemPrompt, includePromptFooter);

    if (systemPrompt === event.systemPrompt) {
      return;
    }

    return { systemPrompt };
  });

  pi.registerCommand("profile", {
    description: "Manage and switch tool profiles",
    getArgumentCompletions: (prefix) => {
      const items = getProfileCompletionItems(prefix);
      return items.length > 0 ? items : null;
    },
    handler: async (args, ctx) => {
      reloadProfiles();
      const profileName = args?.trim();

      if (profileName) {
        const profile = profileMap.get(profileName);
        if (!profile) {
          const available = profiles.map((item) => item.name).join(", ");
          ctx.ui.notify(`Unknown profile "${profileName}". Available: ${available}`, "error");
          return;
        }
        applyProfile(pi, profile, ctx);
        return;
      }

      await showProfileModal(ctx, {
        profiles,
        activeProfileName: activeProfile,
        allTools: pi.getAllTools().map((tool) => tool.name),
        allSkills: resolveSystemPromptOptions(ctx)
          .skills?.filter((skill) => !skill.disableModelInvocation)
          .map((skill) => skill.name) ?? [],
        buildSystemPromptPreview: (profile) =>
          buildProfileSystemPromptPreview(
            resolveSystemPromptOptions(ctx),
            profile,
            pi.getAllTools(),
          ),
        onProfilesChange: (updated) => {
          profiles = updated;
          profileMap = profilesByName(updated);
        },
        onApply: (profile) => {
          applyProfile(pi, profile, ctx);
        },
        onActiveProfileRenamed: (newName) => {
          activeProfile = newName;
          setActiveProfileName(newName);
          const profile = profileMap.get(newName);
          if (profile) {
            syncActiveProfileSession(ctx, profile);
          }
        },
        onActiveProfileConfigChange: (profile) => {
          syncActiveProfileSession(ctx, profile);
        },
      });
    },
  });
}
