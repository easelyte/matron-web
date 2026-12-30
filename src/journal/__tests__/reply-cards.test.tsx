/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act } from "react";
import { createRoot } from "react-dom/client";
import { answeredLabel, ReplyCard } from "../new/chats/ReplyCard";
import { MediaViewerContext } from "../media-viewer";
import { MatronJournalClient } from "../client";
import type { JournalEvent } from "../types";
import { trackerComment, trackerItem } from "./tracker-fixtures";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const question = trackerComment({
    id: "example-question",
    author: "agent",
    actions: ["Approve", "Wait"],
    body: "Ready?",
});
const item = trackerItem({ num: 41, state: "open" });

test("answered labels come from the recorded tap or subsequent own reply", () => {
    expect(answeredLabel(question, [question])).toBeUndefined();
    expect(answeredLabel({ ...question, chosen_action: "Wait" }, [question])).toBe("Wait");
    expect(answeredLabel(question, [question, trackerComment({ author: "user", body: "Ready" })])).toBe("Replied");
    expect(
        answeredLabel(question, [
            question,
            trackerComment({ author: "user", action: "Approve", reply_to: question.id }),
        ]),
    ).toBe("Approve");
    expect(
        answeredLabel(question, [
            question,
            trackerComment({ author: "user", contributor: { name: "bob", via: "user" } }),
        ]),
    ).toBeUndefined();
});

test.each(["Approve", "Reply", "Step-up"])("card handles %s through the tracker client", async (label) => {
    const client = {
        subscribe: () => () => undefined,
        getSnapshot: () => ({}),
        trackerItemRevision: () => "0:0",
        readItem: jest
            .fn()
            .mockResolvedValue({ item: label === "Step-up" ? { ...item, step_up: true } : item, comments: [question] }),
        commentItem: jest.fn().mockResolvedValue(true),
        postTrackerComment: jest.fn().mockResolvedValue({ ok: true }),
        openTrackerLink: jest.fn(),
    };
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    try {
        await act(async () =>
            root.render(
                <ReplyCard
                    client={client as unknown as MatronJournalClient}
                    event={{
                        seq: 1,
                        ts: 1,
                        convo_id: "example",
                        sender: "agent:alice",
                        type: "item",
                        payload: { num: 41, title: "Example", comment: question },
                    }}
                />,
            ),
        );
        const button = (name: string): HTMLButtonElement =>
            [...host.querySelectorAll("button")].find((b) => b.textContent === name)!;
        await act(async () => button(label === "Step-up" ? "Approve" : label).click());
        if (label === "Step-up") {
            expect(document.querySelector('[role="dialog"][aria-label="Approval key"]')).not.toBeNull();
            expect(client.commentItem).not.toHaveBeenCalled();
            return;
        }
        if (label === "Reply") {
            const input = host.querySelector("input")!;
            await act(async () => {
                Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Looks good");
                input.dispatchEvent(new Event("input", { bubbles: true }));
            });
            await act(async () => button("Send").click());
            expect(client.postTrackerComment).toHaveBeenCalledWith(41, { body: "Looks good" }, expect.any(String));
        } else {
            expect(client.commentItem).toHaveBeenCalledWith(
                41,
                { action: "Approve", reply_to: question.id },
                expect.any(String),
            );
        }
        expect(host.textContent).toContain("Replied");
    } finally {
        act(() => root.unmount());
        host.remove();
    }
});

test("a typed question answers an ordinary follow-up, not an approval's", () => {
    const thread = [question, trackerComment({ author: "user", body: "What is this?" })];
    expect(answeredLabel(question, thread, item)).toBe("Replied");
    expect(answeredLabel(question, thread, { ...item, consent: "mission_share" })).toBeUndefined();
    expect(answeredLabel(question, thread, { ...item, labels: ["consent"] })).toBeUndefined();
    expect(answeredLabel({ ...question, step_up: true }, thread, item)).toBeUndefined();
});

