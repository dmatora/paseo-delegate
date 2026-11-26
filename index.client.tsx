import { settingsRpc } from "@getpaseo/plugin";
import type { PluginButtonRegistration, PluginClientContext, PluginScreenProps, PluginSurfaceProps, PluginTimelineItemProps } from "@getpaseo/plugin/client";
import { DelegateScreen } from "./client/delegate-screen";
import { messages } from "./client/messages";
import { DelegateSettingsScreen } from "./client/settings-screen";
import { TimelineCard } from "./client/timeline-card";
import { timelineDataSchema, type TimelineData } from "./shared/contracts";
import { delegateSettings } from "./shared/settings";

const RESERVED_ALIASES = new Set(["delegate"]);

export default function contribute(client: PluginClientContext) {
  let aliasCleanup: (() => void) | null = null;
  let registeredAlias = "";
  const lifetime = new AbortController();
  const pills = new Map<string, PluginButtonRegistration>();
  let stopPillSubscription: (() => void) | null = null;
  const getLocale = () => client.i18n.locale;
  const getAgentUri = (helperAgentId: string): string => {
    const { serverId, agentId } = client.paseo.agents.ref(helperAgentId).address;
    return `paseo://h/${encodeURIComponent(serverId)}/agent/${encodeURIComponent(agentId)}`;
  };

  const syncAlias = (alias: string) => {
    const normalized = alias.trim();
    if (registeredAlias === normalized) return;
    aliasCleanup?.();
    aliasCleanup = null;
    registeredAlias = normalized;
    if (!normalized || RESERVED_ALIASES.has(normalized)) return;
    aliasCleanup = client.addSlashCommand({
      name: normalized,
      context: "agent",
      description: messages.message("command.description"),
      argumentHint: messages.message("command.argumentHint"),
      onSubmit: ({ agent, args, openScreen }) => openScreen({
        screenId: "paseo-delegate-main",
        params: { agentId: agent.id, ...(args.trim() ? { commandArgs: args } : {}) },
      }),
    });
  };

  const Screen = (props: PluginScreenProps) => <DelegateScreen {...props} getLocale={getLocale} getAgentUri={getAgentUri} />;
  const SettingsScreen = (props: PluginSurfaceProps) => <DelegateSettingsScreen {...props} syncAlias={syncAlias} />;
  const TimelineRenderer = (props: PluginTimelineItemProps<TimelineData>) => (
    <TimelineCard {...props} openDetails={client.openScreen} getLocale={getLocale} />
  );

  const removeScreen = client.addScreen({ id: "paseo-delegate-main", title: messages.message("screen.title"), Component: Screen });
  const removeSettings = client.addSettingsScreen({
    id: "paseo-delegate-settings",
    title: messages.message("screen.settings"),
    icon: "Settings2",
    Component: SettingsScreen,
  });
  const removeCommand = client.addSlashCommand({
    name: "delegate",
    context: "agent",
    description: messages.message("command.description"),
    argumentHint: messages.message("command.argumentHint"),
    onSubmit: ({ agent, args, openScreen }) => openScreen({
      screenId: "paseo-delegate-main",
      params: { agentId: agent.id, ...(args.trim() ? { commandArgs: args } : {}) },
    }),
  });
  const removeRenderer = client.addTimelineRenderer({
    kind: "paseo-delegate-run",
    version: 1,
    schema: timelineDataSchema,
    Component: TimelineRenderer,
  });
  const removePills = () => {
    for (const pill of pills.values()) pill.remove();
    pills.clear();
  };
  const registerPill = (agent: { id: string; workspaceId?: string | null }) => {
    pills.get(agent.id)?.remove();
    pills.delete(agent.id);
    const workspaceId = agent.workspaceId;
    if (lifetime.signal.aborted || !workspaceId) return;
    pills.set(agent.id, client.addComposerPill({
      id: "paseo-delegate-pill",
      workspaceId,
      agentId: agent.id,
      button: {
        title: messages.message("composer.open"),
        label: messages.message("composer.open"),
        icon: "Sparkles",
        behavior: {
          kind: "action",
          onPress: () => client.openScreen({ screenId: "paseo-delegate-main", params: { agentId: agent.id } }),
        },
      },
    }));
  };

  void client.paseo.agents.list({ subscribe: {}, signal: lifetime.signal }).then(({ subscription }) => {
    if (lifetime.signal.aborted) {
      void subscription.release();
      return;
    }
    stopPillSubscription = subscription.subscribe({
      snapshot: ({ entries }) => {
        removePills();
        for (const { agent } of entries) registerPill(agent);
      },
      update: (message) => {
        if (message.type !== "agent_update") return;
        const update = message.payload;
        if (update.kind === "upsert") {
          registerPill(update.agent);
          return;
        }
        pills.get(update.agentId)?.remove();
        pills.delete(update.agentId);
      },
    });
  }).catch((error: unknown) => {
    if (!lifetime.signal.aborted) console.error("[paseo-delegate] agent list subscription failed", error instanceof Error ? error.message : String(error));
  });

  void client.rpc(settingsRpc(delegateSettings.id).read, {}).then((result) => {
    if (result.status !== "ready") return;
    const parsed = delegateSettings.schema.safeParse(result.values);
    if (parsed.success) syncAlias(parsed.data.commandAlias);
  }).catch(() => undefined);

  return () => {
    removeScreen();
    removeSettings();
    removeCommand();
    removeRenderer();
    lifetime.abort();
    stopPillSubscription?.();
    removePills();
    aliasCleanup?.();
  };
}
