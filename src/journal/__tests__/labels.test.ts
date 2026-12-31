/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { applyLabels, readStoredLabels, withLabels, writeStoredLabels } from "../labels";
import type { Conversation, Session } from "../types";

const SESSION: Session = {
    serverUrl: "https://journal.example",
    token: "t",
    deviceId: 1,
    userId: 2,
    username: "alice",
};

const convo = (id: string, over: Partial<Conversation> = {}): Conversation => ({
    id,
    title: `Chat ${id}`,
    session_state: "idle",
    last_seq: 1,
    unread_count: 0,
    snippet: "",
    created_at: 1,
    read_up_to_seq: 1,
    ...over,
});

beforeEach(() => localStorage.clear());

describe("chat labels", () => {
    it("applies whole labels, drops cleared ones and skips malformed rows", () => {
        const first = applyLabels(new Map(), {
            changes: [
                { convo_id: "a", label: "Help desk", emoji: "🛟" },
                { convo_id: "b", label: "", emoji: "🚀" },
                { convo_id: "", label: "nobody", emoji: "" },
                null,
            ],
            at: 4,
        })!;
        expect([...first.labels]).toEqual([
            ["a", { label: "Help desk", emoji: "🛟" }],
            ["b", { label: "", emoji: "🚀" }],
        ]);
        expect(first.at).toBe(4);
        const second = applyLabels(first.labels, { changes: [{ convo_id: "a", label: "", emoji: "" }], at: 5 })!;
        expect([...second.labels.keys()]).toEqual(["b"]);
        expect(first.labels.size).toBe(2);
        expect(applyLabels(first.labels, undefined)).toBeUndefined();
        expect(applyLabels(first.labels, { at: 5 })).toBeUndefined();
    });

    it("lays the names over the rows and keeps every unchanged row", () => {
        const rows = [convo("a"), convo("b")];
        const labels = new Map([["a", { label: "Help desk", emoji: "🛟" }]]);
        const named = withLabels(rows, labels);
        expect(named[0]).toMatchObject({ title: "Chat a", own_name: "Help desk", own_icon: "🛟" });
        // An empty name says the journal has chat names and this chat has none.
        expect(named[1]).toMatchObject({ own_name: "", own_icon: "" });
        expect(withLabels(named, new Map(labels))).toBe(named);
        const cleared = withLabels(named, new Map());
        expect(cleared[0].own_name).toBe("");
        expect(cleared[1]).toBe(named[1]);
        expect(withLabels(named, null)[0].own_name).toBeUndefined();
        expect(withLabels(rows, null)).toBe(rows);
    });

    it("stores the labels with their version, per account", () => {
        expect(readStoredLabels(SESSION)).toBeUndefined();
        writeStoredLabels(SESSION, { labels: new Map([["a", { label: "Help desk", emoji: "" }]]), at: 9 });
        expect(readStoredLabels(SESSION)).toEqual({
            labels: new Map([["a", { label: "Help desk", emoji: "" }]]),
            at: 9,
        });
        expect(readStoredLabels({ ...SESSION, userId: 3 })).toBeUndefined();
        writeStoredLabels(SESSION);
        expect(readStoredLabels(SESSION)).toBeUndefined();
    });
});
