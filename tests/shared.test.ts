import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { AgentProfile } from "@getpaseo/protocol/agent-profile";
import type { AgentTimelineItem } from "@getpaseo/protocol/agent-types";
import { buildContext, chooseRestrictiveMode, composePrompt, hasEnoughContext, isRunActiveStatus, parseDelegateArgs, resolveProfileChoices, shouldPollRunStatus } from "../shared/run";
import { timelineProjection, toRunDetails, truncateUtf8 } from "../shared/run-record";
import { DEFAULT_SETTINGS, delegateSettings } from "../shared/settings";
import en from "../client/locales/en.json";
import ru from "../client/locales/ru.json";
import { makeRunRecord } from "./fixtures";
import { errorCodeKey } from "../client/error-key";

describe("context and prompt construction", () => {
  const entries = [
    ...Array.from({ length: 7 }, (_, index) => ({ item: { type: "user_message", text: `message-${index + 1}` } as AgentTimelineItem })),
    { item: { type: "assistant_message", text: "answer-1" } as AgentTimelineItem },
    { item: { type: "assistant_message", text: "answer-2" } as AgentTimelineItem },
    { item: { type: "tool_call", callId: "cmd-1", name: "shell", detail: { type: "shell", command: "npm test" }, status: "completed", error: null } as AgentTimelineItem },
  ];

  it("implements assistant answer, last five messages, and tool-enhanced last five", () => {
    expect(buildContext(entries, "assistant-answer")).toBe("ASSISTANT:\nanswer-2");
    const lastFive = buildContext(entries, "last-five");
    expect(lastFive).toContain("message-6");
    expect(lastFive).toContain("message-7");
    expect(lastFive).toContain("answer-1");
    expect(lastFive).toContain("answer-2");
    expect(lastFive).toContain("message-5");
    expect(lastFive).not.toContain("message-4");
    expect(lastFive).not.toContain("shell");
    const withTools = buildContext(entries, "last-five-with-tools");
    expect(withTools).toContain(lastFive);
    expect(withTools).toContain("shell · npm test [completed]");
    expect(withTools).not.toContain("message-4");
    expect(withTools).not.toContain("message-1");
  });

  it("supports whole conversation and a caller-selected number of recent messages", () => {
    const whole = buildContext(entries, "whole-conversation");
    expect(whole).toContain("message-1");
    expect(whole).toContain("answer-2");
    expect(buildContext(entries, "whole-conversation-with-tools")).toContain("shell · npm test [completed]");

    const lastThree = buildContext(entries, "last-n", 3);
    expect(lastThree).toContain("message-7");
    expect(lastThree).toContain("answer-1");
    expect(lastThree).toContain("answer-2");
    expect(lastThree).not.toContain("message-6");
    expect(hasEnoughContext(entries.slice(-4), "last-n-with-tools", 3)).toBe(true);
  });

  it("composes context-only and explicit-language instructions", () => {
    const prompt = composePrompt({
      preset: "custom",
      instruction: "Сравни варианты",
      contextText: "USER:\nВариант A",
      accessMode: "context-only",
      responseLanguage: "ru",
      locale: "en-US",
    });
    expect(prompt).toContain("Respond in Russian.");
    expect(prompt).toContain("Do not access project files, run commands, use MCP, or use tools.");
    expect(prompt).toContain("USER:\nВариант A");
  });
});

describe("profile resolution and slash command parsing", () => {
  const profile = {
    id: "reviewer",
    name: "Code reviewer",
    provider: "codex",
    modeId: "read-only",
    options: { secretOption: "private" },
    notes: "Use for independent review work.",
  } as AgentProfile;

  it("uses saved profiles and only creates fallback targets when none are saved", () => {
    const choices = resolveProfileChoices([profile], [{ provider: "pi", model: "sonnet" }]);
    expect(choices).toHaveLength(0);
    const withModelDiscovery = resolveProfileChoices([profile], [{ provider: "pi", model: "sonnet" }], {
      codex: [{ provider: "codex", model: "gpt-5.5" }],
    });
    expect(withModelDiscovery.map((choice) => choice.providerModel)).toEqual(["codex/gpt-5.5"]);
    expect(withModelDiscovery[0]).not.toHaveProperty("options");
    expect(withModelDiscovery[0]?.notes).toBe("Use for independent review work.");
    expect(resolveProfileChoices([], [{ provider: "pi", model: "sonnet" }])[0]?.fallback).toBe(true);
  });

  it("selects an exact name or profile ID and leaves unrecognized text untouched", () => {
    const choices = [
      { id: "profile:reviewer:gpt-5.5", profileId: "reviewer", name: "Code reviewer" },
    ];
    expect(parseDelegateArgs("Code reviewer Check the diff", choices)).toEqual({
      choiceId: "profile:reviewer:gpt-5.5",
      taskText: "Check the diff",
    });
    expect(parseDelegateArgs("reviewer", choices)).toEqual({ choiceId: "profile:reviewer:gpt-5.5", taskText: "" });
    expect(parseDelegateArgs("Check the diff", choices)).toEqual({ taskText: "Check the diff" });
  });

  it("prefers discovered read-only modes", () => {
    expect(chooseRestrictiveMode([
      { id: "ask", label: "Ask for permission" },
      { id: "read-only", label: "Read only" },
    ])).toEqual({ id: "read-only", label: "Read only" });
    expect(chooseRestrictiveMode([{ id: "full", label: "Full access" }])).toBeNull();
  });
});

