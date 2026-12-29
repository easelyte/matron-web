/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { JournalApiError } from "../api";
import { MatronJournalClient } from "../client";
import { effectiveUnread } from "../conversation-flags";
import { JournalDatabase } from "../database";
import { classifyEvent, eventKey, allowedForDevice } from "../notifications";
import {
    checkPeopleChatText,
    foldsNotice,
    messageAuthor,
    noticeKind,
    peerServer,
    peopleChatError,
    readersLine,
} from "../people-chat-model";
import type { ClientState, Conversation, JournalControlFrame, JournalEvent, PeopleChat } from "../types";

const chat: PeopleChat = {
    id: "pr_test",
    convo_id: "people",
    state: "open",
    role: "starter",
    people: [
        { name: "Sam", me: true },
        { name: "Priya", me: false },
    ],
    agents: [
        { ref: "pa_mine", label: "Opus", mine: true },
        { ref: "r:pa_peer", name: "Priya's second agent", mine: false },
    ],
    updated_at: 20,
};
const row: Conversation = {
    id: "people",
    title: "Priya",
    session_state: "idle",
    unread_count: 2,
    snippet: "",
    created_at: 10,
    last_seq: 10,
    read_up_to_seq: 0,
};

function event(sender: string, payload: JournalEvent["payload"], type = "text"): JournalEvent {
    return { seq: 11, convo_id: row.id, ts: 20, type, sender, payload };
}

test("snapshot and replay keep people metadata and omit private activity from the list", async () => {
    Object.defineProperty(globalThis, "indexedDB", { value: new IDBFactory(), configurable: true });
    const db = await JournalDatabase.open("https://journal.test", 1, "Sam");
    try {
        await db.replaceWithSnapshot({
            seq: 10,
            conversations: [
                { ...row, chat_kind: "people", people_chat: chat },
                { ...row, id: "activity", system: "people_chat_agent:pr_test", title: "Private activity" },
            ],
        });
        expect(await db.conversations()).toEqual([expect.objectContaining({ chat_kind: "people", people_chat: chat })]);
        const invited = { ...chat, state: "invited", role: "invitee", hidden: true };
        await db.applyJournal(
            event(
                "journal",
                { chat_kind: "people", people_chat: invited, system: "people_chat:pr_test" },
                "convo_meta",
            ),
        );
        await db.applyJournal({
            ...event("journal", { title: "Private activity", people_chat_agent: { chat_id: chat.id } }, "convo_meta"),
            seq: 12,
            convo_id: "new-activity",
        });
        const rows = await db.conversations();
        expect(rows).toEqual([expect.objectContaining({ people_chat: invited })]);
        expect(effectiveUnread(rows[0], new Set([row.id]))).toBe(false);
    } finally {
        db.close();
    }
});

test("hello enables the capability and a later welcome can turn it off", async () => {
    const client = new MatronJournalClient();
    const ready = client as unknown as { handleReady(frame: JournalControlFrame): Promise<void> };
    const hello = { kind: "control", op: "hello_ok" } as const;
    await ready.handleReady(hello);
    expect(client.getSnapshot().peopleChatEnabled).toBeUndefined();
    await ready.handleReady({ ...hello, features: { people_chat: 1 } });
    expect(client.getSnapshot().peopleChatEnabled).toBe(true);
    await ready.handleReady(hello);
    expect(client.getSnapshot().peopleChatEnabled).toBe(false);
});

const helloPeople = { kind: "control", op: "hello_ok", features: { people_chat: 1 } } as const;

async function connectedPeopleClient(initial: Conversation[] = [{ ...row, people_chat: chat }]) {
    Object.defineProperty(globalThis, "indexedDB", { value: new IDBFactory(), configurable: true });
    const db = await JournalDatabase.open("https://journal.test", 1, "Sam");
    await db.replaceWithSnapshot({ seq: 10, conversations: initial });
    const client = new MatronJournalClient();
    const send = jest.fn().mockReturnValue(true);
    const snapshot = jest.fn().mockResolvedValue({
        seq: 10,
        conversations: [{ ...row, people_chat: chat, chat_kind: "people", session_state: "done" }],
    });
    const internals = client as unknown as {
        state: ClientState;
        database: JournalDatabase;
        api: { snapshot: typeof snapshot };
        connection: { send: typeof send };
        handleReady(frame: JournalControlFrame): Promise<void>;
        handleFrame(frame: JournalControlFrame | JournalEvent): Promise<void>;
        refreshSelectedConversation(id: string): Promise<void>;
    };
    Object.assign(internals, {
        database: db,
        connection: { send },
        api: { snapshot },
        loadInbox: async () => undefined,
    });
    internals.state = {
        ...client.getSnapshot(),
        conversations: initial,
        connection: "online",
        peopleChatEnabled: true,
        session: { serverUrl: "https://journal.test", token: "test", userId: 1, deviceId: 1, username: "Sam" },
    };
    return { client, internals, db, send, snapshot };
}

