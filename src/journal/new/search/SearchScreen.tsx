/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Search in the new look (design screen S8, element C9): a full-width field, the kind chips, then
 * the hits in sections (Go to, Chats, Items, Missions, Projects, Memories, Messages), each row a
 * glyph, a title and a meta line with the matched words highlighted, and a "why" tag on a fuzzy
 * hit. Presentational: the mount (SearchMount.tsx) maps the client's state into it and turns a row
 * into the same client call the current Search page makes.
 *
 * Keyboard: Enter in the field opens the number a bare number names (Go to); the arrow keys move
 * between the field and the rows; Escape in the field clears it (the shared search capsule).
 */

import React, { useEffect, useMemo, useRef, useState } from "react";

import { isImeComposing } from "../../composer-input";
import { ConversationsIcon, DecisionsIcon, MemoriesIcon, ProjectsIcon } from "../../icons";
import { lookAttribute } from "../../look";
import { TrackerGlyph } from "../../tracker/glyphs";
import type { Conversation, GlobalSearchChat, GlobalSearchResult, NumberLookup } from "../../types";
import { SearchCapsule } from "../primitives/primitives";
import {
    buildSections,
    SEARCH_FILTERS,
    splitMatches,
    type SearchFilter,
    type SearchRow,
    type SearchRowIcon,
    type SearchTarget,
    type SearchText,
} from "./model";
import "./search.pcss";

/** What the journal has said for the text in the field. */
export type SearchStatus = "loading" | "failed" | "done";

export interface SearchScreenProps {
    query: string;
    onQueryChange: (query: string) => void;
    /** Enter in the field: open what a bare number names. */
    onEnter: () => void;
    onOpen: (target: SearchTarget) => void;
    /** The exact match for a bare number, once the journal has named it. */
    number: { hit: NumberLookup; num: number } | null;
    /** Conversations whose title or latest message holds the query's words. */
    titles: Conversation[];
    results: GlobalSearchResult[];
    chats: GlobalSearchChat[];
    status: SearchStatus;
    /** Changes whenever the field should take the focus again (⌘K while Search is open). */
    focusToken?: number;
    initialFilter?: SearchFilter;
}

const ICONS: Record<SearchRowIcon, React.ReactNode> = {
    chat: <ConversationsIcon />,
    item: <DecisionsIcon />,
    mission: <TrackerGlyph mission="open" />,
    project: <ProjectsIcon />,
    memory: <MemoriesIcon />,
};

/** Text with its matches in <mark>: the journal's `**…**` markers, or the query's words. */
export function Highlighted({ text, query }: { text: SearchText; query: string }): React.ReactElement {
    const parts = "marked" in text ? text.marked.split("**") : splitMatches(text.plain, query);
    return (
        <>
            {parts.map((part, index) =>
                index % 2 === 1 ? (
                    <mark key={index} className="mn_Search_mark">
                        {part}
                    </mark>
                ) : (
                    <React.Fragment key={index}>{part}</React.Fragment>
                ),
            )}
        </>
    );
}

/** Moves the focus between the field and the rows with the arrow keys. */
function moveFocus(root: HTMLElement, from: Element | null, step: 1 | -1): boolean {
    const stops = [
        root.querySelector<HTMLElement>(".mn_Search_input"),
        ...root.querySelectorAll<HTMLElement>(".mn_Search_row"),
    ].filter((el): el is HTMLElement => el !== null);
    const at = stops.findIndex((el) => el === from);
    if (at < 0) return false;
    const next = stops[at + step];
    if (!next) return false;
    next.focus();
    return true;
}