test("a card keeps an approval's buttons after a question typed on it", async () => {
    const client = {
        subscribe: () => () => undefined,
        getSnapshot: () => ({}),
        trackerItemRevision: () => "0:0",
        readItem: jest.fn().mockResolvedValue({ item: { ...item, consent: "mission_share" }, comments: [question] }),
        commentItem: jest.fn().mockResolvedValue(true),
        postTrackerComment: jest.fn().mockResolvedValue({ ok: true }),
        openTrackerLink: jest.fn(),
    };
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    try {
        await act(async () =>
            root.render(<ReplyCard client={client as unknown as MatronJournalClient} event={cardEvent(41, 1)} />),
        );
        const button = (name: string): HTMLButtonElement | undefined =>
            [...host.querySelectorAll("button")].find((b) => b.textContent === name);
        await act(async () => button("Reply")!.click());
        const input = host.querySelector("input")!;
        await act(async () => {
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "What is this?");
            input.dispatchEvent(new Event("input", { bubbles: true }));
        });
        await act(async () => button("Send")!.click());
        expect(client.postTrackerComment).toHaveBeenCalledTimes(1);
        expect(host.querySelector("input")).toBeNull();
        await act(async () => button("Approve")!.click());
        expect(client.commentItem).toHaveBeenCalledWith(
            41,
            { action: "Approve", reply_to: question.id },
            expect.any(String),
        );
    } finally {
        act(() => root.unmount());
        host.remove();
    }
});

function cardEvent(num: number, seq: number): JournalEvent {
    return {
        seq,
        ts: 1,
        convo_id: "example",
        sender: "agent:alice",
        type: "item",
        payload: { num, title: "Example", comment: question },
    };
}

test.each(["reopened", "closed"] as const)("a bodyless %s card has no extra row", async (action) => {
    const client = new MatronJournalClient();
    const closed = action === "closed";
    jest.spyOn(client, "readItem").mockResolvedValue({
        item: closed ? { ...item, state: "closed", resolution: "done" } : item,
        comments: [],
    });
    const event = cardEvent(item.num, 1);
    event.payload = { ...event.payload, action, comment: closed ? { body: " \n " } : undefined };
    const host = document.createElement("div");
    const root = createRoot(host);
    try {
        await act(async () => root.render(<ReplyCard client={client} event={event} />));
        const head = host.querySelector(".mj_ReplyCard_head")!;
        expect(host.querySelector(".mj_ReplyCard_body")).toBeNull();
        if (closed) {
            expect(head.nextElementSibling).toBeNull();
        } else {
            expect(host.textContent?.match(/Reopened/g)).toEqual(["Reopened"]);
            expect(head.nextElementSibling?.className).toBe("mj_ReplyCard_actions");
        }
    } finally {
        act(() => root.unmount());
    }
});

test("a reply card on an approval uses the follow-up's recommendation", async () => {
    const client = new MatronJournalClient();
    jest.spyOn(client, "readItem").mockResolvedValue({
        item: { ...item, labels: ["consent"], actions: ["Approve", "Decline"], recommended_action: "Approve" },
        comments: [{ ...question, recommended_action: "Wait" }],
    });
    const host = document.createElement("div");
    const root = createRoot(host);
    try {
        await act(async () => root.render(<ReplyCard client={client} event={cardEvent(41, 1)} />));
        expect(host.querySelector(".mj_ReplyCard_recommended")?.textContent).toBe("Wait");
        expect(host.querySelector(".mj_ReplyCard_primary")).toBeNull();
    } finally {
        act(() => root.unmount());
    }
});

function itemEvent(client: MatronJournalClient, num: number): void {
    (client as unknown as { handleTrackerMarker(event: JournalEvent): void }).handleTrackerMarker(cardEvent(num, 99));
}

test("five cards share three reads and only the changed item refetches", async () => {
    const client = new MatronJournalClient();
    const read = jest.spyOn(client, "readItem").mockImplementation(async (num) => ({
        item: { ...item, num },
        comments: [question],
    }));
    const host = document.createElement("div");
    const root = createRoot(host);
    try {
        await act(async () =>
            root.render(
                <>
                    {[41, 42, 41, 43, 42].map((num, i) => (
                        <ReplyCard key={i} client={client} event={cardEvent(num, i)} />
                    ))}
                </>,
            ),
        );
        expect(read.mock.calls).toEqual([[41], [42], [43]]);
        await act(async () => itemEvent(client, 42));
        expect(read.mock.calls).toEqual([[41], [42], [43], [42]]);
        expect(client.getSnapshot().trackerItemRevision).toBe(1);
    } finally {
        act(() => root.unmount());
    }
});

