import { chmod, mkdir, readFile, readdir, rename, stat, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { runRecordSchema, type RunRecord } from "../shared/run-record";

export function pluginDataDirectory(paseoHome = process.env.PASEO_HOME ?? join(homedir(), ".paseo")) {
  return join(paseoHome, "plugin-data", "paseo-delegate");
}

export class RunStore {
  private readonly pendingWrites = new Map<string, Promise<unknown>>();

  constructor(readonly directory = pluginDataDirectory()) {}

  async ensureDirectory() {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    await chmod(this.directory, 0o700);
  }

  async create(record: RunRecord) {
    await this.ensureDirectory();
    await this.write(record, true);
  }

  async get(id: string): Promise<RunRecord | null> {
    const path = this.recordPath(id);
    try {
      const raw = await readFile(path, "utf8");
      return runRecordSchema.parse(JSON.parse(raw));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  async list(): Promise<RunRecord[]> {
    await this.ensureDirectory();
    const names = await readdir(this.directory);
    const records = await Promise.all(names
      .filter((name) => name.endsWith(".json"))
      .map((name) => this.get(name.slice(0, -5))));
    return records.filter((record): record is RunRecord => record !== null)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async update(id: string, update: (record: RunRecord) => RunRecord | Promise<RunRecord>): Promise<RunRecord> {
    const previous = this.pendingWrites.get(id) ?? Promise.resolve();
    const current = previous.then(async () => {
      const record = await this.get(id);
      if (!record) throw new Error(`Delegate run not found: ${id}`);
      const next = runRecordSchema.parse(await update(record));
      await this.write(next, false);
      return next;
    });
    const queued = current.catch(() => undefined);
    this.pendingWrites.set(id, queued);
    try {
      return await current;
    } finally {
      if (this.pendingWrites.get(id) === queued) this.pendingWrites.delete(id);
    }
  }

  async fileMode(id: string) {
    return (await stat(this.recordPath(id))).mode & 0o777;
  }

  private recordPath(id: string) {
    return join(this.directory, `${id}.json`);
  }

  private async write(record: RunRecord, createOnly: boolean) {
    const validated = runRecordSchema.parse(record);
    const destination = this.recordPath(validated.id);
    if (createOnly && await this.get(validated.id)) throw new Error(`Delegate run already exists: ${validated.id}`);
    const temporary = join(this.directory, `.${validated.id}.${randomUUID()}.tmp`);
    try {
      await writeFile(temporary, JSON.stringify(validated), { encoding: "utf8", mode: 0o600, flag: "wx" });
      await chmod(temporary, 0o600);
      await rename(temporary, destination);
      await chmod(destination, 0o600);
    } finally {
      await unlink(temporary).catch(() => undefined);
    }
  }
}