export function SearchScreen({
    query,
    onQueryChange,
    onEnter,
    onOpen,
    number,
    titles,
    results,
    chats,
    status,
    focusToken,
    initialFilter = "all",
}: SearchScreenProps): React.ReactElement {
    const [filter, setFilter] = useState<SearchFilter>(initialFilter);
    const inputRef = useRef<HTMLInputElement>(null);
    const rootRef = useRef<HTMLDivElement>(null);
    const trimmed = query.trim();

    // On mount, and again whenever ⌘K or ⌘J opens Search while it is already showing.
    useEffect(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
    }, [focusToken]);

    const sections = useMemo(
        () => (trimmed ? buildSections({ filter, number, titles, results, chats }) : []),
        [trimmed, filter, number, titles, results, chats],
    );
    const nothing = status === "done" && trimmed !== "" && sections.length === 0;

    return (
        <div
            {...lookAttribute("new")}
            ref={rootRef}
            className="mn_SearchHost"
            onKeyDown={(event) => {
                if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
                if (isImeComposing(event)) return;
                if (moveFocus(event.currentTarget, document.activeElement, event.key === "ArrowDown" ? 1 : -1))
                    event.preventDefault();
            }}
        >
            <div className="mn_Search">
                <header className="mn_Search_header">
                    <h1 className="mn_Search_title">Search</h1>
                </header>
                <div className="mn_Search_top">
                    <div className="mn_Search_field" role="search">
                        <SearchCapsule
                            inputRef={inputRef}
                            id="global-search-input"
                            testId="global-search"
                            className="mn_Search_input"
                            value={query}
                            onChange={onQueryChange}
                            onEnter={onEnter}
                            placeholder="Search conversations, items, missions, memories…"
                            label="Search everything"
                            maxLength={256}
                        />
                    </div>
                    <div className="mn_Search_chips" role="tablist" aria-label="Show">
                        {SEARCH_FILTERS.map(({ key, label }) => (
                            <button
                                key={key}
                                type="button"
                                role="tab"
                                aria-selected={filter === key}
                                data-filter={key}
                                className={`mn_Search_chip${filter === key ? " mn_Search_chip_on" : ""}`}
                                onClick={() => setFilter(key)}
                            >
                                {label}
                            </button>
                        ))}
                    </div>
                </div>

                <div className="mn_Search_results">
                    {!trimmed ? (
                        <div className="mn_Search_empty">
                            <p className="mn_Search_emptyTitle">Search everything</p>
                            <p className="mn_Search_emptyHint">
                                Conversations, items, missions, projects, memories and messages. Type a number to go
                                straight to it.
                            </p>
                        </div>
                    ) : (
                        <>
                            {sections.map((section) => (
                                <section
                                    key={section.key}
                                    className="mn_Search_section"
                                    aria-label={section.title}
                                    data-section={section.key}
                                >
                                    <h2 className="mn_Search_sectionTitle">{section.title}</h2>
                                    <ul className="mn_Search_list" role="list">
                                        {section.rows.map((row) => (
                                            <ResultRow key={row.key} row={row} query={trimmed} onOpen={onOpen} />
                                        ))}
                                    </ul>
                                </section>
                            ))}
                            {status === "failed" ? (
                                <p className="mn_Search_notice" role="status">
                                    Search is unavailable right now.
                                </p>
                            ) : status === "loading" ? (
                                <p className="mn_Search_status" role="status">
                                    Searching…
                                </p>
                            ) : nothing ? (
                                <div className="mn_Search_empty">
                                    <p className="mn_Search_emptyTitle">No matches</p>
                                    <p className="mn_Search_emptyHint">Nothing for “{trimmed}”.</p>
                                </div>
                            ) : null}
                        </>
                    )}
                </div>
            </div>
        </div>
    );
}

function ResultRow({
    row,
    query,
    onOpen,
}: {
    row: SearchRow;
    query: string;
    onOpen: (target: SearchTarget) => void;
}): React.ReactElement {
    return (
        <li role="listitem">
            <button type="button" className="mn_Search_row" data-row={row.key} onClick={() => onOpen(row.target)}>
                <span className="mn_Search_glyph" aria-hidden="true">
                    {ICONS[row.icon]}
                </span>
                <span className="mn_Search_text">
                    <span className="mn_Search_rowTitle">
                        <Highlighted text={row.title} query={query} />
                    </span>
                    {row.meta ? (
                        <span className="mn_Search_meta">
                            <Highlighted text={row.meta} query={query} />
                        </span>
                    ) : null}
                </span>
                {row.why ? <span className="mn_Search_why">{row.why}</span> : <span aria-hidden="true" />}
            </button>
        </li>
    );
}