test("an answered card remounts from cache and only refreshes on its own revision", async () => {
    const client = new MatronJournalClient();
    const read = jest.spyOn(client, "readItem").mockResolvedValue({
        item,
        comments: [{ ...question, chosen_action: "Wait" }],
    });
    const host = document.createElement("div");
    const root = createRoot(host);
    const card = <ReplyCard client={client} event={cardEvent(41, 1)} />;
    try {
        await act(async () => root.render(card));
        expect(host.textContent).toContain("Replied");
        await act(async () => root.render(null));
        await act(async () => root.render(card));
        expect(host.textContent).toContain("Replied");
        expect(read).toHaveBeenCalledTimes(1);
        await act(async () => itemEvent(client, 42));
        expect(read).toHaveBeenCalledTimes(1);
        await act(async () => itemEvent(client, 41));
        expect(read).toHaveBeenCalledTimes(2);
    } finally {
        act(() => root.unmount());
    }
});

test("unmounting during a shared read does not warn or refetch offscreen", async () => {
    const client = new MatronJournalClient();
    let resolve!: (value: Awaited<ReturnType<MatronJournalClient["readItem"]>>) => void;
    const read = jest.spyOn(client, "readItem").mockReturnValue(new Promise((done) => (resolve = done)));
    const error = jest.spyOn(console, "error").mockImplementation(() => undefined);
    const host = document.createElement("div");
    const root = createRoot(host);
    try {
        await act(async () => root.render(<ReplyCard client={client} event={cardEvent(41, 1)} />));
        act(() => root.unmount());
        await act(async () => {
            itemEvent(client, 41);
            resolve({ item, comments: [question] });
        });
        expect(read).toHaveBeenCalledTimes(1);
        expect(error).not.toHaveBeenCalled();
    } finally {
        error.mockRestore();
    }
});

test("a marker already recording an answer still reads current status", async () => {
    const client = new MatronJournalClient();
    const read = jest.spyOn(client, "readItem").mockResolvedValue({
        item,
        comments: [{ ...question, chosen_action: "Wait" }],
    });
    const event = cardEvent(41, 1);
    event.payload.comment = { ...question, chosen_action: "Wait" };
    const host = document.createElement("div");
    const root = createRoot(host);
    try {
        await act(async () => root.render(<ReplyCard client={client} event={event} />));
        expect(host.textContent).toContain("Replied");
        expect(read).toHaveBeenCalledTimes(1);
        await act(async () => itemEvent(client, 41));
        expect(read).toHaveBeenCalledTimes(2);
    } finally {
        act(() => root.unmount());
    }
});

test("closed reply cards show resolution and never offer reply or actions", async () => {
    const client = new MatronJournalClient();
    jest.spyOn(client, "readItem").mockResolvedValue({
        item: { ...item, state: "closed", resolution: "answered" },
        comments: [question],
    });
    const host = document.createElement("div");
    const root = createRoot(host);
    try {
        await act(async () => root.render(<ReplyCard client={client} event={cardEvent(41, 1)} />));
        expect(host.querySelector(".mj_TrackerStatusPill")?.textContent).toBe("Answered");
        expect(host.querySelector(".mj_ReplyCard_actions")).toBeNull();
    } finally {
        act(() => root.unmount());
    }
});

test.each(["action", "reply"])(
    "a %s in the item preview updates the chat card through its item revision",
    async (mode) => {
        const client = new MatronJournalClient();
        let comments = [question];
        jest.spyOn(client, "readItem").mockImplementation(async () => ({ item, comments }));
        const post = jest.spyOn(client, "commentItem").mockImplementation(async () => {
            comments = [{ ...question, chosen_action: "Approve" }];
            itemEvent(client, 41);
            return true;
        });
        const reply = jest.spyOn(client, "postTrackerComment").mockImplementation(async () => {
            comments = [
                question,
                trackerComment({ author: "user", body: "Looks good", created_at: question.created_at + 1 }),
            ];
            itemEvent(client, 41);
            return { ok: true };
        });
        const host = document.createElement("div");
        document.body.append(host);
        const root = createRoot(host);
        const { ItemPreviewPanel } = await import("../new/file-preview/ItemPreviewPanel");
        try {
            await act(async () =>
                root.render(
                    <>
                        <ReplyCard client={client} event={cardEvent(41, 1)} />
                        <ItemPreviewPanel
                            client={client}
                            num={41}
                            opener={host}
                            row={null}
                            host={null}
                            onClose={() => undefined}
                        />
                    </>,
                ),
            );
            const panel = host.querySelector(".mn_ItemPreview")!;
            if (mode === "action") {
                const approve = [...panel.querySelectorAll("button")].find((b) => b.textContent === "Approve")!;
                await act(async () => approve.click());
                expect(post).toHaveBeenCalledWith(41, { action: "Approve", reply_to: question.id }, expect.any(String));
            } else {
                const input = panel.querySelector("textarea")!;
                await act(async () => {
                    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
                        input,
                        "Looks good",
                    );
                    input.dispatchEvent(new Event("input", { bubbles: true }));
                });
                await act(async () => panel.querySelector<HTMLButtonElement>('[aria-label="Send reply"]')!.click());
                expect(reply).toHaveBeenCalledWith(41, { body: "Looks good" }, expect.any(String));
            }
            expect(host.querySelector(".mj_ReplyCard")?.textContent).toContain("Replied");
        } finally {
            await act(async () => root.unmount());
            host.remove();
        }
    },
);

