/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Mounts Channels in the new look on the live client: the list from the conversations already in
 * the store, and beside it the open channel's chat, which the app builds and passes in (`detail`).
 * Shown in place of the chat area while `channelsView` is open (see components.tsx).
 */

import React, { useEffect, useMemo, useState } from "react";
import { ScreenEmpty } from "../primitives/ScreenEmpty";

import { ConvoNotifyBell } from "../../ChatHeaderRooms";
import type { MatronJournalClient } from "../../client";
import type { ClientState } from "../../types";
import { ChannelHeader, ChannelsScreen } from "./ChannelsScreen";
import { channelRows, isChannel } from "./model";
import "../primitives/primitives.pcss";

const MINUTE = 60_000;

/** The list's times ("14m") move on once a minute while the screen is up. */
function useMinuteClock(fixed?: number): number {
    const [now, setNow] = useState(Date.now);
    useEffect(() => {
        if (fixed !== undefined) return undefined;
        const timer = window.setInterval(() => setNow(Date.now()), MINUTE);
        return () => window.clearInterval(timer);
    }, [fixed]);
    return fixed ?? now;
}

export function ChannelsMount({
    client,
    state,
    detail,
    now: fixedNow,
}: {
    client: MatronJournalClient;
    state: Pick<ClientState, "conversations" | "agents" | "selectedConversationId" | "coordinatorConvoId">;
    /** The selected channel's chat view; ignored when the selection is not a channel. */
    detail: React.ReactNode;
    now?: number;
}): React.ReactElement {
    const now = useMinuteClock(fixedNow);
    // Every channel, archived or not: archiving is a Chats action, and Channels has no Archived tab.
    const rows = useMemo(
        () => channelRows(state.conversations, state.agents, state.coordinatorConvoId),
        [state.conversations, state.agents, state.coordinatorConvoId],
    );
    const selected = state.conversations.find((conversation) => conversation.id === state.selectedConversationId);
    const selectedId = selected && isChannel(selected, state.coordinatorConvoId) ? selected.id : null;
    return (
        <ChannelsScreen
            rows={rows}
            selectedId={selectedId}
            now={now}
            onOpen={(id) => void client.selectConversation(id)}
            detail={selectedId ? detail : null}
        />
    );
}

/** The open channel's header, in place of the chat header: back to the list, name, bell, box. */
export function ChannelChatHeader({
    client,
    state,
}: {
    client: MatronJournalClient;
    state: Pick<ClientState, "conversations" | "agents" | "selectedConversationId" | "coordinatorConvoId">;
}): React.ReactElement | null {
    const id = state.selectedConversationId;
    const row = useMemo(
        () =>
            channelRows(state.conversations, state.agents, state.coordinatorConvoId).find(
                (candidate) => candidate.id === id,
            ),
        [state.conversations, state.agents, state.coordinatorConvoId, id],
    );
    if (!row) return null;
    return (
        <ChannelHeader
            row={row}
            onBack={() => client.clearSelection()}
            bell={<ConvoNotifyBell client={client} convoId={row.id} newLook />}
        />
    );
}

export function ChannelEmptyPosts(): React.ReactElement {
    return <ScreenEmpty icon="convos">No posts yet</ScreenEmpty>;
}
