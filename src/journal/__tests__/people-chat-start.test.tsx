/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act } from "react";
import { createRoot } from "react-dom/client";
import { JournalApi, JournalApiError } from "../api";
import { MatronJournalClient } from "../client";
import { sessionDrafts } from "../people-chat-model";
import { PeopleChatStart } from "../PeopleChatStart";
import { commentFailureMessage } from "../client";
import { InlineBody } from "../tracker/ItemAttachments";
import type { ClientState, PeopleChat } from "../types";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const contact = { id: "ct_test", address: "priya", peer_user: "priya", state: "active" } as const;
const chat: PeopleChat = {
    id: "pr_test",
    convo_id: "chat",
    role: "starter",
    state: "open",
    agents: [],
    updated_at: 1,
    people: [
        { name: "Sam", me: true },
        { name: "Priya", me: false },
    ],
};
const first = "Dinner on Friday?";

function response(firstMessage?: "posted" | "not_posted") {
    return {
        headers: new Headers(),
        status: 200,
        body: new TextEncoder().encode(JSON.stringify({ people_chat: chat, first_message: firstMessage })).buffer,
    };
}

async function mount() {
    localStorage.clear();
    const node = document.createElement("div");
    document.body.append(node);
    const root = createRoot(node);
    const client = new MatronJournalClient();
    const session = { serverUrl: "https://start.test", token: "test", username: "Sam", userId: 1, deviceId: 1 };
    (client as unknown as { state: ClientState }).state = {
        ...client.getSnapshot(),
        session,
        connection: "online",
        peopleChatEnabled: true,
    };
    const close = jest.fn();
    const select = jest.spyOn(client, "selectConversation").mockResolvedValue(undefined);
    await act(async () => root.render(<PeopleChatStart client={client} initial={contact} close={close} />));
    const input = document.querySelector<HTMLTextAreaElement>(".mj_PeopleStart textarea")!;
    await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, first);
        input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const button = document.querySelector<HTMLButtonElement>(".mj_PeopleStart button[type=submit]")!;
    return {
        drafts: sessionDrafts(session),
        select,
        close,
        button,
        input,
        submit: () =>
            act(async () => {
                button.click();
                button.click();
            }),
        unmount: async () => {
            await act(async () => root.unmount());
            node.remove();
        },
    };
}

afterEach(() => jest.restoreAllMocks());

test("a lost response retries the same local id and a posted receipt does not stage a second copy", async () => {
    const screen = await mount();
    const post = jest
        .spyOn(JournalApi.prototype, "request")
        .mockRejectedValueOnce(new TypeError("Lost connection"))
        .mockResolvedValueOnce(response("posted"));
    try {
        await screen.submit();
        expect(screen.input.value).toBe(first);
        await screen.submit();
        expect(post).toHaveBeenCalledTimes(2);
        expect(post.mock.calls[0][1]?.body).toMatchObject({
            contact: contact.id,
            body: first,
            local_id: expect.any(String),
        });
        expect(post.mock.calls[1][1]?.body).toEqual(post.mock.calls[0][1]?.body);
        expect(screen.select).toHaveBeenCalledTimes(1);
        expect(screen.drafts.read(chat.convo_id).text).toBe("");
    } finally {
        await screen.unmount();
    }
});

test.each([
    ["not_posted", first, first],
    [undefined, first, ""],
    [undefined, "My last message was different.", first],
] as const)("uses receipt %s before the legacy newest-message check", async (receipt, newest, draft) => {
    const screen = await mount();
    jest.spyOn(JournalApi.prototype, "request").mockResolvedValue(response(receipt));
    const history = jest.spyOn(JournalApi.prototype, "messages").mockResolvedValue({
        events: [
            { seq: 10, ts: 10, sender: "user:Sam", type: "text", convo_id: chat.convo_id, payload: { body: first } },
            { seq: 11, ts: 11, sender: "user:Sam", type: "text", convo_id: chat.convo_id, payload: { body: newest } },
            {
                seq: 12,
                ts: 12,
                sender: "person:Priya",
                type: "text",
                convo_id: chat.convo_id,
                payload: { body: first },
            },
        ],
    });
    try {
        await screen.submit();
        expect(history).toHaveBeenCalledTimes(receipt ? 0 : 1);
        expect(screen.drafts.read(chat.convo_id).text).toBe(draft);
    } finally {
        await screen.unmount();
    }
});

test("cooldown disables submit and leaves the first message selectable", async () => {
    const screen = await mount();
    const post = jest
        .spyOn(JournalApi.prototype, "request")
        .mockRejectedValue(new JournalApiError("Conflict", 409, "conflict", undefined, { detail: "cooldown" }));
    try {
        await screen.submit();
        expect(screen.button.disabled).toBe(true);
        expect(screen.input.disabled || screen.input.readOnly).toBe(false);
        expect(screen.input.value).toBe(first);
        expect(document.querySelector(".mj_PeopleStart [role=alert]")?.textContent).toMatch(/again tomorrow/);
        await screen.submit();
        expect(post).toHaveBeenCalledTimes(1);
    } finally {
        await screen.unmount();
    }
});

test("the invite keeps its rich journal heading and draws the sender's quote as literal text", async () => {
    const node = document.createElement("div");
    document.body.append(node);
    const root = createRoot(node);
    const text =
        "**Priya wants to chat with you.**\n\n> \\!\\[image\\]\\(https://example.test/image.png\\)\n> \\[pay\\]\\(https://example.test\\)\n\nOpen the chat.";
    try {
        await act(async () =>
            root.render(
                <InlineBody
                    peopleInvite
                    client={new MatronJournalClient()}
                    body={text}
                    attachments={[]}
                    label="invite"
                    onTrackerLink={() => false}
                />,
            ),
        );
        await act(async () => undefined);
        expect(node.querySelector("strong")?.textContent).toBe("Priya wants to chat with you.");
        expect(node.querySelector("blockquote")?.textContent).toContain("[pay](https://example.test)");
        expect(node.querySelector("a, img")).toBeNull();
    } finally {
        await act(async () => root.unmount());
        node.remove();
    }
});

test("a refused Coordinator tap uses the journal code's readable message", () => {
    expect(commentFailureMessage(new JournalApiError("Conflict", 409, "coordinator_unavailable"))).toBe(
        "Your Coordinator isn't available right now. Try again later.",
    );
});
