/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act } from "react";
import { createRoot } from "react-dom/client";
import { MatronApp } from "../components";
import { MatronJournalClient } from "../client";
import { makeDraftStore } from "../composer-drafts";
import { formatMessageTime } from "../room-sender";
import type { ClientState, Conversation } from "../types";

jest.mock("../../../res/matron-logo-simple.svg", () => "matron-logo.svg");
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const conversation: Conversation = {
    id: "chat",
    title: "Priya",
    unread_count: 0,
    snippet: "",
    session_state: "done",
    created_at: 1,
    last_seq: 1,
    read_up_to_seq: 1,
    chat_kind: "people",
    people_chat: {
        id: "pr_test",
        convo_id: "chat",
        state: "open",
        role: "starter",
        updated_at: 1,
        people: [
            { name: "Sam", me: true },
            { name: "Priya", me: false },
        ],
        agents: [],
    },
};

test("a successful resend clears the composer error", async () => {
    const rootNode = document.createElement("div");
    document.body.append(rootNode);
    const root = createRoot(rootNode);
    const client = new MatronJournalClient();
    const internal = client as unknown as { state: ClientState; patch(patch: Partial<ClientState>): void };
    internal.state = {
        ...client.getSnapshot(),
        phase: "signed-in",
        connection: "online",
        peopleChatEnabled: true,
        conversations: [conversation],
        selectedConversationId: conversation.id,
        session: { serverUrl: "https://journal.test", token: "test", username: "Sam", userId: 1, deviceId: 1 },
    };
    const send = jest.spyOn(client, "sendMessage").mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    try {
        await act(async () => root.render(<MatronApp client={client} />));
        await act(async () => undefined);
        const field = rootNode.querySelector("textarea")!;
        const button = rootNode.querySelector<HTMLButtonElement>('[aria-label="Send message"]')!;
        await act(async () => {
            Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, "Hello");
            field.dispatchEvent(new Event("input", { bubbles: true }));
        });
        await act(async () => button.click());
        expect(rootNode.textContent).toContain("Couldn't send the message.");
        await act(async () => button.click());
        expect(send).toHaveBeenCalledTimes(2);
        expect(rootNode.textContent).not.toContain("Couldn't send the message.");
        await act(async () => internal.patch({ connection: "connecting" }));
        expect(field.disabled).toBe(false);
        expect(rootNode.textContent).not.toContain("You’re offline");
        const find = new KeyboardEvent("keydown", { key: "f", ctrlKey: true, bubbles: true, cancelable: true });
        document.dispatchEvent(find);
        expect(find.defaultPrevented).toBe(false);

        await act(async () =>
            internal.patch({
                pendingMessages: [
                    {
                        localId: "refused",
                        convoId: conversation.id,
                        body: "Keep these words",
                        createdAt: 1,
                        peopleDeviceId: 1,
                        errorMessage: "This chat has ended.",
                    },
                ],
            }),
        );
        expect(field.value).toBe("Keep these words");
        expect(rootNode.textContent).toContain("This chat has ended.");

        jest.useFakeTimers();
        await act(async () =>
            internal.patch({
                connection: "offline",
                trackerView: { open: true, view: "inbox" } as ClientState["trackerView"],
            }),
        );
        await act(async () => jest.advanceTimersByTimeAsync(2_500));
        expect(rootNode.querySelector(".mj_ConnectionBanner")).not.toBeNull();
    } finally {
        await act(async () => root.unmount());
        rootNode.remove();
        jest.useRealTimers();
    }
});

async function renderPeopleScreen(overrides: Partial<ClientState>) {
    const node = document.createElement("div");
    document.body.append(node);
    const root = createRoot(node);
    const client = new MatronJournalClient();
    const session = { serverUrl: "https://people-screen.test", token: "test", username: "Sam", userId: 1, deviceId: 1 };
    const state = {
        ...client.getSnapshot(),
        phase: "signed-in" as const,
        connection: "online" as const,
        peopleChatEnabled: true,
        conversations: [conversation],
        selectedConversationId: conversation.id,
        session,
        ...overrides,
    };
    (client as unknown as { state: ClientState }).state = state;
    await act(async () => root.render(<MatronApp client={client} />));
    await act(async () => undefined);
    return {
        client,
        node,
        close: async () => {
            await act(async () => root.unmount());
            node.remove();
        },
    };
}

