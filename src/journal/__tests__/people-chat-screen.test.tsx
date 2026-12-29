/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act } from "react";
import { createRoot } from "react-dom/client";
import { MatronApp } from "../components";
import { MatronJournalClient } from "../client";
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
