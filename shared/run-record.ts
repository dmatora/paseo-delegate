import { z } from "zod";
import { contextModeSchema, presetSchema, projectAccessSchema, responseLanguageSchema, runStatusSchema } from "./contracts";

export const privateProfileConfigSchema = z.object({
  provider: z.string(),
  modeId: z.string().optional(),
  thinkingOptionId: z.string().optional(),
  options: z.record(z.string(), z.unknown()).optional(),
  featureValues: z.record(z.string(), z.unknown()).optional(),
});

export const createIntentSchema = z.object({
  config: privateProfileConfigSchema,
  cwd: z.string(),
  workspaceId: z.string().nullable(),
});

export const runRecordSchema = z.object({
  id: z.string().uuid(),
  rowId: z.string(),
  choiceId: z.string(),
  callerAgentId: z.string(),
  callerWorkspaceId: z.string().nullable(),
  callerCwd: z.string(),
  helperAgentId: z.string().nullable(),
  helperArchived: z.boolean(),
  profileId: z.string().nullable(),
  profileName: z.string(),
  provider: z.string(),
  model: z.string(),
  providerModel: z.string(),
  profileConfig: privateProfileConfigSchema,
  createIntent: createIntentSchema.nullable().default(null),
  preset: presetSchema,
  instruction: z.string(),
  contextMode: contextModeSchema,
  contextLimit: z.number().int().min(1).max(1000).default(5),
  contextText: z.string(),
  prompt: z.string(),
  accessMode: projectAccessSchema,
  responseLanguage: responseLanguageSchema,
  locale: z.string(),
  keepHelperAvailable: z.boolean(),
  waitTimeoutMs: z.number().int().positive(),
  status: runStatusSchema,
  directAnswer: z.boolean(),
  answer: z.string().nullable(),
  error: z.string().nullable(),
  errorCode: z.string().nullable(),
  permissionDetails: z.string().nullable(),
  effectiveMode: z.string().nullable(),
  temporaryCwd: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type PrivateProfileConfig = z.infer<typeof privateProfileConfigSchema>;
export type CreateIntent = z.infer<typeof createIntentSchema>;
export type RunRecord = z.infer<typeof runRecordSchema>;

export function toRunDetails(record: RunRecord) {
  return {
    id: record.id,
    rowId: record.rowId,
    callerAgentId: record.callerAgentId,
    helperAgentId: record.helperAgentId,
    helperArchived: record.helperArchived,
    profileName: record.profileName,
    providerModel: record.providerModel,
    preset: record.preset,
    accessMode: record.accessMode,
    responseLanguage: record.responseLanguage,
    status: record.status,
    directAnswer: record.directAnswer,
    answerPreview: preview(record.answer ?? ""),
    answerTruncated: new TextEncoder().encode(record.answer ?? "").byteLength > 1_800,
    error: record.error,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    keepHelperAvailable: record.keepHelperAvailable,
    instruction: record.instruction,
    contextText: record.contextText,
    prompt: record.prompt,
    answer: record.answer,
    errorCode: record.errorCode,
    permissionDetails: record.permissionDetails,
    effectiveMode: record.effectiveMode,
  };
}

export function toRunSummary(record: RunRecord) {
  const { instruction: _instruction, contextText: _context, prompt: _prompt, answer: _answer,
    permissionDetails: _permissionDetails, effectiveMode: _effectiveMode,
    ...summary } = toRunDetails(record);
  return summary;
}

export function preview(value: string, maxBytes = 1_800): string {
  return truncateUtf8(value, maxBytes);
}

export function truncateUtf8(value: string, maxBytes: number): string {
  const encoder = new TextEncoder();
  if (encoder.encode(value).byteLength <= maxBytes) return value;
  const suffix = "…";
  const suffixBytes = encoder.encode(suffix).byteLength;
  if (maxBytes <= suffixBytes) return "";
  let result = "";
  let bytes = 0;
  for (const character of value) {
    const characterBytes = encoder.encode(character).byteLength;
    if (bytes + characterBytes + suffixBytes > maxBytes) break;
    result += character;
    bytes += characterBytes;
  }
  return `${result}${suffix}`;
}

export function timelineProjection(record: RunRecord) {
  const fullAnswer = record.answer ?? "";
  const data = {
    runId: record.id,
    profileName: truncateUtf8(record.profileName, 512),
    providerModel: truncateUtf8(record.providerModel, 512),
    preset: record.preset,
    accessMode: record.accessMode,
    status: record.status,
    directAnswer: record.directAnswer,
    answerPreview: preview(fullAnswer, 40_000),
    answerTruncated: new TextEncoder().encode(fullAnswer).byteLength > 40_000,
    errorPreview: record.error ? preview(record.error, 4_000) : null,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
  while (new TextEncoder().encode(JSON.stringify(data)).byteLength >= 64 * 1024) {
    if (data.answerPreview.length >= (data.errorPreview?.length ?? 0)) {
      data.answerPreview = truncateUtf8(data.answerPreview, Math.max(64, Math.floor(data.answerPreview.length / 2)));
      data.answerTruncated = data.answerPreview !== fullAnswer;
    } else if (data.errorPreview) {
      data.errorPreview = truncateUtf8(data.errorPreview, Math.max(64, Math.floor(data.errorPreview.length / 2)));
    } else {
      break;
    }
  }
  data.answerTruncated = data.answerPreview !== fullAnswer;
  return data;
}
