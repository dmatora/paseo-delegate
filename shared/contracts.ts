import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const contextModeSchema = z.enum([
  "assistant-answer",
  "whole-conversation",
  "whole-conversation-with-tools",
  "last-n",
  "last-n-with-tools",
  // Retained so existing history records still load.
  "last-five",
  "last-five-with-tools",
]);
export const contextLimitSchema = z.number().int().min(1).max(1000).default(5);
export const projectAccessSchema = z.enum(["context-only", "project"]);
export const responseLanguageSchema = z.enum(["auto", "interface", "en", "ru"]);
export const presetSchema = z.enum(["second-opinion", "explain", "research", "custom"]);
export const runStatusSchema = z.enum(["starting", "thinking", "done", "permission", "error", "timeout"]);

export const profileChoiceSchema = z.object({
  id: z.string(),
  profileId: z.string().nullable(),
  name: z.string(),
  provider: z.string(),
  model: z.string(),
  providerModel: z.string(),
  fallback: z.boolean(),
  notes: z.string().optional(),
});

export const quickActionConfigSchema = z.object({
  choiceId: z.string().min(1),
  provider: z.string().min(1),
  model: z.string().min(1),
  providerModel: z.string().min(1),
  preset: presetSchema,
  instruction: z.string().max(20_000),
  contextMode: contextModeSchema,
  contextLimit: contextLimitSchema,
  accessMode: projectAccessSchema,
  responseLanguage: responseLanguageSchema,
  keepHelperAvailable: z.boolean(),
});

export const quickActionSchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1).max(48),
  source: z.enum(["automatic", "manual"]),
  config: quickActionConfigSchema,
});

export const runSummarySchema = z.object({
  id: z.string(),
  rowId: z.string(),
  callerAgentId: z.string(),
  helperAgentId: z.string().nullable(),
  helperArchived: z.boolean(),
  profileName: z.string(),
  providerModel: z.string(),
  preset: presetSchema,
  accessMode: projectAccessSchema,
  responseLanguage: responseLanguageSchema,
  status: runStatusSchema,
  directAnswer: z.boolean(),
  answerPreview: z.string(),
  answerTruncated: z.boolean(),
  error: z.string().nullable(),
  errorCode: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  keepHelperAvailable: z.boolean(),
});

export const runDetailsSchema = runSummarySchema.extend({
  instruction: z.string(),
  contextText: z.string(),
  prompt: z.string(),
  answer: z.string().nullable(),
  permissionDetails: z.string().nullable(),
  effectiveMode: z.string().nullable(),
});

export const timelineDataSchema = z.object({
  runId: z.string(),
  profileName: z.string(),
  providerModel: z.string(),
  preset: presetSchema,
  accessMode: projectAccessSchema,
  status: runStatusSchema,
  directAnswer: z.boolean(),
  answerPreview: z.string(),
  answerTruncated: z.boolean(),
  errorPreview: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

const localeInput = { locale: z.string().default("en") };

export const listProfilesRpc = defineRpc({
  name: "paseo-delegate.list-profiles",
  input: z.object({ agentId: z.string().min(1), refreshProviders: z.boolean().default(false), ...localeInput }),
  output: z.object({ profiles: z.array(profileChoiceSchema), usingFallback: z.boolean(), providersLoading: z.boolean() }),
});

export const listRunsRpc = defineRpc({
  name: "paseo-delegate.list-runs",
  input: z.object({ agentId: z.string().min(1), ...localeInput }),
  output: z.object({ runs: z.array(runSummarySchema) }),
});

export const getRunRpc = defineRpc({
  name: "paseo-delegate.get-run",
  input: z.object({ agentId: z.string().min(1), runId: z.string().min(1), ...localeInput }),
  output: z.object({ run: runDetailsSchema }),
});

export const startRunRpc = defineRpc({
  name: "paseo-delegate.start-run",
  input: z.object({
    agentId: z.string().min(1),
    choice: profileChoiceSchema,
    preset: presetSchema,
    instruction: z.string().max(20_000).default(""),
    contextMode: contextModeSchema,
    contextLimit: contextLimitSchema,
    accessMode: projectAccessSchema,
    responseLanguage: responseLanguageSchema,
    keepHelperAvailable: z.boolean(),
    locale: z.string().default("en"),
  }),
  output: z.object({ rowId: z.string() }),
});

export const archiveRunRpc = defineRpc({
  name: "paseo-delegate.archive-run",
  input: z.object({ agentId: z.string().min(1), runId: z.string().min(1), ...localeInput }),
  output: z.object({ archived: z.boolean() }),
});

export const listQuickActionsRpc = defineRpc({
  name: "paseo-delegate.list-quick-actions",
  input: z.object({ agentId: z.string().min(1), ...localeInput }),
  output: z.object({ quickActions: z.array(quickActionSchema) }),
});

export const saveQuickActionRpc = defineRpc({
  name: "paseo-delegate.save-quick-action",
  input: z.object({
    agentId: z.string().min(1),
    name: z.string().min(1).max(48),
    config: quickActionConfigSchema,
  }),
  output: z.object({ quickAction: quickActionSchema }),
});

export const removeQuickActionRpc = defineRpc({
  name: "paseo-delegate.remove-quick-action",
  input: z.object({ agentId: z.string().min(1), id: z.string().uuid() }),
  output: z.object({ removed: z.boolean() }),
});

export type ContextMode = z.infer<typeof contextModeSchema>;
export type ProjectAccess = z.infer<typeof projectAccessSchema>;
export type ResponseLanguage = z.infer<typeof responseLanguageSchema>;
export type Preset = z.infer<typeof presetSchema>;
export type RunStatus = z.infer<typeof runStatusSchema>;
export type ProfileChoice = z.infer<typeof profileChoiceSchema>;
export type QuickActionConfig = z.infer<typeof quickActionConfigSchema>;
export type QuickAction = z.infer<typeof quickActionSchema>;
export type RunSummary = z.infer<typeof runSummarySchema>;
export type RunDetails = z.infer<typeof runDetailsSchema>;
export type TimelineData = z.infer<typeof timelineDataSchema>;
