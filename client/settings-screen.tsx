import { useSettings, useTranslation } from "@getpaseo/plugin/client";
import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { SettingsRow, SettingsSection, TextInput } from "@getpaseo/plugin/client/ui";
import { useEffect, useState } from "react";
import { Pressable, Switch, Text, View } from "react-native";
import { DEFAULT_SETTINGS, delegateSettings } from "../shared/settings";
import { messages } from "./messages";

export function DelegateSettingsScreen({ theme, layout, syncAlias }: PluginSurfaceProps & {
  syncAlias(alias: string): void;
}) {
  const { t } = useTranslation(messages);
  const state = useSettings(delegateSettings);
  const [timeout, setTimeoutValue] = useState(String(DEFAULT_SETTINGS.waitTimeoutMinutes));
  const [alias, setAlias] = useState("");
  const [keepHelperAvailable, setKeepHelperAvailable] = useState(false);
  const [rememberFrequentCalls, setRememberFrequentCalls] = useState(true);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (state.status === "ready") {
      setTimeoutValue(String(state.values.waitTimeoutMinutes));
      setAlias(state.values.commandAlias);
      setKeepHelperAvailable(state.values.keepHelperAvailableByDefault);
      setRememberFrequentCalls(state.values.rememberFrequentCalls);
    }
  }, [state.status, state.status === "ready" ? state.revision : ""]);

  const save = async () => {
    if (state.status !== "ready") return;
    const parsedTimeout = Number(timeout);
    const normalizedAlias = alias.trim();
    if (!Number.isInteger(parsedTimeout) || parsedTimeout < 1 || parsedTimeout > 120) {
      setNotice(t("settingsText.timeoutHint"));
      return;
    }
    if (normalizedAlias && !/^[a-z][a-z0-9-]{0,31}$/.test(normalizedAlias)) {
      setNotice(t("settingsText.invalidAlias"));
      return;
    }
    if (normalizedAlias === "delegate") {
      setNotice(t("settingsText.reservedAlias"));
      return;
    }
    const saved = await state.save({
      waitTimeoutMinutes: parsedTimeout,
      commandAlias: normalizedAlias,
      keepHelperAvailableByDefault: keepHelperAvailable,
      rememberFrequentCalls,
    }, state.revision);
    if (saved) {
      syncAlias(normalizedAlias);
      setNotice(t("settingsText.saved"));
    }
  };

  const styles = {
    root: { flex: 1, padding: layout.compact ? 16 : 24, gap: 14, backgroundColor: theme.colors.surface0 },
    text: { color: theme.colors.foreground },
    hint: { color: theme.colors.foregroundMuted },
    input: {
      minHeight: 42,
      paddingHorizontal: 12,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: theme.colors.border,
      color: theme.colors.foreground,
      backgroundColor: theme.colors.surface1,
    },
    button: { padding: 12, borderRadius: 8, backgroundColor: theme.colors.accent },
    buttonText: { color: theme.colors.accentForeground, textAlign: "center" as const, fontWeight: "600" as const },
  };

  if (state.status !== "ready") {
    return <View style={styles.root}><Text style={styles.text}>{state.status === "loading" ? t("screen.loading") : t("errors.settingsLoadFailed")}</Text></View>;
  }

  return (
    <View style={styles.root}>
      <Text style={{ ...styles.text, fontSize: 20, fontWeight: "700" }}>{t("settingsText.title")}</Text>
      <SettingsSection title={t("settingsText.title")}>
        <SettingsRow label={t("settingsText.timeout")} hint={t("settingsText.timeoutHint")}>
          <TextInput
            accessibilityLabel={t("settingsText.timeout")}
            keyboardType="number-pad"
            value={timeout}
            onChangeText={setTimeoutValue}
            style={styles.input}
          />
        </SettingsRow>
        <SettingsRow label={t("settingsText.alias")} hint={t("settingsText.aliasHint")}>
          <TextInput
            accessibilityLabel={t("settingsText.alias")}
            autoCapitalize="none"
            autoCorrect={false}
            value={alias}
            onChangeText={setAlias}
            style={styles.input}
          />
        </SettingsRow>
        <SettingsRow label={t("settingsText.keepHelperDefault")} hint={t("settingsText.keepHelperDefaultHint")}>
          <Switch value={keepHelperAvailable} onValueChange={setKeepHelperAvailable} />
        </SettingsRow>
        <SettingsRow label={t("settingsText.rememberFrequentCalls")} hint={t("settingsText.rememberFrequentCallsHint")}>
          <Switch value={rememberFrequentCalls} onValueChange={setRememberFrequentCalls} />
        </SettingsRow>
      </SettingsSection>
      {notice ? <Text style={styles.hint}>{notice}</Text> : null}
      {state.saveError ? <Text style={styles.hint}>{t("errors.settingsSaveFailed")}</Text> : null}
      <Pressable accessibilityRole="button" disabled={state.saving} onPress={() => void save()} style={styles.button}>
        <Text style={styles.buttonText}>{state.saving ? t("screen.starting") : t("settingsText.save")}</Text>
      </Pressable>
    </View>
  );
}
