import { useRpc, useSettings, useTranslation, type PluginScreenProps } from "@getpaseo/plugin/client";
import { copyText, Markdown, ScrollView, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useState } from "react";
import { Pressable, Switch, Text, View } from "react-native";
import {
  archiveRunRpc,
  getRunRpc,
  listProfilesRpc,
  listQuickActionsRpc,
  listRunsRpc,
  removeQuickActionRpc,
  saveQuickActionRpc,
  startRunRpc,
  type ContextMode,
  type Preset,
  type ProfileChoice,
  type ProjectAccess,
  type ResponseLanguage,
  type QuickAction,
  type QuickActionConfig,
  type RunDetails,
  type RunSummary,
} from "../shared/contracts";
import { isRunActiveStatus, parseDelegateArgs, shouldPollRunStatus } from "../shared/run";
import { quickActionMatchesProfile } from "../shared/quick-actions";
import { delegateSettings } from "../shared/settings";
import { errorCodeKey } from "./error-key";
import { messages } from "./messages";

export interface DelegateScreenProps extends PluginScreenProps {
  getLocale(): string;
  getAgentUri(agentId: string): string;
}

const PRESETS: Preset[] = ["custom", "second-opinion", "explain", "research"];
const CONTEXT_MODES: ContextMode[] = ["whole-conversation", "assistant-answer", "last-n", "whole-conversation-with-tools", "last-n-with-tools"];
const ACCESS_MODES: ProjectAccess[] = ["context-only", "project"];
const RESPONSE_LANGUAGES: ResponseLanguage[] = ["auto", "interface", "en", "ru"];

