import type { RunRecord } from "./run-record";
import type { ProfileChoice, QuickActionConfig } from "./contracts";

export function quickActionConfigKey(config: QuickActionConfig): string {
  return JSON.stringify({
    choiceId: config.choiceId,
    provider: config.provider,
    model: config.model,
    providerModel: config.providerModel,
    preset: config.preset,
    instruction: config.instruction.trim(),
    contextMode: config.contextMode,
    contextLimit: usesContextLimit(config.contextMode) ? config.contextLimit : 5,
    accessMode: config.accessMode,
    responseLanguage: config.responseLanguage,
    keepHelperAvailable: config.keepHelperAvailable,
  });
}

export function quickActionConfigFromRun(record: RunRecord): QuickActionConfig {
  return {
    choiceId: record.choiceId,
    provider: record.provider,
    model: record.model,
    providerModel: record.providerModel,
    preset: record.preset,
    instruction: record.instruction,
    contextMode: record.contextMode,
    contextLimit: record.contextLimit,
    accessMode: record.accessMode,
    responseLanguage: record.responseLanguage,
    keepHelperAvailable: record.keepHelperAvailable,
  };
}

export function quickActionMatchesProfile(config: QuickActionConfig, profile: ProfileChoice): boolean {
  return profile.id === config.choiceId
    && profile.provider === config.provider
    && profile.model === config.model
    && profile.providerModel === config.providerModel;
}

export function sameQuickActionConfig(record: RunRecord, config: QuickActionConfig): boolean {
  return quickActionConfigKey(quickActionConfigFromRun(record)) === quickActionConfigKey(config);
}

export function automaticQuickActionName(record: RunRecord): string {
  const presetName = record.locale.toLowerCase().startsWith("ru")
    ? ({
        "second-opinion": "Второе мнение",
        explain: "Объяснение",
        research: "Исследование",
        custom: "Своя задача",
      } as const)[record.preset]
    : ({
        "second-opinion": "Second opinion",
        explain: "Explain",
        research: "Research",
        custom: "Custom task",
      } as const)[record.preset];
  const suffix = ` · ${presetName}`;
  const profileName = record.profileName.slice(0, Math.max(1, 48 - suffix.length));
  return `${profileName}${suffix}`;
}

function usesContextLimit(contextMode: QuickActionConfig["contextMode"]) {
  return contextMode === "last-n" || contextMode === "last-n-with-tools";
}