test("unconfirmed people sends survive and retry with the same id, and correlated refusals keep the text", async () => {
    const { client, internals, db, send } = await connectedPeopleClient();
    try {
        expect(await client.sendMessage("Hello Priya", row.id)).toBe(true);
        const [pending] = await db.outbox(row.id);
        expect(pending).toMatchObject({ body: "Hello Priya" });
        const sent = () => send.mock.calls.map(([frame]) => frame).filter((frame) => frame.op === "send");
        await internals.handleReady(helloPeople);
        expect(sent()).toHaveLength(2);
        expect(sent()[1].local_id).toBe(sent()[0].local_id);
        expect(sent()[1].request_id).toBe(pending.localId);
        await internals.handleFrame({
            kind: "control",
            op: "error",
            ref: "send",
            request_id: pending.localId,
            detail: "This chat has ended.",
        });
        expect(await db.outbox(row.id)).toEqual([
            expect.objectContaining({
                body: "Hello Priya",
                errorMessage: "This chat has ended.",
            }),
        ]);
        await internals.handleReady(helloPeople);
        expect(sent()).toHaveLength(2);
    } finally {
        db.close();
    }
});

test("identical bodies without a send ID never remove a pending person message", async () => {
    const { client, db } = await connectedPeopleClient();
    try {
        await client.sendMessage("Same words", row.id);
        const [pending] = await db.outbox(row.id);
        expect(await db.reconcileOwnMessage(event("user:Sam", { body: pending.body }))).toBeNull();
        expect(
            await db.reconcileOwnMessage(event("person:Priya", { body: pending.body, local_id: pending.localId })),
        ).toBeNull();
        expect(await db.reconcileOwnMessage(event("user:Sam", { body: pending.body, local_id: pending.localId }))).toBe(
            pending.localId,
        );
        expect(await db.outbox(row.id)).toHaveLength(0);
        await client.sendMessage("Confirmed from history", row.id);
        const [fromHistory] = await db.outbox(row.id);
        await db.putHistory([event("user:Sam", { body: fromHistory.body, local_id: fromHistory.localId })]);
        expect(await db.outbox(row.id)).toEqual([]);
    } finally {
        db.close();
    }
});

test("a reconnect snapshot clears a send that was stored before the socket died", async () => {
    const { client, internals, db, send, snapshot } = await connectedPeopleClient();
    try {
        expect(await client.sendMessage("Stored before disconnect", row.id)).toBe(true);
        const [pending] = await db.outbox(row.id);
        snapshot.mockResolvedValueOnce({
            seq: 11,
            conversations: [
                {
                    ...row,
                    last_seq: 11,
                    people_chat: chat,
                    last_message: { seq: 11, payload: { local_id: pending.localId } },
                },
            ],
        });
        internals.state.connection = "offline";
        send.mockClear();
        internals.state.connection = "online";
        await internals.handleReady(helloPeople);
        expect(await db.outbox(row.id)).toEqual([]);
        expect(send.mock.calls.some(([frame]) => frame.op === "send")).toBe(false);
    } finally {
        db.close();
    }
});

test("snapshot replacement only confirms a text ID in its own people chat", async () => {
    const { client, db } = await connectedPeopleClient();
    try {
        await client.sendMessage("First", row.id);
        await client.sendMessage("Second", row.id);
        const rows = await db.outbox(row.id);
        const first = rows.find((item) => item.body === "First")!;
        const second = rows.find((item) => item.body === "Second")!;
        await db.replaceWithSnapshot({
            seq: 12,
            conversations: [
                { ...row, people_chat: chat, last_message: { seq: 11, payload: { local_id: first.localId } } },
                {
                    ...row,
                    id: "another-chat",
                    people_chat: { ...chat, convo_id: "another-chat" },
                    last_message: { seq: 12, payload: { local_id: second.localId } },
                },
            ],
        });
        expect((await db.outbox(row.id)).map((item) => item.localId)).toEqual([second.localId]);
    } finally {
        db.close();
    }
});

