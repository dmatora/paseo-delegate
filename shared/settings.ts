import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

export const delegateSettings = defineSettings({
  id: "paseo-delegate-settings",
  scope: "host",
  version: 2,
  schema: z.object({
    waitTimeoutMinutes: z.number().int().min(1).max(120).default(10),
    commandAlias: z.string().regex(/^(?:[a-z][a-z0-9-]{0,31})?$/).default(""),
    keepHelperAvailableByDefault: z.boolean().default(false),
    rememberFrequentCalls: z.boolean().default(true),
  }),
  migrate(values) {
    if (typeof values !== "object" || values === null || Array.isArray(values)) {
      return { rememberFrequentCalls: true };
    }
    const priorSettings = values as Record<string, unknown>;
    return {
      ...priorSettings,
      rememberFrequentCalls: priorSettings.rememberFrequentCalls ?? true,
    };
  },
});

export const DEFAULT_SETTINGS = {
  waitTimeoutMinutes: 10,
  commandAlias: "",
  keepHelperAvailableByDefault: false,
  rememberFrequentCalls: true,
};

export type DelegateSettings = typeof delegateSettings.schema._output;
