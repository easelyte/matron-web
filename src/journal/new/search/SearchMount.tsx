/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Mounts the new Search screen on the live client: the same debounced `searchEverything`, title
 * filter and Go to lookup as the current Search page (tracker/SearchPage.tsx), and every row opens
 * through the same client call. Shown in place of the current page when `look.search` is `new`
 * (see TrackerPane); loaded in its own chunk, only then.
 */

import React, { useCallback, useEffect, useMemo, useRef } from "react";

import type { MatronJournalClient } from "../../client";
import { chatRowTitle } from "../chats/titles";
import { canOpen, parseTrackerNumber, useNumberLookup } from "../../number-lookup";
import { GLOBAL_SEARCH_DEBOUNCE_MS, goToNumber, matchingConversations } from "../../tracker/SearchPage";
import type { ClientState, GlobalSearchChat, GlobalSearchResult } from "../../types";
import { ShellHistoryArrows, TrackerHeadArrows } from "../shell/HistoryArrows";
import type { GoToState, SearchTarget } from "./model";
import { SearchScreen, type SearchStatus } from "./SearchScreen";

/** Opens a row's target the way the current Search page does. */
export function openSearchTarget(client: MatronJournalClient, target: SearchTarget): void {
    switch (target.kind) {
        case "conversation":
            void client.selectConversation(target.id);
            return;
        case "chat":
            client.openGlobalSearchChat(target.chat);
            return;
        case "number":
            client.openNumberHit(target.hit, target.num);
            return;
        case "result": {
            const { kind, num, name, id } = target.result;
            if (kind === "memory") client.openTrackerMemory(name ?? id);
            else if (num == null) return;
            else if (kind === "item") client.openTrackerItem(num);
            else if (kind === "mission") client.openTrackerMission(num);
            else client.openTrackerProject(num);
            return;
        }
    }
}

export function SearchMount({
    client,
    state,
}: {
    client: MatronJournalClient;
    state: ClientState;
}): React.ReactElement {
    const query = state.globalSearchQuery ?? "";
    const trimmed = query.trim();

    useEffect(() => {
        const timer = setTimeout(() => void client.searchEverything(query), GLOBAL_SEARCH_DEBOUNCE_MS);
        return () => clearTimeout(timer);
    }, [client, query]);

    const conversations = state.conversations;
    const coordinatorId = state.coordinatorConvoId;
    const titles = useMemo(
        () =>
            matchingConversations(conversations, trimmed, (conversation) =>
                chatRowTitle(conversation, undefined, conversation.id === coordinatorId),
            ),
        [conversations, trimmed, coordinatorId],
    );

    const num = parseTrackerNumber(trimmed);
    const lookup = useNumberLookup(client, num);
    const number = useMemo((): GoToState | null => {
        if (num === null) return null;
        if (!lookup) return { status: "looking", num };
        if (lookup.status === "none" || lookup.status === "failed") return { status: lookup.status, num };
        // A milestone whose mission is unknown has nowhere to go: no row, as on the current page.
        return canOpen(lookup.hit) ? { status: "found", num, hit: lookup.hit } : null;
    }, [num, lookup]);

    // Results belong to the query that produced them. While new text is searched, the last answer
    // stays on screen (dimmed, the region busy) instead of collapsing on every keystroke.
    const search = state.globalSearch?.query === trimmed ? state.globalSearch : undefined;
    const status: SearchStatus = search?.failed ? "failed" : !search || search.loading ? "loading" : "done";
    const lastAnswer = useRef<{ results: GlobalSearchResult[]; chats: GlobalSearchChat[] } | null>(null);
    if (search && status === "done") lastAnswer.current = { results: search.results, chats: search.chats };
    else if (status === "failed" || !trimmed) lastAnswer.current = null;
    const stale = status === "loading" && lastAnswer.current !== null;
    const shown = status === "done" ? search : stale ? lastAnswer.current : undefined;

    const names = state.chatLabels;
    const found = shown?.chats ?? EMPTY;
    const chats = useMemo(
        () => found.map((chat) => ({ ...chat, title: names?.get(chat.convo_id)?.label || chat.title })),
        [found, names],
    );

    const onQueryChange = useCallback((next: string) => client.setGlobalSearchQuery(next), [client]);
    const onEnter = useCallback(() => void goToNumber(client, query), [client, query]);
    const onOpen = useCallback((target: SearchTarget) => openSearchTarget(client, target), [client]);

    return (
        <SearchScreen
            query={query}
            onQueryChange={onQueryChange}
            onEnter={onEnter}
            onOpen={onOpen}
            onRetry={() => void client.searchEverything(query)}
            number={number}
            titles={titles}
            coordinatorId={names?.get(coordinatorId ?? "")?.label ? undefined : coordinatorId}
            results={shown?.results ?? EMPTY}
            chats={chats}
            status={status}
            stale={stale}
            focusToken={state.globalSearchFocus}
            // The new frame has no tracker bar above Search, so the page's own header carries Back
            // and Forward: before the title, or at its end on a phone. One header, one pair.
            headerStart={<ShellHistoryArrows at="tracker" />}
            headerEnd={<TrackerHeadArrows />}
        />
    );
}

const EMPTY: never[] = [];
