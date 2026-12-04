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

import React, { useCallback, useEffect, useMemo } from "react";

import type { MatronJournalClient } from "../../client";
import { canOpen, parseTrackerNumber, useNumberLookup } from "../../goto-number";
import { GLOBAL_SEARCH_DEBOUNCE_MS, goToNumber, matchingConversations } from "../../tracker/SearchPage";
import type { ClientState } from "../../types";
import type { SearchTarget } from "./model";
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
    const titles = useMemo(() => matchingConversations(conversations, trimmed), [conversations, trimmed]);

    const num = parseTrackerNumber(trimmed);
    const lookup = useNumberLookup(client, num);
    const number = useMemo(
        () => (num !== null && lookup?.status === "found" && canOpen(lookup.hit) ? { hit: lookup.hit, num } : null),
        [num, lookup],
    );

    // Results belong to the query that produced them: a stale set never shows under new text.
    const search = state.globalSearch?.query === trimmed ? state.globalSearch : undefined;
    const status: SearchStatus = search?.failed ? "failed" : !search || search.loading ? "loading" : "done";

    const onQueryChange = useCallback((next: string) => client.setGlobalSearchQuery(next), [client]);
    const onEnter = useCallback(() => void goToNumber(client, query), [client, query]);
    const onOpen = useCallback((target: SearchTarget) => openSearchTarget(client, target), [client]);

    return (
        <SearchScreen
            query={query}
            onQueryChange={onQueryChange}
            onEnter={onEnter}
            onOpen={onOpen}
            number={number}
            titles={titles}
            results={search?.results ?? EMPTY}
            chats={search?.chats ?? EMPTY}
            status={status}
            focusToken={state.globalSearchFocus}
        />
    );
}

const EMPTY: never[] = [];