test("a reconnect resends the same ID when the socket died before the server stored it", async () => {
    const { client, internals, db, send } = await connectedPeopleClient();
    try {
        internals.state.selectedConversationId = row.id;
        await client.sendMessage("Resend these words", row.id);
        const [pending] = await db.outbox(row.id);
        internals.state.connection = "offline";
        send.mockClear();
        internals.state.connection = "online";
        await internals.handleReady(helloPeople);
        expect(send).toHaveBeenCalledWith(expect.objectContaining({ op: "send", local_id: pending.localId }));
        await internals.handleFrame({
            ...event("user:Sam", { body: pending.body, local_id: pending.localId }),
            kind: "journal",
        });
        expect(await db.outbox(row.id)).toEqual([]);
        expect(client.getSnapshot().events).toHaveLength(1);
        expect(client.getSnapshot().pendingMessages).toEqual([]);
    } finally {
        db.close();
    }
});

test("live and replayed echoes reconcile two identical texts one ID at a time", async () => {
    const { client, internals, db, send } = await connectedPeopleClient();
    try {
        internals.state.selectedConversationId = row.id;
        await client.sendMessage("Same", row.id);
        await client.sendMessage("Same", row.id);
        await internals.refreshSelectedConversation(row.id);
        const [first, second] = send.mock.calls.map(([frame]) => frame).filter((frame) => frame.op === "send");
        const visibleDuplicates: string[] = [];
        const unsubscribe = client.subscribe(() => {
            const { events, pendingMessages } = client.getSnapshot();
            for (const pending of pendingMessages) {
                if (events.some((event) => event.payload.local_id === pending.localId))
                    visibleDuplicates.push(pending.localId);
            }
        });
        try {
            await internals.handleFrame({
                ...event("user:Sam", { body: "Same", local_id: first.local_id }),
                kind: "journal",
            });
            expect(client.getSnapshot().pendingMessages.map((item) => item.localId)).toEqual([second.local_id]);
            // Replay has no producing device; the exact ID is sufficient.
            await internals.handleFrame({
                ...event("user:Sam", { body: "Same", local_id: second.local_id }),
                kind: "journal",
                seq: 12,
            });
            expect(await db.outbox(row.id)).toEqual([]);
            expect(client.getSnapshot().events.map((item) => item.payload.local_id)).toEqual([
                first.local_id,
                second.local_id,
            ]);
            expect(visibleDuplicates).toEqual([]);
        } finally {
            unsubscribe();
        }
    } finally {
        db.close();
    }
});

test("a refusal with local_id gives back the first send and leaves the second pending", async () => {
    const { client, internals, db, send } = await connectedPeopleClient();
    try {
        await client.sendMessage("First text", row.id);
        await client.sendMessage("Second text", row.id);
        const [first, second] = send.mock.calls.map(([frame]) => frame).filter((frame) => frame.op === "send");
        await internals.handleFrame({
            kind: "control",
            op: "error",
            ref: "send",
            local_id: first.local_id,
            detail: "Try a shorter message.",
        });
        const rows = await db.outbox(row.id);
        expect(rows.find((item) => item.localId === first.local_id)).toMatchObject({
            body: "First text",
            errorMessage: "Try a shorter message.",
        });
        expect(rows.find((item) => item.localId === second.local_id)).toMatchObject({ body: "Second text" });
        expect(rows.find((item) => item.localId === second.local_id)?.errorMessage).toBeUndefined();
    } finally {
        db.close();
    }
});

test("welcome heals older rows once before replaying their outbox", async () => {
    const { internals, db, send, snapshot } = await connectedPeopleClient([row]);
    try {
        await db.addToOutbox({ convoId: row.id, body: "Hello", createdAt: 1, localId: "pending" });
        await internals.handleReady(helloPeople);
        expect((await db.conversations())[0]).toMatchObject({ people_chat: chat, session_state: "done" });
        expect(send).toHaveBeenCalledWith(expect.objectContaining({ request_id: "pending", local_id: "pending" }));
        await internals.handleReady(helloPeople);
        expect(snapshot).toHaveBeenCalledTimes(1);
    } finally {
        db.close();
    }
});

test("live-created people chats use the journal's done state", async () => {
    const { db } = await connectedPeopleClient([]);
    try {
        await db.applyJournal(event("journal", { chat_kind: "people", people_chat: chat }, "convo_meta"));
        expect((await db.conversations())[0].session_state).toBe("done");
    } finally {
        db.close();
    }
});

