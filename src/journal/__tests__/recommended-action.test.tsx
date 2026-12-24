/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The agent's recommended answer (`recommended_action`, with an optional `recommended_reason`):
 * the item detail draws that button as the primary one and the others as secondary, with the
 * reason as one muted line under the buttons, and the For you row offers it as its tinted button.
 */

import { act, useSyncExternalStore, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";

import { MatronJournalClient } from "../client";
import { fromTrackerItem, rowButton } from "../new/for-you/model";
import { recommendedAction, recommendedReason } from "../tracker/format";
import { ItemDetail } from "../tracker/ItemDetail";
import type { TrackerComment, TrackerItem } from "../types";
import { fakeSeen, trackerComment, trackerItem } from "./tracker-fixtures";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const BUTTONS = ["Approve", "Hold", "Rework"];

const question = (over: Partial<TrackerItem> = {}): TrackerItem =>
    trackerItem({ kind: "question", state: "open", awaiting: "user", actions: BUTTONS, ...over });

function fakeClient(): MatronJournalClient {
    return {
        seen: fakeSeen(),
        getSnapshot: jest.fn().mockReturnValue({ selectedConversationId: "c1", conversations: [] }),
        commentItem: jest.fn().mockResolvedValue(true),
        postTrackerComment: jest.fn().mockResolvedValue({ ok: true }),
        loadMissions: jest.fn().mockResolvedValue(undefined),
        loadItem: jest.fn().mockResolvedValue(undefined),
        spawnConsentRows: jest.fn().mockResolvedValue({ request: null, outcome: null }),
        canReplyToQueue: jest.fn().mockReturnValue(false),
        readQueueEvents: jest.fn().mockResolvedValue([]),
        addLiveListener: jest.fn().mockReturnValue(() => undefined),
        subscribe: jest.fn().mockReturnValue(() => undefined),
        readItem: jest.fn(),
        trackerItemRevision: jest.fn().mockReturnValue("0:0"),
    } as unknown as MatronJournalClient;
}

const roots: Root[] = [];
afterEach(() => {
    act(() => roots.splice(0).forEach((root) => root.unmount()));
    document.body.innerHTML = "";
});

function mount(
    item: TrackerItem,
    comments: TrackerComment[] = [],
    client: MatronJournalClient = fakeClient(),
): Promise<HTMLDivElement> {
    return mountElement(<ItemDetail item={item} comments={comments} client={client} onBack={jest.fn()} />);
}

async function mountElement(element: ReactElement): Promise<HTMLDivElement> {
    const container = document.createElement("div");
    document.body.append(container);
    await act(async () => {
        const root = createRoot(container);
        roots.push(root);
        root.render(element);
    });
    return container;
}

const recommended = (container: HTMLElement): string[] =>
    [...container.querySelectorAll(".mj_TrackerAction_recommended")].map((b) => b.textContent ?? "");
const reasons = (container: HTMLElement): string[] =>
    [...container.querySelectorAll(".mj_TrackerActions_reason")].map((p) => p.textContent ?? "");

describe("recommendedAction", () => {
    it("names an offered label, and nothing for a missing, stale, non-string or multi-select one", () => {
        expect(recommendedAction({ recommended_action: "Hold" }, BUTTONS)).toBe("Hold");
        expect(recommendedAction({}, BUTTONS)).toBeNull();
        expect(recommendedAction({ recommended_action: null }, BUTTONS)).toBeNull();
        expect(recommendedAction({ recommended_action: "Later" }, BUTTONS)).toBeNull();
        expect(recommendedAction({ recommended_action: 3 as unknown as string }, BUTTONS)).toBeNull();
        expect(recommendedAction({ recommended_action: "Hold", multi_select: true }, BUTTONS)).toBeNull();
    });

    it("gives the reason only with a recommendation", () => {
        expect(recommendedReason({ recommended_action: "Hold", recommended_reason: " Wait " }, BUTTONS)).toBe("Wait");
        expect(recommendedReason({ recommended_action: "Later", recommended_reason: "Wait" }, BUTTONS)).toBeNull();
        expect(recommendedReason({ recommended_action: "Hold", recommended_reason: "  " }, BUTTONS)).toBeNull();
    });
});

describe("the item detail marks the recommended answer", () => {
    it("marks the item's recommended button until the user has chosen, with the reason under the buttons", async () => {
        const container = await mount(
            question({ recommended_action: "Hold", recommended_reason: "Review is still open" }),
        );
        expect(recommended(container)).toEqual(["Hold"]);
        expect(reasons(container)).toEqual(["Review is still open"]);
        const row = container.querySelector(".mj_TrackerItemActions")!;
        expect(row.nextElementSibling?.classList.contains("mj_TrackerActions_reason")).toBe(true);
        // Without a recommendation nothing is marked; once the user has chosen, the choice is.
        expect(recommended(await mount(question()))).toEqual([]);
        const chosen = await mount(
            question({ recommended_action: "Hold", recommended_reason: "Why", chosen_action: "Approve" }),
        );
        expect(recommended(chosen)).toEqual([]);
        expect(reasons(chosen)).toEqual([]);
    });

    it("marks a follow-up question's recommended button under that comment", async () => {
        const ask = trackerComment({
            id: "ic_q",
            author: "agent",
            body: "Which colour?",
            actions: ["Red", "Blue"],
            recommended_action: "Blue",
            recommended_reason: "Matches the logo",
        });
        const container = await mount(question({ actions: [], awaiting: "user" }), [ask]);
        expect(recommended(container)).toEqual(["Blue"]);
        expect(reasons(container)).toEqual(["Matches the logo"]);
    });

    it("drops a follow-up's recommendation once its answer is sent, even when the thread is not re-read", async () => {
        const ask = trackerComment({
            id: "ic_q",
            author: "agent",
            body: "Which colour?",
            actions: ["Red", "Blue"],
            recommended_action: "Blue",
            recommended_reason: "Matches the logo",
        });
        const client = fakeClient();
        // The answer lands, but the thread keeps its old rows (its re-read failed).
        const answer = jest.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
        (client as unknown as { commentItem: jest.Mock }).commentItem = answer;
        const container = await mount(question({ actions: [] }), [ask], client);
        const red = () => [...container.querySelectorAll("button")].find((b) => b.textContent === "Red")!;
        // A failed answer keeps the recommendation.
        await act(async () => red().click());
        expect(recommended(container)).toEqual(["Blue"]);
        await act(async () => red().click());
        expect(answer).toHaveBeenCalledTimes(2);
        expect(recommended(container)).toEqual([]);
        expect(reasons(container)).toEqual([]);
        expect(red().getAttribute("aria-pressed")).toBe("true");
    });

    it("keeps a confirmed choice on a thread replaced during the tap when the item's re-read fails", async () => {
        const item = question({ actions: [] });
        const ask = trackerComment({
            id: "ic_q",
            author: "agent",
            body: "Which colour?",
            actions: ["Red", "Blue"],
            recommended_action: "Blue",
            recommended_reason: "Matches the logo",
        });
        const refreshedAsk = { ...ask, recommended_reason: "Matches the new logo" };
        let confirmPost!: (result: { item: TrackerItem }) => void;
        const pendingPost = new Promise<{ item: TrackerItem }>((resolve) => (confirmPost = resolve));
        const api = {
            item: jest
                .fn()
                .mockResolvedValueOnce({ item, comments: [ask] })
                .mockResolvedValueOnce({ item, comments: [refreshedAsk] })
                .mockRejectedValueOnce(new Error("Offline")),
            postItemComment: jest.fn().mockReturnValueOnce(pendingPost),
        };
        const client = new MatronJournalClient();
        Object.assign(client, { api });
        client.openTrackerItem(item.num);
        await client.loadItem(item.num);

        function Detail(): ReactElement {
            const { trackerItem } = useSyncExternalStore(client.subscribe, client.getSnapshot);
            return (
                <ItemDetail
                    item={trackerItem!.item}
                    comments={trackerItem!.comments}
                    client={client}
                    onBack={jest.fn()}
                />
            );
        }

        const container = await mountElement(<Detail />);
        const red = () => [...container.querySelectorAll("button")].find((button) => button.textContent === "Red")!;
        await act(async () => red().click());
        expect(api.postItemComment).toHaveBeenCalledWith(
            item.num,
            { action: "Red", reply_to: ask.id },
            expect.any(String),
        );

        await act(async () => client.loadItem(item.num));
        expect(reasons(container)).toEqual(["Matches the new logo"]);

        await act(async () => confirmPost({ item }));
        expect(client.getSnapshot().itemLoadError).toEqual({ id: String(item.num), message: "Offline" });
        expect(red().getAttribute("aria-pressed")).toBe("true");
        expect(recommended(container)).toEqual([]);
        expect(reasons(container)).toEqual([]);
    });
});

describe("the For you row highlights the recommended answer", () => {
    it("offers the recommended label as its tinted button", () => {
        const item = fromTrackerItem(question({ recommended_action: "Rework" }), {}, []);
        expect(rowButton(item)).toEqual({ label: "Rework", variant: "recommended" });
    });

    it("follows the newest set's recommendation, and falls back to the first answer without one", () => {
        const thread = [
            trackerComment({ id: "ic_b", author: "agent", actions: ["Now", "Later"], recommended_action: "Later" }),
        ];
        expect(rowButton(fromTrackerItem(question({ recommended_action: "Rework" }), {}, thread))).toEqual({
            label: "Later",
            variant: "recommended",
        });
        expect(rowButton(fromTrackerItem(question(), {}, []))).toEqual({ label: "Approve", variant: "outline" });
    });

    it("does not resurface the item's own recommendation when its thread is not read", () => {
        // A follow-up was answered, so the item waits on the agent and the row reads no thread: a later
        // set may have replaced the item's own, so its old recommendation is unavailable.
        const waiting = question({ awaiting: "agent", comment_count: 2, recommended_action: "Rework" });
        expect(rowButton(fromTrackerItem(waiting, {}, undefined))).toEqual({ label: "Approve", variant: "outline" });
    });
});
