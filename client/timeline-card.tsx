import { useRpc, useTranslation, type PluginTimelineItemProps } from "@getpaseo/plugin/client";
import { copyText, Markdown, useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { getRunRpc, type RunDetails, type TimelineData } from "../shared/contracts";
import { isRunActiveStatus, shouldPollRunStatus } from "../shared/run";
import { messages } from "./messages";

export function TimelineCard({ item, agentId, theme, layout, openDetails, getLocale }: PluginTimelineItemProps<TimelineData> & {
  openDetails(input: { screenId: string; params: Record<string, string> }): void;
  getLocale(): string;
}) {
  const { t } = useTranslation(messages);
  const toast = useToast();
  const getRun = useRpc(getRunRpc);
  const data = item.data;
  const active = isRunActiveStatus(data.status);
  const [now, setNow] = useState(Date.now());
  const [requestExpanded, setRequestExpanded] = useState(false);
  const [requestLoading, setRequestLoading] = useState(false);
  const [details, setDetails] = useState<RunDetails | null>(null);
  const [copying, setCopying] = useState(false);

  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [active, data.createdAt]);

  const toggleRequest = () => {
    if (requestExpanded) {
      setRequestExpanded(false);
      return;
    }
    setRequestExpanded(true);
  };

  const copyAnswer = async () => {
    setCopying(true);
    try {
      const result = await getRun({ agentId, runId: data.runId, locale: getLocale() });
      setDetails(result.run);
      if (!result.run.answer) {
        toast.error(t("screen.copyFailed"));
        return;
      }
      await copyText(result.run.answer);
      toast.show(t("screen.copied"), { variant: "success" });
    } catch {
      toast.error(t("errors.detailsFailed"));
    } finally {
      setCopying(false);
    }
  };

  useEffect(() => {
    if (!requestExpanded) return;
    let mounted = true;
    let inFlight = false;
    let errorShown = false;
    const refresh = async () => {
      if (inFlight) return;
      inFlight = true;
      setRequestLoading(true);
      try {
        const result = await getRun({ agentId, runId: data.runId, locale: getLocale() });
        if (mounted) setDetails(result.run);
      } catch {
        if (mounted && !errorShown) {
          toast.error(t("errors.detailsFailed"));
          errorShown = true;
        }
      } finally {
        inFlight = false;
        if (mounted) setRequestLoading(false);
      }
    };
    void refresh();
    const timer = shouldPollRunStatus(data.status) ? setInterval(() => void refresh(), 2_000) : null;
    return () => {
      mounted = false;
      if (timer) clearInterval(timer);
    };
  }, [requestExpanded, active, data.status, agentId, data.runId, getLocale, getRun, t, toast]);

  const styles = {
    root: { gap: 8, padding: layout.compact ? 12 : 14, borderRadius: 10, borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surface1 },
    title: { color: theme.colors.foreground, fontWeight: "700" as const, fontSize: 15 },
    meta: { color: theme.colors.foregroundMuted, fontSize: 12 },
    body: { color: theme.colors.foreground, fontSize: 13, lineHeight: 18 },
    button: { alignSelf: "flex-start" as const, paddingVertical: 8, paddingHorizontal: 10, borderRadius: 7, backgroundColor: theme.colors.accent },
    secondaryButton: { alignSelf: "flex-start" as const, paddingVertical: 7, paddingHorizontal: 9, borderRadius: 7, borderWidth: 1, borderColor: theme.colors.border },
    buttonText: { color: theme.colors.accentForeground, fontWeight: "600" as const },
    secondaryText: { color: theme.colors.foreground, fontWeight: "600" as const },
    disclosure: { gap: 6, padding: 10, borderRadius: 8, backgroundColor: theme.colors.surface0 },
  };
  const fullAnswer = details?.id === data.runId ? details.answer : null;
  const hasFullAnswer = fullAnswer !== null;
  const answer = data.status === "done"
    ? hasFullAnswer ? fullAnswer : data.answerPreview
    : data.errorPreview;
  const elapsedSeconds = Math.max(0, Math.floor((now - Date.parse(data.createdAt)) / 1_000));

  return (
    <View style={styles.root}>
      <Text style={styles.title}>{t("timeline.title")}: {data.profileName}</Text>
      <Text style={styles.meta}>{data.providerModel} · {t(statusKey(data.status))} · {t(data.accessMode === "context-only" ? "accessMode.contextOnly" : "accessMode.project")} · {t(presetKey(data.preset))}</Text>
      {active ? <Text style={styles.meta}>{t("timeline.elapsed")} {elapsedSeconds} {t("timeline.seconds")}</Text> : null}
      {data.directAnswer ? <Text style={styles.meta}>{t("screen.directAnswer")}</Text> : null}
      {data.status === "permission" ? <Text style={styles.meta}>{t("screen.permissionAction")}</Text> : null}
      {data.status === "timeout" ? <Text style={styles.meta}>{t("screen.timeoutAction")}</Text> : null}
      {data.accessMode === "context-only" ? <Text style={styles.meta}>{t("screen.contextOnlyNote")}</Text> : null}
      {answer ? <Markdown>{answer}</Markdown> : null}
      {data.status === "done" && data.answerTruncated && !hasFullAnswer ? <Text style={styles.meta}>{t("timeline.answerTruncated")}</Text> : null}
      {data.status === "done" && data.directAnswer ? (
        <Pressable accessibilityRole="button" disabled={copying} onPress={() => void copyAnswer()} style={styles.secondaryButton}>
          <Text style={styles.secondaryText}>{copying ? t("screen.loading") : t("screen.copy")}</Text>
        </Pressable>
      ) : null}
      <Pressable accessibilityRole="button" onPress={() => void toggleRequest()} style={styles.secondaryButton}>
        <Text style={styles.secondaryText}>{requestExpanded ? t("timeline.hideRequest") : t("timeline.showRequest")}</Text>
      </Pressable>
      {requestExpanded ? (
        <View style={styles.disclosure}>
          {requestLoading && !details ? <Text style={styles.meta}>{t("screen.loading")}</Text> : null}
          {details?.id === data.runId ? (
            <>
              <Text style={styles.title}>{t("screen.prompt")}</Text>
              <Text selectable style={styles.body}>{details.prompt || (active ? t("screen.loading") : "")}</Text>
              {details.contextText ? <>
                <Text style={styles.title}>{t("screen.contextText")}</Text>
                <Text selectable style={styles.body}>{details.contextText}</Text>
              </> : null}
            </>
          ) : null}
        </View>
      ) : null}
      <Pressable
        accessibilityRole="button"
        onPress={() => openDetails({ screenId: "paseo-delegate-main", params: { agentId, runId: data.runId } })}
        style={styles.button}
      >
        <Text style={styles.buttonText}>{t("timeline.openDetails")}</Text>
      </Pressable>
    </View>
  );
}

function statusKey(status: TimelineData["status"]): "status.starting" | "status.thinking" | "status.done" | "status.permission" | "status.error" | "status.timeout" {
  return `status.${status}` as "status.starting" | "status.thinking" | "status.done" | "status.permission" | "status.error" | "status.timeout";
}

function presetKey(preset: TimelineData["preset"]): "preset.secondOpinion" | "preset.explain" | "preset.research" | "preset.custom" {
  if (preset === "second-opinion") return "preset.secondOpinion";
  return `preset.${preset}` as "preset.secondOpinion" | "preset.explain" | "preset.research" | "preset.custom";
}
