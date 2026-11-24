import { chmod, mkdtemp, stat, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { RunStore } from "../server/store";
import { makeRunRecord } from "./fixtures";

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

describe("private durable run storage", () => {
  it("writes records atomically with private directory and file permissions", async () => {
    const directory = await mkdtemp(join(tmpdir(), "paseo-delegate-store-test-"));
    directories.push(directory);
    await chmod(directory, 0o755);
    const store = new RunStore(directory);
    const record = makeRunRecord({
      prompt: "Exact prompt 🧭",
      contextText: "Контекст пользователя 👋🏽",
      answer: "Сохранённый ответ 🌌",
      status: "done",
    });

    await store.create(record);
    const loaded = await new RunStore(directory).get(record.id);
    expect(loaded?.prompt).toBe(record.prompt);
    expect(loaded?.contextText).toBe(record.contextText);
    expect(loaded?.answer).toBe(record.answer);
    expect((await stat(directory)).mode & 0o777).toBe(0o700);
    expect(await store.fileMode(record.id)).toBe(0o600);
  });

  it("serializes concurrent updates without losing fields", async () => {
    const directory = await mkdtemp(join(tmpdir(), "paseo-delegate-store-test-"));
    directories.push(directory);
    const store = new RunStore(directory);
    const record = makeRunRecord();
    await store.create(record);

    await Promise.all([
      store.update(record.id, (current) => ({ ...current, status: "thinking" })),
      store.update(record.id, (current) => ({ ...current, helperAgentId: "helper-1" })),
    ]);
    const loaded = await store.get(record.id);
    expect(loaded?.status).toBe("thinking");
    expect(loaded?.helperAgentId).toBe("helper-1");
  });
});
