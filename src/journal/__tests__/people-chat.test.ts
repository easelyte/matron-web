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
import { counted } from "../unread-rule";
import { JournalDatabase } from "../database";
import { classifyEvent, eventKey, allowedForDevice } from "../notifications";
import { checkPeopleChatText, messageAuthor, noticeKind, peerServer, peopleChatError } from "../people-chat-model";
import { foldKind, readersLine, unansweredAsk } from "../people-chat-to";
import type {
    ClientState,
    Conversation,
    JournalControlFrame,
    JournalEvent,
    PeopleChat,
    SnapshotResponse,
} from "../types";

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
    expect(client.getSnapshot().peopleChatEnabled).toBe(false);
    await ready.handleReady({ ...hello, features: { people_chat: 1 } });
    expect(client.getSnapshot().peopleChatEnabled).toBe(true);
    await ready.handleReady(hello);
    expect(client.getSnapshot().peopleChatEnabled).toBe(false);
});

const helloPeople = { kind: "control", op: "hello_ok", features: { people_chat: 1 } } as const;

async function connectedPeopleClient(initial: Conversation[] = [{ ...row, people_chat: chat }], legacy = false) {
    Object.defineProperty(globalThis, "indexedDB", { value: new IDBFactory(), configurable: true });
    const db = await JournalDatabase.open("https://journal.test", 1, "Sam");
    if (legacy) {
        await db.applyJournalBatch(
            initial.map((conversation, index) => ({
                seq: 10 + index,
                ts: conversation.created_at,
                type: "convo_meta",
                sender: "journal",
                convo_id: conversation.id,
                payload: { ...conversation },
            })),
        );
    } else {
        await db.replaceWithSnapshot({ seq: 10, conversations: initial });
    }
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
        replayPeopleChats(): Promise<void>;
        handleFrame(frame: JournalControlFrame | JournalEvent): Promise<void>;
        refreshSelectedConversation(id: string): Promise<void>;
    };
    Object.assign(internals, {
        database: db,
        connection: { send },
        api: { snapshot },
        loadInbox: async () => undefined,
        // Runs 400 ms later, when a test may have closed its database.
        flushRead: async () => undefined,
    });
    internals.state = {
        ...client.getSnapshot(),
        conversations: initial,
        connection: "online",
        peopleChatEnabled: true,
        session: { serverUrl: "https://journal.test", token: "test", userId: 1, deviceId: 1, username: "Sam" },
    };
    const replay = jest.spyOn(internals, "replayPeopleChats");
    const settlePeople = () => replay.mock.results.at(-1)?.value;
    const welcome = async () => {
        await internals.handleReady(helloPeople);
        await settlePeople();
    };
    return { client, internals, db, send, snapshot, welcome, settlePeople };
}

test("durably queues UTF-16 mentions and sends them only for the people chat", async () => {
    const { client, db, send } = await connectedPeopleClient([{ ...row, people_chat: chat }, ordinary]);
    const body = "😀 @Opus and @Priya";
    const mentions = [
        { kind: "agent" as const, ref: "pa_mine", start: 3, len: 5 },
        { kind: "person" as const, ref: "peer", start: 13, len: 6 },
    ];
    try {
        expect(await client.sendMessage(body, row.id, mentions)).toBe(true);
        expect(await client.sendMessage(body, ordinary.id, mentions)).toBe(true);
        expect(send.mock.calls[0][0].payload).toMatchObject({ body, mentions });
        expect(send.mock.calls[1][0].payload).not.toHaveProperty("mentions");
        const outbox = await db.outbox();
        expect(outbox.find((entry) => entry.convoId === row.id)?.mentions).toEqual(mentions);
        expect(outbox.find((entry) => entry.convoId === ordinary.id)?.mentions).toBeUndefined();
    } finally {
        db.close();
    }
});

const ordinary: Conversation = { ...row, id: "agent-work", title: "Agent work", agent_device_id: 7 };

