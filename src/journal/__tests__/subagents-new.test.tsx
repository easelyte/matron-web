import { act } from "react";
import { createRoot } from "react-dom/client";
import { HelperChip, HelperMeta } from "../new/chats/Subagents";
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

it("uses a single failure mark and actual cached model and activity duration", async () => {
    const host = document.createElement("div");
    const root = createRoot(host);
    const client = new MatronJournalClient();
    jest.spyOn(client, "cachedSessionStatus").mockReturnValue({ model: "Sonnet" });
    await act(async () => root.render(<HelperChip child={child} client={client} metadata />));
    expect(host.querySelectorAll("svg")).toHaveLength(1);
    expect(host.querySelector(".mn_HelperGlyph_failed")).not.toBeNull();
    expect(host.textContent).toBe("ReviewSonnet38s");
    await act(async () => root.render(<HelperMeta child={child} client={client} state />));
    expect(host.textContent).toBe("SonnetFailed38s");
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
