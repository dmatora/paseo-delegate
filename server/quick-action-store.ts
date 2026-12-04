import { randomUUID } from "node:crypto";
import { chmod, mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { quickActionSchema, type QuickAction, type QuickActionConfig } from "../shared/contracts";
import { quickActionConfigKey } from "../shared/quick-actions";

const quickActionStateSchema = z.object({
  quickActions: z.array(quickActionSchema).default([]),
  suppressedConfigKeys: z.array(z.string()).default([]),
});

type QuickActionState = z.infer<typeof quickActionStateSchema>;

export class QuickActionStore {
  private pendingWrite: Promise<unknown> = Promise.resolve();
  private readonly directory: string;

  constructor(pluginDataDirectory: string) {
    this.directory = join(pluginDataDirectory, "quick-actions");
  }

  async list(): Promise<QuickAction[]> {
    await this.pendingWrite;
    return (await this.readState()).quickActions;
  }

  async saveManual(name: string, config: QuickActionConfig): Promise<QuickAction> {
    const key = quickActionConfigKey(config);
    return this.mutate((state) => {
      const existing = state.quickActions.find((action) => quickActionConfigKey(action.config) === key);
      const quickAction = quickActionSchema.parse({
        id: existing?.id ?? randomUUID(),
        name: name.trim(),
        source: "manual",
        config,
      });
      return {
        state: {
          quickActions: [...state.quickActions.filter((action) => quickActionConfigKey(action.config) !== key), quickAction],
          suppressedConfigKeys: state.suppressedConfigKeys.filter((item) => item !== key),
        },
        result: quickAction,
      };
    });
  }

  async remove(id: string): Promise<boolean> {
    return this.mutate((state) => {
      const target = state.quickActions.find((action) => action.id === id);
      if (!target) return { state, result: false };
      const key = quickActionConfigKey(target.config);
      return {
        state: {
          quickActions: state.quickActions.filter((action) => action.id !== id),
          suppressedConfigKeys: state.suppressedConfigKeys.includes(key)
            ? state.suppressedConfigKeys
            : [...state.suppressedConfigKeys, key],
        },
        result: true,
      };
    });
  }

  async rememberFrequent(config: QuickActionConfig, name: string, acceptedCount: number): Promise<void> {
    if (acceptedCount < 3) return;
    const key = quickActionConfigKey(config);
    await this.mutate((state) => {
      if (state.suppressedConfigKeys.includes(key)
        || state.quickActions.some((action) => quickActionConfigKey(action.config) === key)) return { state, result: undefined };
      const quickAction = quickActionSchema.parse({ id: randomUUID(), name: name.slice(0, 48), source: "automatic", config });
      return { state: { ...state, quickActions: [...state.quickActions, quickAction] }, result: undefined };
    });
  }

  private async mutate<Result>(
    update: (state: QuickActionState) => { state: QuickActionState; result: Result },
  ): Promise<Result> {
    const current = this.pendingWrite.then(async () => {
      const previous = await this.readState();
      const { state: updated, result: value } = update(previous);
      const next = quickActionStateSchema.parse(updated);
      if (JSON.stringify(next) !== JSON.stringify(previous)) await this.writeState(next);
      return value;
    });
    this.pendingWrite = current.catch(() => undefined);
    return current;
  }

  private async readState(): Promise<QuickActionState> {
    try {
      return quickActionStateSchema.parse(JSON.parse(await readFile(this.statePath(), "utf8")));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return { quickActions: [], suppressedConfigKeys: [] };
      }
      throw error;
    }
  }

  private async writeState(state: QuickActionState) {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    await chmod(this.directory, 0o700);
    const temporary = join(this.directory, `.${randomUUID()}.tmp`);
    try {
      await writeFile(temporary, JSON.stringify(state), { encoding: "utf8", mode: 0o600, flag: "wx" });
      await chmod(temporary, 0o600);
      await rename(temporary, this.statePath());
      await chmod(this.statePath(), 0o600);
    } finally {
      await unlink(temporary).catch(() => undefined);
    }
  }

  private statePath() {
    return join(this.directory, "state.json");
  }
}
