import { act } from "react";
import { createRoot } from "react-dom/client";
import { HelperChip, HelperMeta, helperProvider } from "../new/chats/Subagents";
import { AnthropicMark, OpenAIMark } from "../icons";
import { buildSidebarIndex, childSidebarPlacement, type Conversation } from "../types";
import { sidebarNeedsYou, sidebarSubagentSummary } from "../new/chats/model";
import { MatronJournalClient } from "../client";

const parent: Conversation = {
    id: "parent",
    title: "Parent",
    created_at: 1000,
    last_seq: 1,
    read_up_to_seq: 1,
    unread_count: 0,
    snippet: "",
    session_state: "running",
};
const child: Conversation = {
    ...parent,
    id: "child",
    title: "Review",
    parent_convo_id: parent.id,
    session_state: "done",
    session_outcome: "failed",
    last_ts: 39000,
};

it.each([
    ["claude-opus-4-6", null, "anthropic"],
    ["Fable-5", "codex", "anthropic"],
    ["astra", "claude", "openai"],
    ["gpt-5-sol", null, "openai"],
    ["SOL", null, "openai"],
    ["solar astral fables", null, undefined],
    ["Sonnet", null, "anthropic"],
    ["Haiku", null, "anthropic"],
    ["gpt-5-codex", null, "openai"],
    ["GPT-5", "claude", "openai"],
    ["o3-mini", null, "openai"],
    [undefined, "claude", "anthropic"],
    ["unknown", "codex", "openai"],
    ["unknown", "unknown", undefined],
    [undefined, undefined, undefined],
] as const)("maps model %s and backend %s to %s", (model, kind, provider) => {
    expect(helperProvider(model, kind)).toBe(provider);
});

it.each([
    ["parent:sub:codex-thread", null, "openai"],
    ["parent:codex:run", null, "openai"],
    ["parent:sub:a1234567890abcdef", null, "anthropic"],
    ["parent:sub:codex-thread", "claude", "anthropic"],
    ["parent:sub:unknown", null, null],
    ["parent:sub:codex-", null, null],
    ["other:sub:codex-thread", null, null],
] as const)("uses only unambiguous child ids as a last resort (%s)", async (id, agent_kind, provider) => {
    const host = document.createElement("div");
    const root = createRoot(host);
    const client = new MatronJournalClient();
    const running = { ...child, id, agent_kind, session_state: "running" as const, session_outcome: null };
    await act(async () => root.render(<HelperChip child={running} client={client} />));
    expect(host.querySelector(".mn_HelperProvider")?.getAttribute("data-provider") ?? null).toBe(provider);
    expect(host.querySelector(".mn_HelperGlyph_running path")?.getAttribute("d")).toBe("M8 1.8A6.2 6.2 0 0 1 14.2 8");
    await act(async () => root.unmount());
});

it("uses the actual cached model and activity duration", async () => {
    const host = document.createElement("div");
    const root = createRoot(host);
    const client = new MatronJournalClient();
    jest.spyOn(client, "cachedSessionStatus").mockReturnValue({ model: "Sonnet" });
    await act(async () => root.render(<HelperChip child={child} client={client} metadata />));
    expect(host.querySelectorAll("svg")).toHaveLength(2);
    expect(host.querySelector(".mn_HelperProvider")?.getAttribute("data-provider")).toBe("anthropic");
    expect(host.querySelector(".mn_HelperGlyph_failed")).not.toBeNull();
    expect(host.textContent).toBe("ReviewSonnet38s");
    await act(async () => root.render(<HelperMeta child={child} client={client} state />));
    expect(host.textContent).toBe("SonnetFailed38s");
    await act(async () => root.unmount());
});

it.each([
    ["running", null, "running", undefined],
    ["done", "completed", "done", "check"],
    ["done", "failed", "failed", "x"],
    ["done", "interrupted", "stopped", undefined],
    ["idle", null, "idle", undefined],
] as const)(
    "overlays the %s/%s status on both exact provider marks",
    async (session_state, session_outcome, status, icon) => {
        const host = document.createElement("div");
        const root = createRoot(host);
        const client = new MatronJournalClient();
        const conversation = { ...child, session_state, session_outcome };
        for (const [model, provider, Mark] of [
            ["Sonnet", "anthropic", AnthropicMark],
            ["gpt-5", "openai", OpenAIMark],
        ] as const) {
            jest.spyOn(client, "cachedSessionStatus").mockReturnValue({ model });
            await act(async () => root.render(<Mark />));
            const expected = host.querySelector("svg")?.outerHTML;
            await act(async () => root.render(<HelperChip child={conversation} client={client} />));
            const slot = host.querySelector(".mn_HelperProvider");
            expect(slot?.getAttribute("aria-hidden")).toBe("true");
            expect(slot?.getAttribute("data-provider")).toBe(provider);
            expect(slot?.firstElementChild?.outerHTML).toBe(expected);
            const badge = slot?.querySelector(`.mn_HelperGlyph_${status}`);
            expect(badge).not.toBeNull();
            if (icon) expect(badge?.querySelector(`.mj_V6Icon_${icon}`)).not.toBeNull();
        }
        await act(async () => root.unmount());
    },
);

it("keeps the standalone status glyph for unknown providers", async () => {
    const host = document.createElement("div");
    const root = createRoot(host);
    const client = new MatronJournalClient();
    jest.spyOn(client, "cachedSessionStatus").mockReturnValue({ model: "unknown" });
    await act(async () => root.render(<HelperChip child={child} client={client} />));
    expect(host.querySelector(".mn_HelperProvider")).toBeNull();
    expect(host.firstElementChild?.className).toBe("mn_HelperGlyph mn_HelperGlyph_failed");
    expect(host.querySelectorAll("svg")).toHaveLength(1);
    await act(async () => root.unmount());
});

it("hides children regardless of collapse in the new sidebar index", () => {
    expect(childSidebarPlacement(child, buildSidebarIndex([parent, child], new Set()))).toBe("hidden");
    expect(childSidebarPlacement(child, buildSidebarIndex([parent, child], new Set(), new Set(), true))).toBe("hidden");
    expect(
        childSidebarPlacement(child, buildSidebarIndex([parent, child], new Set(), new Set([parent.id]), true)),
    ).toBe("hidden");
});

it("sums hidden unread and attention with a running count", () => {
    const running = { ...child, id: "running", session_state: "running", unread_count: 0 };
    const unread = { ...child, unread_count: 2 };
    const waiting = { ...child, id: "waiting", session_state: "waiting", unread_count: 0 };
    expect(sidebarSubagentSummary([unread, running, waiting], new Set(), new Map([["waiting", 1]]))).toEqual({
        count: 3,
        running: 1,
        unread: 3,
    });
    expect(sidebarNeedsYou(new Map(), new Map([[parent.id, [waiting]]])).get(parent.id)).toBe(1);
    expect(sidebarSubagentSummary([waiting], new Set(), new Map()).unread).toBe(1);
    expect(sidebarSubagentSummary([unread], new Set(), new Map())).toEqual({
        count: 1,
        running: 0,
        unread: 2,
    });
});
