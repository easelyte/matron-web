/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { isChannel } from "../../channels";
import type { AgentRosterEntry, Conversation } from "../../types";

export { isChannel };

export type ChannelTone = "fail" | "warn" | "ok" | null;

/** The status indicated by the first characters of a snippet. */
export function channelTone(snippet: string): ChannelTone {
    if (/^(🔴|🟠|❌)/.test(snippet)) return "fail";
    if (/^(🟡|⚠)/.test(snippet)) return "warn";
    if (snippet.startsWith("✅")) return "ok";
    return null;
}

export interface ChannelRow {
    id: string;
    title: string;
    source: string | null;
    snippet: string;
    tone: ChannelTone;
    at: number;
    unread: number;
}

export function channelRows(
    conversations: Conversation[],
    agents: AgentRosterEntry[],
    coordinatorId?: string | null,
): ChannelRow[] {
    const names = new Map(agents.map((agent) => [agent.device_id, agent.name]));
    return conversations
        .filter((c) => isChannel(c, coordinatorId))
        .map((c) => ({
            id: c.id,
            title: c.title,
            source: c.agent_device_id == null ? null : (names.get(c.agent_device_id) ?? null),
            snippet: c.snippet,
            tone: channelTone(c.snippet),
            at: c.last_ts ?? c.created_at,
            unread: c.unread_count,
        }))
        .sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export function channelsUnread(conversations: Conversation[], coordinatorId?: string | null): number {
    return conversations.filter((c) => isChannel(c, coordinatorId)).reduce((sum, c) => sum + c.unread_count, 0);
}

export function channelTime(at: number, now: number, locale = "en-GB"): string {
    const minutes = Math.max(0, Math.floor((now - at) / 60_000));
    if (minutes < 60) return `${minutes}m`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}h`;
    if (hours < 48) return "Yesterday";
    return new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" }).format(at);
}
