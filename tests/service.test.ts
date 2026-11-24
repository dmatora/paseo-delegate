import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PaseoApi } from "@getpaseo/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DelegateService, type StartRunInput } from "../server/service";
import { RunStore } from "../server/store";
import { DEFAULT_SETTINGS } from "../shared/settings";
import type { RunRecord } from "../shared/run-record";
import { makeRunRecord } from "./fixtures";

const directories: string[] = [];
const savedProfile = {
  id: "reviewer",
  name: "Code reviewer",
  provider: "codex",
  model: "gpt-5.5",
  modeId: "full-access",
  thinkingOptionId: "high",
  options: { service_tier: "priority", auto_accept: true },
  featureValues: { web_search: false, auto_accept: true },
  notes: "Use for careful independent review.",
};

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

async function temporaryStore() {
  const directory = await mkdtemp(join(tmpdir(), "paseo-delegate-test-"));
  directories.push(directory);
  return new RunStore(directory);
}

function fakePaseo(finishResult?: Record<string, unknown>) {
  let resolveFinish!: (value: Record<string, unknown>) => void;
  const finishPromise = finishResult
    ? Promise.resolve(finishResult)
    : new Promise<Record<string, unknown>>((resolve) => { resolveFinish = resolve; });
  let helperStatus = "running";
  let pendingPermissions: unknown[] = [];
  const helper = {
    id: "helper-1",
    refresh: vi.fn(async () => ({ agent: { id: "helper-1", status: helperStatus, pendingPermissions } })),
    waitForFinish: vi.fn(() => finishPromise),
    archive: vi.fn(async () => ({ archivedAt: "2026-11-21T00:00:00.000Z" })),
  };
  const caller = {
    id: "caller-1",
    refresh: vi.fn(async () => ({ agent: { id: "caller-1", cwd: "/repo", workspaceId: "workspace-1" } })),
    timeline: {
      refetch: vi.fn(async () => ({ entries: [], epoch: "epoch-1", reset: false, staleCursor: false, hasOlder: false, startCursor: null })),
      append: vi.fn(async () => ({ seq: 1, epoch: "epoch-1" })),
    },
  };
  const workspaceCreate = vi.fn(async (_options: unknown) => helper);
  const agentCreate = vi.fn(async (_options: unknown) => helper);
  const config = { get: vi.fn(async () => ({ config: { agentProfiles: [savedProfile] } })) };
  const providers = {
    listModels: vi.fn(async () => ({ models: [] })),
    snapshot: vi.fn(async () => ({ entries: [{ provider: "codex", status: "ready", models: [{ id: "gpt-5.5", isDefault: true, isSelectable: true }] }] })),
    refresh: vi.fn(async () => ({ entries: [] })),
    waitForReady: vi.fn(async () => ({ entries: [] })),
    listModes: vi.fn(async () => ({ modes: [{ id: "read-only", label: "Read only" }] })),
    listFeatures: vi.fn(async () => ({ features: [
      { type: "toggle" as const, id: "auto_approve_permissions", label: "Automatically approve permissions", value: true },
    ] })),
  };
  const api = {
    agents: {
      ref: vi.fn((id: string) => id === "caller-1" ? caller : helper),
      create: agentCreate,
    },
    workspaces: { ref: vi.fn(() => ({ agents: { create: workspaceCreate } })) },
    config,
    providers,
  };
  return {
    api: api as unknown as PaseoApi,
    caller,
    helper,
    config,
    providers,
    workspaceCreate,
    agentCreate,
    resolveFinish: (value: Record<string, unknown>) => resolveFinish(value),
    setHelperStatus: (status: string) => { helperStatus = status; },
    setPendingPermissions: (permissions: unknown[]) => { pendingPermissions = permissions; },
  };
}

const baseInput: StartRunInput = {
  agentId: "caller-1",
  choice: {
    id: "profile:reviewer:gpt-5.5",
    profileId: "reviewer",
    name: "Code reviewer",
    provider: "codex",
    model: "gpt-5.5",
    providerModel: "codex/gpt-5.5",
    fallback: false,
    notes: "Use for careful independent review.",
  },
  preset: "second-opinion",
  instruction: "Review this change.",
  contextMode: "last-five",
  contextLimit: 5,
  accessMode: "project",
  responseLanguage: "auto",
  keepHelperAvailable: true,
  locale: "en-US",
};

