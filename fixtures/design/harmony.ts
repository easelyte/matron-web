/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The same talk for a screen and the screen it is modelled on (scripts/design/harmony.mjs): the
 * other side writes twice in a row, a long message of the reader's holds a link, and an answer
 * holds every kind of block. A chat with an agent and a chat with a person both play it.
 */

import type { ClientState, JournalEvent } from "../../src/journal/types";
import { CHATS_DEMO_NOW } from "./chats-demo";

const MINUTE = 60_000;

export const HARMONY_ANSWER = `Here is the plan for the launch.

# The week

## Posts

- Three short posts
- One longer reel

1. Write the captions
2. Pick the song

Run \`plan --week\` first, then:

\`\`\`sh
plan --week 24
\`\`\`

> Keep the captions warm.

| Day | Post |
| --- | --- |
| Monday | Teaser |
| Friday | Reel |

The [full plan](https://example.test/plan) has the dates.`;

export const HARMONY_TALK: { by: "peer" | "me" | "agent"; body: string }[] = [
    { by: "peer", body: "Morning! I read the draft." },
    {
        by: "peer",
        body: "The launch examples sound a bit stiff, and the second one is long. Could we make them warmer, so that they read like something a friend would say? The old ones are at https://example.test/examples if you want to compare.",
    },
    { by: "me", body: "Good idea." },
    {
        by: "me",
        body: "I will go through the examples today, start with the second one and send you a new version before lunch. The notes from last time are at https://example.test/notes and they still apply.",
    },
    { by: "agent", body: HARMONY_ANSWER },
    { by: "agent", body: "Shall I write the captions too?" },
];

/** The minute each message of the talk was written. */
export function harmonyTime(index: number): number {
    return CHATS_DEMO_NOW - (30 - index) * MINUTE;
}

/** What an agent does for one message, and the files both sides send. */
export const HARMONY_WORK = {
    ask: "Write a launch plan for us",
    steps: [
        ["Read your notes.", "cat notes.md"],
        ["Wrote the plan.", "write plan.md"],
    ],
    answer: "Here's the plan. Change anything you like.",
    file: { blob_ref: "harmony-file", name: "price-list.pdf", mime: "application/pdf", size: 210_000 },
    thanks: "Thanks, here is mine",
    mine: { blob_ref: "harmony-mine", name: "costs.pdf", mime: "application/pdf", size: 98_000 },
    more: "Check every photo",
    /** Stopped before it was done. */
    stopped: { command: "check photos", exit_code: null, output: "" },
};

/** `&harmony=work`: that work in a chat with an agent. */
export function harmonyWork(state: ClientState, convoId: string): void {
    const me = `user:${state.session?.username ?? "alice"}`;
    const { ask, steps, answer, file, thanks, mine, more, stopped } = HARMONY_WORK;
    const rows: [sender: string, type: string, payload: JournalEvent["payload"]][] = [
        [me, "text", { body: ask, from: "user" }],
        ...steps.flatMap(([body, command]): typeof rows => [
            ["agent:ash", "text", { body, from: "assistant" }],
            ["agent:ash", "tool_output", { command, exit_code: 0, output: "" }],
        ]),
        ["agent:ash", "text", { body: answer, from: "assistant" }],
        ["agent:ash", "file", file],
        [me, "text", { body: thanks, from: "user" }],
        [me, "file", mine],
        [me, "text", { body: more, from: "user" }],
        ["agent:ash", "tool_output", stopped],
        ["agent:ash", "text", { body: "I checked none of them yet.", from: "assistant" }],
    ];
    state.events = rows.map(([sender, type, payload], index) => ({
        seq: index + 1,
        convo_id: convoId,
        ts: harmonyTime(index),
        type,
        sender,
        payload,
    }));
    state.conversations = state.conversations.map((row) =>
        row.id === convoId ? { ...row, session_state: "done" } : row,
    );
    state.pendingMessages = [];
}

/** `&harmony=1`: the talk in a chat with an agent, then a quiet run and a message on its way. */
export function harmonyChat(state: ClientState, convoId: string): void {
    const events: JournalEvent[] = HARMONY_TALK.map(({ by, body }, index) => ({
        seq: index + 1,
        convo_id: convoId,
        ts: harmonyTime(index),
        type: "text",
        sender: by === "me" ? `user:${state.session?.username ?? "alice"}` : "agent:ash",
        payload: { body, from: by === "me" ? "user" : "assistant" },
    }));
    const notices = ["Queued messages delivered", "Session was idle, auto-resuming"];
    for (const [index, summary] of notices.entries())
        events.push({
            seq: events.length + 1,
            convo_id: convoId,
            ts: harmonyTime(HARMONY_TALK.length + index),
            type: "text",
            sender: "agent:ash",
            payload: { body: summary, notice: { kind: index ? "handoff" : "queue", icon: "◇", summary } },
        });
    state.events = events;
    state.pendingMessages = [
        {
            localId: "harmony-pending",
            convoId,
            body: "Yes please.",
            createdAt: CHATS_DEMO_NOW,
        },
    ];
}
