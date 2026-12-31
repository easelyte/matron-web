/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Search in the new look: a full-width field, the kind chips, then
 * the hits in sections (Go to, Chats, Items, Missions, Projects, Memories, Messages), each row a
 * glyph, a title and a meta line with the matched words highlighted, and a "why" tag on a fuzzy
 * hit. Presentational: the mount (SearchMount.tsx) maps the client's state into it and turns a row
 * into the same client call the current Search page makes.
 *
 * Keyboard: Enter in the field opens the number a bare number names (Go to); the arrow keys move
 * between the field and the rows; Escape in the field clears it (the shared search capsule).
 */

import { EmptyState } from "../primitives/EmptyState";
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { isImeComposing } from "../../composer-input";
import { ConversationsIcon, DecisionsIcon, MemoriesIcon, ProjectsIcon } from "../../icons";
import { lookAttribute } from "../../look";
import { TrackerGlyph } from "../../tracker/glyphs";
import type { Conversation, GlobalSearchChat, GlobalSearchResult } from "../../types";
import { SEARCH_PLACEHOLDERS, useFittingPlaceholder } from "../../fitting-placeholder";
import { SearchCapsule } from "../primitives/primitives";
import {
    buildSections,
    queryPattern,
    SEARCH_FILTERS,
    splitMarked,
    splitMatches,
    type GoToState,
    type SearchFilter,
    type SearchRow,
    type SearchRowIcon,
    type SearchTarget,
    type SearchText,
} from "./model";
import "../legacy-palette.pcss";
import "./search.pcss";

/** What the journal has said for the text in the field. */
export type SearchStatus = "loading" | "failed" | "done";

export interface SearchScreenProps {
    query: string;
    onQueryChange: (query: string) => void;
    /** Enter in the field: open what a bare number names. */
    onEnter: () => void;
    onOpen: (target: SearchTarget) => void;
    onRetry?: () => void;
    /** Go to for a query that is a bare number: looking, found, nothing carries it, or failed. */
    number: GoToState | null;
    /** Conversations whose title or latest message holds the query's words. */
    titles: Conversation[];
    coordinatorId?: string | null;
    results: GlobalSearchResult[];
    chats: GlobalSearchChat[];
    status: SearchStatus;
    /**
     * While a new query is searched, `results` and `chats` are the last answer (for earlier text):
     * they stay on screen, dimmed, rather than collapsing on every keystroke.
     */
    stale?: boolean;
    /** Changes whenever the field should take the focus again (⌘K while Search is open). */
    focusToken?: number;
    initialFilter?: SearchFilter;
    /**
     * At the start of the page's own header, before the title: the installed window's Back and
     * Forward wider than a phone, as the Coordinator's header has them (the new frame shows the
     * header at every width).
     */
    headerStart?: React.ReactNode;
    /** At the end of the page's own header on a phone: the installed window's Back and Forward there. */
    headerEnd?: React.ReactNode;
}

const ICONS: Record<SearchRowIcon, React.ReactNode> = {
    chat: <ConversationsIcon />,
    item: <DecisionsIcon />,
    mission: <TrackerGlyph mission="open" />,
    project: <ProjectsIcon />,
    memory: <MemoriesIcon />,
};