test("a refusal cannot replace a saved draft when the people composer mounts", async () => {
    const session = { serverUrl: "https://draft.test", token: "test", username: "Sam", userId: 1, deviceId: 1 };
    const drafts = makeDraftStore(session);
    drafts.setDraft(conversation.id, "My newer draft");
    drafts.persist(conversation.id);
    const screen = await renderPeopleScreen({
        session,
        pendingMessages: [
            {
                localId: "refused",
                convoId: conversation.id,
                body: "Refused words",
                createdAt: 1,
                peopleDeviceId: 1,
                errorMessage: "This chat has ended.",
            },
        ],
    });
    try {
        expect(screen.node.querySelector("textarea")?.value).toBe("My newer draft");
        expect(makeDraftStore(session).read(conversation.id).text).toBe("My newer draft");
        expect(screen.node.textContent).toContain("Refused words");
    } finally {
        await screen.close();
        drafts.clear(conversation.id);
    }
});

test("late people messages stay in arrival order but show their sent date", async () => {
    const today = Date.parse("2026-06-10T12:00:00Z");
    const yesterday = today - 86_400_000;
    const screen = await renderPeopleScreen({
        events: [
            {
                seq: 11,
                ts: today,
                convo_id: conversation.id,
                type: "text",
                sender: "user:Sam",
                payload: { body: "First" },
            },
            {
                seq: 12,
                ts: today + 1,
                convo_id: conversation.id,
                type: "text",
                sender: "person:Priya",
                payload: { body: "Late", sent_at: yesterday },
            },
        ],
    });
    try {
        expect(
            [...screen.node.querySelectorAll(".mj_PeopleMessage")].map((node) => node.getAttribute("data-event-id")),
        ).toEqual(["11", "12"]);
        expect(screen.node.querySelectorAll(".mj_DateDivider")).toHaveLength(1);
        const sentTime = screen.node.querySelector<HTMLTimeElement>('[data-event-id="12"] time');
        expect(sentTime?.dateTime).toBe(new Date(yesterday).toISOString());
        expect(sentTime?.textContent).toBe(formatMessageTime(yesterday, today));
    } finally {
        await screen.close();
    }
});

test("old attachments show a people-chat send restriction and can be removed", async () => {
    const screen = await renderPeopleScreen({
        pendingMessages: [
            {
                localId: "old-file",
                convoId: conversation.id,
                body: "",
                createdAt: Date.now(),
                kind: "file",
                filename: "example.txt",
                blobRef: "example",
                attachState: "sending",
            },
        ],
    });
    const dismiss = jest.spyOn(screen.client, "dismissAttachment").mockResolvedValue(undefined);
    try {
        expect(screen.node.textContent).toContain("People chats only send text.");
        const remove = screen.node.querySelector<HTMLButtonElement>('[aria-label="Remove example.txt"]')!;
        await act(async () => remove.click());
        expect(dismiss).toHaveBeenCalledWith("old-file");
    } finally {
        await screen.close();
    }
});

test("the legacy Boxes page keeps the existing find shortcut", async () => {
    const screen = await renderPeopleScreen({
        peopleChatEnabled: false,
        conversations: [{ ...conversation, chat_kind: undefined, people_chat: undefined }],
        opsView: { open: true },
    });
    const search = jest.spyOn(screen.client, "openChatSearch").mockImplementation(() => undefined);
    try {
        await act(async () =>
            document.dispatchEvent(
                new KeyboardEvent("keydown", {
                    key: "f",
                    ctrlKey: true,
                    cancelable: true,
                    bubbles: true,
                }),
            ),
        );
        expect(search).toHaveBeenCalled();
    } finally {
        await screen.close();
    }
});
