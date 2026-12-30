/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/* The new look retires an answer set on reply; the current look stays unchanged. */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import type { MatronJournalClient } from "../client";
import { DetailVariantContext, type DetailVariant } from "../tracker/detail-variant";
import { newestActionSet } from "../tracker/format";
import { ItemDetail } from "../tracker/ItemDetail";
import type { TrackerComment, TrackerItem } from "../types";
import { fakeSeen, trackerComment, trackerItem } from "./tracker-fixtures";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function fakeClient(): Record<string, unknown> & { commentItem: jest.Mock; postTrackerComment: jest.Mock } {
    return {
        seen: fakeSeen(),
        getSnapshot: jest.fn().mockReturnValue({ selectedConversationId: "c1", conversations: [] }),
        commentItem: jest.fn().mockResolvedValue(true),
        postTrackerComment: jest.fn().mockResolvedValue({ ok: true }),
        closeTrackerItem: jest.fn().mockResolvedValue(true),
        reopenTrackerItem: jest.fn().mockResolvedValue(true),
        setItemLabels: jest.fn().mockResolvedValue(true),
        closeTrackerView: jest.fn(),
        selectConversation: jest.fn().mockResolvedValue(undefined),
        openTrackerLink: jest.fn(),
        openTrackerMission: jest.fn(),
        loadMissions: jest.fn().mockResolvedValue(undefined),
        loadItem: jest.fn().mockResolvedValue(undefined),
        spawnConsentRows: jest.fn().mockResolvedValue({ request: null, outcome: null }),
        answerSpawnConsent: jest.fn().mockResolvedValue(undefined),
        sendMessage: jest.fn().mockResolvedValue(true),
        canReplyToQueue: () => false,
        readQueueEvents: async () => [],
        addLiveListener: () => () => undefined,
        subscribe: () => () => undefined,
    };
}

let container: HTMLDivElement;
let root: Root;

afterEach(() => {
    act(() => root.unmount());
    container.remove();
});

