/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { MatronJournalClient } from "../client";
import { useCardDetails } from "../tracker/card-detail";
import { trackerItem } from "./tracker-fixtures";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** A client whose items can change, and a view that records what the hook returned. */
function setup() {
    const listeners = new Set<() => void>();
    const revisions = new Map<number, number>();
    const failing = new Set<number>();
    const readItem = jest.fn(async (num: number) => {
        if (failing.has(num)) throw new Error("offline");
        return { item: trackerItem({ num, title: `v${revisions.get(num) ?? 0}` }), comments: [] };
    });
    const client = {
        subscribe: (listener: () => void) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
        trackerItemRevision: (num: number) => `0:${revisions.get(num) ?? 0}`,
        readItem,
    } as unknown as MatronJournalClient;
    const seen: ReturnType<typeof useCardDetails>["items"][] = [];
    const View = ({ numbers }: { numbers: readonly number[] }): null => {
        seen.push(useCardDetails(client, numbers).items);
        return null;
    };
    const root: Root = createRoot(document.createElement("div"));
    return {
        readItem,
        failing,
        latest: () => seen[seen.length - 1],
        render: (numbers: readonly number[]) => act(async () => root.render(<View numbers={numbers} />)),
        change: (num: number) =>
            act(async () => {
                revisions.set(num, (revisions.get(num) ?? 0) + 1);
                for (const listener of listeners) listener();
            }),
        unmount: () => act(async () => root.unmount()),
        numbersRead: () => readItem.mock.calls.map(([num]) => num),
    };
}

describe("useCardDetails", () => {
    let now = 1_000_000;
    beforeEach(() => {
        jest.spyOn(Date, "now").mockImplementation(() => now);
    });
    afterEach(() => jest.restoreAllMocks());

    it("reads nothing and keeps its result when an event leaves the item list as it was", async () => {
        const view = setup();
        await view.render([1, 2, 3]);
        expect(view.numbersRead()).toEqual([1, 2, 3]);
        const items = view.latest();
        expect([...items.values()].every(Boolean)).toBe(true);

        // Past the read cache's lifetime, so only the hook itself can avoid the reads.
        now += 60_000;
        await view.render([1, 2, 3]);
        expect(view.numbersRead()).toEqual([1, 2, 3]);
        expect(view.latest()).toBe(items);
        await view.unmount();
    });

    it("reads only the item that was added", async () => {
        const view = setup();
        await view.render([1, 2]);
        now += 60_000;
        await view.render([1, 2, 3]);
        expect(view.numbersRead()).toEqual([1, 2, 3]);
        expect([...view.latest()].map(([num, detail]) => [num, detail?.item.num])).toEqual([
            [1, 1],
            [2, 2],
            [3, 3],
        ]);
        await view.unmount();
    });

    it("reads only the item that changed", async () => {
        const view = setup();
        await view.render([1, 2, 3]);
        now += 60_000;
        await view.change(2);
        expect(view.numbersRead()).toEqual([1, 2, 3, 2]);
        expect([...view.latest().values()].map((detail) => detail?.item.title)).toEqual(["v0", "v1", "v0"]);
        await view.unmount();
    });

    it("tries only a failed read again on a later event, half a minute apart", async () => {
        const view = setup();
        view.failing.add(1);
        await view.render([1, 2]);
        expect(view.latest().get(1)).toBeNull();

        await view.render([1, 2]);
        expect(view.numbersRead()).toEqual([1, 2]);

        view.failing.clear();
        now += 30_000;
        await view.render([1, 2]);
        expect(view.numbersRead()).toEqual([1, 2, 1]);
        expect(view.latest().get(1)?.item.num).toBe(1);

        now += 30_000;
        await view.render([1, 2]);
        expect(view.numbersRead()).toEqual([1, 2, 1]);
        await view.unmount();
    });
});