/** Text with its matches in <mark>: the journal's `**…**` markers, or the query's words. */
export function Highlighted({ text, pattern }: { text: SearchText; pattern: RegExp | null }): React.ReactElement {
    const parts = "marked" in text ? splitMarked(text.marked) : splitMatches(text.plain, pattern);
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
    onRetry,
    number,
    titles,
    coordinatorId,
    results,
    chats,
    status,
    stale = false,
    focusToken,
    initialFilter = "all",
    headerStart,
    headerEnd,
}: SearchScreenProps): React.ReactElement {
    const [filter, setFilter] = useState<SearchFilter>(initialFilter);
    const inputRef = useRef<HTMLInputElement>(null);
    const chipsRef = useRef<HTMLDivElement>(null);
    // Which edges of the chips row have more beyond them: they fade, so a clipped chip reads as
    // "scrolls" and not as cut off.
    const [fade, setFade] = useState<"none" | "end" | "start" | "both">("none");
    const measureChips = useCallback(() => {
        const row = chipsRef.current;
        if (!row) return;
        const start = Math.abs(row.scrollLeft) > 1;
        const end = Math.abs(row.scrollLeft) + row.clientWidth < row.scrollWidth - 1;
        setFade(start && end ? "both" : start ? "start" : end ? "end" : "none");
    }, []);
    useEffect(() => {
        measureChips();
        const row = chipsRef.current;
        if (!row || typeof ResizeObserver === "undefined") return undefined;
        const observer = new ResizeObserver(measureChips);
        observer.observe(row);
        return () => observer.disconnect();
    }, [measureChips]);
    const placeholder = useFittingPlaceholder(inputRef, SEARCH_PLACEHOLDERS);
    const rootRef = useRef<HTMLDivElement>(null);
    const trimmed = query.trim();

    // On mount, and again whenever ⌘K or ⌘J opens Search while it is already showing.
    useEffect(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
    }, [focusToken]);

    const sections = useMemo(
        () => (trimmed ? buildSections({ filter, number, titles, results, chats, coordinatorId }) : []),
        [trimmed, filter, number, titles, results, chats, coordinatorId],
    );
    // One pattern per query, shared by every row's highlight.
    const pattern = useMemo(() => queryPattern(trimmed), [trimmed]);
    // Go to answers under All only, as its row shows there only.
    const goTo = filter === "all" && trimmed ? number : null;
    const goToNote =
        goTo?.status === "looking"
            ? `Looking up #${goTo.num}…`
            : goTo?.status === "none"
              ? `Nothing is numbered ${goTo.num}.`
              : goTo?.status === "failed"
                ? `Couldn't look up #${goTo.num}. Try again in a moment.`
                : null;
    const loading = status === "loading";
    // "No matches" waits for the number lookup too, and a miss there already says so.
    const nothing =
        status === "done" &&
        trimmed !== "" &&
        sections.length === 0 &&
        goTo?.status !== "looking" &&
        goTo?.status !== "none";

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
                    {headerStart}
                    <h1 className="mn_Search_title">Search</h1>
                    {headerEnd}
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
                            // Go to belongs to All: under another chip Enter leaves the results be.
                            onEnter={filter === "all" ? onEnter : undefined}
                            placeholder={placeholder}
                            label={SEARCH_PLACEHOLDERS[0]}
                            maxLength={256}
                            autoComplete="off"
                        />
                    </div>
                    <div
                        ref={chipsRef}
                        className="mn_Search_chips"
                        role="tablist"
                        aria-label="Show"
                        data-fade={fade}
                        onScroll={measureChips}
                    >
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

                <div
                    className={`mn_Search_results${loading && stale ? " mn_Search_results_stale" : ""}`}
                    aria-busy={trimmed !== "" && loading}
                >
                    {!trimmed ? (
                        <EmptyState icon="search">Search everything</EmptyState>
                    ) : (
                        <>
                            {goToNote ? (
                                <section className="mn_Search_section" aria-label="Go to" data-section="goto">
                                    <h2 className="mn_Search_sectionTitle">Go to</h2>
                                    <p className="mn_Search_gotoNote" role="status">
                                        {goToNote}
                                    </p>
                                </section>
                            ) : null}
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
                                            <ResultRow key={row.key} row={row} pattern={pattern} onOpen={onOpen} />
                                        ))}
                                    </ul>
                                </section>
                            ))}
                            {status === "failed" ? (
                                <p className="mn_Search_notice" role="status">
                                    Search is unavailable right now.
                                    {onRetry && (
                                        <>
                                            {" "}
                                            <button
                                                type="button"
                                                className="mj_TrackerTextButton"
                                                onClick={() => {
                                                    inputRef.current?.focus();
                                                    onRetry();
                                                }}
                                            >
                                                Retry
                                            </button>
                                        </>
                                    )}
                                </p>
                            ) : loading && sections.length === 0 ? (
                                <p className="mn_Search_status" role="status">
                                    Searching…
                                </p>
                            ) : nothing ? (
                                <EmptyState icon="search">No matches</EmptyState>
                            ) : null}
                        </>
                    )}
                </div>
            </div>
        </div>
    );
}

/** One hit. Memoised: typing re-renders the page, and an unchanged row need not redraw. */
const ResultRow = memo(function ResultRow({
    row,
    pattern,
    onOpen,
}: {
    row: SearchRow;
    pattern: RegExp | null;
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
                        <Highlighted text={row.title} pattern={pattern} />
                    </span>
                    {row.meta ? (
                        <span className="mn_Search_meta">
                            <Highlighted text={row.meta} pattern={pattern} />
                        </span>
                    ) : null}
                </span>
                {row.why ? <span className="mn_Search_why">{row.why}</span> : <span aria-hidden="true" />}
            </button>
        </li>
    );
});
