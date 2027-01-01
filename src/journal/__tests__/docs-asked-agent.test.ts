/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { askedAgent } from "../new/docs/comment-chats";
import type { ClientState, Conversation } from "../types";

const state = (chats: [id: string, agent_kind?: string][], selectedConversationId?: string) =>
    ({
        conversations: chats.map(([id, agent_kind]) => ({ id, title: id, agent_kind }) as Conversation),
        archivedIds: new Set<string>(),
        selectedConversationId,
    }) as unknown as ClientState;

it.each([
    [
        "the only kind there is",
        state([
            ["a", "claude"],
            ["b", "claude"],
        ]),
        "Claude",
    ],
    [
        "the open chat's among several",
        state(
            [
                ["a", "claude"],
                ["b", "codex"],
            ],
            "b",
        ),
        "Codex",
    ],
    [
        "no name among several with none open",
        state([
            ["a", "claude"],
            ["b", "codex"],
        ]),
        "Your agent",
    ],
    ["no name without a chat", state([]), "Your agent"],
])("names %s", (_, given, name) => {
    expect(askedAgent(given)).toBe(name);
});
