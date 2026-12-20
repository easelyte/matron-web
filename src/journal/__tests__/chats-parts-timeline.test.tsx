/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot } from "react-dom/client";

import { ChatsLookContext } from "../chats-look";
import type { MatronJournalClient } from "../client";
import { CompactNudge } from "../compact-nudge";
import { resetSessionStops } from "../coordinator-consent";
import { EventContent, QueuedReleaseCard, ToolStream } from "../components";
import {
    timelinePartsContext,
    timelinePartsEvents,
    timelinePartsToolStream,
} from "../new/chats/parts-fixtures-timeline";
import * as skin from "../new/chats/skin";
import { readQueueCard } from "../queued-release";
import type { JournalEvent } from "../types";

jest.mock("../../../res/matron-logo-simple.svg", () => "matron-logo.svg");

const mockLoadEditor = jest.fn();
jest.mock("../QueuedChatEditor", () => {
    mockLoadEditor();
    return jest.requireActual("../QueuedChatEditor");
});

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("new Chats timeline parts", () => {
    it("loads the timeline stylesheet in the lazy skin chunk", () => {
        const skin = readFileSync(resolve(__dirname, "../new/chats/skin.ts"), "utf8");
        expect(skin).toContain('import "./timeline-parts.pcss";');
    });

    it("keeps the original notice markup until the skin is available", async () => {
        const client = {
            getSnapshot: () => ({ conversations: [] }),
            canReplyToQueue: () => false,
        } as unknown as MatronJournalClient;
        const container = document.createElement("div");
        const root = createRoot(container);
        const event: JournalEvent = {
            seq: 1,
            convo_id: "example-chat",
            ts: 1,
            sender: "agent:example",
            type: "mission",
            payload: { action: "updated", num: 7, title: "Example mission" },
        };
        const render = (loaded: typeof skin | undefined) =>
            act(async () =>
                root.render(
                    <ChatsLookContext.Provider value={loaded}>
                        <EventContent client={client} event={event} answeredPromptReplies={new Map()} />
                    </ChatsLookContext.Provider>,
                ),
            );
        try {
            await render(undefined);
            expect(container.textContent).toContain("Project renamed");
            expect(container.textContent).not.toContain("Example mission");
            expect(container.querySelector(".mj_QuietNotice_text")).toBeNull();
            await render(skin);
            expect(container.querySelector(".mj_QuietNotice_text")?.textContent).toBe(
                "Project renamed · Example mission",
            );
            await render(undefined);
            expect(container.querySelector(".mj_QuietNotice_text")).toBeNull();
        } finally {
            await act(async () => root.unmount());
        }
    });

    it("sends one entry, shows action-specific pending status and settles on the bridge release", async () => {
        const sendQueuedReply = jest.fn().mockReturnValue(true);
        const client = { canReplyToQueue: () => true, sendQueuedReply } as unknown as MatronJournalClient;
        const container = document.createElement("div");
        const root = createRoot(container);
        const event = timelinePartsEvents(Date.now(), "example-chat").find((row) => row.type === "prompt")!;
        event.payload.actions = [
            { id: "send_one", label: "Send just this one" },
            { id: "cancel", label: "Cancel" },
        ];
        const release: JournalEvent = {
            ...event,
            seq: event.seq + 1,
            type: "prompt_reply",
            payload: {
                kind: "queued_release",
                prompt_id: event.payload.prompt_id,
                action: "send",
                released: ["example-message"],
            },
        };
        try {
            await act(async () => root.render(<QueuedReleaseCard client={client} event={event} />));
            await act(async () => container.querySelector<HTMLButtonElement>('button[value="send_one"]')!.click());
            expect(sendQueuedReply).toHaveBeenCalledWith(readQueueCard(event), "send_one", undefined);
            expect(container.textContent).toContain("Sending now…");
            await act(async () =>
                root.render(<QueuedReleaseCard client={client} event={event} queueEvents={[release]} />),
            );
            expect(container.textContent).toContain("Sent");
            expect(container.textContent).not.toContain("Sending now…");
            await act(async () => root.render(<QueuedReleaseCard client={client} event={event} isReadOnly />));
            expect(container.querySelector("button")).toBeNull();
        } finally {
            await act(async () => root.unmount());
        }
    });

    it("retries a failed editor download before asking the bridge to hold the original", async () => {
        mockLoadEditor.mockImplementationOnce(() => {
            throw new Error("Editor download failed");
        });
        const sendQueuedReply = jest.fn().mockReturnValue(true);
        const client = { canReplyToQueue: () => true, sendQueuedReply } as unknown as MatronJournalClient;
        const container = document.createElement("div");
        const root = createRoot(container);
        const event = timelinePartsEvents(Date.now(), "example-chat").find((row) => row.type === "prompt")!;
        const edit = () => container.querySelector<HTMLButtonElement>('button[value="edit"]')!.click();
        try {
            await act(async () => root.render(<QueuedReleaseCard client={client} event={event} />));
            await act(async () => edit());
            expect(container.textContent).toContain("Could not load the editor. Try Edit again.");
            expect(sendQueuedReply).not.toHaveBeenCalled();
            await act(async () => edit());
            expect(container.querySelector("textarea")).not.toBeNull();
            expect(sendQueuedReply).toHaveBeenCalledTimes(1);
            expect(sendQueuedReply).toHaveBeenCalledWith(readQueueCard(event), "edit");
        } finally {
            await act(async () => root.unmount());
        }
    });

    it("opens a replace-mode editor and sends the trimmed edit", async () => {
        const sendQueuedReply = jest.fn().mockReturnValue(true);
        const client = { canReplyToQueue: () => true, sendQueuedReply } as unknown as MatronJournalClient;
        const container = document.createElement("div");
        const root = createRoot(container);
        const event = timelinePartsEvents(Date.now(), "example-chat").find((row) => row.type === "prompt")!;
        try {
            await act(async () => root.render(<QueuedReleaseCard client={client} event={event} />));
            await act(async () => container.querySelector<HTMLButtonElement>('button[value="edit"]')!.click());
            expect(sendQueuedReply).toHaveBeenCalledWith(readQueueCard(event), "edit");
            const input = container.querySelector("textarea")!;
            expect(input.value).toBe("Please also check the spelling.");
            await act(async () => {
                Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
                    input,
                    "  New wording  ",
                );
                input.dispatchEvent(new Event("input", { bubbles: true }));
            });
            await act(async () => container.querySelector<HTMLButtonElement>('button[value="edit_save"]')!.click());
            expect(sendQueuedReply).toHaveBeenLastCalledWith(readQueueCard(event), "edit_save", "New wording");
        } finally {
            await act(async () => root.unmount());
        }
    });

    it("provides renderable examples of the durable and live parts", async () => {
        const client = {
            getSnapshot: () => ({ conversations: [] }),
            canReplyToQueue: () => false,
        } as unknown as MatronJournalClient;
        const container = document.createElement("div");
        const root = createRoot(container);
        const events = timelinePartsEvents(Date.now(), "example-chat");
        try {
            await act(async () =>
                root.render(
                    <ChatsLookContext.Provider value={skin}>
                        <div data-look="new" className="mj_ChatView_body">
                            {events
                                .filter((event) => event.type !== "prompt_reply")
                                .map((event) => (
                                    <EventContent
                                        key={event.seq}
                                        client={client}
                                        event={event}
                                        answeredPromptReplies={new Map()}
                                        queueEvents={events}
                                    />
                                ))}
                            <ToolStream stream={timelinePartsToolStream} />
                            <CompactNudge context={timelinePartsContext} send={async () => undefined} />
                        </div>
                    </ChatsLookContext.Provider>,
                ),
            );
            // Match the prototype order without a CSS-only reorder that would leave tab order reversed.
            for (const card of container.querySelectorAll(".mj_SystemCard")) {
                const buttons = card.querySelectorAll(".mj_PromptOptions button");
                if (!buttons.length) continue;
                expect([...buttons].map((button) => button.textContent)).toEqual(["Approve", "Decline"]);
            }
            const spawn = container.querySelector(".mj_SystemCard")!;
            expect(spawn.textContent).toContain("alice");
            expect(spawn.querySelector(".mj_SystemCard_desc")).not.toBeNull();
            expect(spawn.querySelector(".mj_SystemCard_task")).toBeNull();
            for (const part of [
                "mj_ToolCard",
                "mj_LiveTool",
                "mj_DiffCard",
                "mj_QueuedReleaseCard",
                "mj_SystemCard",
                "mj_QuietLine",
                "mj_CompactNudge",
            ]) {
                expect(container.querySelector("." + part)).not.toBeNull();
            }
        } finally {
            await act(async () => root.unmount());
        }
    });
});

