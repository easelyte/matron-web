/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The new For you list's row offers only the newest set of answers on an item, the same set the
 * item detail keeps live: a follow-up's buttons replace the item's own, and none show once the
 * newest set is answered.
 */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import type { MatronJournalClient } from "../client";
import { ForYouMount } from "../new/for-you/ForYouMount";
import { fromTrackerItem, rowButton, toRow } from "../new/for-you/model";
import type { ClientState, TrackerComment, TrackerItem } from "../types";
import { trackerComment, trackerItem } from "./tracker-fixtures";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const question = (over: Partial<TrackerItem> = {}): TrackerItem =>
    trackerItem({
        kind: "question",
        state: "open",
        awaiting: "user",
        actions: ["Keep it", "Split it"],
        comment_count: 1,
        last_comment_at: 10,
        ...over,
    });

const setB = (over: Partial<TrackerComment> = {}): TrackerComment =>
    trackerComment({ id: "ic_b", author: "agent", body: "And the docs?", actions: ["Now", "Later"], ...over });

const rowLabel = (item: TrackerItem, thread?: TrackerComment[] | null): string | undefined =>
    toRow(fromTrackerItem(item, {}, thread), Date.now()).button?.label;

describe("the For you row offers only the newest set of answers", () => {
    it("shows the follow-up's first answer, not the item's older set", () => {
        const thread = [setB()];
        const item = fromTrackerItem(question(), {}, thread);
        expect(item.options).toEqual(["Now", "Later"]);
        expect(item.replyTo).toBe("ic_b");
        expect(rowLabel(question(), thread)).toBe("Now");
        expect(rowButton(item)?.label).not.toBe("Keep it");
    });

    it("keeps the item's own set while no comment offers one", () => {
        expect(rowLabel(question(), [trackerComment({ id: "ic_n", author: "agent", actions: [] })])).toBe("Keep it");
        expect(rowLabel(question({ comment_count: 0 }), [])).toBe("Keep it");
    });

    it("shows no button once the newest set is answered", () => {
        expect(rowLabel(question(), [setB({ chosen_action: "Later", chosen_actions: ["Later"] })])).toBeUndefined();
        // An answered earlier set under an unanswered newer one does not hide the newer.
        expect(rowLabel(question({ chosen_action: "Keep it", chosen_actions: ["Keep it"] }), [setB()])).toBe("Now");
        // The item's own set is the newest and answered.
        expect(rowLabel(question({ chosen_action: "Keep it", chosen_actions: ["Keep it"] }), [])).toBeUndefined();
    });

    it("retires the newest set after a typed reply, but not after an answer to an older set", () => {
        const reply = trackerComment({ id: "ic_reply", author: "user", body: "My own answer" });
        expect(rowLabel(question(), [reply])).toBeUndefined();
        expect(rowLabel(question(), [setB(), reply])).toBeUndefined();
        expect(rowLabel(question(), [reply, setB()])).toBe("Now");
        expect(rowLabel(question(), [setB(), { ...reply, action: "Keep it", reply_to: null }])).toBe("Now");
    });

    it("offers nothing while the thread has not loaded, rather than an older set", () => {
        expect(rowLabel(question(), null)).toBeUndefined();
    });

    it("sends a multi-select follow-up to the detail", () => {
        const item = fromTrackerItem(question(), {}, [setB({ multi_select: true })]);
        expect(item.options).toBeUndefined();
        expect(item.needsDetail).toBe(true);
    });
});

