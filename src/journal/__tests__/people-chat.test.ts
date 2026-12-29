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

test("people text writes directly through send, and a disconnected or ended chat retains its draft", async () => {
    const client = new MatronJournalClient();
    const send = jest.fn().mockReturnValue(true);
    const internals = client as unknown as { state: ClientState; database: object; connection: { send: typeof send } };
    internals.database = {};
    internals.connection = { send };
    internals.state = {
        ...client.getSnapshot(),
        conversations: [{ ...row, people_chat: chat }],
        connection: "online",
        peopleChatEnabled: true,
    };
    expect(await client.sendMessage("Hello Priya", row.id)).toBe(true);
    expect(send).toHaveBeenCalledWith({
        op: "send",
        convo_id: row.id,
        type: "text",
        payload: { body: "Hello Priya", local_id: expect.any(String) },
        local_id: expect.any(String),
    });
    internals.state.connection = "offline";
    expect(await client.sendMessage("A draft", row.id)).toBe(false);
    internals.state.connection = "online";
    internals.state.conversations = [{ ...row, people_chat: { ...chat, state: "ended" } }];
    expect(await client.sendMessage("A draft", row.id)).toBe(false);
    expect(send).toHaveBeenCalledTimes(1);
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
    expect(readersLine({ ...chat, state: "invited" })).toContain("Agents stay out until you open it");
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
