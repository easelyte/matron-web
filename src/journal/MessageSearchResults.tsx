/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useContext } from "react";

import { ChatsLookContext } from "./chats-look";
import { formatRelativeDay } from "./components";
import { renderSnippet } from "./snippet";
import type { ClientState, MessageSearchState, SearchHit } from "./types";

export function MessageSearchResults({
    query,
    search,
    now,
    names,
    onSelect,
}: {
    query: string;
    search: MessageSearchState | undefined;
    now: number;
    names?: ClientState["chatLabels"];
    onSelect: (hit: SearchHit) => void;
}): React.ReactElement | null {
    // Only surface the section for a live query. `search` can lag the box by a debounce interval
    // or a stale query, so gate on the current box being non-empty AND the results being for it.
    const chatsSkin = useContext(ChatsLookContext);
    const trimmed = query.trim();
    if (!trimmed || !search || search.query !== trimmed) return null;
    const { hits, loading, failed } = search;
    return (
        <div className="mj_SearchResults" data-testid="message-search-results">
            <div className="mj_SearchResults_heading" role="presentation">
                Messages
            </div>
            {failed ? (
                <p className="mj_ConversationListEmpty" role="status">
                    Search is unavailable right now.
                </p>
            ) : hits.length === 0 ? (
                // Hits are bound to their query, so an empty set while loading means the current
                // query has no results yet — show a searching state, never a prior query's rows.
                loading ? (
                    <p className="mj_ConversationListEmpty" role="status">
                        Searching…
                    </p>
                ) : (
                    <p className="mj_ConversationListEmpty" role="status">
                        No messages match your search.
                    </p>
                )
            ) : (
                <ul className="mj_SearchHitList" role="list" aria-label="Message search results">
                    {hits.map((hit) => {
                        const title =
                            names?.get(hit.convo_id)?.label ||
                            (chatsSkin ? chatsSkin.newRawChatTitle(hit.title ?? "") : hit.title) ||
                            "Untitled";
                        return (
                            <li key={`${hit.convo_id}:${hit.seq}`} role="listitem">
                                <button
                                    type="button"
                                    className="mj_SearchHit"
                                    onClick={() => onSelect(hit)}
                                    aria-label={`Open conversation ${title}`}
                                >
                                    <span className="mj_SearchHit_top">
                                        <span className="mj_SearchHit_title">{title}</span>
                                        <span className="mj_SearchHit_time">{formatRelativeDay(hit.ts, now)}</span>
                                    </span>
                                    <span className="mj_SearchHit_snippet">{renderSnippet(hit.snippet)}</span>
                                </button>
                            </li>
                        );
                    })}
                </ul>
            )}
        </div>
    );
}
