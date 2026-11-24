import { randomUUID } from "node:crypto";
import type { RunRecord } from "../shared/run-record";

export function makeRunRecord(overrides: Partial<RunRecord> = {}): RunRecord {
  const id = overrides.id ?? randomUUID();
  const timestamp = "2026-11-21T00:00:00.000Z";
  return {
    id,
    rowId: `run-${id}`,
    choiceId: "profile:reviewer:gpt-5.5",
    callerAgentId: "caller-1",
    callerWorkspaceId: "workspace-1",
    callerCwd: "/tmp/caller-project",
    helperAgentId: null,
    helperArchived: false,
    profileId: "reviewer",
    profileName: "Reviewer",
    provider: "codex",
    model: "gpt-5.5",
    providerModel: "codex/gpt-5.5",
    profileConfig: {
      provider: "codex/gpt-5.5",
      modeId: "read-only",
      thinkingOptionId: "high",
      options: { fast_mode: true },
      featureValues: { web_search: false },
    },
    createIntent: null,
    preset: "second-opinion",
    instruction: "Review this decision.",
    contextMode: "last-five",
    contextLimit: 5,
    contextText: "USER:\nHere is the decision.",
    prompt: "Exact helper prompt",
    accessMode: "project",
    responseLanguage: "auto",
    locale: "en",
    keepHelperAvailable: true,
    waitTimeoutMs: 600_000,
    status: "starting",
    directAnswer: false,
    answer: null,
    error: null,
    errorCode: null,
    permissionDetails: null,
    effectiveMode: null,
    temporaryCwd: null,
    createdAt: timestamp,
    updatedAt: timestamp,
    ...overrides,
  };
}