test("a card image opens the lightbox on the item's own media, not the chat's", async () => {
    const older = { blob_ref: "aa11", mime: "image/png", name: "older.png", size: 2048 };
    const newest = { blob_ref: "bb22", mime: "image/png", name: "newest.png", size: 2048, width: 800, height: 400 };
    const first = trackerComment({ id: "c-old", author: "agent", body: "First set", attachments: [older] });
    const reply = trackerComment({
        id: "c-new",
        author: "agent",
        body: "The redo:\n\n![redo](attachment:bb22)",
        attachments: [newest],
    });
    const client = {
        subscribe: () => () => undefined,
        getSnapshot: () => ({ selectedConversationId: "example", conversations: [] }),
        trackerItemRevision: () => "0:0",
        readItem: jest
            .fn()
            .mockResolvedValue({ item: trackerItem({ num: 42, state: "open" }), comments: [first, reply] }),
        mediaUrl: jest.fn((id: string) => Promise.resolve(`blob:test/${id}`)),
        mediaPreviewUrl: jest.fn((id: string) => Promise.resolve(`blob:test/${id}`)),
        isMediaExpired: () => false,
        openTrackerLink: jest.fn(),
    };
    const chatViewer = jest.fn();
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    try {
        await act(async () =>
            root.render(
                <MediaViewerContext.Provider value={{ openViewer: chatViewer }}>
                    <ReplyCard
                        client={client as unknown as MatronJournalClient}
                        event={{
                            seq: 1,
                            ts: 1,
                            convo_id: "example",
                            sender: "agent:alice",
                            type: "item",
                            payload: { num: 42, title: "Example", comment: { id: "c-new" } },
                        }}
                    />
                </MediaViewerContext.Provider>,
            ),
        );
        // The new look lifts the comment's first image out of the body into a capped tile.
        const image = host.querySelector<HTMLElement>(".mn_ReplyImage button[aria-label^='Open image']")!;
        expect(image.querySelector("img")?.getAttribute("src")).toBe("blob:test/bb22");
        await act(async () => image.click());
        expect(chatViewer).not.toHaveBeenCalled();
        const dialog = document.body.querySelector(".mj_MediaViewer_scrim")!;
        expect(dialog).not.toBeNull();
        expect(dialog.querySelector(".mj_MediaViewer_count")?.textContent).toBe("2 / 2");
        expect(dialog.querySelector(".mj_MediaViewer_name")?.textContent).toBe("newest.png");
    } finally {
        await act(async () => root.unmount());
        host.remove();
    }
});

test("an answered reply in a Quiet disclosure still shows its entire body and attachment", async () => {
    const comment = trackerComment({
        ...question,
        chosen_action: "Approve",
        body: `${"Review the release notes. ".repeat(12)}Keep the final paragraph.`,
        attachments: [{ blob_ref: "aa11", mime: "text/plain", name: "release-notes.txt", size: 12 }],
    });
    const client = new MatronJournalClient();
    jest.spyOn(client, "readItem").mockResolvedValue({ item, comments: [comment] });
    const event = cardEvent(41, 1);
    event.payload.quietDone = true;
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    try {
        await act(async () => root.render(<ReplyCard client={client} event={event} />));
        const content = host.querySelector(".mj_ReplyCard_expanded");
        expect(content).not.toBeNull();
        expect(content?.textContent).toContain("Keep the final paragraph.");
        expect(content?.textContent).toContain("release-notes.txt");
        expect(host.querySelector(".mj_ReplyCard_actions")).toBeNull();
    } finally {
        await act(async () => root.unmount());
        host.remove();
    }
});
