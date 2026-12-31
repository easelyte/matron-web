/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import "fake-indexeddb/auto";
import { TextEncoder as NodeTextEncoder } from "node:util";

import { JournalApi } from "../api";
import { MatronJournalClient, pinnedStore } from "../client";
import { JournalConnection } from "../connection";
import { roomTitle } from "../conversation-rooms";
import { decodeServerFrame } from "../frame-decode";
import { type ChatLabels, readStoredLabels, writeStoredLabels } from "../labels";
import { chatRowTitle, chatTitleMatches, chatTopicTitle } from "../new/chats/titles";
import { pinChooserView } from "../pins";
import { displayTitle } from "../SessionTag";
import { resolveSubtaskTarget } from "../subtask";
import { matchingConversations } from "../tracker/SearchPage";
import { itemOriginParts } from "../tracker/item-context";
import type { ClientState, Conversation, JournalControlFrame, ServerFrame, Session } from "../types";

const SESSION: Session = {
    serverUrl: "https://journal.example",
    token: "t",
    deviceId: 1,
    userId: 2,
    username: "alice",
};

beforeAll(() => {
    Object.defineProperty(globalThis, "TextEncoder", { value: NodeTextEncoder, configurable: true });
});
beforeEach(() => localStorage.clear());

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

type Internals = {
    state: ClientState;
    api: { putLabel: jest.Mock; labels: jest.Mock; snapshot?: jest.Mock; putPin?: jest.Mock };
    database: { conversations: jest.Mock; [method: string]: jest.Mock } | undefined;
    replaceSnapshot(): Promise<void>;
    startSession(session: Session): Promise<void>;
    labelsAt: number;
    journalLabels: ChatLabels | null;
    runReady(hello: JournalControlFrame, epoch: number): Promise<void>;
    handleFrame(frame: ServerFrame): Promise<void>;
    refreshConversations(): Promise<void>;
};

function client(over: Partial<ClientState> = {}): { c: MatronJournalClient; i: Internals } {
    const c = new MatronJournalClient();
    const i = c as unknown as Internals;
    i.state = {
        ...c.getSnapshot(),
        phase: "signed-in",
        session: SESSION,
        conversations: [convo("a"), convo("b")],
        ...over,
    };
    i.journalLabels = i.state.chatLabels;
    i.api = { putLabel: jest.fn().mockResolvedValue({}), labels: jest.fn().mockRejectedValue(new Error("offline")) };
    return { c, i };
}

const hello = (labels: unknown, features: JournalControlFrame["features"] = { chat_labels_v1: true }): never =>
    ({ kind: "control", op: "hello_ok", features, labels }) as never;
const names = (i: Internals): (string | undefined)[] => i.state.conversations.map((row) => row.own_name);

