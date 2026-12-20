/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act } from "react";
import { createRoot } from "react-dom/client";

import { JumpToBottom } from "../jump-to-bottom";
import {
    newReplyCount,
    replyBaseline,
    sendDecision,
    stayPillAnnouncement,
    stayPillCleared,
    stayPillLabel,
} from "../stay-reading";

describe("stay where you are reading after sending", () => {
    it("stays when scrolled up and follows at the bottom", () => {
        expect(sendDecision(false)).toBe("stay");
        expect(sendDecision(true)).toBe("follow");
    });

    it("counts only the replies after the send", () => {
        const baseline = replyBaseline([1, 3, 5]);
        expect(newReplyCount([1, 3, 5], baseline)).toBe(0);
        expect(newReplyCount([1, 3, 5, 8], baseline)).toBe(1);
        expect(newReplyCount([1, 3, 5, 8, 9], baseline)).toBe(2);
        expect(newReplyCount([], replyBaseline([]))).toBe(0);
        expect(newReplyCount(["a", "b"], replyBaseline(["a"]))).toBe(1);
    });

    it("clears the pill on reaching the bottom", () => {
        expect(stayPillCleared(true)).toBe(true);
        expect(stayPillCleared(false)).toBe(false);
    });

    it("words the pill and its announcement", () => {
        expect(stayPillLabel(0)).toBe("Sent ✓ · Jump to latest ↓");
        expect(stayPillLabel(1)).toBe("Sent ✓ · 1 new reply · Jump to latest ↓");
        expect(stayPillLabel(2)).toBe("Sent ✓ · 2 new replies · Jump to latest ↓");
        expect(stayPillAnnouncement(0)).toBe("Sent.");
        expect(stayPillAnnouncement(1)).toBe("Sent. 1 new reply.");
        expect(stayPillAnnouncement(3)).toBe("Sent. 3 new replies.");
    });

    it("renders a button pill with a polite live line, or the plain round button", async () => {
        const host = document.createElement("div");
        const root = createRoot(host);
        const onClick = jest.fn();
        await act(async () =>
            root.render(
                <JumpToBottom onClick={onClick} sentReplies={1} liveLine>
                    x
                </JumpToBottom>,
            ),
        );
        const pill = host.querySelector<HTMLButtonElement>("button.mj_JumpToBottom_pill")!;
        expect(pill.textContent).toBe("Sent ✓ · 1 new reply · Jump to latest ↓");
        expect(host.querySelector("[aria-live='polite']")?.textContent).toBe("Sent. 1 new reply.");
        act(() => pill.click());
        expect(onClick).toHaveBeenCalledTimes(1);
        await act(async () => root.render(<JumpToBottom onClick={onClick}>x</JumpToBottom>));
        expect(host.querySelector(".mj_JumpToBottom_pill")).toBeNull();
        expect(host.querySelector(".mj_JumpToBottom")?.textContent).toBe("x");
        act(() => root.unmount());
    });
});
