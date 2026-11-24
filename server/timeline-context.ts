import type { PaseoApi } from "@getpaseo/client";
import type { AgentTimelineItem } from "@getpaseo/protocol/agent-types";
import type { ContextMode } from "../shared/contracts";
import { hasEnoughContext, needsWholeTimeline } from "../shared/run";

const PAGE_SIZE = 200;
const MAX_PAGES = 1_000;
const READ_TIMEOUT_MS = 60_000;

export async function readTimelineContext(
  paseo: PaseoApi,
  agentId: string,
  mode: ContextMode,
  limit: number,
): Promise<{ entries: Array<{ item: AgentTimelineItem }>; complete: boolean }> {
  const timeline = paseo.agents.ref(agentId).timeline;
  const deadline = Date.now() + READ_TIMEOUT_MS;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const bySequence = new Map<number, AgentTimelineItem>();
    const seenCursors = new Set<string>();
    let epoch: string | null = null;
    let cursor: { epoch: string; seq: number } | undefined;
    let restart = false;

    for (let pageNumber = 0; pageNumber < MAX_PAGES; pageNumber += 1) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      let page;
      try {
        page = await within(timeline.refetch({
          direction: cursor ? "before" : "tail",
          ...(cursor ? { cursor } : {}),
          limit: PAGE_SIZE,
          projection: "canonical",
        }), remaining);
      } catch {
        break;
      }

      if (page.reset || page.staleCursor || (epoch !== null && page.epoch !== epoch)) {
        restart = true;
        break;
      }
      epoch = page.epoch;
      for (const entry of page.entries) bySequence.set(entry.seqStart, entry.item);

      const entries = toEntries(bySequence);
      if (page.hasOlder === false) return { entries, complete: true };
      if (!needsWholeTimeline(mode) && hasEnoughContext(entries, mode, limit)) {
        return { entries, complete: true };
      }
      if (!page.hasOlder || !page.startCursor) break;
      const cursorKey = `${page.startCursor.epoch}:${page.startCursor.seq}`;
      if (seenCursors.has(cursorKey)) break;
      seenCursors.add(cursorKey);
      cursor = page.startCursor;
    }

    const entries = toEntries(bySequence);
    if (restart && attempt === 0) continue;
    return { entries, complete: false };
  }

  return { entries: [], complete: false };
}

function toEntries(bySequence: Map<number, AgentTimelineItem>) {
  return [...bySequence.entries()]
    .sort(([left], [right]) => left - right)
    .map(([, item]) => ({ item }));
}

function within<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeline read timed out")), Math.max(1, timeoutMs));
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}
