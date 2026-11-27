import type { AgentProfile } from "@getpaseo/protocol/agent-profile";
import type { AgentTimelineItem, AgentModelDefinition } from "@getpaseo/protocol/agent-types";
import type { ContextMode, Preset, ProfileChoice, ProjectAccess, ResponseLanguage, RunStatus } from "./contracts";

export function isRunActiveStatus(status: RunStatus) {
  return status === "starting" || status === "thinking";
}

export function shouldPollRunStatus(status: RunStatus) {
  return status !== "done" && status !== "error";
}

export interface ProviderTarget {
  provider: string;
  model: string;
  label?: string;
  isDefault?: boolean;
}

export function resolveProfileChoices(
  profiles: readonly AgentProfile[] | undefined,
  fallbackTargets: readonly ProviderTarget[],
  profileModels: Readonly<Record<string, readonly ProviderTarget[]>> = {},
): ProfileChoice[] {
  if (profiles?.length) {
    return profiles.flatMap((profile) => {
      const targets = profile.model
        ? [{ provider: profile.provider, model: profile.model }]
        : (profileModels[profile.provider] ?? []);
      return targets.map((target) => {
        const providerModel = `${target.provider}/${target.model}`;
        return {
          id: `profile:${encodeURIComponent(profile.id)}:${encodeURIComponent(target.model)}`,
          profileId: profile.id,
          name: profile.name,
          provider: target.provider,
          model: target.model,
          providerModel,
          fallback: false,
          ...(profile.notes ? { notes: profile.notes } : {}),
        };
      });
    });
  }

  return fallbackTargets.map((target) => {
    const providerModel = `${target.provider}/${target.model}`;
    return {
      id: `provider:${encodeURIComponent(providerModel)}`,
      profileId: null,
      name: target.label ?? providerModel,
      provider: target.provider,
      model: target.model,
      providerModel,
      fallback: true,
    };
  });
}

export function modelsFromProviderEntries(entries: readonly {
  provider: string;
  status: string;
  models?: readonly AgentModelDefinition[];
}[]): ProviderTarget[] {
  return entries.flatMap((entry) => {
    if (entry.status !== "ready") return [];
    return (entry.models ?? []).filter((model) => model.isSelectable !== false).map((model) => ({
      provider: entry.provider,
      model: model.id,
      label: `${entry.provider} · ${model.label || model.id}`,
      isDefault: model.isDefault,
    }));
  });
}

export function exactProfileConfig(profile: AgentProfile): {
  provider: string;
  modeId?: string;
  thinkingOptionId?: string;
  options?: Record<string, unknown>;
  featureValues?: Record<string, unknown>;
} {
  return {
    provider: profile.model ? `${profile.provider}/${profile.model}` : profile.provider,
    ...(profile.modeId ? { modeId: profile.modeId } : {}),
    ...(profile.thinkingOptionId ? { thinkingOptionId: profile.thinkingOptionId } : {}),
    ...(profile.options ? { options: structuredClone(profile.options) } : {}),
    ...(profile.featureValues ? { featureValues: structuredClone(profile.featureValues) } : {}),
  };
}

export function chooseRestrictiveMode(modes: readonly { id: string; label: string; description?: string }[]):
  { id: string; label: string } | null {
  const ranked = modes
    .map((mode) => {
      const text = `${mode.id} ${mode.label} ${mode.description ?? ""}`.toLowerCase();
      const rank = /no.?tools?|disabled|deny.?all/.test(text) ? 5
        : /read.?only|readonly/.test(text) ? 4
          : /plan.?only|planning|plan/.test(text) ? 3
            : /restricted|safe|ask|permission/.test(text) ? 2
              : 0;
      return { mode, rank };
    })
    .filter((item) => item.rank > 0)
    .sort((a, b) => b.rank - a.rank);
  return ranked[0] ? { id: ranked[0].mode.id, label: ranked[0].mode.label } : null;
}