async function mount(
    variant: DetailVariant,
    item: TrackerItem,
    comments: TrackerComment[],
    client = fakeClient(),
): Promise<typeof client> {
    container = document.createElement("div");
    document.body.append(container);
    await act(async () => {
        root = createRoot(container);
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
    return client;
}

/** Each set of buttons as [label, enabled, chosen] rows, in page order. */
function sets(): Array<Array<[string, boolean, boolean]>> {
    return [...container.querySelectorAll(".mj_TrackerActions")].map((group) =>
        [...group.querySelectorAll<HTMLButtonElement>(".mj_TrackerAction")].map((button) => [
            button.textContent ?? "",
            !button.disabled,
            button.getAttribute("aria-pressed") === "true",
        ]),
    );
}

const openQuestion = (over: Partial<TrackerItem> = {}): TrackerItem =>
    trackerItem({ kind: "question", state: "open", awaiting: "user", actions: ["Keep it", "Split it"], ...over });

const followUp = (over: Partial<TrackerComment> = {}): TrackerComment =>
    trackerComment({ id: "ic_q2", author: "agent", body: "And the docs?", actions: ["Now", "Later"], ...over });

describe("the new look's item detail keeps one set of answers live", () => {
    it("lets only the newest unanswered set be tapped; an earlier answered set is hidden", async () => {
        await mount("new", openQuestion({ chosen_action: "Keep it", chosen_actions: ["Keep it"] }), [followUp()]);
        expect(sets()).toEqual([
            [
                ["Now", true, false],
                ["Later", true, false],
            ],
        ]);
    });

    it("replaces an earlier set that was never answered with a note, and no buttons", async () => {
        await mount("new", openQuestion(), [followUp()]);
        // Exactly one set of buttons, and it is the follow-up's.
        expect(sets()).toEqual([
            [
                ["Now", true, false],
                ["Later", true, false],
            ],
        ]);
        const [live] = container.querySelectorAll(".mj_TrackerActions");
        const comments = container.querySelectorAll(".mj_TrackerComment");
        expect(comments[comments.length - 1].contains(live)).toBe(true);
        // The item's own set is gone: no buttons for it anywhere, a note where it was posed.
        expect(container.querySelector(".mj_TrackerItemActions")).toBeNull();
        const note = container.querySelector(".mj_TrackerActions_replaced")!;
        expect(note.textContent).toBe("Replaced by a newer question");
        expect(note.classList.contains("mj_TrackerActions_superseded")).toBe(true);
        expect(container.querySelector(".mj_TrackerThread")!.contains(note)).toBe(false);
        expect(note.querySelector("button")).toBeNull();
    });

    it("does not render an earlier answered item set", async () => {
        await mount("new", openQuestion({ chosen_action: "Keep it" }), [followUp()]);
        expect(container.querySelector(".mj_TrackerItemActions")).toBeNull();
        expect(container.querySelector(".mj_TrackerActions_replaced")).toBeNull();
    });

    it("replaces an earlier comment's unanswered set with a note inside that comment", async () => {
        await mount("new", openQuestion({ actions: [] }), [
            trackerComment({ id: "ic_q1", author: "agent", body: "First?", actions: ["Yes", "No"] }),
            followUp(),
        ]);
        const comments = container.querySelectorAll(".mj_TrackerComment");
        expect(comments[0].querySelector(".mj_TrackerActions")).toBeNull();
        expect(comments[0].querySelector(".mj_TrackerActions_replaced")?.textContent).toBe(
            "Replaced by a newer question",
        );
        expect(sets()).toEqual([
            [
                ["Now", true, false],
                ["Later", true, false],
            ],
        ]);
        expect(comments[1].querySelector(".mj_TrackerActions_replaced")).toBeNull();
    });

    it("does not mark the item's own set superseded while it is the newest", async () => {
        await mount("new", openQuestion(), []);
        const itemSet = container.querySelector(".mj_TrackerItemActions")!;
        expect(itemSet.classList.contains("mj_TrackerActions_superseded")).toBe(false);
        expect(container.querySelector(".mj_TrackerActions_replaced")).toBeNull();
    });

    it("has no live set once the newest one is answered", async () => {
        await mount("new", openQuestion(), [followUp({ chosen_action: "Later", chosen_actions: ["Later"] })]);
        expect(
            sets()
                .flat()
                .some(([, enabled]) => enabled),
        ).toBe(false);
        expect(sets()).toEqual([]);
    });

    it("keeps the item's own set live when no comment offers a newer one", async () => {
        const client = await mount("new", openQuestion(), [
            trackerComment({ id: "ic_note", author: "agent", body: "Context.", actions: [] }),
        ]);
        expect(sets()).toEqual([
            [
                ["Keep it", true, false],
                ["Split it", true, false],
            ],
        ]);
        await act(async () => container.querySelector<HTMLButtonElement>(".mj_TrackerAction")!.click());
        expect(client.commentItem).toHaveBeenCalledWith(
            1,
            { action: "Keep it", body: "Keep it" },
            expect.any(String),
            expect.any(AbortSignal),
        );
    });

    it("answers the live set when tapped", async () => {
        const client = await mount("new", openQuestion({ chosen_action: "Keep it" }), [followUp()]);
        const now = [...container.querySelectorAll<HTMLButtonElement>(".mj_TrackerAction")].find(
            (b) => b.textContent === "Now",
        )!;
        await act(async () => now.click());
        expect(client.commentItem).toHaveBeenCalledWith(1, { action: "Now", reply_to: "ic_q2" }, expect.any(String));
    });

    it("hides earlier answered multi-select sets", async () => {
        await mount("new", openQuestion(), [
            followUp({ id: "ic_pick", actions: ["A", "B"], multi_select: true, chosen_actions: ["A"] }),
            followUp(),
        ]);
        expect(container.querySelector(".mj_TrackerChecklist")).toBeNull();
    });

    async function rerender(item: TrackerItem, comments: TrackerComment[], client: ReturnType<typeof fakeClient>) {
        await act(async () =>
            root.render(
                <DetailVariantContext.Provider value="new">
                    <ItemDetail
                        item={item}
                        comments={comments}
                        client={client as unknown as MatronJournalClient}
                        onBack={jest.fn()}
                    />
                </DetailVariantContext.Provider>,
            ),
        );
    }

    for (const later of [false, true]) {
        const item = openQuestion(later ? { actions: [] } : {});
        const comments = later ? [followUp()] : [];
        it(`retires a ${later ? "follow-up" : "opening"} tap before confirmation and after echo/refresh`, async () => {
            const client = fakeClient();
            let confirm!: (value: boolean) => void;
            client.commentItem.mockReturnValueOnce(
                new Promise<boolean>((resolve) => {
                    confirm = resolve;
                }),
            );
            await mount("new", item, comments, client);
            await act(async () => container.querySelector<HTMLButtonElement>(".mj_TrackerAction")!.click());
            expect(sets()).toEqual(
                later
                    ? []
                    : [
                          [
                              ["Sending…", false, true],
                              ["Split it", false, false],
                          ],
                      ],
            );
            await act(async () => confirm(true));
            expect(sets()).toEqual([]);
            const echoedItem = later ? item : { ...item, chosen_action: "Keep it" };
            const echoedComments = later ? [followUp({ chosen_action: "Now" })] : [];
            await rerender(echoedItem, echoedComments, client);
            expect(sets()).toEqual([]);
            await act(async () => root.unmount());
            root = createRoot(container);
            await rerender(
                { ...echoedItem },
                echoedComments.map((c) => ({ ...c })),
                client,
            );
            expect(sets()).toEqual([]);
        });

        it(`retires a typed reply to a ${later ? "follow-up" : "opening"} question`, async () => {
            const client = fakeClient();
            let confirm!: (value: { ok: boolean }) => void;
            client.postTrackerComment.mockReturnValueOnce(
                new Promise((resolve) => {
                    confirm = resolve;
                }),
            );
            await mount("new", item, comments, client);
            const field = container.querySelector<HTMLTextAreaElement>(".mj_TrackerComposer_input")!;
            await act(async () => {
                Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!.call(
                    field,
                    "My own answer",
                );
                field.dispatchEvent(new Event("input", { bubbles: true }));
            });
            await act(async () => container.querySelector<HTMLButtonElement>(".mj_TrackerComposer_send")!.click());
            expect(sets()).toEqual([]);
            await act(async () => confirm({ ok: true }));
            expect(sets()).toEqual([]);
            const echoed = [
                ...comments,
                trackerComment({ id: "ic_reply", author: "user", body: "My own answer", created_at: 10 }),
            ];
            await act(async () => root.unmount());
            root = createRoot(container);
            await rerender(item, echoed, client);
            expect(sets()).toEqual([]);
            await rerender(item, [...echoed, followUp({ id: "ic_next" })], client);
            expect(sets()).toHaveLength(1);
        });
    }

    it("restores an unanswered set and keeps the draft when a typed reply fails", async () => {
        const client = fakeClient();
        client.postTrackerComment.mockResolvedValueOnce({ ok: false, reason: "Try again." });
        await mount("new", openQuestion(), [], client);
        const field = container.querySelector<HTMLTextAreaElement>(".mj_TrackerComposer_input")!;
        await act(async () => {
            Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!.call(
                field,
                "My answer",
            );
            field.dispatchEvent(new Event("input", { bubbles: true }));
        });
        const send = container.querySelector<HTMLButtonElement>(".mj_TrackerComposer_send")!;
        await act(async () => send.click());
        expect(sets()).toHaveLength(1);
        expect(field.value).toBe("My answer");
        expect(container.textContent).toContain("Try again.");
        await act(async () => send.click());
        expect(client.postTrackerComment.mock.calls[0]).toEqual(client.postTrackerComment.mock.calls[1]);
        expect(sets()).toEqual([]);
    });

    it("restores the set on failure and retries with the same key", async () => {
        const client = fakeClient();
        client.commentItem.mockResolvedValueOnce(false);
        await mount("new", openQuestion(), [followUp()], client);
        await act(async () => container.querySelector<HTMLButtonElement>(".mj_TrackerAction")!.click());
        expect(sets()).toHaveLength(1);
        await act(async () => container.querySelector<HTMLButtonElement>(".mj_TrackerAction")!.click());
        expect(client.commentItem.mock.calls[0]).toEqual(client.commentItem.mock.calls[1]);
        expect(sets()).toEqual([]);
    });
});

describe("a typed question keeps the buttons it does not answer", () => {
    const reply = trackerComment({ id: "ic_reply", author: "user", body: "What is this?", created_at: 10 });
    const kept: Array<[string, TrackerItem, TrackerComment[]]> = [
        ["an approval card", openQuestion({ consent: "mission_share" }), []],
        ["a notice", openQuestion({ kind: "notice", actions: ["Seen"] }), []],
        ["a Face ID question", openQuestion({ step_up: true }), []],
        ["a Face ID follow-up", openQuestion({ actions: [] }), [followUp({ step_up: true })]],
    ];

    it.each(kept)("keeps them on %s, while sending and once echoed", async (_name, item, comments) => {
        const client = await mount("new", item, comments);
        const before = sets();
        expect(before).toHaveLength(1);
        const field = container.querySelector<HTMLTextAreaElement>(".mj_TrackerComposer_input")!;
        await act(async () => {
            Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!.call(
                field,
                reply.body,
            );
            field.dispatchEvent(new Event("input", { bubbles: true }));
        });
        await act(async () => container.querySelector<HTMLButtonElement>(".mj_TrackerComposer_send")!.click());
        expect(client.postTrackerComment).toHaveBeenCalled();
        expect(sets()).toEqual(before);
        await act(async () => root.unmount());
        container.remove();
        await mount("new", item, [...comments, reply]);
        expect(sets()).toEqual(before);
        expect(newestActionSet(item, item.actions ?? [], [...comments, reply])?.answered).toBe(false);
    });

    it("still retires them once tapped", async () => {
        const tap = { ...reply, action: "Keep it", body: "Keep it" };
        await mount("new", openQuestion({ consent: "mission_share" }), [tap]);
        expect(sets()).toEqual([]);
    });

    it("retires an ordinary follow-up on a Face ID item", async () => {
        await mount("new", openQuestion({ step_up: true }), [followUp(), reply]);
        expect(sets()).toEqual([]);
    });
});

describe("the current look's item detail", () => {
    it("still lets every set be tapped while the item is open", async () => {
        await mount("current", openQuestion({ chosen_action: "Keep it" }), [followUp()]);
        const enabled = sets().map((set) => set.filter(([, on, chosen]) => on || chosen).length);
        // The chosen button does nothing when tapped again but is not disabled.
        expect(enabled).toEqual([2, 2]);
        expect(container.querySelector(".mj_TrackerActions_record")).toBeNull();
    });
});

describe.each(["new", "current"] as const)("persisted retirement in the %s look", (variant) => {
    it("keeps retired item and comment buttons visible but inert, with a new offer live", async () => {
        const client = await mount(variant, openQuestion({ retired: true }), [
            followUp({ id: "old", retired: true }),
            followUp({ id: "new" }),
        ]);
        const groups = container.querySelectorAll(".mj_TrackerActions_retired");
        expect(groups).toHaveLength(2);
        for (const group of groups) {
            const buttons = group.querySelectorAll<HTMLButtonElement>("button");
            expect(buttons).toHaveLength(2);
            for (const button of buttons) {
                expect(button.disabled).toBe(true);
                await act(async () => button.click());
            }
        }
        expect(client.commentItem).not.toHaveBeenCalled();
        expect([...container.querySelectorAll<HTMLButtonElement>(".mj_TrackerAction:not(:disabled)")]).toHaveLength(2);
    });

    it("disables retired multi-select answers", async () => {
        await mount(variant, openQuestion({ retired: true, multi_select: true }), []);
        const checks = container.querySelectorAll<HTMLInputElement>(".mj_TrackerActions_retired input");
        expect(checks).toHaveLength(2);
        expect([...checks].every((check) => check.disabled)).toBe(true);
        expect(container.querySelector(".mj_TrackerChecklist_send")).toBeNull();
    });
});
