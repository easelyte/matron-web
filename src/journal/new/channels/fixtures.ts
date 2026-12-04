/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import type { AgentRosterEntry, Conversation, JournalEvent } from "../../types";

export function channelsFixture(now: number): { conversations: Conversation[]; agents: AgentRosterEntry[] } {
    const conversation = (id: string, title: string, snippet: string, unread: number, at: number): Conversation => ({
        id,
        title,
        snippet,
        unread_count: unread,
        created_at: at - 86_400_000,
        last_ts: at,
        session_state: "idle",
        last_seq: 3,
        read_up_to_seq: 3 - unread,
        agent_device_id: 1,
    });
    return {
        agents: [{ device_id: 1, name: "box-a" }],
        conversations: [
            conversation(
                "box-a-alerts",
                "Alerts",
                "✅ Resolved · The service is responding again",
                2,
                now - 14 * 60_000,
            ),
            conversation("box-a-digests", "Digests", "Wednesday brief", 1, now - 6 * 3_600_000),
            {
                ...conversation("00000000-0000-4000-8000-000000000001", "Documentation", "Updated the guide", 2, now),
                agent_kind: "codex",
            },
            conversation("00000000-0000-4000-8000-000000000002", "Release notes", "Draft ready", 1, now),
        ],
    };
}

/** Posts in the Alerts channel: an alert, its resolution and a warning, as a script writes them. */
export function channelPostsFixture(now: number): JournalEvent[] {
    const post = (seq: number, minutesAgo: number, body: string): JournalEvent => ({
        seq,
        convo_id: "box-a-alerts",
        ts: now - minutesAgo * 60_000,
        sender: "agent:box-a",
        type: "text",
        payload: { body },
    });
    return [
        post(
            1,
            28,
            "**🟠 The web service is not responding**\n\nCheck the service status and its last 50 log lines. The watchdog does not restart it on its own.\n\n`Ref: SERVICE_DOWN · watchdog:services`",
        ),
        post(2, 14, "**✅ Resolved · The service is responding again**\n\nOpen 14m, cleared by the reconciler."),
        post(3, 7, "**🟡 Disk under 20% on box-a**\n\n`Ref: DISK_LOW · watchdog:disk`"),
    ];
}