describe("timeline payload size and built-in translations", () => {
  it("keeps Cyrillic and emoji payloads below the daemon byte limit", () => {
    const record = makeRunRecord({
      profileName: "Профиль 🧪 ".repeat(20_000),
      providerModel: "провайдер/модель 🚀 ".repeat(20_000),
      answer: "Ответ 👩🏽‍💻 и подробности. ".repeat(100_000),
      error: "Ошибка 🔒 ".repeat(100_000),
    });
    const projection = timelineProjection(record);
    const serializedBytes = new TextEncoder().encode(JSON.stringify(projection)).byteLength;
    expect(serializedBytes).toBeLessThan(64 * 1024);
    expect(projection.answerPreview).toContain("Ответ");
    expect(projection.errorPreview).toContain("Ошибка");
    expect(projection.answerTruncated).toBe(true);
    expect(projection.createdAt).toBe(record.createdAt);
    const normal = makeRunRecord({ answer: "Обычный ответ 🧭", status: "done" });
    expect(timelineProjection(normal).answerPreview).toBe("Обычный ответ 🧭");
    expect(timelineProjection(normal).answerTruncated).toBe(false);
    expect(toRunDetails(normal)).toMatchObject({ answer: normal.answer, prompt: normal.prompt, contextText: normal.contextText });
  });

  it("truncates on a Unicode code point boundary within the byte budget", () => {
    const value = truncateUtf8("Я🧭З", 6);
    expect(new TextEncoder().encode(value).byteLength).toBeLessThanOrEqual(6);
    expect(value).toBe("Я…");
  });

  it("marks an answer truncated when JSON escaping forces the daemon byte clamp", () => {
    const record = makeRunRecord({ answer: "\u0000".repeat(15_000) });
    const projection = timelineProjection(record);
    expect(new TextEncoder().encode(JSON.stringify(projection)).byteLength).toBeLessThan(64 * 1024);
    expect(projection.answerTruncated).toBe(true);
    expect(projection.answerPreview.length).toBeLessThan(record.answer!.length);
  });

  it("ships complete English and Russian translation keys", () => {
    const paths = (value: Record<string, unknown>, prefix = ""): string[] => Object.entries(value).flatMap(([key, child]) => {
      const path = prefix ? `${prefix}.${key}` : key;
      return typeof child === "string" ? [path] : paths(child as Record<string, unknown>, path);
    }).sort();
    expect(paths(ru)).toEqual(paths(en));
  });

  it("polls only starting and working runs and defaults helper retention to off", () => {
    expect(isRunActiveStatus("starting")).toBe(true);
    expect(isRunActiveStatus("thinking")).toBe(true);
    expect(isRunActiveStatus("done")).toBe(false);
    expect(isRunActiveStatus("permission")).toBe(false);
    expect(isRunActiveStatus("timeout")).toBe(false);
    expect(shouldPollRunStatus("permission")).toBe(true);
    expect(shouldPollRunStatus("timeout")).toBe(true);
    expect(shouldPollRunStatus("done")).toBe(false);
    expect(shouldPollRunStatus("error")).toBe(false);
    expect(DEFAULT_SETTINGS.keepHelperAvailableByDefault).toBe(false);
    expect(delegateSettings.schema.parse({}).keepHelperAvailableByDefault).toBe(false);
    expect(errorCodeKey("provider_error")).toBe("errors.providerError");
    expect(errorCodeKey("helper_missing")).toBe("errors.helperMissing");
    expect(errorCodeKey("unknown-runtime-code")).toBe("errors.unknown");
  });

  it("publishes the supported version, display name, description, and data-use summary", async () => {
    const manifest = JSON.parse(await readFile(join(process.cwd(), "paseo-plugin.json"), "utf8")) as Record<string, unknown>;
    const packageJson = JSON.parse(await readFile(join(process.cwd(), "package.json"), "utf8")) as Record<string, unknown>;
    const overview = await readFile(join(process.cwd(), "OVERVIEW.md"), "utf8");
    expect(manifest).not.toHaveProperty("$comment");
    expect(manifest.name).toBe("Paseo Delegate");
    expect(manifest.description).toEqual(expect.any(String));
    expect((manifest.requirements as { paseo: string }).paseo).toBe(">=0.17.0-beta.1");
    expect(packageJson.description).toEqual(expect.any(String));
    expect(overview).toContain("exact prompt");
    expect(overview).toContain("selected context");
    expect(overview).toContain("helper response");
  });
});