describe("chat names and icons in the client", () => {
    it("takes every name on the first hello, then only what changed", async () => {
        const { i } = client();
        await i.runReady(hello({ changes: [{ convo_id: "a", label: "Help desk", emoji: "🛟" }], at: 3 }), 0);
        expect(names(i)).toEqual(["Help desk", ""]);
        expect(readStoredLabels(SESSION)?.at).toBe(3);
        const untouched = i.state.conversations[0];
        await i.runReady(hello({ changes: [{ convo_id: "b", label: "Beta", emoji: "" }], at: 5 }), 0);
        expect(names(i)).toEqual(["Help desk", "Beta"]);
        expect(i.state.conversations[0]).toBe(untouched);
        expect(i.labelsAt).toBe(5);
    });

    it("applies live frames, clearings included, and keeps the names over a reread of the store", async () => {
        const { i } = client({ chatLabels: new Map([["a", { label: "Help desk", emoji: "" }]]) });
        await i.handleFrame({ kind: "labels", changes: [{ convo_id: "b", label: "", emoji: "🚀" }], at: 7 });
        expect(i.state.conversations[1].own_icon).toBe("🚀");
        const rows = i.state.conversations;
        i.database = { conversations: jest.fn().mockResolvedValue([convo("a"), convo("b")]) };
        await i.refreshConversations();
        expect(i.state.conversations).toBe(rows);
        i.database = undefined;
        await i.handleFrame({ kind: "labels", changes: [{ convo_id: "a", label: "", emoji: "" }], at: 8 });
        expect(names(i)).toEqual(["", ""]);
        expect(decodeServerFrame({ kind: "labels", changes: [], at: 1 })).not.toHaveProperty("unknownKind");
    });

    it("drops names held from before on a journal without the feature", async () => {
        writeStoredLabels(SESSION, { labels: new Map([["a", { label: "Help desk", emoji: "" }]]), at: 3 });
        const { i } = client({ chatLabels: new Map([["a", { label: "Help desk", emoji: "" }]]) });
        await i.runReady(hello(undefined, {}), 0);
        expect(i.state.chatLabels).toBeNull();
        expect(names(i)).toEqual([undefined, undefined]);
        expect(readStoredLabels(SESSION)).toBeUndefined();
    });

    it("shows a save at once, sends only what changed and stores it once accepted", async () => {
        const { c, i } = client({ chatLabels: new Map([["a", { label: "", emoji: "🛟" }]]) });
        const saved = c.saveChatLabel("a", { label: "Help desk" });
        expect(i.state.chatLabels?.get("a")).toEqual({ label: "Help desk", emoji: "🛟" });
        expect(readStoredLabels(SESSION)).toBeUndefined();
        await expect(saved).resolves.toBeUndefined();
        expect(i.api.putLabel).toHaveBeenCalledWith("a", { label: "Help desk" });
        expect(readStoredLabels(SESSION)?.labels.get("a")?.label).toBe("Help desk");
    });

    it("puts the old name back when the journal refuses, unless a newer one arrived", async () => {
        const { c, i } = client({ chatLabels: new Map([["a", { label: "Help desk", emoji: "" }]]) });
        i.api.putLabel.mockRejectedValue(new Error("offline"));
        await expect(c.saveChatLabel("a", { label: "Desk" })).resolves.toBe("offline");
        expect(names(i)[0] ?? i.state.chatLabels?.get("a")?.label).toBe("Help desk");
        const saved = c.saveChatLabel("a", { label: "Desk" });
        await i.handleFrame({ kind: "labels", changes: [{ convo_id: "a", label: "Elsewhere", emoji: "" }], at: 9 });
        await saved;
        expect(names(i)[0]).toBe("Elsewhere");
    });

    it("never brings back a name the journal cleared while a clear of ours was refused", async () => {
        const { c, i } = client({ chatLabels: new Map([["a", { label: "Help desk", emoji: "" }]]) });
        let refuse!: (error: Error) => void;
        i.api.putLabel.mockReturnValue(new Promise((_, reject) => (refuse = reject)));
        const saved = c.saveChatLabel("a", { label: "" });
        await i.handleFrame({ kind: "labels", changes: [{ convo_id: "a", label: "", emoji: "" }], at: 9 });
        refuse(new Error("offline"));
        await expect(saved).resolves.toBe("offline");
        expect(names(i)[0]).toBe("");
        expect(readStoredLabels(SESSION)).toEqual({ labels: new Map(), at: 9 });
    });

    it("stores only what the journal said while a save waits, and shows the save over it", async () => {
        const { c, i } = client({ chatLabels: new Map([["a", { label: "Help desk", emoji: "" }]]) });
        let refuse!: (error: Error) => void;
        i.api.putLabel.mockReturnValue(new Promise((_, reject) => (refuse = reject)));
        const saved = c.saveChatLabel("a", { label: "Desk" });
        await i.handleFrame({ kind: "labels", changes: [{ convo_id: "b", label: "Beta", emoji: "" }], at: 9 });
        expect(names(i)).toEqual(["Desk", "Beta"]);
        expect(readStoredLabels(SESSION)?.labels.get("a")?.label).toBe("Help desk");
        refuse(new Error("offline"));
        await saved;
        expect(names(i)).toEqual(["Help desk", "Beta"]);
    });

    it("lets a change made after ours stand when the answer to ours comes late", async () => {
        const { c, i } = client({ chatLabels: new Map() });
        let accept!: (value: unknown) => void;
        i.api.putLabel.mockReturnValue(new Promise((resolve) => (accept = resolve)));
        const saved = c.saveChatLabel("a", { label: "Desk" });
        await i.handleFrame({ kind: "labels", changes: [{ convo_id: "a", label: "Desk", emoji: "" }], at: 5 });
        await i.handleFrame({ kind: "labels", changes: [{ convo_id: "a", label: "", emoji: "" }], at: 6 });
        accept({});
        await saved;
        expect(names(i)[0]).toBe("");
    });

    it("keeps an accepted save on screen past an earlier change, then takes what the journal says", async () => {
        const { c, i } = client({ chatLabels: new Map() });
        const label = (text: string): object => ({ convo_id: "a", label: text, emoji: "" });
        let accept!: (value: unknown) => void;
        let answer!: (value: unknown) => void;
        i.api.putLabel.mockReturnValue(new Promise((resolve) => (accept = resolve)));
        i.api.labels.mockReturnValue(new Promise((resolve) => (answer = resolve)));
        const saved = c.saveChatLabel("a", { label: "Desk" });
        await i.handleFrame({ kind: "labels", changes: [label("Elsewhere")], at: 5 } as never);
        accept({});
        await new Promise((resolve) => setTimeout(resolve));
        expect(names(i)[0]).toBe("Desk");
        expect(i.api.labels).toHaveBeenCalledWith(5);
        answer({ changes: [label("Desk")], at: 6 });
        await expect(saved).resolves.toBeUndefined();
        expect(names(i)[0]).toBe("Desk");
        expect(readStoredLabels(SESSION)).toEqual({ labels: new Map([["a", { label: "Desk", emoji: "" }]]), at: 6 });
    });

    it("does not go back to an answer older than the frames that came during the read", async () => {
        const { c, i } = client({ chatLabels: new Map() });
        const label = (text: string): object => ({ convo_id: "a", label: text, emoji: "" });
        i.api.putLabel.mockImplementation(() =>
            i.handleFrame({ kind: "labels", changes: [label("Desk")], at: 5 } as never),
        );
        i.api.labels.mockImplementation(async () => {
            await i.handleFrame({ kind: "labels", changes: [label("Later")], at: 7 } as never);
            return { changes: [label("Desk")], at: 5 };
        });
        await c.saveChatLabel("a", { label: "Desk" });
        expect(names(i)[0]).toBe("Later");
        expect(i.labelsAt).toBe(7);
    });

    it("does not go back to a frame older than what it has", async () => {
        const { c, i } = client({ chatLabels: new Map() });
        const frame = (label: string, at: number): never =>
            ({ kind: "labels", changes: [{ convo_id: "a", label, emoji: "" }], at }) as never;
        i.api.putLabel.mockImplementation(() => i.handleFrame(frame("Desk", 5)));
        i.api.labels.mockResolvedValue({ changes: [{ convo_id: "a", label: "Later", emoji: "" }], at: 9 });
        await c.saveChatLabel("a", { label: "Desk" });
        await i.handleFrame(frame("Queued", 7));
        expect(names(i)[0]).toBe("Later");
        expect(readStoredLabels(SESSION)?.at).toBe(9);
        await i.handleFrame(frame("Newest", 10));
        expect(names(i)[0]).toBe("Newest");
    });

    it("carries this browser's pins over without touching the names and icons chats have", async () => {
        const rows = ["a", "b", "c"].map((id) => convo(id));
        const { i } = client({ conversations: rows, chatLabels: null });
        pinnedStore.write(SESSION, new Set(["a", "b", "c"]));
        i.api.putPin = jest.fn().mockResolvedValue({ pins: [], limit: 5 });
        const changes = [
            { convo_id: "a", label: "Help desk", emoji: "🛟" },
            { convo_id: "b", label: "", emoji: "🚀" },
        ];
        await i.runReady({ ...(hello({ changes, at: 3 }) as object), pins: [], pin_limit: 5 } as never, 0);
        await new Promise((resolve) => setTimeout(resolve));
        expect(i.api.putPin.mock.calls).toEqual([
            ["a", { emoji: "🛟" }],
            ["b", { label: "Chat b", emoji: "🚀" }],
            ["c", { label: "Chat c", emoji: "" }],
        ]);
    });

    it("takes a refusal without a message for a refusal", async () => {
        const { c, i } = client({ chatLabels: new Map([["a", { label: "Help desk", emoji: "" }]]) });
        i.api.putLabel.mockRejectedValue(new Error(""));
        await expect(c.saveChatLabel("a", { label: "Desk" })).resolves.toBe("Couldn't save the name and icon.");
        expect(names(i)[0]).toBe("Help desk");
        expect(readStoredLabels(SESSION)).toBeUndefined();
    });

    it("has no names after a snapshot without any, on a journal that keeps them", async () => {
        for (const chatLabels of [new Map([["a", { label: "Help desk", emoji: "" }]]), null]) {
            localStorage.clear();
            const { i } = client({ chatLabels });
            i.labelsAt = chatLabels ? 4 : 0;
            const rows = [convo("a"), convo("b")];
            i.api.snapshot = jest.fn().mockResolvedValue({ conversations: rows, seq: 1 });
            i.database = {
                replaceWithSnapshot: jest.fn().mockResolvedValue(undefined),
                reconcilePersistedOwnMessages: jest.fn().mockResolvedValue([]),
                conversations: jest.fn().mockResolvedValue(rows),
                events: jest.fn().mockResolvedValue([]),
                outbox: jest.fn().mockResolvedValue([]),
            };
            await i.replaceSnapshot();
            expect(names(i)).toEqual(chatLabels ? ["", ""] : [undefined, undefined]);
            expect(i.labelsAt).toBe(0);
            expect(readStoredLabels(SESSION)).toEqual(chatLabels ? { labels: new Map(), at: 0 } : undefined);
        }
    });

    it("starts from the first snapshot's names, not from ones kept by an earlier sign-in", async () => {
        writeStoredLabels(SESSION, { labels: new Map([["a", { label: "Help desk", emoji: "" }]]), at: 3 });
        jest.spyOn(JournalConnection.prototype, "start").mockImplementation(() => undefined);
        jest.spyOn(JournalApi.prototype, "snapshot").mockResolvedValue({ conversations: [convo("a")], seq: 1 });
        const i = new MatronJournalClient() as unknown as Internals;
        await i.startSession(SESSION);
        expect(i.state.conversations).toHaveLength(1);
        expect(names(i)).toEqual([undefined]);
        expect(i.labelsAt).toBe(0);
        jest.restoreAllMocks();
    });

    it("keeps the names over a hello that says nothing of them", async () => {
        const { i } = client({ chatLabels: new Map([["a", { label: "Help desk", emoji: "" }]]) });
        i.labelsAt = 4;
        await i.runReady(hello(undefined), 0);
        expect(i.state.chatLabels?.get("a")?.label).toBe("Help desk");
        expect(i.labelsAt).toBe(4);
    });

    it("keeps a second save when the first is refused", async () => {
        const { c, i } = client({ chatLabels: new Map() });
        i.api.putLabel.mockRejectedValueOnce(new Error("offline"));
        const first = c.saveChatLabel("a", { label: "One" });
        const second = c.saveChatLabel("a", { label: "Two" });
        await Promise.all([first, second]);
        expect(names(i)[0]).toBe("Two");
        expect(readStoredLabels(SESSION)?.labels.get("a")?.label).toBe("Two");
    });
});