test("compact spawn menu retains open, stop and retry, and follows the child outcome", async () => {
    const container = document.createElement("div");
    const root = createRoot(container);
    let child = { id: "child-example", session_state: "running", session_outcome: null as string | null };
    const listeners = new Set<() => void>();
    const sendMessage = jest.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const selectConversation = jest.fn();
    const client = {
        getSnapshot: () => ({ conversations: [child] }),
        subscribe: (listener: () => void) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
        sendMessage,
        selectConversation,
    } as unknown as MatronJournalClient;
    const event: JournalEvent = {
        seq: 1,
        convo_id: "example-chat",
        sender: "agent:alice",
        ts: 1,
        type: "permission_request",
        payload: {
            kind: "agent_spawn",
            request_id: "example-spawn",
            task: "Review notes",
            from_name: "alice",
            target_name: "box-a",
        },
    };
    const button = (label: string) => [...container.querySelectorAll("button")].find((el) => el.textContent === label)!;
    try {
        await act(async () =>
            root.render(
                <ChatsLookContext.Provider value={skin}>
                    <EventContent
                        client={client}
                        event={event}
                        answeredPromptReplies={new Map()}
                        spawnOutcomes={
                            new Map([
                                [
                                    "example-spawn",
                                    { outcome: "started", room_id: "example-room", child_convo_id: "child-example" },
                                ],
                            ])
                        }
                        coordinatorDecisions={
                            new Map([
                                [
                                    "example-chat:1",
                                    { kind: "spawn", approved: true, reason: "", askId: "example-spawn" },
                                ],
                            ])
                        }
                    />
                </ChatsLookContext.Provider>,
            ),
        );
        expect(container.querySelector(".mj_SystemCard_status")?.textContent).toBe("Started");
        expect(container.querySelector(".mj_SystemCard_menu")?.contains(button("Stop chat"))).toBe(true);
        await act(async () => button("Open").click());
        expect(selectConversation).toHaveBeenCalledWith("example-room", { suppressNotFound: true });
        await act(async () => button("Stop chat").click());
        expect(container.querySelector(".mj_CoordinatorBadge_error")).not.toBeNull();
        await act(async () => button("Stop chat").click());
        expect(sendMessage.mock.calls).toEqual([
            ["/stop", "child-example"],
            ["/stop", "child-example"],
        ]);
        await act(async () => {
            child = { ...child, session_state: "done", session_outcome: "interrupted" };
            listeners.forEach((listener) => listener());
        });
        expect(container.querySelector(".mj_SystemCard_status")?.textContent).toBe("Stopped");
        expect(button("Stop chat")).toBeUndefined();
    } finally {
        await act(async () => root.unmount());
        resetSessionStops();
    }
});

test("the collapsed line keeps an Open link for an approved spawn's room", async () => {
    const container = document.createElement("div");
    const root = createRoot(container);
    const open = jest.fn();
    const line = (seq: number, quietOpen?: string): JournalEvent => ({
        seq,
        type: "text",
        convo_id: "c",
        sender: "agent:a",
        ts: seq * 1000,
        payload: {
            body: "Assistant · Dog · Started",
            quietDone: true,
            ...(quietOpen ? { quietOpen } : {}),
            notice: { kind: "spawn", summary: "Assistant · Dog · Started" },
        },
    });
    try {
        await act(async () => root.render(<skin.QuietFold events={[line(1, "!room"), line(2)]} onOpen={open} />));
        const buttons = [...container.querySelectorAll<HTMLButtonElement>(".mj_QuietFoldLine > .mj_TextButton")];
        expect(buttons.map((button) => button.textContent)).toEqual(["Open"]);
        await act(async () => buttons[0].click());
        expect(open).toHaveBeenCalledWith("!room");
    } finally {
        await act(async () => root.unmount());
    }
});
