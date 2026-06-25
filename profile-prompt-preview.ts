import type { BuildSystemPromptOptions } from "@earendil-works/pi-coding-agent";
import { buildSystemPrompt } from "../../../node_modules/@earendil-works/pi-coding-agent/dist/core/system-prompt.js";
import {
  resolveProfileCustomPrompt,
  resolveProfilePromptFooterEnabled,
  resolveProfileSelectedSkills,
  resolveProfileSelectedTools,
  type Profile,
} from "./config.js";
import {
  applyContextFilters,
  applyPromptFooterSetting,
  resolveProfileContextSettings,
  stripToolSpecificPromptSections,
} from "./system-prompt-utils.js";

export interface ToolPromptSource {
  name: string;
  promptGuidelines?: string[];
}

function buildPromptOptionsForProfile(
  baseOptions: BuildSystemPromptOptions,
  profile: Profile,
  selectedTools: readonly string[],
  allTools: readonly ToolPromptSource[],
): BuildSystemPromptOptions {
  const selected = new Set(selectedTools);
  const toolSnippets: Record<string, string> = {};
  const promptGuidelines: string[] = [];

  for (const tool of allTools) {
    if (!selected.has(tool.name)) {
      continue;
    }
    const snippet = baseOptions.toolSnippets?.[tool.name];
    if (snippet) {
      toolSnippets[tool.name] = snippet;
    }
    if (tool.promptGuidelines) {
      promptGuidelines.push(...tool.promptGuidelines);
    }
  }

  return {
    ...baseOptions,
    selectedTools: [...selectedTools],
    toolSnippets,
    promptGuidelines,
    skills: resolveProfileSelectedSkills(profile, baseOptions.skills ?? []),
  };
}

export function buildProfileSystemPromptPreview(
  baseOptions: BuildSystemPromptOptions,
  profile: Profile,
  allTools: readonly ToolPromptSource[],
): string {
  const selectedTools = resolveProfileSelectedTools(
    profile,
    allTools.map((tool) => tool.name),
  );

  const promptOptions = buildPromptOptionsForProfile(
    baseOptions,
    profile,
    selectedTools,
    allTools,
  );
  const customPrompt = resolveProfileCustomPrompt(profile);
  if (customPrompt) {
    promptOptions.customPrompt = customPrompt;
  }

  const prompt = buildSystemPrompt(promptOptions);

  let result = applyContextFilters(
    stripToolSpecificPromptSections(prompt, { selectedTools }),
    resolveProfileContextSettings(profile),
  );
  result = applyPromptFooterSetting(
    result,
    resolveProfilePromptFooterEnabled(profile),
  );
  return result;
}
