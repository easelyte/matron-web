/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { JournalApiError, type CoordinatorRequestSummary } from "../../src/journal/api";
import type { MatronJournalClient } from "../../src/journal/client";
import type { ClientState, JournalEvent } from "../../src/journal/types";
import { CHATS_DEMO_NOW, coordinatorQuietEvents } from "./chats-demo";
import { PHONE_TABLES } from "./rich-text";

export function coordinatorRequestsFixture(client: MatronJournalClient, state: ClientState, id: string, mode: string) {
    const username = state.session!.username;
    const event = (seq: number, body: string, hours: number, sender = `user:${username}`): JournalEvent => ({
        seq,
        ts: CHATS_DEMO_NOW - hours * 3_600_000,
        sender,
        type: "text",
        convo_id: id,
        payload: { body },
    });
    const archive = [
        event(101, "Can you find the original release checklist?", 7 * 24),
        event(102, "I found the original checklist.", 7 * 24 - 1, "agent:alice"),
        event(103, "release-checklist.txt", 6 * 24),
        event(104, "Voice note", 5 * 24),
        event(105, "Can Alice review the audio summary?", 4 * 24),
        event(106, "Release checklist photo", 3 * 24),
    ];
    const transcript = [
        ...coordinatorQuietEvents(id, username).map((row, i) => ({ ...row, seq: 110 + i, ts: row.ts - 30 * 60_000 })),
        event(123, "Can Alice review the report?\nPlease include the timing table.", 0.3),
        event(124, "I’ll send it to Alice.", 0.25, "agent:alice"),
        event(
            125,
            "Alice has the report and the timing table from **build-2**.\n\nThe [checklist](https://example.com/checklist) is ready.",
            0.15,
            "agent:alice",
        ),
        event(126, "Can you run the checklist on laptop?", 0.1),
    ].sort((a, b) => a.ts - b.ts);
    state.events = transcript;
    if (mode === "no-coordinator") state.selectedConversationId = undefined;
    state.coordinatorConvoId = mode === "no-coordinator" ? null : id;

    const summarize = (row: JournalEvent): CoordinatorRequestSummary => ({
        seq: row.seq,
        ts: row.ts,
        text: String(row.payload.body),
    });
    const requests = [...archive, ...transcript]
        .filter((row) => row.sender === `user:${username}`)
        .sort((a, b) => b.seq - a.seq)
        .map(summarize);
    if (mode === "paging") {
        for (let seq = 100; seq >= 55; seq--) {
            requests.push(summarize(event(seq, `Earlier request ${seq}`, 192 + (100 - seq))));
        }
    }

    let listReads = 0;
    let answerReads = 0;
    const pending = (signal?: AbortSignal): Promise<never> =>
        new Promise((_, reject) => signal?.addEventListener("abort", () => reject(signal.reason), { once: true }));
    client.coordinatorRequests = async (_id, beforeSeq, limit = 50, signal) => {
        if (mode === "unsupported" || (mode === "unsupported-on-open" && limit !== 1)) return undefined;
        if (limit === 1) return requests.slice(0, 1);
        listReads++;
        if (mode === "list-loading") return pending(signal);
        if (mode === "list-error" && listReads === 1) throw new JournalApiError("Unavailable", 503);
        if (mode === "list-empty") return [];
        return requests.filter((row) => beforeSeq === undefined || row.seq < beforeSeq).slice(0, limit);
    };
    client.coordinatorAnswers = async (_id, seq, signal) => {
        answerReads++;
        if (mode === "answers-loading") return pending(signal);
        if (mode === "answers-error" && answerReads === 1) throw new JournalApiError("Anchor unavailable", 404);
        if (seq === 123 && mode === "answers-tables") return [summarize(event(125, PHONE_TABLES, 0.15, "agent:alice"))];
        if (seq === 123) return transcript.filter((row) => row.seq === 124 || row.seq === 125).map(summarize);
        if (seq === 101) return [summarize(archive[1])];
        return [];
    };
    client.loadOlderHistory = async () => {
        (client as unknown as { patch(state: Partial<ClientState>): void }).patch({
            events: [...archive, ...transcript],
        });
    };
    window.addEventListener("fixture-request-focus", (event) => {
        const { seq, owner } = (event as CustomEvent<{ seq: number; owner?: "search" }>).detail;
        void client.focusMessage(id, seq, owner);
    });
    if (mode === "everything") localStorage.setItem("matron.coordinatorAllEvents", "true");
}