async function waitFor(predicate: () => boolean | Promise<boolean>, message: string) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(message);
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function terminalResult(status: "idle" | "error" | "permission" | "timeout", lastMessage: string | null = null) {
  return { status, final: null, error: status === "error" ? "Provider failed." : null, lastMessage };
}

describe("delegate execution", () => {
  it("returns a persisted starting row while caller, profile, and context reads are deferred", async () => {
    const store = await temporaryStore();
    const fake = fakePaseo();
    const callerRead = deferred<{ agent: { id: string; cwd: string; workspaceId: string } }>();
    const profileRead = deferred<{ config: { agentProfiles: typeof savedProfile[] } }>();
    const contextRead = deferred<{ entries: []; epoch: string; reset: boolean; staleCursor: boolean; hasOlder: boolean; startCursor: null }>();
    fake.caller.refresh.mockImplementation(() => callerRead.promise);
    fake.config.get.mockImplementation(() => profileRead.promise);
    fake.caller.timeline.refetch.mockImplementation(() => contextRead.promise);
    const service = new DelegateService(store, async () => DEFAULT_SETTINGS);

    const started = await service.start(fake.api, baseInput);
    const record = (await store.list())[0];
    expect(started.rowId).toMatch(/^run-/);
    expect(record?.status).toBe("starting");
    expect(record?.prompt).toBe("");
    expect(fake.caller.timeline.append).toHaveBeenCalledWith(expect.objectContaining({
      id: started.rowId,
      data: expect.objectContaining({ status: "starting" }),
    }));

    callerRead.resolve({ agent: { id: "caller-1", cwd: "/repo", workspaceId: "workspace-1" } });
    await waitFor(() => fake.config.get.mock.calls.length > 0, "profile lookup did not start in the background");
    profileRead.resolve({ config: { agentProfiles: [savedProfile] } });
    await waitFor(() => fake.caller.timeline.refetch.mock.calls.length > 0, "context lookup did not start in the background");
    contextRead.resolve({ entries: [], epoch: "epoch-1", reset: false, staleCursor: false, hasOlder: false, startCursor: null });
    await waitFor(() => fake.helper.waitForFinish.mock.calls.length > 0, "helper execution did not continue after preparation");
    fake.resolveFinish(terminalResult("idle", "Done."));
    await waitFor(async () => (await store.get(record!.id))?.status === "done", "background execution did not persist its result");
  });

  it("uses provider snapshots without waiting and offers a refresh while discovery is loading", async () => {
    const fake = fakePaseo();
    fake.config.get.mockResolvedValue({ config: { agentProfiles: [] } });
    fake.providers.snapshot
      .mockResolvedValueOnce({ entries: [{ provider: "pi", status: "loading", models: [] }] })
      .mockResolvedValueOnce({ entries: [{ provider: "pi", status: "ready", models: [{ id: "sonnet", isDefault: false, isSelectable: true }] }] });
    const service = new DelegateService(await temporaryStore(), async () => DEFAULT_SETTINGS);

    const loading = await service.profiles(fake.api, "caller-1");
    expect(loading).toMatchObject({ profiles: [], usingFallback: true, providersLoading: true });
    expect(fake.providers.waitForReady).not.toHaveBeenCalled();
    const ready = await service.profiles(fake.api, "caller-1", true);
    expect(ready.profiles[0]).toMatchObject({ providerModel: "pi/sonnet", fallback: true });
    expect(fake.providers.refresh).toHaveBeenCalledTimes(1);
  });

  it("revalidates the selected profile before creating its helper", async () => {
    const store = await temporaryStore();
    const fake = fakePaseo();
    fake.config.get.mockResolvedValue({ config: { agentProfiles: [{ ...savedProfile, model: "gpt-5.6" }] } });
    const service = new DelegateService(store, async () => DEFAULT_SETTINGS);

    await service.start(fake.api, baseInput);
    await waitFor(async () => (await store.list())[0]?.status === "error", "stale profile selection was not rejected");
    const record = (await store.list())[0];
    expect(record?.errorCode).toBe("profile_unavailable");
    expect(fake.agentCreate).not.toHaveBeenCalled();
    expect(fake.workspaceCreate).not.toHaveBeenCalled();
  });

  it("reuses the persisted create intent when recovering before the helper ID was stored", async () => {
    const store = await temporaryStore();
    const fake = fakePaseo();
    const record = makeRunRecord({
      status: "starting",
      helperAgentId: null,
      createIntent: {
        config: { provider: "codex/gpt-5.5", modeId: "read-only", options: { fast_mode: true } },
        cwd: "/persisted/caller-workspace",
        workspaceId: "workspace-1",
      },
      prompt: "Prompt captured before the daemon restart.",
      contextText: "Context captured before the daemon restart.",
    });
    await store.create(record);
    fake.caller.refresh.mockRejectedValue(new Error("Recovery must not refresh caller state."));
    fake.config.get.mockRejectedValue(new Error("Recovery must not reload the profile."));
    fake.caller.timeline.refetch.mockRejectedValue(new Error("Recovery must not rebuild context."));
    const service = new DelegateService(store, async () => DEFAULT_SETTINGS);

    await service.ensureRecovered(fake.api);
    await waitFor(() => fake.helper.waitForFinish.mock.calls.length > 0, "recovery did not resume from the saved create intent");

    expect(fake.caller.refresh).not.toHaveBeenCalled();
    expect(fake.config.get).not.toHaveBeenCalled();
    expect(fake.caller.timeline.refetch).not.toHaveBeenCalled();
    const createOptions = fake.workspaceCreate.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(createOptions).toMatchObject({
      config: record.createIntent!.config,
      prompt: record.prompt,
      idempotencyKey: `paseo-delegate:${record.id}`,
    });
    expect(createOptions).not.toHaveProperty("cwd");

    fake.resolveFinish(terminalResult("idle", "Recovered."));
    await waitFor(async () => (await store.get(record.id))?.status === "done", "recovered result was not stored");
  });

  it("persists the pending row and returns before awaiting the helper", async () => {
    const store = await temporaryStore();
    const fake = fakePaseo();
    const service = new DelegateService(store, async () => DEFAULT_SETTINGS, () => new Date("2026-11-21T00:00:00.000Z"));

    const result = await service.start(fake.api, baseInput);
    expect(result.rowId).toMatch(/^run-/);
    expect(fake.caller.timeline.append).toHaveBeenCalledWith(expect.objectContaining({ id: result.rowId, kind: "paseo-delegate-run" }));
    await waitFor(() => fake.helper.waitForFinish.mock.calls.length > 0, "helper wait was never started");

    const record = (await store.list())[0];
    expect(record?.status).toBe("thinking");
    expect(fake.helper.waitForFinish).toHaveBeenCalledWith(600_000);
    const createOptions = fake.workspaceCreate.mock.calls[0]?.[0] as { config: Record<string, unknown>; prompt: string };
    expect(createOptions.config).toMatchObject({
      provider: "codex/gpt-5.5",
      modeId: "full-access",
      thinkingOptionId: "high",
      options: { service_tier: "priority", auto_accept: true },
      featureValues: { web_search: false, auto_accept: true },
    });
    expect(createOptions.config).not.toHaveProperty("mcpServers");
    expect(createOptions.prompt).toContain("Review this change.");
    expect(record?.profileConfig.options).toEqual({ service_tier: "priority", auto_accept: true });

    fake.resolveFinish(terminalResult("idle", "Direct answer from the helper."));
    await waitFor(async () => (await store.get(record!.id))?.status === "done", "completed answer was not stored");
    const completed = await store.get(record!.id);
    expect(completed?.answer).toBe("Direct answer from the helper.");
    expect(completed?.directAnswer).toBe(true);
    expect(fake.helper.archive).not.toHaveBeenCalled();
  });

  it("uses an empty temporary directory and retains it on timeout", async () => {
    const store = await temporaryStore();
    const fake = fakePaseo(terminalResult("timeout"));
    const service = new DelegateService(store, async () => DEFAULT_SETTINGS);
    const result = await service.start(fake.api, { ...baseInput, accessMode: "context-only", keepHelperAvailable: false });

    await waitFor(async () => (await store.list())[0]?.status === "timeout", "timeout state was not stored");
    const record = (await store.list())[0];
    expect(record?.helperAgentId).toBe("helper-1");
    expect(record?.effectiveMode).toBe("Read only");
    expect(record?.temporaryCwd).toMatch(/paseo-delegate-/);
    expect(fake.agentCreate).toHaveBeenCalledTimes(1);
    expect(fake.workspaceCreate).not.toHaveBeenCalled();
    const options = fake.agentCreate.mock.calls[0]?.[0] as { cwd: string; config: Record<string, unknown> };
    expect(options.cwd).toBe(record?.temporaryCwd);
    expect(options.config.modeId).toBe("read-only");
    expect(options.config.options).toMatchObject({ service_tier: "priority", auto_accept: false });
    expect(options.config.featureValues).toMatchObject({ web_search: false, auto_accept: false, auto_approve_permissions: false });
    expect(options.config).not.toHaveProperty("mcpServers");
    expect(fake.helper.archive).not.toHaveBeenCalled();
    expect(result.rowId).toBe(record?.rowId);

    if (record?.temporaryCwd) await rm(record.temporaryCwd, { recursive: true, force: true });
  });

  it("discloses when no restrictive context-only mode is available", async () => {
    const store = await temporaryStore();
    const fake = fakePaseo(terminalResult("timeout"));
    fake.providers.listModes.mockResolvedValue({ modes: [{ id: "full-access", label: "Full access" }] });
    const service = new DelegateService(store, async () => DEFAULT_SETTINGS);

    await service.start(fake.api, { ...baseInput, accessMode: "context-only" });
    await waitFor(async () => (await store.list())[0]?.status === "timeout", "timeout state was not stored");
    const record = (await store.list())[0];
    const createOptions = fake.agentCreate.mock.calls[0]?.[0] as { config: Record<string, unknown> };
    expect(record?.effectiveMode).toBeNull();
    expect(createOptions.config).not.toHaveProperty("modeId");
  });

  it("stores provider failures without hiding the raw message", async () => {
    const store = await temporaryStore();
    const fake = fakePaseo();
    fake.workspaceCreate.mockRejectedValue(new Error("Provider rejected the selected model."));
    const service = new DelegateService(store, async () => DEFAULT_SETTINGS);

    const { rowId } = await service.start(fake.api, baseInput);
    await waitFor(async () => (await store.list())[0]?.status === "error", "provider error state was not stored");
    const record = (await store.list())[0];
    expect(record?.rowId).toBe(rowId);
    expect(record?.error).toBe("Provider rejected the selected model.");
    expect(record?.errorCode).toBe("provider_error");
    expect(fake.helper.waitForFinish).not.toHaveBeenCalled();
  });

  it("preserves actionable provider permission details and does not archive the helper", async () => {
    const store = await temporaryStore();
    const fake = fakePaseo({
      status: "permission",
      final: { pendingPermissions: [{ requestId: "permission-1", tool: "shell", command: "npm test" }] },
      error: null,
      lastMessage: null,
    });
    const service = new DelegateService(store, async () => DEFAULT_SETTINGS);

    await service.start(fake.api, { ...baseInput, keepHelperAvailable: false });
    await waitFor(async () => (await store.list())[0]?.status === "permission", "permission state was not stored");
    const record = (await store.list())[0];
    expect(record?.permissionDetails).toContain("permission-1");
    expect(record?.permissionDetails).toContain("npm test");
    expect(fake.helper.archive).not.toHaveBeenCalled();
  });

  it("archives only a completed helper when the request chooses not to keep it", async () => {
    const store = await temporaryStore();
    const fake = fakePaseo(terminalResult("idle", "Done."));
    const service = new DelegateService(store, async () => DEFAULT_SETTINGS);

    const { rowId } = await service.start(fake.api, { ...baseInput, keepHelperAvailable: false });
    await waitFor(async () => (await store.list())[0]?.helperArchived === true, "completed helper was not archived");
    const record = (await store.list())[0];
    expect(record?.rowId).toBe(rowId);
    expect(record?.status).toBe("done");
    expect(record?.answer).toBe("Done.");
    expect(fake.helper.archive).toHaveBeenCalledTimes(1);
  });

  it("refuses manual archive while a helper is still running", async () => {
    const store = await temporaryStore();
    const record = makeRunRecord({ helperAgentId: "helper-1", status: "timeout" });
    await store.create(record);
    const fake = fakePaseo();
    const service = new DelegateService(store, async () => DEFAULT_SETTINGS);

    expect(await service.archive(fake.api, record.callerAgentId, record.id)).toBe(false);
    expect(fake.helper.archive).not.toHaveBeenCalled();
  });

  it("replays stable rows and refreshes the persisted helper instead of creating a duplicate", async () => {
    const store = await temporaryStore();
    const record: RunRecord = makeRunRecord({ status: "timeout", helperAgentId: "helper-1" });
    await store.create(record);
    const fake = fakePaseo(terminalResult("timeout"));
    const service = new DelegateService(store, async () => DEFAULT_SETTINGS);

    await service.ensureRecovered(fake.api);
    await waitFor(() => fake.helper.waitForFinish.mock.calls.length > 0, "saved helper was not resumed");
    await waitFor(async () => (await store.get(record.id))?.status === "timeout", "timeout state was not retained");

    expect(fake.caller.timeline.append).toHaveBeenCalledWith(expect.objectContaining({
      id: record.rowId,
      data: expect.objectContaining({ runId: record.id }),
    }));
    expect(fake.helper.refresh).toHaveBeenCalled();
    expect(fake.agentCreate).not.toHaveBeenCalled();
    expect(fake.workspaceCreate).not.toHaveBeenCalled();
    expect((await store.get(record.id))?.helperAgentId).toBe("helper-1");
  });

  it("finishes a pending auto-archive after restart only when the helper is terminal", async () => {
    const store = await temporaryStore();
    const runningRecord = makeRunRecord({ helperAgentId: "helper-1", status: "done", keepHelperAvailable: false, answer: "Done." });
    await store.create(runningRecord);
    const fake = fakePaseo();
    const runningService = new DelegateService(store, async () => DEFAULT_SETTINGS);
    await runningService.ensureRecovered(fake.api);
    expect(fake.helper.archive).not.toHaveBeenCalled();
    expect((await store.get(runningRecord.id))?.helperArchived).toBe(false);

    const terminalStore = await temporaryStore();
    const terminalRecord = makeRunRecord({ helperAgentId: "helper-1", status: "error", keepHelperAvailable: false });
    await terminalStore.create(terminalRecord);
    fake.setHelperStatus("idle");
    const terminalService = new DelegateService(terminalStore, async () => DEFAULT_SETTINGS);
    await terminalService.ensureRecovered(fake.api);
    expect(fake.helper.archive).toHaveBeenCalledTimes(1);
    expect((await terminalStore.get(terminalRecord.id))?.helperArchived).toBe(true);
  });

  it("clears resolved permission details and resumes observing the existing helper", async () => {
    const store = await temporaryStore();
    const record = makeRunRecord({ helperAgentId: "helper-1", status: "permission", permissionDetails: "stale request" });
    await store.create(record);
    const fake = fakePaseo();
    const service = new DelegateService(store, async () => DEFAULT_SETTINGS);

    await service.ensureRecovered(fake.api);
    await waitFor(() => fake.helper.waitForFinish.mock.calls.length > 0, "resolved helper was not observed again");
    const resumed = await store.get(record.id);
    expect(resumed?.status).toBe("thinking");
    expect(resumed?.permissionDetails).toBeNull();
    expect(fake.agentCreate).not.toHaveBeenCalled();
    expect(fake.workspaceCreate).not.toHaveBeenCalled();
  });
});