test("a slow people backfill does not hold ordinary sends, inbox loading or welcome replay", async () => {
    const { client, internals, db, send, snapshot, settlePeople } = await connectedPeopleClient(
        [{ ...row, people_chat: chat }, ordinary],
        true,
    );
    let finish!: (value: SnapshotResponse) => void;
    const pendingSnapshot = new Promise<SnapshotResponse>((resolve) => {
        finish = resolve;
    });
    snapshot.mockReturnValueOnce(pendingSnapshot);
    const inbox = jest.spyOn(client, "loadInbox");
    await db.addToOutbox({ convoId: ordinary.id, body: "Queued", createdAt: 1, localId: "ordinary" });
    await db.addToOutbox({ convoId: row.id, body: "Held", createdAt: 1, localId: "held", peopleDeviceId: 1 });
    const ready = internals.handleReady(helloPeople);
    try {
        expect(inbox).toHaveBeenCalled();
        await ready;
        expect(send).toHaveBeenCalledWith(
            expect.objectContaining({ op: "send", convo_id: ordinary.id, local_id: "ordinary" }),
        );
        expect(await client.sendMessage("New ordinary text", ordinary.id)).toBe(true);
        expect(await client.sendMessage("New people text", row.id)).toBe(true);
        expect(send).not.toHaveBeenCalledWith(expect.objectContaining({ op: "send", convo_id: row.id }));
        expect(send).toHaveBeenCalledWith(
            expect.objectContaining({
                op: "send",
                convo_id: ordinary.id,
                payload: expect.objectContaining({ body: "New ordinary text" }),
            }),
        );
    } finally {
        await ready;
        finish({ seq: 11, conversations: [{ ...row, people_chat: chat }, ordinary] });
        await settlePeople();
        db.close();
    }
});

test("after a failed people backfill, ordinary offline drafts still enter the outbox", async () => {
    const { client, internals, db, snapshot, welcome, send } = await connectedPeopleClient(
        [{ ...row, people_chat: chat }, ordinary],
        true,
    );
    try {
        snapshot.mockRejectedValue(new Error("snapshot unavailable"));
        await welcome();
        expect(snapshot).toHaveBeenCalledTimes(2);
        expect(await client.sendMessage("Keep this people message", row.id)).toBe(true);
        expect(send).not.toHaveBeenCalledWith(expect.objectContaining({ op: "send", convo_id: row.id }));
        internals.state.connection = "offline";
        expect(await client.sendMessage("Save this for later", ordinary.id)).toBe(true);
        expect(await db.outbox(ordinary.id)).toEqual([expect.objectContaining({ body: "Save this for later" })]);
        snapshot.mockResolvedValue({ seq: 11, conversations: [{ ...row, people_chat: chat }, ordinary] });
        internals.state.connection = "online";
        await welcome();
        expect(snapshot).toHaveBeenCalledTimes(3);
        expect(send).toHaveBeenCalledWith(expect.objectContaining({ op: "send", convo_id: row.id }));
    } finally {
        db.close();
    }
});

test("a full fresh snapshot marks the people metadata backfill complete", async () => {
    const { db, snapshot, welcome } = await connectedPeopleClient();
    try {
        await db.replaceWithSnapshot({ seq: 10, conversations: [] });
        expect(await db.peopleChatBackfillDue()).toBe(false);
        await welcome();
        expect(snapshot).not.toHaveBeenCalled();
    } finally {
        db.close();
    }
});

