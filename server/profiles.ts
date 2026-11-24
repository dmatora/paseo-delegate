import type { PaseoApi } from "@getpaseo/client";
import type { AgentProfile } from "@getpaseo/protocol/agent-profile";
import type { ProfileChoice } from "../shared/contracts";
import { modelsFromProviderEntries, resolveProfileChoices, type ProviderTarget } from "../shared/run";

export interface ProfileChoiceSet {
  choices: ProfileChoice[];
  profiles: readonly AgentProfile[];
  providersLoading: boolean;
}

export async function listAvailableChoices(
  paseo: PaseoApi,
  agentId: string,
  options: { cwd?: string; refreshProviders?: boolean } = {},
): Promise<ProfileChoiceSet> {
  let cwd = options.cwd;
  if (!cwd) {
    const caller = await paseo.agents.ref(agentId).refresh();
    if (!caller) throw new Error("Caller agent was not found.");
    cwd = caller.agent.cwd;
  }
  const config = await paseo.config.get();
  const profiles = config.config.agentProfiles ?? [];
  if (options.refreshProviders) void paseo.providers.refresh({ cwd }).catch(() => undefined);
  const providerSnapshot = await paseo.providers.snapshot({ cwd });

  if (profiles.length) {
    const missingModelProviders = [...new Set(profiles.filter((profile) => !profile.model).map((profile) => profile.provider))];
    const modelSets = await Promise.all(missingModelProviders.map(async (provider) => {
      try {
        const result = await paseo.providers.listModels(provider, { cwd });
        return [provider, (result.models ?? [])
          .filter((model) => model.isSelectable !== false)
          .map((model) => ({ provider, model: model.id, label: model.label, isDefault: model.isDefault }))] as const;
      } catch {
        return [provider, []] as const;
      }
    }));
    const profileModels = Object.fromEntries(modelSets) as Record<string, ProviderTarget[]>;
    return {
      choices: resolveProfileChoices(profiles, [], profileModels),
      profiles,
      providersLoading: providerSnapshot.entries.some((entry) => entry.status === "loading"),
    };
  }

  return {
    choices: resolveProfileChoices([], modelsFromProviderEntries(providerSnapshot.entries)),
    profiles,
    providersLoading: providerSnapshot.entries.some((entry) => entry.status === "loading"),
  };
}

export function resolveSelectedChoice(choiceSet: ProfileChoiceSet, choiceId: string) {
  const choice = choiceSet.choices.find((candidate) => candidate.id === choiceId);
  if (!choice) throw new Error("The selected profile or model is no longer available. Refresh the list and try again.");
  const profile = choice.profileId
    ? choiceSet.profiles.find((candidate) => candidate.id === choice.profileId)
    : undefined;
  if (choice.profileId && !profile) throw new Error("The selected agent profile no longer exists.");
  return { choice, profile };
}