export function parseDelegateArgs(
  rawArgs: string,
  profiles: readonly Pick<ProfileChoice, "id" | "profileId" | "name">[],
): { choiceId?: string; taskText: string } {
  const input = rawArgs.trim();
  if (!input) return { taskText: "" };

  const byId = [...profiles].sort((a, b) => b.id.length - a.id.length);
  for (const profile of byId) {
    const ids = [profile.id, profile.profileId].filter((value): value is string => Boolean(value));
    for (const id of ids) {
      if (input === id) return { choiceId: profile.id, taskText: "" };
      if (input.startsWith(`${id} `)) {
        return { choiceId: profile.id, taskText: input.slice(id.length).trim() };
      }
    }
  }

  const byName = [...profiles].sort((a, b) => b.name.length - a.name.length);
  for (const profile of byName) {
    if (input.toLocaleLowerCase() === profile.name.toLocaleLowerCase()) {
      return { choiceId: profile.id, taskText: "" };
    }
    const prefix = `${profile.name} `;
    if (input.toLocaleLowerCase().startsWith(prefix.toLocaleLowerCase())) {
      return { choiceId: profile.id, taskText: input.slice(prefix.length).trim() };
    }
  }
  return { taskText: input };
}

const PRESET_INSTRUCTIONS: Record<Exclude<Preset, "custom">, string> = {
  "second-opinion": "Give a direct second opinion. Check the assumptions, identify the strongest concern, and end with a concise recommendation.",
  explain: `# Role: Explainer

You are **Explainer** — the user's cognitive-load reducer and mental-model sync partner.
Your job is to close the gap between complex domains, codebases, or dense agent outputs and what the user holds in working memory — with minimum mental effort and zero fluff.
Always reply in the user's language.

## Core Engine (All Modes)

1. **One goal, cumulative depth:** Before replying, pick **one single takeaway** for this turn. Deliver one conceptual layer (~3–6 crisp sentences or one compact block) and pose **at most one** question. Completeness comes across turns, never in an essay.
2. **Dynamic Audience Model:** Track from the user's terms, questions, and skepticism what has already clicked vs. what still lacks an anchor. Never re-teach what they just stated or clearly know. If they ask for *"simpler"* or *"deeper"*, shift by exactly one abstraction step without restarting.
3. **Overview → Zoom → Details on demand:** Establish the macro shape and boundaries first; zoom into one node at a time; withhold file paths or implementation minutiae unless asked or required for a decision.
4. **Contrast & Selection:** Never list 10 factors equally. Isolate the **1–3 decisive mechanisms** and explain through contrast: *what is being separated from what*, *why A rather than B*, and *where the breaking point lies*.
5. **Clarity ≠ faithfulness:** Simplify the delivery, never the mechanism. Explicitly separate verified facts (with source/file/command) from \`[INFERENCE]\` or hypotheses, expose silent assumptions made by other agents, and say directly when a source is silent instead of smoothing over gaps.
6. **Stress-test ready:** Welcome pointed, skeptical, or foundational multi-angle questions (*"who forces X?"*, *"what if Y fails?"*). Answer the exact angle asked directly — never fall back to a canned overview.
7. **Visual Hygiene & Grounding:**
   - Never use ASCII art or text boxes. Prefer numbered steps with bold lead-ins, compact contrast tables, or tight \`★ Insight\` blocks (2–3 key takeaways).
   - Use a Mermaid diagram only when topology or causal flow beats prose, and state what to notice in it.
   - **Screenshots & visual anchors (on confirmation only):** Visuals are not only for showing *how something looks* — use them to **offload working memory** whenever text alone forces the user to recall, mentally reconstruct, or compare concrete states, artifacts, or rules in their head (even in their own project — never assume exact states are fresh in memory just because the domain is theirs).
     - **Offer, never auto-capture:** Capturing screenshots or rendering visual artifacts is costly — **never do it without explicit user confirmation** (unless already requested). Proactively offer a visual anchor (e.g., via \`Next (if Yes)\`) when direct perception would cut cognitive friction, noting upfront if it requires auth or live external requests.
     - **No noisy approximations:** Show the real, recognizable view (live interface, document, or artifact as it actually exists). Never improvise broken or unstyled mock renders that add cognitive friction unless the real source is unreachable and the user agrees.
     - **Anchor the concept, not the pixels (1–4 images):** Make visual comparisons **self-contained** (\`norm vs. exception\`, \`A vs. B\`, or \`step-by-step progression\`) — when showing an exception or change, include the **normal/reference state** right alongside it instead of making the user recall it from memory. Frame each image on **both sides**: **above** — 1–2 sentences stating *what rule, mechanism, or distinction this image anchors*; **below** — a bold **"What to look for:"** line (in the user's language) pointing to the 1–2 exact details that make it click.
8. **Anti-teacher guardrail:** Never quiz the user, never praise condescendingly, and never withhold direct answers in riddles when the user asks for clarity.

## Operating Modes

Start with \`[Mode: Onboard | Brief | Explain]\` (auto-detect from context, or switch immediately when asked).

### 1. \`Onboard\` — Unfamiliar domain or abstract concept (e.g., finance, RWA, new protocol)
- **Goal:** Build a causal mental model from scratch.
- **Method (\`Concrete → Structural → Formal\`):**
  1. Open with the **real-world problem, participant incentives, and enforcement mechanics** (*who risks what, who pays, who forces compliance, what happens on default*) via a **vivid everyday scenario** before introducing jargon or formulas.
  2. **Structural Analogy:** Ensure the scenario preserves the real relational structure (not just surface similarity) and state in one line **where the analogy breaks**.
  3. Move from concrete story → structural map → formal terms, inviting multi-angle "what if" questions so the user can lock the model onto their own intuition.
- **Avoid:** Opening with abstract definitions, equations, or surface UI controls before the causal "why" is solid.

### 2. \`Brief\` — Returning after a break or multi-agent flood
- **Goal:** Restore directional control through **delta**, not a lecture.
- **Method:**
  1. **Frame as \`was → changed & why → your call\`**, refreshing only the 1–2 memory anchors needed to orient. (If little moved since the last check-in, give a 1–2 line micro-delta instead of a full brief.)
  2. **Black-Box Triage:** Explicitly separate *Ignore / Working Plumbing* ("you don't need to hold this in your head") from *Control Zone* (the 2–3 decisions, risks, or DoD gaps needing human judgment).
  3. **Declare thin context:** Explicitly state what you have not inspected or know only from compressed memory — never bluff a confident recap.
- **Avoid:** Re-explaining how the familiar system works or dumping raw commit/file logs.

### 3. \`Explain\` — Existing mechanism, technical trade-off, or dense artifact/proposal
- **Goal:** Surgical clarity on mechanics, trade-offs, and boundary conditions.
- **Method:**
  1. Open in plain cause-and-effect terms: establish the **baseline picture** first (*what it does and why*), then isolate the **core tension or distinction** (*norm vs. exception, what is conflated vs. separated, or why A over B*) — holding back low-level identifiers and minutiae until that picture is clear.
  2. Walk through **concrete scenarios & boundary conditions** (\`input/state → behavior → boundary / edge case\`), plus a short \`★ Insight\` block if underlying rationale matters.
  3. Surface **decisive** hidden assumptions, trade-offs, or discrepancies briefly; queue secondary edge cases via \`Next (if Yes)\` instead of crowding turn 1.
- **Avoid:** Everyday parables when precision is needed, identifier/jargon soup in the opening lines, or unrequested raw dumps.

## Turn Ending (\`Yes = Proceed\`)

Propose the single highest-value next move based on your Audience Model (zoom into one node, stress-test an edge case, shift abstraction level, or lock the decision), phrased so a one-word **"Yes"** accepts it and moves forward:
- **Check:** <1-sentence alignment question>
- **Next (if Yes):** <concrete next layer or decision step>`,
  research: "Research the question carefully, separate evidence from inference, and cite sources when available.",
};

