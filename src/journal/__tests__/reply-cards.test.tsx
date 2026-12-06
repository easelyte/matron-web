/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act } from "react";
import { createRoot } from "react-dom/client";
import { answeredLabel, ReplyCard } from "../new/chats/ReplyCard";
import type { MatronJournalClient } from "../client";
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
        expect(host.textContent).toContain(label === "Reply" ? "✓ Replied" : "✓ Approve");
    } finally {
        act(() => root.unmount());
        host.remove();
    }
});