export function DelegateScreen({ params, theme, layout, navigation, host, getLocale, getAgentUri }: DelegateScreenProps) {
  const { t } = useTranslation(messages);
  const toast = useToast();
  const listProfiles = useRpc(listProfilesRpc);
  const listQuickActions = useRpc(listQuickActionsRpc);
  const listRuns = useRpc(listRunsRpc);
  const getRun = useRpc(getRunRpc);
  const startRun = useRpc(startRunRpc);
  const archiveRun = useRpc(archiveRunRpc);
  const saveQuickAction = useRpc(saveQuickActionRpc);
  const removeQuickAction = useRpc(removeQuickActionRpc);
  const settings = useSettings(delegateSettings);
  const agentId = params.agentId ?? "";
  const [profiles, setProfiles] = useState<ProfileChoice[]>([]);
  const [usingFallback, setUsingFallback] = useState(false);
  const [providersLoading, setProvidersLoading] = useState(false);
  const [refreshingProfiles, setRefreshingProfiles] = useState(false);
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [quickActions, setQuickActions] = useState<QuickAction[]>([]);
  const [quickActionName, setQuickActionName] = useState("");
  const [savingQuickAction, setSavingQuickAction] = useState(false);
  const [selectedChoice, setSelectedChoice] = useState(params.choiceId ?? "");
  const [preset, setPreset] = useState<Preset>("custom");
  const [instruction, setInstruction] = useState(params.taskText ?? "");
  const [contextMode, setContextMode] = useState<ContextMode>("whole-conversation");
  const [contextLimitText, setContextLimitText] = useState("5");
  const [accessMode, setAccessMode] = useState<ProjectAccess>("project");
  const [responseLanguage, setResponseLanguage] = useState<ResponseLanguage>("auto");
  const [keepHelperAvailable, setKeepHelperAvailable] = useState(false);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [runId, setRunId] = useState(params.runId ?? "");
  const [details, setDetails] = useState<RunDetails | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  useEffect(() => {
    if (settings.status === "ready") setKeepHelperAvailable(settings.values.keepHelperAvailableByDefault);
  }, [settings.status, settings.status === "ready" ? settings.revision : ""]);

  useEffect(() => {
    setRunId(params.runId ?? "");
    setSelectedChoice(params.choiceId ?? "");
    if (params.taskText !== undefined) setInstruction(params.taskText);
  }, [params.agentId, params.runId, params.choiceId, params.taskText]);

  const refreshRuns = async () => {
    if (!agentId) return;
    const result = await listRuns({ agentId, locale: getLocale() });
    setRuns(result.runs);
  };

  const refreshQuickActions = async () => {
    if (!agentId) return;
    const result = await listQuickActions({ agentId, locale: getLocale() });
    setQuickActions(result.quickActions);
  };

  useEffect(() => {
    if (!agentId) {
      setLoading(false);
      setError(t("screen.chooseProfile"));
      return;
    }
    let active = true;
    setLoading(true);
    const quickActionsRequest = listQuickActions({ agentId, locale: getLocale() }).then(
      (result) => ({ result, failed: false }),
      () => ({ result: { quickActions: [] }, failed: true }),
    );
    Promise.all([
      listProfiles({ agentId, locale: getLocale() }),
      listRuns({ agentId, locale: getLocale() }),
      quickActionsRequest,
    ]).then(([profileResult, historyResult, quickActionResult]) => {
      if (!active) return;
      setProfiles(profileResult.profiles);
      setUsingFallback(profileResult.usingFallback);
      setProvidersLoading(profileResult.providersLoading);
      setRuns(historyResult.runs);
      setQuickActions(quickActionResult.result.quickActions);
      if (params.choiceId) setSelectedChoice(params.choiceId);
      if (params.commandArgs) {
        const parsed = parseDelegateArgs(params.commandArgs, profileResult.profiles);
        if (parsed.choiceId) setSelectedChoice(parsed.choiceId);
        if (parsed.taskText) setInstruction(parsed.taskText);
      }
      setError(quickActionResult.failed ? t("errors.quickActionFailed") : "");
    }).catch(() => {
      if (active) setError(t("errors.loadFailed"));
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [agentId, params.choiceId, params.commandArgs, getLocale, listProfiles, listQuickActions, listRuns]);

  const refreshProfiles = async () => {
    if (!agentId) return;
    setRefreshingProfiles(true);
    try {
      const result = await listProfiles({ agentId, refreshProviders: true, locale: getLocale() });
      setProfiles(result.profiles);
      setUsingFallback(result.usingFallback);
      setProvidersLoading(result.providersLoading);
      if (!result.profiles.some((profile) => profile.id === selectedChoice)) setSelectedChoice("");
      setError("");
    } catch {
      setError(t("errors.profilesFailed"));
    } finally {
      setRefreshingProfiles(false);
    }
  };

  useEffect(() => {
    if (!agentId || !runId) {
      setDetails(null);
      return;
    }
    let active = true;
    let inFlight = false;
    setDetailLoading(true);
    const refresh = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const [{ run }, history] = await Promise.all([
          getRun({ agentId, runId, locale: getLocale() }),
          listRuns({ agentId, locale: getLocale() }),
        ]);
        if (active) {
          setDetails(run);
          setRuns(history.runs);
          setError("");
        }
      } catch {
        if (active && !details) setError(t("errors.detailsFailed"));
      } finally {
        inFlight = false;
        if (active) setDetailLoading(false);
      }
    };
    void refresh();
    const shouldPoll = !details || details.id !== runId || shouldPollRunStatus(details.status);
    const timer = shouldPoll ? setInterval(() => void refresh(), 2_000) : null;
    return () => {
      active = false;
      if (timer) clearInterval(timer);
    };
  }, [agentId, runId, getLocale, getRun, listRuns, details?.id, details?.status]);

  const currentConfig = (): QuickActionConfig => {
    const choice = profiles.find((profile) => profile.id === selectedChoice);
    const usesContextLimit = contextMode === "last-n" || contextMode === "last-n-with-tools";
    return {
      choiceId: selectedChoice,
      provider: choice?.provider ?? "",
      model: choice?.model ?? "",
      providerModel: choice?.providerModel ?? "",
      preset,
      instruction,
      contextMode,
      contextLimit: usesContextLimit ? Number(contextLimitText) : 5,
      accessMode,
      responseLanguage,
      keepHelperAvailable,
    };
  };

  const canStartConfig = (config: QuickActionConfig) => {
    const usesContextLimit = config.contextMode === "last-n" || config.contextMode === "last-n-with-tools";
    if (config.preset === "custom" && !config.instruction.trim()) return false;
    return !usesContextLimit || (Number.isInteger(config.contextLimit) && config.contextLimit >= 1 && config.contextLimit <= 1000);
  };

  const start = async (config = currentConfig()) => {
    const selectedProfile = profiles.find((profile) => quickActionMatchesProfile(config, profile));
    if (!selectedProfile || !canStartConfig(config) || submitting) return;
    setSubmitting(true);
    setError("");
    try {
      const result = await startRun({
        agentId,
        choice: selectedProfile,
        preset: config.preset,
        instruction: config.instruction,
        contextMode: config.contextMode,
        contextLimit: config.contextLimit,
        accessMode: config.accessMode,
        responseLanguage: config.responseLanguage,
        keepHelperAvailable: config.keepHelperAvailable,
        locale: getLocale(),
      });
      const id = result.rowId.startsWith("run-") ? result.rowId.slice(4) : result.rowId;
      setRunId(id);
      setDetails(null);
      await refreshRuns();
      try {
        await refreshQuickActions();
      } catch {
        setError(t("errors.quickActionFailed"));
      }
      toast.show(t("screen.taskStarted"), { variant: "success" });
    } catch {
      setError(t("errors.startFailed"));
    } finally {
      setSubmitting(false);
    }
  };

  const saveCurrentQuickAction = async () => {
    const name = quickActionName.trim();
    const config = currentConfig();
    if (!name || name.length > 48 || !profiles.some((profile) => quickActionMatchesProfile(config, profile)) || !canStartConfig(config)) return;
    setSavingQuickAction(true);
    setError("");
    try {
      await saveQuickAction({ agentId, name, config });
      await refreshQuickActions();
      setQuickActionName("");
      toast.show(t("quickActions.saved"), { variant: "success" });
    } catch {
      setError(t("errors.quickActionFailed"));
    } finally {
      setSavingQuickAction(false);
    }
  };

  const deleteQuickAction = async (action: QuickAction) => {
    try {
      await removeQuickAction({ agentId, id: action.id });
      await refreshQuickActions();
    } catch {
      setError(t("errors.quickActionFailed"));
    }
  };

  const archive = async () => {
    if (!details || !agentId) return;
    try {
      const result = await archiveRun({ agentId, runId: details.id, locale: getLocale() });
      if (!result.archived) {
        setError(t("screen.archiveFailed"));
        return;
      }
      const refreshed = await getRun({ agentId, runId: details.id, locale: getLocale() });
      setDetails(refreshed.run);
      await refreshRuns();
      toast.show(t("screen.archived"), { variant: "success" });
    } catch {
      setError(t("errors.archiveFailed"));
    }
  };

  const copyAnswer = async () => {
    if (!details?.answer) return;
    try {
      await copyText(details.answer);
      toast.show(t("screen.copied"), { variant: "success" });
    } catch {
      toast.error(t("screen.copyFailed"));
    }
  };

  const copyHelperLink = async () => {
    const helperAgentId = details?.helperAgentId;
    if (!helperAgentId || details?.helperArchived) return;
    try {
      await copyText(getAgentUri(helperAgentId));
      toast.show(t("screen.copied"), { variant: "success" });
    } catch {
      toast.error(t("screen.copyHelperLinkFailed"));
    }
  };

  const openHelper = () => {
    if (!details?.helperAgentId || details.helperArchived || !navigation?.openAgent) return;
    navigation.openAgent({ agentId: details.helperAgentId, serverId: host.id });
  };

  const styles = createStyles(theme, layout.compact);

  if (runId) {
    return (
      <ScrollView style={styles.root} contentContainerStyle={styles.content}>
        <Pressable accessibilityRole="button" onPress={() => setRunId("")} style={styles.secondaryButton}>
          <Text style={styles.buttonText}>{t("screen.backToPicker")}</Text>
        </Pressable>
        {detailLoading && !details ? <Text style={styles.muted}>{t("screen.loading")}</Text> : null}
        {details ? (
          <>
            <Text style={styles.title}>{t("screen.details")}</Text>
            <Text style={styles.meta}>{details.profileName} · {details.providerModel}</Text>
            <Text style={styles.meta}>{t(`status.${details.status}`)} · {t(details.accessMode === "context-only" ? "accessMode.contextOnly" : "accessMode.project")}</Text>
            {details.directAnswer ? <Text style={styles.meta}>{t("screen.directAnswer")}</Text> : null}
            {details.helperAgentId && !details.helperArchived ? (
              <View style={styles.helperActions}>
                <Pressable accessibilityRole="button" onPress={openHelper} style={styles.helperPrimaryButton}>
                  <Text style={styles.helperPrimaryButtonText}>{t("screen.openHelper")}</Text>
                </Pressable>
                <Pressable accessibilityRole="button" onPress={() => void copyHelperLink()} style={styles.helperSecondaryButton}>
                  <Text style={styles.buttonText}>{t("screen.copyHelperLink")}</Text>
                </Pressable>
              </View>
            ) : null}
            {details.effectiveMode ? <Text style={styles.meta}>{t("screen.effectiveMode")}: {details.effectiveMode}</Text> : null}
            {details.accessMode === "context-only" ? <Text style={styles.muted}>{t("screen.contextOnlyNote")}</Text> : null}
            {details.status === "permission" ? <Text style={styles.warning}>{t("screen.permissionAction")}</Text> : null}
            {details.permissionDetails ? <Text selectable style={styles.body}>{t("screen.permissionDetails")}: {details.permissionDetails}</Text> : null}
            {details.status === "timeout" ? <Text style={styles.warning}>{t("screen.timeoutAction")}</Text> : null}
            {details.accessMode === "context-only" && !details.effectiveMode ? <Text style={styles.muted}>{t("screen.noRestrictedMode")}</Text> : null}
            {details.errorCode ? <Text style={styles.errorText}>{t(errorCodeKey(details.errorCode))}</Text> : null}
            {details.error ? <Text selectable style={styles.errorText}>{details.error}</Text> : null}
            {details.answer ? (
              <View style={styles.card}>
                <Text style={styles.sectionTitle}>{t("screen.answer")}</Text>
                <Markdown>{details.answer}</Markdown>
                <Pressable accessibilityRole="button" onPress={() => void copyAnswer()} style={styles.secondaryButton}>
                  <Text style={styles.buttonText}>{t("screen.copy")}</Text>
                </Pressable>
              </View>
            ) : null}
            <Text style={styles.sectionTitle}>{t("screen.prompt")}</Text>
            <Text selectable style={styles.body}>{details.prompt}</Text>
            {details.contextText ? <><Text style={styles.sectionTitle}>{t("screen.contextText")}</Text><Text selectable style={styles.body}>{details.contextText}</Text></> : null}
            {details.helperAgentId && !details.helperArchived && ["done", "error"].includes(details.status) ? (
              <Pressable accessibilityRole="button" onPress={() => void archive()} style={styles.secondaryButton}>
                <Text style={styles.buttonText}>{t("screen.archiveHelper")}</Text>
              </Pressable>
            ) : null}
          </>
        ) : null}
        {error ? <Text selectable style={styles.errorText}>{error}</Text> : null}
      </ScrollView>
    );
  }

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content}>
      <Text style={styles.title}>{t("screen.picker")}</Text>
      <View style={styles.group}>
        <Text style={styles.sectionTitle}>{t("quickActions.title")}</Text>
        {!loading && !quickActions.length ? <Text style={styles.muted}>{t("quickActions.empty")}</Text> : null}
        {quickActions.map((action) => {
          const available = profiles.some((profile) => quickActionMatchesProfile(action.config, profile));
          return (
            <View key={action.id} style={styles.quickActionRow}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${t("quickActions.launch")}: ${action.name}`}
                accessibilityHint={t("quickActions.launchHint")}
                accessibilityState={{ disabled: !available || loading || submitting }}
                disabled={!available || loading || submitting}
                onPress={() => void start(action.config)}
                style={[styles.quickActionLaunch, (!available || loading || submitting) && styles.disabled]}
              >
                <View style={styles.optionMain}>
                  <Text style={styles.optionText}>{action.name}</Text>
                  <Text style={styles.optionNote}>
                    {available ? t(action.source === "automatic" ? "quickActions.automatic" : "quickActions.manual") : t("quickActions.profileUnavailable")}
                  </Text>
                </View>
                <Text style={styles.optionText}>›</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${t("quickActions.remove")}: ${action.name}`}
                onPress={() => void deleteQuickAction(action)}
                style={styles.quickActionRemove}
              >
                <Text style={styles.quickActionRemoveText}>×</Text>
              </Pressable>
            </View>
          );
        })}
      </View>
      {usingFallback && profiles.length ? <Text style={styles.muted}>{t("screen.fallbackNotice")}</Text> : null}
      {loading ? <Text style={styles.muted}>{t("screen.loading")}</Text> : null}
      {!loading && !profiles.length ? (
        <>
          <Text style={styles.muted}>{usingFallback && providersLoading ? t("screen.providersLoading") : t("screen.noProfiles")}</Text>
          <Pressable accessibilityRole="button" disabled={refreshingProfiles} onPress={() => void refreshProfiles()} style={styles.secondaryButton}>
            <Text style={styles.buttonText}>{refreshingProfiles ? t("screen.loading") : t("screen.refreshProviders")}</Text>
          </Pressable>
        </>
      ) : null}
      {profiles.length ? (
        <OptionGroup
          label={t("screen.profiles")}
          value={selectedChoice}
          emptyLabel={t("screen.chooseValue")}
          options={profiles.map((profile) => ({ value: profile.id, label: `${profile.name} · ${profile.providerModel}`, note: profile.notes }))}
          onChange={setSelectedChoice}
          styles={styles}
          defaultExpanded
        />
      ) : null}
      {!loading && providersLoading && profiles.length ? (
        <View style={styles.switchRow}>
          <Text style={styles.muted}>{t("screen.providersLoading")}</Text>
          <Pressable accessibilityRole="button" disabled={refreshingProfiles} onPress={() => void refreshProfiles()} style={styles.secondaryButton}>
            <Text style={styles.buttonText}>{refreshingProfiles ? t("screen.loading") : t("screen.refreshProviders")}</Text>
          </Pressable>
        </View>
      ) : null}
      <View style={styles.group}>
        <Text style={styles.sectionTitle}>{t("screen.task")}</Text>
        <OptionGroup
          label={t("screen.preset")}
          value={preset}
          options={PRESETS.map((value) => ({ value, label: t(presetKey(value)) }))}
          onChange={(value) => setPreset(value as Preset)}
          styles={styles}
          inline
        />
        <Text style={styles.fieldLabel}>{t(preset === "custom" ? "screen.instruction" : "screen.instructionOptional")}</Text>
        <TextInput
          accessibilityLabel={t("screen.instruction")}
          multiline
          value={instruction}
          onChangeText={setInstruction}
          placeholder={t("screen.instructionPlaceholder")}
          placeholderTextColor={theme.colors.foregroundMuted}
          style={styles.textInput}
        />
        {preset === "custom" && !instruction.trim() ? <Text style={styles.errorText}>{t("screen.customRequired")}</Text> : null}
      </View>
      {error ? <Text selectable style={styles.errorText}>{error}</Text> : null}
      <Pressable
        accessibilityRole="button"
        disabled={loading || submitting || !selectedChoice || (preset === "custom" && !instruction.trim()) || ((contextMode === "last-n" || contextMode === "last-n-with-tools") && (!Number.isInteger(Number(contextLimitText)) || Number(contextLimitText) < 1 || Number(contextLimitText) > 1000))}
        onPress={() => void start()}
        style={[styles.primaryButton, (loading || submitting || !selectedChoice || (preset === "custom" && !instruction.trim()) || ((contextMode === "last-n" || contextMode === "last-n-with-tools") && (!Number.isInteger(Number(contextLimitText)) || Number(contextLimitText) < 1 || Number(contextLimitText) > 1000))) && styles.disabled]}
      >
        <Text style={styles.primaryButtonText}>{submitting ? t("screen.starting") : t("screen.start")}</Text>
      </Pressable>
      <View style={styles.switchRow}>
        <Text style={[styles.body, styles.keepHelperLabel]}>{t("screen.keepHelper")}</Text>
        <Switch value={keepHelperAvailable} onValueChange={setKeepHelperAvailable} />
      </View>
      <Text style={styles.sectionTitle}>{t("screen.optionalSettings")}</Text>
      <OptionGroup label={t("screen.context")} value={contextMode} options={CONTEXT_MODES.map((value) => ({ value, label: t(`contextMode.${value}`) }))} onChange={(value) => setContextMode(value as ContextMode)} styles={styles} />
      {contextMode === "last-n" || contextMode === "last-n-with-tools" ? (
        <View style={styles.group}>
          <Text style={styles.sectionTitle}>{t("screen.contextLimit")}</Text>
          <TextInput
            accessibilityLabel={t("screen.contextLimit")}
            keyboardType="number-pad"
            value={contextLimitText}
            onChangeText={setContextLimitText}
            placeholder="5"
            placeholderTextColor={theme.colors.foregroundMuted}
            style={styles.singleLineInput}
          />
          {(!Number.isInteger(Number(contextLimitText)) || Number(contextLimitText) < 1 || Number(contextLimitText) > 1000) ? <Text style={styles.errorText}>{t("screen.contextLimitError")}</Text> : null}
        </View>
      ) : null}
      <OptionGroup label={t("screen.access")} value={accessMode} options={ACCESS_MODES.map((value) => ({ value, label: t(value === "context-only" ? "accessMode.contextOnly" : "accessMode.project") }))} onChange={(value) => setAccessMode(value as ProjectAccess)} styles={styles} />
      {accessMode === "context-only" ? <Text style={styles.muted}>{t("screen.contextOnlyNote")}</Text> : null}
      <OptionGroup label={t("screen.responseLanguage")} value={responseLanguage} options={RESPONSE_LANGUAGES.map((value) => ({ value, label: t(`language.${value}`) }))} onChange={(value) => setResponseLanguage(value as ResponseLanguage)} styles={styles} />
      <View style={styles.group}>
        <Text style={styles.sectionTitle}>{t("quickActions.saveCurrentTitle")}</Text>
        <TextInput
          accessibilityLabel={t("quickActions.name")}
          autoCapitalize="sentences"
          value={quickActionName}
          onChangeText={setQuickActionName}
          maxLength={48}
          placeholder={t("quickActions.namePlaceholder")}
          placeholderTextColor={theme.colors.foregroundMuted}
          style={styles.singleLineInput}
        />
        <Pressable
          accessibilityRole="button"
          disabled={loading || savingQuickAction || !quickActionName.trim() || !profiles.some((profile) => quickActionMatchesProfile(currentConfig(), profile)) || !canStartConfig(currentConfig())}
          onPress={() => void saveCurrentQuickAction()}
          style={[styles.secondaryButton, (loading || savingQuickAction || !quickActionName.trim() || !profiles.some((profile) => quickActionMatchesProfile(currentConfig(), profile)) || !canStartConfig(currentConfig())) && styles.disabled]}
        >
          <Text style={styles.buttonText}>{savingQuickAction ? t("screen.loading") : t("quickActions.saveCurrent")}</Text>
        </Pressable>
      </View>
      <Text style={styles.sectionTitle}>{t("screen.history")}</Text>
      {!runs.length ? <Text style={styles.muted}>{t("screen.historyEmpty")}</Text> : null}
      {runs.map((run) => (
        <Pressable key={run.id} accessibilityRole="button" onPress={() => setRunId(run.id)} style={styles.historyRow}>
          <Text style={styles.body}>{run.profileName} · {t(`status.${run.status}`)}</Text>
          <Text numberOfLines={2} style={styles.muted}>
            {run.answerPreview || (run.errorCode ? t(errorCodeKey(run.errorCode)) : run.error || run.providerModel)}{run.answerTruncated ? ` · ${t("timeline.answerTruncated")}` : ""}
          </Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

function OptionGroup({
  label,
  value,
  emptyLabel,
  options,
  onChange,
  styles,
  defaultExpanded = false,
  inline = false,
}: {
  label: string;
  value: string;
  emptyLabel?: string;
  options: readonly { value: string; label: string; note?: string }[];
  onChange(value: string): void;
  styles: ReturnType<typeof createStyles>;
  defaultExpanded?: boolean;
  inline?: boolean;
}) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const selected = options.find((option) => option.value === value);
  return (
    <View style={inline ? styles.inlineGroup : styles.group}>
      <Text style={inline ? styles.fieldLabel : styles.sectionTitle}>{label}</Text>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded }} onPress={() => setExpanded((current) => !current)} style={styles.optionSummary}>
      <Text numberOfLines={1} style={styles.optionText}>{selected?.label ?? emptyLabel ?? ""}</Text>
        <Text style={styles.muted}>{expanded ? "⌃" : "⌄"}</Text>
      </Pressable>
      {expanded ? (
        <View style={styles.optionList}>
          {options.map((option) => (
            <Pressable
              key={option.value}
              accessibilityRole="button"
              accessibilityState={{ selected: option.value === value }}
              onPress={() => { onChange(option.value); setExpanded(false); }}
              style={[styles.option, option.value === value && styles.optionSelected]}
            >
              <View style={styles.optionContent}>
                <View style={styles.optionMain}>
                  <Text style={[styles.optionText, option.value === value && styles.optionTextSelected]}>{option.label}</Text>
                  {option.note ? <Text style={styles.optionNote}>{option.note}</Text> : null}
                </View>
                {option.value === value ? <Text style={styles.optionCheck}>✓</Text> : null}
              </View>
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
}

function createStyles(theme: PluginScreenProps["theme"], compact: boolean) {
  return {
    root: { flex: 1, backgroundColor: theme.colors.surface0 },
    content: { padding: compact ? 14 : 24, gap: 16, paddingBottom: 36 },
    title: { color: theme.colors.foreground, fontSize: compact ? 21 : 25, fontWeight: "700" as const },
    sectionTitle: { color: theme.colors.foreground, fontSize: 15, fontWeight: "600" as const },
    body: { color: theme.colors.foreground, fontSize: 14, lineHeight: 20 },
    keepHelperLabel: { flex: 1, minWidth: 0 },
    meta: { color: theme.colors.foregroundMuted, fontSize: 13 },
    muted: { color: theme.colors.foregroundMuted, fontSize: 13, lineHeight: 18 },
    warning: { color: theme.colors.statusWarning, fontSize: 14 },
    errorText: { color: theme.colors.statusDanger, fontSize: 13, lineHeight: 18 },
    group: { gap: 10, padding: 12, borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surface1, borderRadius: 10 },
    inlineGroup: { gap: 8 },
    fieldLabel: { color: theme.colors.foreground, fontSize: 13, fontWeight: "600" as const },
    optionList: { gap: 6, padding: 6, borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surface0, borderRadius: 9 },
    optionSummary: { flexDirection: "row" as const, alignItems: "center" as const, justifyContent: "space-between" as const, gap: 10, borderWidth: 1.5, borderColor: theme.colors.foregroundMuted, backgroundColor: theme.colors.surface0, borderRadius: 8, padding: 11 },
    option: { borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surface1, borderRadius: 8, padding: 10 },
    optionSelected: { borderColor: theme.colors.foregroundMuted, backgroundColor: theme.colors.surface2 },
    optionContent: { flexDirection: "row" as const, alignItems: "center" as const, gap: 10 },
    optionMain: { flex: 1, gap: 4 },
    optionCheck: { color: theme.colors.foreground, fontSize: 16, fontWeight: "700" as const },
    optionText: { color: theme.colors.foreground, fontSize: 13 },
    optionTextSelected: { fontWeight: "600" as const },
    optionNote: { color: theme.colors.foregroundMuted, fontSize: 12, marginTop: 4 },
    textInput: { minHeight: 110, padding: 12, borderRadius: 8, borderWidth: 1.5, borderColor: theme.colors.foregroundMuted, color: theme.colors.foreground, backgroundColor: theme.colors.surface0, textAlignVertical: "top" as const },
    singleLineInput: { minHeight: 42, paddingHorizontal: 12, borderRadius: 8, borderWidth: 1.5, borderColor: theme.colors.foregroundMuted, color: theme.colors.foreground, backgroundColor: theme.colors.surface0 },
    switchRow: { flexDirection: "row" as const, alignItems: "center" as const, justifyContent: "space-between" as const, gap: 16, borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surface1, borderRadius: 10, padding: 12 },
    quickActionRow: { flexDirection: "row" as const, alignItems: "stretch" as const, gap: 8 },
    quickActionLaunch: { flex: 1, minWidth: 0, flexDirection: "row" as const, alignItems: "center" as const, justifyContent: "space-between" as const, gap: 10, padding: 11, borderWidth: 1, borderColor: theme.colors.border, borderRadius: 8, backgroundColor: theme.colors.surface0 },
    quickActionRemove: { width: 42, alignItems: "center" as const, justifyContent: "center" as const, borderWidth: 1, borderColor: theme.colors.border, borderRadius: 8, backgroundColor: theme.colors.surface0 },
    quickActionRemoveText: { color: theme.colors.foreground, fontSize: 22, lineHeight: 24 },
    card: { gap: 10, borderWidth: 1, borderColor: theme.colors.border, borderRadius: 10, padding: 14, backgroundColor: theme.colors.surface1 },
    primaryButton: { padding: 13, borderRadius: 8, backgroundColor: theme.colors.accent },
    primaryButtonText: { textAlign: "center" as const, fontWeight: "600" as const, color: theme.colors.accentForeground },
    secondaryButton: { padding: 11, borderRadius: 8, borderWidth: 1, borderColor: theme.colors.border, alignSelf: "flex-start" as const },
    helperActions: { flexDirection: "row" as const, flexWrap: "wrap" as const, alignItems: "flex-start" as const, gap: 8 },
    helperPrimaryButton: { paddingVertical: compact ? 8 : 10, paddingHorizontal: compact ? 10 : 13, borderRadius: 8, backgroundColor: theme.colors.accent },
    helperPrimaryButtonText: { textAlign: "center" as const, fontWeight: "600" as const, color: theme.colors.accentForeground },
    helperSecondaryButton: { paddingVertical: compact ? 7 : 9, paddingHorizontal: compact ? 10 : 12, borderRadius: 8, borderWidth: 1, borderColor: theme.colors.border, alignSelf: "flex-start" as const },
    buttonText: { color: theme.colors.foreground, fontWeight: "600" as const },
    disabled: { opacity: 0.5 },
    historyRow: { gap: 4, padding: 12, borderWidth: 1, borderColor: theme.colors.border, borderRadius: 8, backgroundColor: theme.colors.surface1 },
  };
}

function presetKey(preset: Preset): "preset.secondOpinion" | "preset.explain" | "preset.research" | "preset.custom" {
  if (preset === "second-opinion") return "preset.secondOpinion";
  return `preset.${preset}`;
}