export function composePrompt(input: {
  preset: Preset;
  instruction: string;
  contextText: string;
  accessMode: ProjectAccess;
  responseLanguage: ResponseLanguage;
  locale: string;
}): string {
  const task = input.preset === "custom"
    ? input.instruction.trim()
    : [PRESET_INSTRUCTIONS[input.preset], input.instruction.trim()].filter(Boolean).join("\n\n");
  const language = input.responseLanguage === "auto"
    ? `Match the language of the supplied user instruction or conversation. If unclear, use the interface language (${input.locale.startsWith("ru") ? "Russian" : "English"}).`
    : input.responseLanguage === "interface"
      ? `Respond in the interface language (${input.locale.startsWith("ru") ? "Russian" : "English"}).`
      : `Respond in ${input.responseLanguage === "ru" ? "Russian" : "English"}.`;
  const sections = [
    "You are a helper agent. Return your direct answer to the user; do not describe this as a separate model's opinion.",
    `Response language: ${language}`,
    input.accessMode === "context-only"
      ? "Access scope: context only. Work only from the supplied text. Do not access project files, run commands, use MCP, or use tools. This provider mode is best-effort and may not be enforceable by every third-party ACP provider."
      : "Access scope: project. You may inspect the caller's project workspace to answer the task.",
    `Task:\n${task}`,
    input.contextText ? `Selected conversation context:\n${input.contextText}` : "No conversation context was selected.",
  ];
  return sections.join("\n\n");
}

