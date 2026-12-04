/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The new look's item detail keeps one set of answers live: the newest set, while it is
 * unanswered. An earlier set that was answered stays where it was posed as a record, its chosen
 * answer filled and the rest disabled; one that was never answered shows only a note that a newer
 * question replaced it. The current look is unchanged: every set stays tappable while the item is open.
 */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import type { MatronJournalClient } from "../client";
import { DetailVariantContext, type DetailVariant } from "../tracker/detail-variant";
import { ItemDetail } from "../tracker/ItemDetail";
import type { TrackerComment, TrackerItem } from "../types";
import { fakeSeen, trackerComment, trackerItem } from "./tracker-fixtures";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function fakeClient(): Record<string, unknown> & { commentItem: jest.Mock } {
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
    it("lets only the newest unanswered set be tapped; an earlier answered set is a record", async () => {
        await mount("new", openQuestion({ chosen_action: "Keep it", chosen_actions: ["Keep it"] }), [followUp()]);
        expect(sets()).toEqual([
            [
                ["Keep it", false, true],
                ["Split it", false, false],
            ],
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

    it("keeps an earlier answered item set where it was posed, not at the foot", async () => {
        await mount("new", openQuestion({ chosen_action: "Keep it", chosen_actions: ["Keep it"] }), [followUp()]);
        const itemSet = container.querySelector(".mj_TrackerItemActions")!;
        // The new look moves the item's own live set to the foot; a superseded one is marked so it
        // stays under the body.
        expect(itemSet.classList.contains("mj_TrackerActions_superseded")).toBe(true);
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
        // The item's unanswered set was replaced, so the answered follow-up is the only row.
        expect(sets()).toEqual([
            [
                ["Now", false, false],
                ["Later", false, true],
            ],
        ]);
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
        expect(client.commentItem).toHaveBeenCalledWith(1, { action: "Keep it", body: "Keep it" }, expect.any(String));
    });

    it("answers the live set when tapped", async () => {
        const client = await mount("new", openQuestion({ chosen_action: "Keep it" }), [followUp()]);
        const now = [...container.querySelectorAll<HTMLButtonElement>(".mj_TrackerAction")].find(
            (b) => b.textContent === "Now",
        )!;
        await act(async () => now.click());
        expect(client.commentItem).toHaveBeenCalledWith(1, { action: "Now", reply_to: "ic_q2" }, expect.any(String));
    });

    it("shows an earlier multi-select set as a record without its Send", async () => {
        await mount("new", openQuestion(), [
            trackerComment({
                id: "ic_pick",
                author: "agent",
                body: "Which ones?",
                actions: ["A", "B"],
                multi_select: true,
                chosen_actions: ["A"],
            }),
            followUp(),
        ]);
        const checklist = container.querySelector(".mj_TrackerChecklist")!;
        expect(checklist).not.toBeNull();
        expect(checklist.textContent).not.toContain("Send");
        expect(
            [...checklist.querySelectorAll<HTMLInputElement>("input[type=checkbox]")].every((box) => box.disabled),
        ).toBe(true);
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
