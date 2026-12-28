/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The new look's item detail markup from the design's detail draft: the header's age and status
 * glyph (FD-1, FD-2), the labels among the facts (FD-4), "name · age" author lines (FD-5), the
 * first message's choice marker (FD-7), the reply field's placeholder and glyphs (FD-11) and the
 * approval card's Task head and Decline (FD-8). The current look keeps its own markup.
 */

import { readFileSync } from "node:fs";
import postcss, { type Declaration, type Rule } from "postcss";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import type { MatronJournalClient } from "../client";
import { DetailVariantContext, detailAge, type DetailVariant } from "../tracker/detail-variant";
import { ItemDetail } from "../tracker/ItemDetail";
import type { TrackerComment, TrackerItem } from "../types";
import { fakeSeen, trackerComment, trackerItem } from "./tracker-fixtures";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = Date.parse("2026-12-03T09:41:00Z");

function fakeClient(spawn: unknown = { request: null, outcome: null }): Record<string, unknown> {
    return {
        seen: fakeSeen(),
        getSnapshot: jest.fn().mockReturnValue({ selectedConversationId: "c1", conversations: [] }),
        commentItem: jest.fn().mockResolvedValue(true),
        closeTrackerItem: jest.fn().mockResolvedValue(true),
        reopenTrackerItem: jest.fn().mockResolvedValue(true),
        setItemLabels: jest.fn().mockResolvedValue(true),
        closeTrackerView: jest.fn(),
        selectConversation: jest.fn().mockResolvedValue(undefined),
        openTrackerLink: jest.fn(),
        openTrackerMission: jest.fn(),
        loadMissions: jest.fn().mockResolvedValue(undefined),
        loadItem: jest.fn().mockResolvedValue(undefined),
        spawnConsentRows: jest.fn().mockResolvedValue(spawn),
        answerSpawnConsent: jest.fn().mockResolvedValue(undefined),
    };
}

let container: HTMLDivElement | undefined;
let root: Root | undefined;

beforeEach(() => {
    jest.useFakeTimers({ now: NOW, doNotFake: ["queueMicrotask", "nextTick", "setImmediate"] });
});