test("unconfirmed people sends survive and retry with the same id, and correlated refusals keep the text", async () => {
    const { client, internals, db, send, welcome } = await connectedPeopleClient();
    try {
        expect(await client.sendMessage("Hello Priya", row.id)).toBe(true);
        const [pending] = await db.outbox(row.id);
        expect(pending).toMatchObject({ body: "Hello Priya" });
        const sent = () => send.mock.calls.map(([frame]) => frame).filter((frame) => frame.op === "send");
        await welcome();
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
        await welcome();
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
    const { client, internals, db, send, snapshot, welcome } = await connectedPeopleClient(undefined, true);
    try {
        internals.state.selectedConversationId = row.id;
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
        await welcome();
        expect(await db.outbox(row.id)).toEqual([]);
        expect(client.getSnapshot().pendingMessages).toEqual([]);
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
    const { client, internals, db, send, welcome } = await connectedPeopleClient();
    try {
        internals.state.selectedConversationId = row.id;
        await client.sendMessage("Resend these words", row.id);
        const [pending] = await db.outbox(row.id);
        internals.state.connection = "offline";
        send.mockClear();
        internals.state.connection = "online";
        await welcome();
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

test("a refused message to a person does not hold back the next one", async () => {
    const { client, internals, db, send, welcome } = await connectedPeopleClient();
    try {
        await welcome();
        await client.sendMessage("refused", row.id);
        const [first] = await db.outbox(row.id);
        await internals.handleFrame({
            kind: "control",
            op: "error",
            ref: "send",
            code: "forbidden",
            detail: "Not now",
            local_id: first.localId,
        } as JournalControlFrame);
        send.mockClear();
        // While a new connection's outbox pass runs, a send takes its turn in the queue.
        (internals as unknown as { outboxFlushing: boolean }).outboxFlushing = true;
        await client.sendMessage("next", row.id);
        await new Promise((resolve) => setTimeout(resolve, 20));
        const bodies = send.mock.calls.filter(([frame]) => frame.op === "send").map(([frame]) => frame.payload.body);
        expect(bodies).toEqual(["next"]);
    } finally {
        db.close();
    }
});

test("a dismissed message to a person that could not be deleted does not go out on reconnect", async () => {
    const { client, db, send, welcome } = await connectedPeopleClient();
    try {
        await client.sendMessage("withdrawn", row.id);
        await client.sendMessage("kept", row.id);
        const withdrawn = (await db.outbox(row.id)).find((item) => item.body === "withdrawn")!;
        jest.spyOn(db, "discardOutboxRow").mockRejectedValueOnce(new Error("storage failed"));
        await expect(client.dismissAttachment(withdrawn.localId)).rejects.toThrow("storage failed");
        (client as unknown as { dispatched: Set<string> }).dispatched.clear();
        send.mockClear();
        await welcome();
        await new Promise((resolve) => setTimeout(resolve, 20));
        const bodies = send.mock.calls.filter(([frame]) => frame.op === "send").map(([frame]) => frame.payload.body);
        expect(bodies).toEqual(["kept"]);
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
    const { db, send, snapshot, welcome } = await connectedPeopleClient(
        [{ ...row, system: "people_chat:pr_test" }],
        true,
    );
    try {
        await db.addToOutbox({ convoId: row.id, body: "Hello", createdAt: 1, localId: "pending" });
        await welcome();
        expect((await db.conversations())[0]).toMatchObject({ people_chat: chat, session_state: "done" });
        expect(send).toHaveBeenCalledWith(expect.objectContaining({ request_id: "pending", local_id: "pending" }));
        await welcome();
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
    expect(foldKind(event("journal", { notice: kind }))).toBeUndefined();
    expect(foldKind(event("journal", { notice: { kind, weight: "show" } }))).toBeUndefined();
});

test.each(["chat.listening_expired", "chat.agent_removed", "chat.delivered"])(
    "%s can fold only as a journal text notice",
    (kind) => {
        const payload = { notice: { kind, weight: "fold" } };
        expect(foldKind(event("journal", payload))).toBe("updates");
        expect(foldKind(event("person:Priya", payload))).toBeUndefined();
        expect(foldKind(event("agent:example", payload))).toBeUndefined();
        expect(foldKind(event("user:Sam", payload))).toBeUndefined();
        expect(foldKind(event("journal", payload, "item"))).toBeUndefined();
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

test("welcome cannot resurrect a legacy send another tab removed after the outbox read", async () => {
    const { db, send, welcome } = await connectedPeopleClient();
    const localId = "removed-by-other-tab";
    await db.addToOutbox({ convoId: row.id, body: "Already handled", createdAt: 1, localId });
    const read = db.outbox.bind(db);
    jest.spyOn(db, "outbox").mockImplementation(async (id) => {
        const rows = await read(id);
        if (rows.some((message) => message.localId === localId)) await db.deleteOutboxRows([localId]);
        return rows;
    });
    try {
        await welcome();
        expect(await read(row.id)).toEqual([]);
        expect(send).not.toHaveBeenCalledWith(expect.objectContaining({ op: "send", local_id: localId }));
    } finally {
        db.close();
    }
});

test.each(["image", "file"] as const)(
    "welcome retains an old People %s for removal without replaying it",
    async (kind) => {
        const cached = kind === "image" ? { ...row, system: "people_chat:pr_test" } : { ...row, id: "pchat_example" };
        const { db, send, welcome } = await connectedPeopleClient([cached], true);
        try {
            const pending = {
                convoId: cached.id,
                body: "",
                createdAt: 1,
                localId: "attachment",
                kind,
                blobRef: "example",
            };
            await db.addToOutbox(pending);
            await welcome();
            expect(send).not.toHaveBeenCalledWith(expect.objectContaining({ op: "send", local_id: pending.localId }));
            expect(await db.outbox(cached.id)).toEqual([pending]);
        } finally {
            db.close();
        }
    },
);

// ── Who a message is for (`to`) ──────────────────────────────────────────────────────────────

const body = "make the second reel shorter";
const agent = { ref: "r:pa_peer" };
const person = { name: "Priya" };
const sent_at = 20;
const folded = { kind: "chat.own_agent", weight: "fold" };

/** The five stored messages the journal, the bridge and the app agree on. */
const stored = {
    own: event("user:Priya", { body: "make the second reel shorter", to: "own", local_id: "l1" }),
    ownCopy: event("person:Priya", { body, person, via: "user", sent_at, to: "own", notice: folded }),
    answer: event("agent:chat", { body, agent_ref: "pa_mine", to: "own" }),
    answerCopy: event("person:Priya", { body, person, via: "agent", agent, sent_at, to: "own", notice: folded }),
    passedOn: event("agent:chat", {
        body: "@Sam Priya asks: do you like the blue cover?",
        agent_ref: "pa_mine",
        to: "peer",
        mentions: [{ kind: "person", ref: "peer", start: 0, len: 4 }],
    }),
    passedOnCopy: event("person:Priya", {
        body: "@Sam Priya asks: do you like the blue cover?",
        person,
        via: "agent",
        agent,
        sent_at,
        to: "peer",
        mentions: [{ kind: "person", ref: "me", start: 0, len: 4 }],
    }),
};

test("only the other person's talk with their own agent folds, apart from the journal's updates", () => {
    expect(Object.entries(stored).filter(([, message]) => foldKind(message))).toEqual([
        ["ownCopy", stored.ownCopy],
        ["answerCopy", stored.answerCopy],
    ]);
    expect(foldKind(stored.ownCopy)).toBe("agent");
    // `to` alone folds nothing: only the reader's own journal decides that.
    expect(foldKind(event("person:Priya", { body, via: "user", to: "own" }))).toBeUndefined();
});

test.each([
    ["a message to the reader", event("person:Priya", { body, via: "user", sent_at, to: "peer" }), true, "people"],
    ["a message from an app that sends no `to`", event("person:Priya", { body, via: "user", sent_at }), true, "people"],
    ["one passed on by their agent", stored.passedOnCopy, true, "people"],
    ["their agent, from an older side", event("person:Priya", { body, via: "agent", sent_at }), true, "activity"],
    ["their message to their agent", stored.ownCopy, false, undefined],
    ["their agent's answer to them", stored.answerCopy, false, undefined],
    ["the reader's own agent", stored.answer, true, "people"],
] as const)("unread and notifications: %s", (_, message, unread, notifies) => {
    expect(counted(message)).toBe(unread);
    const cls = classifyEvent(message, "done", true);
    expect(cls && eventKey(cls, { isCoordinator: false, isRoom: false })).toBe(notifies ?? null);
});

test("the wait for an answer ends with an answer, a card or a line about it, and nothing else", () => {
    const at = (seq: number, message: JournalEvent): JournalEvent => ({ ...message, seq });
    const ask = at(1, event("user:Sam", { body, to: "own" }));
    expect(unansweredAsk([ask])).toBe(ask);
    for (const later of [
        event("person:Priya", { body, via: "user" }),
        event("user:Sam", { body, to: "peer" }),
        event("journal", { body, notice: "chat.opened" }),
        stored.answerCopy,
        event("journal", { consent: "people_chat_card", action: "closed" }, "item"),
    ])
        expect(unansweredAsk([ask, at(2, later)])).toBe(ask);
    for (const later of [
        stored.answer,
        stored.passedOn,
        event("journal", { body, notice: "chat.timeout" }),
        event("journal", { body, notice: "chat.break" }),
        event("journal", { consent: "people_chat_card", action: "created" }, "item"),
    ])
        expect(unansweredAsk([ask, at(2, later)])).toBeUndefined();
    // Written before the journal took `to`: nobody waits for those.
    expect(unansweredAsk([event("user:Sam", { body })])).toBeUndefined();
});

test("the line at the top says where messages go", () => {
    const mine = { ref: "pa_mine", name: "Claude", label: "Your agent", mine: true, state: "active" };
    const open: PeopleChat = { ...chat, agents: [mine] };
    expect(readersLine(open, true)).toBe(
        "You and Priya can read this chat. Your messages go to Claude unless you tap Priya.",
    );
    expect(readersLine({ ...open, agents: [{ ...mine, name: undefined }] }, true)).toBe(
        "You and Priya can read this chat. Your messages go to your agent unless you tap Priya.",
    );
    for (const agents of [[], [{ ...mine, state: "idle" }]])
        expect(readersLine({ ...open, agents }, true)).toBe(
            "You and Priya can read this chat. Your messages go to Priya.",
        );
    expect(readersLine({ ...open, state: "invited" }, true)).toBe("Only you and Priya can read this chat.");
    expect(readersLine(open)).toBe("Only you and Priya can read this chat. Your agents read it only when you ask.");
});

const helloTo = { ...helloPeople, features: { people_chat: 1, people_chat_to: 1 } };

test("the journal's welcome says whether it takes `to`", async () => {
    const { client, internals, db, settlePeople } = await connectedPeopleClient();
    try {
        await internals.handleReady(helloTo);
        await settlePeople();
        expect(client.getSnapshot()).toMatchObject({ peopleChatEnabled: true, peopleChatTo: true });
        await internals.handleReady(helloPeople);
        await settlePeople();
        expect(client.getSnapshot()).toMatchObject({ peopleChatEnabled: true, peopleChatTo: false });
    } finally {
        db.close();
    }
});

test("who a message is for is stored with it and sent, and only in a people chat", async () => {
    const { client, internals, db, send, settlePeople } = await connectedPeopleClient([
        { ...row, people_chat: chat },
        ordinary,
    ]);
    const sends = () => send.mock.calls.map(([frame]) => frame).filter((frame) => frame.op === "send");
    try {
        await internals.handleReady(helloTo);
        await settlePeople();
        await client.sendMessage("to my agent", row.id, [], "own");
        await client.sendMessage("to Priya", row.id, [], "peer");
        await client.sendMessage("no word", row.id);
        await client.sendMessage("elsewhere", ordinary.id, [], "own");
        // As it goes on the wire: absent, not null, when there is nothing to say.
        const wire = sends().map(({ payload }) => JSON.parse(JSON.stringify(payload)));
        expect(wire.map(({ body, to }) => [body, to])).toEqual([
            ["to my agent", "own"],
            ["to Priya", "peer"],
            ["no word", undefined],
            ["elsewhere", undefined],
        ]);
        expect(Object.keys(wire[2])).toEqual(["body", "local_id"]);
        send.mockClear();
        await internals.handleReady(helloTo);
        await settlePeople();
        const again = sends().filter((frame) => frame.convo_id === row.id);
        expect(again.map(({ payload }) => payload.to)).toEqual(["own", "peer", undefined]);
    } finally {
        db.close();
    }
});

test("a waiting message that says who it is for never goes to a journal that would drop that", async () => {
    const { client, internals, db, send, settlePeople } = await connectedPeopleClient();
    const sent = () => send.mock.calls.filter(([frame]) => frame.op === "send").map(([frame]) => frame.payload.body);
    try {
        internals.state.selectedConversationId = row.id;
        await internals.handleReady(helloTo);
        await settlePeople();
        await client.sendMessage("for my agent", row.id, [], "own");
        await client.sendMessage("from an older app", row.id);
        send.mockClear();
        await internals.handleReady(helloPeople);
        await settlePeople();
        expect(sent()).toEqual(["from an older app"]);
        const refused = { body: "for my agent", to: "own", errorMessage: "Not sent: this Matron needs an update." };
        expect(await db.outbox(row.id)).toContainEqual(expect.objectContaining(refused));
        // The composer reads it from here, and takes the text back.
        expect(client.getSnapshot().pendingMessages).toContainEqual(expect.objectContaining(refused));
        await internals.handleReady(helloTo);
        await settlePeople();
        expect(sent()).not.toContain("for my agent");
    } finally {
        db.close();
    }
});