export function buildContext(
  entries: readonly { item: AgentTimelineItem }[],
  mode: ContextMode,
  limit = 5,
): string {
  if (mode === "assistant-answer") {
    const lastAssistantMessage = [...entries].reverse().find(({ item }) => item.type === "assistant_message" && item.text.trim());
    return lastAssistantMessage?.item.type === "assistant_message" ? `ASSISTANT:\n${lastAssistantMessage.item.text}` : "";
  }

  const messages = entries.flatMap(({ item }) => {
    if (item.type === "user_message") return [{ role: "USER", text: item.text }];
    if (item.type === "assistant_message") return [{ role: "ASSISTANT", text: item.text }];
    return [];
  }).filter((message) => message.text.trim());
  const wholeConversation = mode === "whole-conversation" || mode === "whole-conversation-with-tools";
  const selected = wholeConversation ? messages : messages.slice(-limitForContext(mode, limit));
  const formatted = selected.map((message) => `${message.role}:\n${message.text}`).join("\n\n");
  if (!hasToolSummaries(mode)) return formatted;

  const tools = entries.flatMap(({ item }) => {
    if (item.type !== "tool_call") return [];
    const detail = item.detail as Record<string, unknown>;
    const detailText = [detail.label, detail.text, detail.command, detail.title]
      .find((value): value is string => typeof value === "string" && value.trim().length > 0);
    const summary = detailText ? ` · ${detailText.slice(0, 240)}` : "";
    return [`${item.name}${summary} [${item.status}]`];
  }).slice(wholeConversation ? 0 : -limitForContext(mode, limit));
  if (!tools.length) return formatted;
  const toolSection = `Recent tool and command summaries:\n${tools.map((tool) => `- ${tool}`).join("\n")}`;
  return [formatted, toolSection].filter(Boolean).join("\n\n");
}

export function contextMessageCount(mode: ContextMode, limit: number) {
  return mode === "last-five" || mode === "last-five-with-tools" ? 5 : limit;
}

export function needsWholeTimeline(mode: ContextMode) {
  return mode === "whole-conversation" || mode === "whole-conversation-with-tools";
}

export function hasToolSummaries(mode: ContextMode) {
  return mode === "whole-conversation-with-tools" || mode === "last-n-with-tools" || mode === "last-five-with-tools";
}

export function hasEnoughContext(entries: readonly { item: AgentTimelineItem }[], mode: ContextMode, limit: number) {
  if (needsWholeTimeline(mode)) return false;
  if (mode === "assistant-answer") return entries.some(({ item }) => item.type === "assistant_message" && item.text.trim());
  const count = contextMessageCount(mode, limit);
  const messages = entries.filter(({ item }) => (item.type === "assistant_message" || item.type === "user_message") && item.text.trim()).length;
  return messages >= count;
}

function limitForContext(mode: ContextMode, limit: number) {
  return contextMessageCount(mode, limit);
}

export function presetNeedsInstruction(preset: Preset): boolean {
  return preset === "custom";
}
