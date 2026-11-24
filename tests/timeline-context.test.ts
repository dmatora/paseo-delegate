import type { PaseoApi } from "@getpaseo/client";
import type { AgentTimelineItem } from "@getpaseo/protocol/agent-types";
import { describe, expect, it, vi } from "vitest";
import { readTimelineContext } from "../server/timeline-context";

function user(text: string) {
  return { type: "user_message", text } as AgentTimelineItem;
}

function assistant(text: string) {
  return { type: "assistant_message", text } as AgentTimelineItem;
}

function page(input: {
  entries: Array<{ seqStart: number; item: AgentTimelineItem }>;
  hasOlder: boolean;
  startCursor: { epoch: string; seq: number } | null;
}) {
  return {
    ...input,
    epoch: "epoch-1",
    reset: false,
    staleCursor: false,
  };
}

function fakePaseo(pages: ReturnType<typeof page>[]) {
  const refetch = vi.fn(async (_options: { direction: string }) => pages.shift()!);
  const api = {
    agents: { ref: () => ({ timeline: { refetch } }) },
  } as unknown as PaseoApi;
  return { api, refetch };
}

describe("paged conversation context", () => {
  it("reads and orders every page for the whole conversation", async () => {
    const fake = fakePaseo([
      page({ entries: [{ seqStart: 4, item: user("later") }, { seqStart: 5, item: assistant("latest") }], hasOlder: true, startCursor: { epoch: "epoch-1", seq: 4 } }),
      page({ entries: [{ seqStart: 1, item: user("first") }, { seqStart: 2, item: assistant("middle") }, { seqStart: 3, item: user("before-later") }], hasOlder: false, startCursor: null }),
    ]);

    const result = await readTimelineContext(fake.api, "caller-1", "whole-conversation", 5);

    expect(result.complete).toBe(true);
    expect(result.entries.map(({ item }) => "text" in item ? item.text : "")).toEqual([
      "first", "middle", "before-later", "later", "latest",
    ]);
    expect(fake.refetch).toHaveBeenCalledTimes(2);
    expect(fake.refetch.mock.calls.map(([options]) => options.direction)).toEqual(["tail", "before"]);
  });

  it("stops after the requested number of messages even if fewer tool calls exist", async () => {
    const fake = fakePaseo([
      page({
        entries: [
          { seqStart: 1, item: user("older") },
          { seqStart: 2, item: assistant("reply") },
          { seqStart: 3, item: user("latest") },
        ],
        hasOlder: true,
        startCursor: { epoch: "epoch-1", seq: 1 },
      }),
    ]);

    const result = await readTimelineContext(fake.api, "caller-1", "last-n-with-tools", 3);

    expect(result.complete).toBe(true);
    expect(fake.refetch).toHaveBeenCalledTimes(1);
  });
});
