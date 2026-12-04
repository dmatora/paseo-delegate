import type { PaseoAgentHandle, PaseoApi } from "@getpaseo/client";
import { chmod, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { DelegateSettings } from "../shared/settings";
import {
  type RunDetails,
  type RunSummary,
  type TimelineData,
  type ProjectAccess,
  type Preset,
  type ResponseLanguage,
  type ContextMode,
  type ProfileChoice,
  type QuickActionConfig,
} from "../shared/contracts";
import { buildContext, chooseRestrictiveMode, composePrompt, exactProfileConfig } from "../shared/run";
import { automaticQuickActionName, sameQuickActionConfig, quickActionConfigFromRun } from "../shared/quick-actions";
import { readTimelineContext } from "./timeline-context";
import { runRecordSchema, timelineProjection, toRunDetails, toRunSummary, type CreateIntent, type PrivateProfileConfig, type RunRecord } from "../shared/run-record";
import { DEFAULT_SETTINGS } from "../shared/settings";
import { listAvailableChoices, resolveSelectedChoice } from "./profiles";
import { QuickActionStore } from "./quick-action-store";
import { RunStore } from "./store";

export interface StartRunInput {
  agentId: string;
  choice: ProfileChoice;
  preset: Preset;
  instruction: string;
  contextMode: ContextMode;
  contextLimit: number;
  accessMode: ProjectAccess;
  responseLanguage: ResponseLanguage;
  keepHelperAvailable: boolean;
  locale: string;
}

export class DelegateService {
  private readonly activeRuns = new Set<string>();
  private recovery: Promise<void> | null = null;
  private readonly quickActionStore: QuickActionStore;

  constructor(
    private readonly store = new RunStore(),
    private readonly readSettings: () => Promise<DelegateSettings> = async () => DEFAULT_SETTINGS,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.quickActionStore = new QuickActionStore(this.store.directory);
  }

  async ensureRecovered(paseo: PaseoApi) {
    this.recovery ??= this.recover(paseo).catch((error: unknown) => {
      this.recovery = null;
      console.error("[paseo-delegate] recovery failed", errorMessage(error));
    });
    return this.recovery;
  }

  async profiles(paseo: PaseoApi, agentId: string, refreshProviders = false) {
    await this.ensureRecovered(paseo);
    const { choices, profiles, providersLoading } = await listAvailableChoices(paseo, agentId, { refreshProviders });
    return { profiles: choices, usingFallback: profiles.length === 0, providersLoading };
  }

  async helperTurnAfter(paseo: PaseoApi, helperAgentId: string) {
    const record = (await this.store.list()).find((candidate) => candidate.helperAgentId === helperAgentId);
    if (record && ["thinking", "permission", "timeout"].includes(record.status)) {
      void this.execute(paseo, record.id).catch((error: unknown) => this.fail(paseo, record.id, error));
    } else if (record && ["done", "error"].includes(record.status) && !record.keepHelperAvailable && !record.helperArchived) {
      const helper = paseo.agents.ref(helperAgentId);
      void helper.refresh().then((refreshed) => {
        if (refreshed && isTerminalAgentStatus(refreshed.agent.status)) {
          return this.autoArchive(paseo, record, true);
        }
      }).catch(() => undefined);
    }
  }

  async list(paseo: PaseoApi, agentId: string): Promise<RunSummary[]> {
    await this.ensureRecovered(paseo);
    const records = await this.store.list();
    return records.filter((record) => record.callerAgentId === agentId).map(toRunSummary);
  }

  async quickActions() {
    return this.quickActionStore.list();
  }

  async saveQuickAction(name: string, config: QuickActionConfig) {
    return this.quickActionStore.saveManual(name, config);
  }

  async removeQuickAction(id: string) {
    return this.quickActionStore.remove(id);
  }

  async details(paseo: PaseoApi, agentId: string, runId: string): Promise<RunDetails> {
    await this.ensureRecovered(paseo);
    const record = await this.store.get(runId);
    if (!record || record.callerAgentId !== agentId) throw new Error("Delegated request was not found.");
    return toRunDetails(record);
  }

  async start(paseo: PaseoApi, input: StartRunInput): Promise<{ rowId: string }> {
    const id = randomUUID();
    const createdAt = this.now().toISOString();
    const choice = input.choice;
    const record = runRecordSchema.parse({
      id,
      rowId: `run-${id}`,
      choiceId: choice.id,
      callerAgentId: input.agentId,
      callerWorkspaceId: null,
      callerCwd: "",
      helperAgentId: null,
      helperArchived: false,
      profileId: choice.profileId,
      profileName: choice.name,
      provider: choice.provider,
      model: choice.model,
      providerModel: choice.providerModel,
      profileConfig: { provider: choice.providerModel },
      preset: input.preset,
      instruction: input.instruction,
      contextMode: input.contextMode,
      contextLimit: input.contextLimit,
      contextText: "",
      prompt: "",
      accessMode: input.accessMode,
      responseLanguage: input.responseLanguage,
      locale: input.locale,
      keepHelperAvailable: input.keepHelperAvailable,
      waitTimeoutMs: DEFAULT_SETTINGS.waitTimeoutMinutes * 60_000,
      status: "starting",
      directAnswer: false,
      answer: null,
      error: null,
      errorCode: null,
      permissionDetails: null,
      effectiveMode: null,
      temporaryCwd: null,
      createdAt,
      updatedAt: createdAt,
    });

    await this.store.create(record);
    try {
      const settings = await this.readSettings();
      if (settings.rememberFrequentCalls) {
        const history = await this.store.list();
        const config = quickActionConfigFromRun(record);
        const acceptedCount = history.filter((candidate) => sameQuickActionConfig(candidate, config)).length;
        await this.quickActionStore.rememberFrequent(config, automaticQuickActionName(record), acceptedCount);
      }
    } catch (error) {
      console.error("[paseo-delegate] frequent call tracking failed", errorMessage(error));
    }
    await this.publish(paseo, record);
    void this.execute(paseo, id).catch((error: unknown) => this.fail(paseo, id, error));
    return { rowId: record.rowId };
  }

  async archive(paseo: PaseoApi, agentId: string, runId: string) {
    const record = await this.store.get(runId);
    if (!record || record.callerAgentId !== agentId || !record.helperAgentId || record.helperArchived) return false;
    const helper = paseo.agents.ref(record.helperAgentId);
    const refreshed = await helper.refresh();
    if (!refreshed || !["idle", "error", "closed"].includes(refreshed.agent.status)) return false;
    await helper.archive();
    await this.removeTemporaryDirectory(record.temporaryCwd);
    const archived = await this.store.update(record.id, (current) => ({
      ...current,
      helperArchived: true,
      temporaryCwd: null,
      updatedAt: this.timestamp(),
    }));
    await this.publish(paseo, archived);
    return true;
  }

  private async recover(paseo: PaseoApi) {
    const records = await this.store.list();
    for (const record of records) {
      await this.publish(paseo, record).catch((error: unknown) => {
        console.error("[paseo-delegate] timeline replay failed", record.id, errorMessage(error));
      });
    }

    for (const record of records) {
      if (["done", "error"].includes(record.status)) {
        if (!record.keepHelperAvailable && !record.helperArchived && record.helperAgentId) {
          const helper = paseo.agents.ref(record.helperAgentId);
          const refreshed = await helper.refresh();
          if (refreshed && isTerminalAgentStatus(refreshed.agent.status)) {
            await this.autoArchive(paseo, { ...record, helperAgentId: refreshed.agent.id }, true);
          }
        }
        continue;
      }
      if (!record.helperAgentId) {
        if (record.status === "starting") void this.execute(paseo, record.id).catch((error: unknown) => this.fail(paseo, record.id, error));
        continue;
      }
      const helper = paseo.agents.ref(record.helperAgentId);
      const refreshed = await helper.refresh();
      if (!refreshed) {
        const failed = await this.store.update(record.id, (current) => ({
          ...current,
          status: "error",
          errorCode: "helper_missing",
          error: null,
          updatedAt: this.timestamp(),
        }));
        await this.publish(paseo, failed);
        continue;
      }
      let current = await this.store.update(record.id, (stored) => ({
        ...stored,
        helperAgentId: refreshed.agent.id,
        updatedAt: this.timestamp(),
      }));
      if (refreshed.agent.pendingPermissions?.length) {
        continue;
      }
      if (current.status === "permission") {
        current = await this.store.update(record.id, (stored) => ({
          ...stored,
          status: "thinking",
          permissionDetails: null,
          error: null,
          errorCode: null,
          updatedAt: this.timestamp(),
        }));
        await this.publish(paseo, current);
      }
      void this.execute(paseo, record.id).catch((error: unknown) => this.fail(paseo, record.id, error));
    }
  }

  private async execute(paseo: PaseoApi, id: string) {
    if (this.activeRuns.has(id)) return;
    this.activeRuns.add(id);
    try {
      let record = await this.store.get(id);
      if (!record || record.helperArchived || ["done", "error"].includes(record.status)) return;
      let helper = record.helperAgentId ? paseo.agents.ref(record.helperAgentId) : null;
      let effectiveMode = record.effectiveMode;
      if (!helper && !record.createIntent) {
        const settings = await this.readSettings();
        const caller = await paseo.agents.ref(record.callerAgentId).refresh();
        if (!caller) throw new DelegateFailure("caller_missing");
        if (record.preset === "custom" && !record.instruction.trim()) throw new DelegateFailure("empty_task");

        const choiceSet = await listAvailableChoices(paseo, record.callerAgentId, { cwd: caller.agent.cwd });
        let selected: ReturnType<typeof resolveSelectedChoice>;
        try {
          selected = resolveSelectedChoice(choiceSet, record.choiceId);
        } catch {
          throw new DelegateFailure("profile_unavailable");
        }
        const { choice, profile } = selected;
        if (choice.profileId !== record.profileId || choice.provider !== record.provider || choice.model !== record.model || choice.providerModel !== record.providerModel) {
          throw new DelegateFailure("profile_unavailable");
        }
        if (record.accessMode === "project" && !caller.agent.workspaceId) {
          throw new DelegateFailure("workspace_required");
        }

        const timeline = await readTimelineContext(paseo, record.callerAgentId, record.contextMode, record.contextLimit);
        const selectedContext = buildContext(timeline.entries, record.contextMode, record.contextLimit);
        const contextText = timeline.complete
          ? selectedContext
          : [selectedContext, "[Conversation context may be incomplete because the full timeline could not be read.]"].filter(Boolean).join("\n\n");
        const prompt = composePrompt({
          preset: record.preset,
          instruction: record.instruction,
          contextText,
          accessMode: record.accessMode,
          responseLanguage: record.responseLanguage,
          locale: record.locale,
        });
        const profileConfig: PrivateProfileConfig = profile
          ? { ...exactProfileConfig(profile), provider: choice.providerModel }
          : { provider: choice.providerModel };
        record = await this.store.update(id, (current) => ({
          ...current,
          callerWorkspaceId: caller.agent.workspaceId ?? null,
          callerCwd: caller.agent.cwd,
          profileId: profile?.id ?? null,
          profileName: choice.name,
          provider: choice.provider,
          model: choice.model,
          providerModel: choice.providerModel,
          profileConfig,
          contextText,
          prompt,
          waitTimeoutMs: settings.waitTimeoutMinutes * 60_000,
          updatedAt: this.timestamp(),
        }));
        await this.publish(paseo, record);
      }
      if (helper) {
        const refreshed = await helper.refresh();
        if (!refreshed) throw new DelegateFailure("helper_missing");
        if (record.status === "permission" && refreshed.agent.pendingPermissions?.length) return;
        const wasResumed = record.status === "permission" || record.status === "timeout";
        record = await this.store.update(id, (current) => ({
          ...current,
          helperAgentId: refreshed.agent.id,
          ...(wasResumed ? {
            status: "thinking" as const,
            permissionDetails: null,
            error: null,
            errorCode: null,
          } : {}),
          updatedAt: this.timestamp(),
        }));
        if (wasResumed) await this.publish(paseo, record);
      }

      if (!helper) {
        if (!record.createIntent) {
          const agentConfig = await this.agentConfig(paseo, record);
          effectiveMode = agentConfig.effectiveMode;
          let cwd = record.callerCwd;
          if (record.accessMode === "context-only") {
            let temporaryCwd = record.temporaryCwd;
            if (!temporaryCwd) {
              temporaryCwd = await mkdtemp(join(tmpdir(), "paseo-delegate-"));
              await chmod(temporaryCwd, 0o700);
            }
            cwd = temporaryCwd;
          }
          const createIntent: CreateIntent = {
            config: agentConfig.config,
            cwd,
            workspaceId: record.accessMode === "project" ? record.callerWorkspaceId : null,
          };
          record = await this.store.update(id, (current) => ({
            ...current,
            createIntent,
            effectiveMode,
            ...(current.accessMode === "context-only" ? { temporaryCwd: cwd } : {}),
            updatedAt: this.timestamp(),
          }));
        }
        effectiveMode = record.effectiveMode;
        const intent = record.createIntent;
        if (!intent) throw new DelegateFailure("preparation_failed");
        const createOptions = {
          config: intent.config,
          cwd: intent.cwd,
          parent: paseo.agents.ref(record.callerAgentId),
          title: `${record.locale.startsWith("ru") ? "Делегирование" : "Delegate"}: ${record.profileName}`,
          prompt: record.prompt,
          background: !record.keepHelperAvailable,
          idempotencyKey: `paseo-delegate:${record.id}`,
          labels: { source: "paseo-delegate", runId: record.id },
        };
        try {
          if (intent.workspaceId) {
            const { cwd: _cwd, ...workspaceOptions } = createOptions;
            helper = await paseo.workspaces.ref(intent.workspaceId).agents.create(workspaceOptions);
          } else {
            helper = await paseo.agents.create(createOptions);
          }
        } catch (error) {
          throw new DelegateFailure("provider_error", errorMessage(error));
        }
        record = await this.store.update(id, (current) => ({
          ...current,
          helperAgentId: helper?.id ?? null,
          effectiveMode,
          status: "thinking",
          error: null,
          errorCode: null,
          updatedAt: this.timestamp(),
        }));
        await this.publish(paseo, record);
      }

      if (!helper) throw new DelegateFailure("helper_missing");
      const result = await helper.waitForFinish(record.waitTimeoutMs);
      record = await this.finish(paseo, record, result);
      if (["done", "error"].includes(record.status) && !record.keepHelperAvailable && record.helperAgentId) {
        await this.autoArchive(paseo, record, true);
      }
    } finally {
      this.activeRuns.delete(id);
    }
  }

  private async agentConfig(paseo: PaseoApi, record: RunRecord) {
    let modeId = record.accessMode === "context-only" ? undefined : record.profileConfig.modeId;
    let effectiveMode: string | null = null;
    if (record.accessMode === "context-only") {
      const result = await paseo.providers.listModes(record.provider, { cwd: record.callerCwd }).catch(() => ({ modes: [] }));
      const restricted = chooseRestrictiveMode(result.modes ?? []);
      if (restricted) modeId = restricted.id;
      effectiveMode = restricted?.label ?? null;
    } else if (modeId) {
      effectiveMode = modeId;
    }

    const options = structuredClone(record.profileConfig.options ?? {});
    const featureValues = structuredClone(record.profileConfig.featureValues ?? {});
    if (record.accessMode === "context-only") {
      disablePermissionAutomationKeys(options);
      disablePermissionAutomationKeys(featureValues);
      const features = await paseo.providers.listFeatures({
        provider: record.providerModel,
        cwd: record.callerCwd,
        ...(modeId ? { modeId } : {}),
        ...(record.profileConfig.thinkingOptionId ? { thinkingOptionId: record.profileConfig.thinkingOptionId } : {}),
        featureValues,
        providerOptions: options,
      }).catch(() => null);
      for (const feature of features?.features ?? []) {
        if (feature.type === "toggle" && isPermissionAutomationFeature(feature.id, feature.label, feature.description)) {
          featureValues[feature.id] = false;
        }
      }
    }

    return {
      config: {
        provider: record.providerModel,
        ...(modeId ? { modeId } : {}),
        ...(record.profileConfig.thinkingOptionId ? { thinkingOptionId: record.profileConfig.thinkingOptionId } : {}),
        ...(Object.keys(options).length ? { options } : {}),
        ...(Object.keys(featureValues).length ? { featureValues } : {}),
      },
      effectiveMode,
    };
  }

  private async finish(paseo: PaseoApi, previous: RunRecord, result: Awaited<ReturnType<PaseoAgentHandle["waitForFinish"]>>) {
    const timestamp = this.timestamp();
    const status = result.status === "idle" ? "done" : result.status;
    const permissionDetails = status === "permission" && result.final?.pendingPermissions?.length
      ? JSON.stringify(result.final.pendingPermissions)
      : null;
    const record = await this.store.update(previous.id, (current) => ({
      ...current,
      status,
      answer: status === "done" ? result.lastMessage ?? "" : current.answer,
      directAnswer: status === "done" && Boolean(result.lastMessage),
      error: status === "error" || status === "timeout" ? result.error : null,
      errorCode: status === "error" ? "provider_error" : status === "timeout" ? "wait_timeout" : null,
      permissionDetails,
      updatedAt: timestamp,
    }));
    await this.publish(paseo, record);
    return record;
  }

  private async autoArchive(paseo: PaseoApi, record: RunRecord, terminalVerified = false) {
    if (!record.helperAgentId || !["done", "error"].includes(record.status)) return;
    try {
      const helper = paseo.agents.ref(record.helperAgentId);
      if (!terminalVerified) {
        const refreshed = await helper.refresh();
        if (!refreshed || !isTerminalAgentStatus(refreshed.agent.status)) return;
      }
      await helper.archive();
      await this.removeTemporaryDirectory(record.temporaryCwd);
      const updated = await this.store.update(record.id, (current) => ({
        ...current,
        helperArchived: true,
        temporaryCwd: null,
        updatedAt: this.timestamp(),
      }));
      await this.publish(paseo, updated);
    } catch (error) {
      console.error("[paseo-delegate] helper archive failed", record.id, errorMessage(error));
    }
  }

  private async fail(paseo: PaseoApi, id: string, error: unknown) {
    const existing = await this.store.get(id).catch(() => null);
    if (!existing || ["done", "error", "permission", "timeout"].includes(existing.status)) return;
    const code = error instanceof DelegateFailure ? error.code : existing.helperAgentId ? "provider_error" : "preparation_failed";
    const message = error instanceof DelegateFailure ? error.rawMessage : errorMessage(error);
    const failed = await this.store.update(id, (current) => ({
      ...current,
      status: "error",
      errorCode: code,
      error: message,
      ...(current.helperAgentId ? {} : { temporaryCwd: null }),
      updatedAt: this.timestamp(),
    })).catch(() => null);
    if (failed && !failed.helperAgentId) await this.removeTemporaryDirectory(existing.temporaryCwd).catch(() => undefined);
    if (failed) await this.publish(paseo, failed).catch((publishError: unknown) => {
      console.error("[paseo-delegate] failed to publish error state", id, errorMessage(publishError));
    });
  }

  private async publish(paseo: PaseoApi, record: RunRecord) {
    const data: TimelineData = timelineProjection(record);
    await paseo.agents.ref(record.callerAgentId).timeline.append({
      type: "plugin",
      id: record.rowId,
      kind: "paseo-delegate-run",
      version: 1,
      data,
    });
  }

  private async removeTemporaryDirectory(path: string | null) {
    if (path?.startsWith(join(tmpdir(), "paseo-delegate-"))) {
      await rm(path, { recursive: true, force: true });
    }
  }

  private timestamp() {
    return this.now().toISOString();
  }
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

class DelegateFailure extends Error {
  constructor(readonly code: string, readonly rawMessage: string | null = null) {
    super(code);
    this.name = "DelegateFailure";
  }
}

function isTerminalAgentStatus(status: string) {
  return ["idle", "error", "closed"].includes(status);
}

function isPermissionAutomationFeature(...values: Array<string | undefined>) {
  const text = values.join(" ").toLowerCase();
  return /auto(?:matic(?:ally)?)?[_\W]*(?:accept|approv|permission)|(?:accept|approv|permission)[_\W]*auto(?:matic(?:ally)?)/.test(text);
}

function disablePermissionAutomationKeys(values: Record<string, unknown>) {
  for (const [key, value] of Object.entries(values)) {
    if (isPermissionAutomationFeature(key)) {
      values[key] = false;
    } else if (value && typeof value === "object" && !Array.isArray(value)) {
      disablePermissionAutomationKeys(value as Record<string, unknown>);
    }
  }
}
