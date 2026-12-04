import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  archiveRunRpc,
  getRunRpc,
  listProfilesRpc,
  listQuickActionsRpc,
  listRunsRpc,
  removeQuickActionRpc,
  saveQuickActionRpc,
  startRunRpc,
} from "./shared/contracts";
import { DEFAULT_SETTINGS, delegateSettings } from "./shared/settings";
import { DelegateService } from "./server/service";

export default function contribute(server: PluginServerContext) {
  const settings = server.registerSettings(delegateSettings);
  const service = new DelegateService(undefined, async () => {
    const state = await settings.read();
    return state.status === "ready" ? state.values : DEFAULT_SETTINGS;
  });

  server.handle(listProfilesRpc, async ({ agentId, refreshProviders }, { paseo }) => service.profiles(paseo, agentId, refreshProviders));
  server.handle(listRunsRpc, async ({ agentId }, { paseo }) => ({ runs: await service.list(paseo, agentId) }));
  server.handle(listQuickActionsRpc, async () => ({ quickActions: await service.quickActions() }));
  server.handle(saveQuickActionRpc, async ({ name, config }) => ({ quickAction: await service.saveQuickAction(name, config) }));
  server.handle(removeQuickActionRpc, async ({ id }) => ({ removed: await service.removeQuickAction(id) }));
  server.handle(getRunRpc, async ({ agentId, runId }, { paseo }) => ({ run: await service.details(paseo, agentId, runId) }));
  server.handle(startRunRpc, async (input, { paseo }) => service.start(paseo, input));
  server.handle(archiveRunRpc, async ({ agentId, runId }, { paseo }) => ({ archived: await service.archive(paseo, agentId, runId) }));

  server.addHook("agent.turn.before", (_event, { paseo }) => service.ensureRecovered(paseo));
  server.addHook("agent.create.after", async (_event, { paseo }) => { void service.ensureRecovered(paseo); });
  server.addHook("agent.open.before", async (_event, { paseo }) => { void service.ensureRecovered(paseo); });
  server.addHook("agent.turn.after", ({ agent }, { paseo }) => service.helperTurnAfter(paseo, agent.id));
  server.addHook("agent.permission.after", ({ agent }, { paseo }) => service.helperTurnAfter(paseo, agent.id));

  return () => {};
}