describe("the mounted For you list follows the thread live", () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeAll(() => {
        (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
            public observe(): void {}
            public disconnect(): void {}
            public unobserve(): void {}
        };
    });

    afterEach(() => {
        act(() => root.unmount());
        container.remove();
    });

    function render(client: unknown, inboxItems: TrackerItem[]): void {
        root.render(
            <ForYouMount
                client={client as MatronJournalClient}
                state={{ agents: [], missions: [], inboxItems } as unknown as ClientState}
            />,
        );
    }

    const buttons = (): string[] =>
        [...container.querySelectorAll(".mn_FyRow button")]
            .map((button) => button.textContent ?? "")
            .filter((text) => ["Keep it", "Split it", "Now", "Later", "Soon", "Never"].includes(text));

    it("shows the follow-up's answers, then a newer follow-up's, then none once answered", async () => {
        const thread = new Map<number, TrackerComment[]>();
        const readItem = jest.fn(async (num: number) => ({ item: question(), comments: thread.get(num) ?? [] }));
        const client = { readItem, answerConsentItem: jest.fn(), openTrackerItem: jest.fn() };
        container = document.createElement("div");
        document.body.append(container);
        root = createRoot(container);

        thread.set(1, [setB()]);
        await act(async () => render(client, [question()]));
        expect(buttons().some((text) => text === "Now" || text === "Later")).toBe(true);
        expect(buttons()).not.toContain("Keep it");

        const setC = trackerComment({ id: "ic_c", author: "agent", actions: ["Soon", "Never"], created_at: 20 });
        thread.set(1, [setB(), setC]);
        await act(async () => render(client, [question({ comment_count: 2, last_comment_at: 20, updated_at: 20 })]));
        expect(buttons()).toContain("Soon");
        expect(buttons()).not.toContain("Now");
        expect(buttons()).not.toContain("Keep it");

        thread.set(1, [setB(), { ...setC, chosen_action: "Soon", chosen_actions: ["Soon"] }]);
        await act(async () => render(client, [question({ comment_count: 3, last_comment_at: 30, updated_at: 30 })]));
        expect(buttons()).toEqual([]);
    });

    it("loads no thread for an item that cannot show a button", async () => {
        const readItem = jest.fn(async () => ({ item: question(), comments: [] }));
        const client = { readItem, answerConsentItem: jest.fn(), openTrackerItem: jest.fn() };
        container = document.createElement("div");
        document.body.append(container);
        root = createRoot(container);
        await act(async () =>
            render(client, [
                question({ id: "it_a", num: 2, awaiting: "agent" }),
                question({ id: "it_n", num: 3, kind: "notice" }),
            ]),
        );
        expect(readItem).not.toHaveBeenCalled();
        await act(async () => render(client, [question({ id: "it_u", num: 4 })]));
        expect(readItem).toHaveBeenCalledTimes(1);
        expect(readItem).toHaveBeenCalledWith(4);
    });
});

describe("the For you list opens on Needs you in every display mode", () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeAll(() => {
        (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
            public observe(): void {}
            public disconnect(): void {}
            public unobserve(): void {}
        };
    });

    afterEach(() => {
        act(() => root.unmount());
        container.remove();
    });

    const selectedTab = async (userSettings: ClientState["userSettings"]): Promise<string | undefined> => {
        container = document.createElement("div");
        document.body.append(container);
        root = createRoot(container);
        const client = { readItem: jest.fn(), answerConsentItem: jest.fn(), openTrackerItem: jest.fn() };
        await act(async () =>
            root.render(
                <ForYouMount
                    client={client as unknown as MatronJournalClient}
                    state={{ agents: [], missions: [], inboxItems: [], userSettings } as unknown as ClientState}
                />,
            ),
        );
        return container.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.dataset.tab;
    };

    it("opens on Needs you in Quiet mode, and when the journal sends no mode", async () => {
        expect(await selectedTab({ notices: true, display_mode: "quiet" })).toBe("needs-you");
    });

    it("opens on Needs you when there is no mode yet", async () => {
        expect(await selectedTab(undefined)).toBe("needs-you");
    });

    it.each(["standard", "developer"] as const)("opens on Needs you in %s mode", async (mode) => {
        expect(await selectedTab({ notices: true, display_mode: mode })).toBe("needs-you");
    });
});