describe("a chat's own name", () => {
    const named = convo("a", { title: "[ab] Fix the header", own_name: "Help desk", own_icon: "" });
    const plain = convo("b", { title: "[cd] Fix the footer on phones", own_name: "", own_icon: "" });

    it("replaces the title wherever the chat is named", () => {
        expect(chatRowTitle(named, "Pinned name")).toBe("Help desk");
        expect(chatTopicTitle(named)).toBe("Help desk");
        expect(displayTitle(named)).toBe("Help desk");
        expect(roomTitle(named)).toBe("Help desk");
        expect(
            itemOriginParts(
                { origin_convo_id: "a", origin_convo_title: null, origin_device_id: null } as never,
                [named],
                [],
            ).title,
        ).toBe("Help desk");
    });

    it("leaves the full title in place of a pin's shortened copy, and a pin's name on an older journal", () => {
        expect(chatRowTitle(plain, "Fix the footer")).toBe("Fix the footer on phones");
        expect(chatRowTitle(convo("c"), "Desk")).toBe("Desk");
    });

    it("keeps the Coordinator's name unless the user gives it one", () => {
        expect(chatRowTitle(plain, undefined, true)).toBe("Coordinator");
        expect(chatRowTitle(named, undefined, true)).toBe("Help desk");
    });

    it("is found by both names", () => {
        for (const query of ["help desk", "fix the header"]) {
            expect(chatTitleMatches(named, query, undefined, false)).toBe(true);
            expect(matchingConversations([named, plain], query, (row) => chatRowTitle(row))).toEqual([named]);
            expect(pinChooserView([named, plain], [], query, null).conversations).toEqual([named]);
        }
    });

    it("never takes part in matching a subtask line to its helper", () => {
        const helper = convo("s", { title: "[ab] Review the change", own_name: "Mine", parent_convo_id: "a" });
        expect(resolveSubtaskTarget("Review the change", [helper])).toBe(helper);
    });
});
