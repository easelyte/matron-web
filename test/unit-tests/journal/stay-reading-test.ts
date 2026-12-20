/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import {
    failedSends,
    newestSeq,
    newlyFailed,
    repliesSince,
    sentAnnouncement,
    stayPillLabel,
    stayPillName,
} from "../../../src/journal/stay-reading";
import type { ComposerAttachment, JournalEvent, PendingMessage } from "../../../src/journal/types";

const sendPoint = (events: JournalEvent[], tick: number) => ({ afterSeq: newestSeq(events), tick });

const text = (seq: number, sender: string): JournalEvent => ({
    seq,
    convo_id: "c1",
    ts: seq,
    sender,
    type: "text",
    payload: { body: "words" },
});

describe("stay where you are reading after sending", () => {
    it("counts only replies newer than the send, never older history or own messages", () => {
        const point = sendPoint([text(10, "agent:a"), text(11, "user:me")], 1);
        expect(repliesSince([text(10, "agent:a"), text(11, "user:me")], point)).toBe(0);
        // An older page arrives, then a reply and another own message.
        const later = [text(4, "agent:a"), text(5, "agent:a"), ...[10, 11].map((seq) => text(seq, "agent:a"))];
        expect(repliesSince([...later, text(12, "agent:a"), text(13, "user:me")], point)).toBe(1);
        expect(repliesSince([text(12, "agent:a"), { ...text(14, "agent:a"), type: "tool_call" }], point)).toBe(1);
        expect(repliesSince([text(1, "agent:a")], sendPoint([], 1))).toBe(1);
    });

    it("does not count the bridge's copy of a voice note's words", () => {
        const point = sendPoint([text(10, "agent:a")], 1);
        const copy = { ...text(11, "agent:a"), payload: { body: "[Voice note transcription]: some words" } };
        expect(repliesSince([copy, text(12, "agent:a")], point)).toBe(1);
    });

    it("does not count a bridge notice as a reply", () => {
        const point = sendPoint([text(10, "agent:a")], 1);
        const notice = {
            ...text(11, "agent:a"),
            payload: { body: "queued", notice: { kind: "queued", summary: "Queued" } },
        };
        expect(repliesSince([notice, text(12, "agent:a")], point)).toBe(1);
    });

    it("sees a send fail only when a message or a tray file newly fails", () => {
        const failed: PendingMessage = { localId: "a", convoId: "c1", body: "", createdAt: 1, attachState: "error" };
        const sending: PendingMessage = { ...failed, attachState: "sending" };
        const file = new File(["x"], "notes.txt");
        const staged: ComposerAttachment = { id: "f", file, state: "uploading" };
        const fileFailed: ComposerAttachment = { ...staged, state: "failed" };
        expect(newlyFailed(failedSends([failed]), failedSends([failed]))).toBe(false);
        expect(newlyFailed(failedSends([sending]), failedSends([failed]))).toBe(true);
        expect(newlyFailed(failedSends([]), failedSends([failed]))).toBe(true);
        expect(newlyFailed(failedSends([failed]), failedSends([sending]))).toBe(false);
        expect(newlyFailed(failedSends([], [staged]), failedSends([], [fileFailed]))).toBe(true);
        expect(newlyFailed(failedSends([], [fileFailed]), failedSends([], [fileFailed]))).toBe(false);
    });

    it("says Sent once per send, so a second send is read out too", () => {
        expect(sentAnnouncement(null)).toBe("");
        const first = sentAnnouncement(sendPoint([], 1));
        const second = sentAnnouncement(sendPoint([], 2));
        expect(first.trim()).toBe("Sent.");
        expect(second.trim()).toBe("Sent.");
        expect(first).not.toBe(second);
    });

    it("words the pill and its name", () => {
        expect(stayPillLabel(0)).toBe("Sent ✓ · Jump to latest ↓");
        expect(stayPillLabel(1)).toBe("Sent ✓ · 1 new reply · Jump to latest ↓");
        expect(stayPillLabel(2)).toBe("Sent ✓ · 2 new replies · Jump to latest ↓");
        expect(stayPillName(0)).toBe("Jump to latest");
        expect(stayPillName(3)).toBe("Jump to latest, 3 new replies");
    });
});