test("uses the journal roster for agent labels and groups readers by consent state", () => {
    expect(messageAuthor(chat, event("agent:example", { agent_ref: "pa_mine" }))).toMatchObject({
        label: "Opus",
        badge: "your agent",
    });
    expect(messageAuthor(chat, event("person:Priya", { via: "agent", agent: { ref: "r:pa_peer" } })).label).toBe(
        "Priya's second agent",
    );
    expect(messageAuthor(chat, event("person:Priya", { via: "agent" })).label).toBe("Priya's agent");
    expect(messageAuthor(chat, event("person:Priya", { via: "user", agent: { ref: "r:pa_peer" } })).label).toBe(
        "Priya",
    );
    expect(readersLine(chat)).toContain("Only you and Priya");
    expect(readersLine({ ...chat, state: "waiting" })).toContain("Only you can read your new messages");
    expect(readersLine({ ...chat, state: "invited" })).toContain("Your agent stays out unless you ask it");
});

test("resolves copied agent refs with a single label when the roster has no separate display name", () => {
    const post = event("person:Priya", { via: "agent", agent: { ref: "r:pa_peer" } });
    expect(messageAuthor(chat, post)).toEqual({ agent: true, mine: false, label: "Priya's second agent" });
    expect(
        messageAuthor(
            {
                ...chat,
                agents: [{ ref: "r:pa_peer", mine: false, name: "Example agent", label: "Priya's agent" }],
            },
            post,
        ),
    ).toMatchObject({ label: "Example agent", badge: "Priya's agent" });
    expect(peerServer(chat)).toBeUndefined();
    expect(peerServer({ ...chat, people: [{ name: "Priya", address: "priya@harbor.test", me: false }] })).toBe(
        "harbor.test",
    );
});

test.each([
    "chat.invited",
    "chat.opened",
    "chat.agent_added",
    "chat.listening",
    "chat.failed",
    "chat.ended",
    "chat.future",
])("%s stays visible without a fold tag", (kind) => {
    expect(noticeKind(event("journal", { notice: kind }))).toBe(kind);
    expect(foldsNotice(event("journal", { notice: kind }))).toBe(false);
    expect(foldsNotice(event("journal", { notice: { kind, weight: "show" } }))).toBe(false);
});

test.each(["chat.listening_expired", "chat.agent_removed", "chat.delivered"])(
    "%s can fold only as a journal text notice",
    (kind) => {
        const payload = { notice: { kind, weight: "fold" } };
        expect(foldsNotice(event("journal", payload))).toBe(true);
        expect(foldsNotice(event("person:Priya", payload))).toBe(false);
        expect(foldsNotice(event("agent:example", payload))).toBe(false);
        expect(foldsNotice(event("user:Sam", payload))).toBe(false);
        expect(foldsNotice(event("journal", payload, "item"))).toBe(false);
    },
);

test("validates the journal's normalized text limits", () => {
    expect(checkPeopleChatText(Array.from({ length: 100 }, () => "word").join("\n\n\n\n"))).toBeUndefined();
    expect(checkPeopleChatText("word\r\n".repeat(300) + "word")).toContain("300 lines");
    expect(checkPeopleChatText("x".repeat(16_000))).toBeUndefined();
    expect(checkPeopleChatText("😀".repeat(8_001))).toContain("16,000 characters");
    expect(checkPeopleChatText("\u200b")).toBe("Enter a message.");
});

test("recognizes conflict details for cooldown and expiry", () => {
    const conflict = (detail: string) => new JournalApiError("Conflict", 409, "conflict", undefined, { detail });
    expect(peopleChatError(conflict("cooldown"), "Priya")).toEqual({
        message: "You can ask Priya again tomorrow.",
        readOnly: true,
        cooldown: true,
    });
    expect(peopleChatError(conflict("expired"), "Priya")).toEqual({
        message: "This invite has expired.",
        readOnly: true,
    });
});

test("a covered person's message uses the server people switch and Needs me", () => {
    const peer = event("person:Priya", { body: "Hi", via: "user", sent_at: 20 });
    const cls = classifyEvent(peer, "done", true)!;
    const key = eventKey(cls, { isCoordinator: false, isRoom: false });
    expect(key).toBe("people");
    expect(allowedForDevice(key, "needs_me")).toBe(true);
    expect(classifyEvent(peer, "done", false)).not.toHaveProperty("people");
});