afterEach(() => {
    if (root) act(() => root!.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    jest.useRealTimers();
});

async function mount(
    variant: DetailVariant,
    item: TrackerItem,
    comments: TrackerComment[] = [],
    client = fakeClient(),
): Promise<void> {
    container = document.createElement("div");
    document.body.append(container);
    await act(async () => {
        root = createRoot(container!);
        root.render(
            <DetailVariantContext.Provider value={variant}>
                <ItemDetail
                    item={item}
                    comments={comments}
                    client={client as unknown as MatronJournalClient}
                    onBack={jest.fn()}
                />
            </DetailVariantContext.Provider>,
        );
    });
    await act(async () => {
        await Promise.resolve();
    });
}

const text = (selector: string): string | null => container!.querySelector(selector)?.textContent ?? null;

const question = (over: Partial<TrackerItem> = {}): TrackerItem =>
    trackerItem({
        kind: "question",
        state: "open",
        awaiting: "user",
        actions: ["Keep it here", "Split it out"],
        created_at: NOW - 14 * 60_000,
        labels: ["battery", "hidden-tab"],
        ...over,
    });

const reply = (over: Partial<TrackerComment> = {}): TrackerComment =>
    trackerComment({ id: "ic_2", author: "agent", body: "About a day.", created_at: NOW - 6 * 60_000, ...over });

describe("detailAge", () => {
    it("steps like a For you row's age, with ago after it", () => {
        expect(detailAge(NOW - 20_000, NOW)).toEqual({ age: "just now", ago: false });
        expect(detailAge(NOW - 14 * 60_000, NOW)).toEqual({ age: "14 min", ago: true });
        expect(detailAge(NOW - 3 * 3_600_000, NOW)).toEqual({ age: "3 h", ago: true });
        expect(detailAge(NOW - 9 * 86_400_000, NOW)).toEqual({ age: "9 d", ago: true });
    });
});

describe("the new look's item detail", () => {
    it("heads the item with its age and a status glyph in a tinted pill", async () => {
        await mount("new", question());
        expect(text(".mj_TrackerItemHead_age")).toBe("14 min ago");
        expect(text(".mj_TrackerItemHead_ago")).toBe(" ago");
        const pill = container!.querySelector(".mj_TrackerStatusPill")!;
        expect(pill.getAttribute("data-status")).toBe("needs-you");
        expect(pill.querySelector(".mn_StatusGlyph")).not.toBeNull();
        expect(container!.querySelector(".mj_TrackerItemHead_kind")!.getAttribute("data-kind")).toBe("question");
    });

    it("lists the labels among the facts, not as chips", async () => {
        await mount("new", question());
        const facts = [...container!.querySelectorAll(".mj_TrackerFields dt")].map((dt) => dt.textContent);
        expect(facts).toContain("Labels");
        expect(text(".mj_TrackerFields_row:last-child dd")).toBe("battery, hidden-tab");
        expect(container!.querySelector(".mj_TrackerLabels")).toBeNull();
    });

    it("marks the first message while its choice waits below, then with the answer", async () => {
        await mount("new", question(), [reply()]);
        expect(text(".mj_TrackerChoiceMark")).toBe("Choice below");
        act(() => root!.unmount());
        container!.remove();
        await mount("new", question({ chosen_action: "Split it out" }), [reply()]);
        expect(text(".mj_TrackerChoiceMark")).toBe("You chose: Split it out");
    });

    it("shows no marker with nothing after the first message", async () => {
        await mount("new", question());
        expect(container!.querySelector(".mj_TrackerChoiceMark")).toBeNull();
    });

    it("writes ages in words on every author line", async () => {
        await mount("new", question(), [reply()]);
        const times = [...container!.querySelectorAll(".mj_TrackerComment_time")].map((t) => t.textContent);
        expect(times).toEqual(["14 min ago", "6 min ago"]);
    });

    it("asks an open approval's question in the reply field, with a plus and an up arrow", async () => {
        await mount("new", question({ labels: ["consent"], actions: ["Approve", "Decline"] }));
        const field = container!.querySelector<HTMLTextAreaElement>(".mj_TrackerComposer_input")!;
        expect(field.placeholder).toBe("Ask a question first…");
        expect(container!.querySelector(".mj_TrackerComposer_send path")!.getAttribute("d")).toContain("M12 19V6");
        expect(container!.querySelector(".mj_TrackerFields")?.textContent ?? "").not.toContain("consent");
    });

    it.each([".mj_TrackerComposer_input", ".mj_TrackerThread"])("stages files dropped on %s", async (selector) => {
        await mount("new", question(), [reply()]);
        const target = container!.querySelector(selector)!;
        const files = [new File(["hello"], "notes.txt"), new File(["review"], "review.txt")];
        const drag = (type: string, types = ["Files"], relatedTarget: Node | null = null): Event => {
            const event = new MouseEvent(type, { bubbles: true, cancelable: true, relatedTarget });
            Object.defineProperty(event, "dataTransfer", {
                value: { types, files: type === "drop" ? files : [] },
            });
            act(() => target.dispatchEvent(event));
            return event;
        };
        expect(drag("dragover", ["text/plain"]).defaultPrevented).toBe(false);
        expect(drag("drop", ["text/plain"]).defaultPrevented).toBe(false);
        expect(text(".mj_DragOverlay")).toBeNull();
        expect(text(".mj_TrackerComposer_chipName")).toBeNull();

        drag("dragenter");
        expect(text(".mj_DragOverlay")).toBe("Drop files to attach");
        expect(drag("dragover").defaultPrevented).toBe(true);
        drag("dragleave", ["Files"], container!.querySelector(".mj_TrackerComposer"));
        expect(text(".mj_DragOverlay")).toBe("Drop files to attach");
        drag("dragleave");
        expect(text(".mj_DragOverlay")).toBeNull();
        drag("dragenter");
        expect(drag("drop").defaultPrevented).toBe(true);
        expect(text(".mj_DragOverlay")).toBeNull();
        expect(
            [...container!.querySelectorAll(".mj_TrackerComposer_chipName")].map((chip) => chip.textContent),
        ).toEqual(["notes.txt", "review.txt"]);
    });

    it("stages a dropped file on a narrow item reply", async () => {
        const originalWidth = window.innerWidth;
        Object.defineProperty(window, "innerWidth", { configurable: true, value: 390 });
        try {
            await mount("new", question());
            const composer = container!.querySelector(".mj_TrackerComposer")!;
            const file = new File(["hello"], "dropped.txt", { type: "text/plain" });
            const event = new Event("drop", { bubbles: true, cancelable: true });
            Object.defineProperty(event, "dataTransfer", { value: { types: ["Files"], files: [file] } });
            act(() => composer.dispatchEvent(event));
            expect(text(".mj_TrackerComposer_chipName")).toBe("dropped.txt");
            expect(event.defaultPrevented).toBe(true);
        } finally {
            Object.defineProperty(window, "innerWidth", { configurable: true, value: originalWidth });
        }
    });

    it("uses the chat attach glyph", async () => {
        await mount("new", question());
        expect(container!.querySelector(".mj_TrackerComposer_attach .mn_BarGlyph")).not.toBeNull();
    });

    const spawn = {
        request: {
            seq: 1,
            convo_id: "c1",
            ts: NOW - 60_000,
            sender: "agent",
            type: "permission_request",
            payload: { kind: "agent_spawn", request_id: "sr_1", task: "Run the trace.", target_name: "box-a" },
        },
        outcome: null,
    };
    const approval = question({
        labels: ["consent"],
        actions: ["Approve", "Decline"],
        consent: "spawn",
        links: [{ url: "matron://consent/spawn/sr_1" }],
        origin_convo_id: "c1",
    } as Partial<TrackerItem>);

    it("draws a session-start approval's card with a Task head and Decline, and no consent link", async () => {
        await mount("new", approval, [], fakeClient(spawn));
        expect(text(".mj_SpawnTaskHead .mj_SpawnDetail_label")).toBe("Task");
        expect(text(".mj_SpawnTaskHead_copy")).toBe("Copy");
        const buttons = [...container!.querySelectorAll(".mj_PromptOptions button")].map((b) => b.textContent);
        expect(buttons).toEqual(["Decline", "Approve"]);
        expect(container!.querySelector(".mj_TrackerLinks")).toBeNull();
    });

    const decision = { kind: "spawn", approved: true, reason: "Matches the project rules.", askId: "sr_1" };
    const prefix = `Approved automatically: ${decision.reason}. `;
    const remainder = "Starting the new chat on box-a.";
    const closing = trackerComment({
        author: "agent",
        kind: "status",
        meta: { to: { state: "closed", resolution: "decided", awaiting: null } },
        body: prefix + remainder,
    });
    const automatic = { ...spawn, coordinatorDecision: decision };

    it("shows the reason only on the card and copies the remaining closing note", async () => {
        await mount("new", approval, [closing], fakeClient(automatic));
        expect(text(".mj_CoordinatorBadge")).toContain(decision.reason);
        expect(text(".mj_TrackerComment")).not.toContain(decision.reason);
        expect(text(".mj_TrackerComment")).toContain(remainder);
        const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
        const writeText = jest.fn().mockResolvedValue(undefined);
        Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
        try {
            await act(async () => container!.querySelector<HTMLButtonElement>(".mj_TrackerComment_copy")!.click());
            expect(writeText).toHaveBeenCalledWith(remainder);
        } finally {
            if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
            else Reflect.deleteProperty(navigator, "clipboard");
        }
        expect(closing.body).toBe(prefix + remainder);
    });

    it("also matches a journal that keeps the reason's own full stop", async () => {
        const body = `Approved automatically: ${decision.reason} ${remainder}`;
        await mount("new", approval, [trackerComment({ ...closing, body })], fakeClient(automatic));
        expect(text(".mj_TrackerComment")).not.toContain(decision.reason);
        expect(text(".mj_TrackerComment")).toContain(remainder);
    });

    it("matches the whole reason including internal full stops", async () => {
        const reason = "Review only. No edits";
        const body = `Approved automatically: ${reason}. ${remainder}`;
        await mount(
            "new",
            approval,
            [trackerComment({ ...closing, body })],
            fakeClient({ ...spawn, coordinatorDecision: { ...decision, reason } }),
        );
        expect(text(".mj_TrackerComment")).not.toContain(reason);
        expect(text(".mj_TrackerComment")).toContain(remainder);
    });

    it.each([
        ["user", { author: "user" }],
        ["agent", { kind: "comment" }],
        ["agent session", { convo_id: "c2" }],
        ["other decision", { body: "Declined automatically: " + decision.reason + ". " + remainder }],
        ["other reason", { body: "Approved automatically: Different. " + remainder }],
        ["empty remainder", { body: prefix.trim() }],
    ] as const)("keeps the full %s note", async (_, changes) => {
        const comment = { ...closing, ...changes };
        const client = fakeClient(automatic);
        client.getSnapshot = () => ({ conversations: [], userSettings: { display_mode: "developer" } });
        await mount("new", approval, [comment], client);
        expect(text(".mj_TrackerComment")).toContain(comment.body);
    });

    it("keeps the note when the badge has no reason", async () => {
        const body = "Approved automatically. " + remainder;
        await mount(
            "new",
            approval,
            [{ ...closing, body }],
            fakeClient({ ...spawn, coordinatorDecision: { ...decision, reason: "" } }),
        );
        expect(text(".mj_TrackerComment")).toContain(body);
    });

    it("keeps the note when the request card is missing", async () => {
        await mount("new", approval, [closing], fakeClient({ ...automatic, request: null }));
        expect(text(".mj_TrackerComment")).toContain(closing.body);
    });

    it("keeps the full note in the current look", async () => {
        await mount("current", approval, [closing], fakeClient(automatic));
        expect(text(".mj_TrackerComment")).toContain(closing.body);
    });
});

describe("the current look's item detail", () => {
    it("keeps its own ages, labels, placeholder and spawn card words", async () => {
        await mount("current", question(), [reply()]);
        expect(container!.querySelector(".mj_TrackerItemHead_age")).toBeNull();
        expect(container!.querySelector(".mj_TrackerChoiceMark")).toBeNull();
        expect(container!.querySelector(".mj_TrackerLabels")).not.toBeNull();
        expect(container!.querySelector<HTMLTextAreaElement>(".mj_TrackerComposer_input")!.placeholder).toBe("Reply…");
        expect(text(".mj_TrackerComment_time")).toBe("6m ago");
    });
});

describe("the new look's approval card skin", () => {
    const root = postcss.parse(readFileSync("src/journal/new/for-you/item-detail.pcss", "utf8"));
    const decls = (selector: string): Record<string, string> => {
        const out: Record<string, string> = {};
        root.walkRules((rule: Rule) => {
            if (rule.parent?.type !== "root" || !rule.selectors.includes(selector)) return;
            rule.walkDecls((decl: Declaration) => void (out[decl.prop] = decl.value));
        });
        return out;
    };
    const at = '[data-look="new"] .mn_FyDetail ';

    it("hides the card's own header, headline and From row", () => {
        for (const part of [
            ".mj_PromptCard_spawn > .mj_PromptHeader",
            ".mj_PromptCard_spawn > .mj_PromptBody",
            ".mj_TrackerConsent .mj_SpawnDetails > .mj_SpawnDetail_from",
        ]) {
            expect(decls(at + part).display).toBe("none");
        }
    });

    it("lays the details out as a grid and puts Approve before Decline", () => {
        expect(decls(at + ".mj_TrackerConsent .mj_SpawnDetails").display).toBe("grid");
        expect(decls(at + ".mj_TrackerConsent .mj_SpawnDetail_label")["text-transform"]).toBe("uppercase");
        expect(decls(at + ".mj_TrackerConsent .mj_SpawnTaskHead")["justify-content"]).toBe("space-between");
        expect(decls(at + ".mj_PromptCard_spawn .mj_PromptOptions button.mj_PromptOption_affirmative").order).toBe(
            "-1",
        );
    });
});
