/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The Docs page: every document the reader can open in one list, beside the open one on a wide
 * window. The header, search, tabs, New and rows are the Chats list's own, so the two pages read
 * as one; only the row's second line is laid out here.
 */

import React, { useLayoutEffect, useRef, useState } from "react";

import "../../chats/chat-list.pcss";
import { SearchField } from "../../../search-field";
import { ListTabs, NewChatLabel } from "../../chats/ListTabs";
import { ListSplitDivider, useListSplit } from "../../shell/ListSplit";
import { ShellHistoryArrows } from "../../shell/HistoryArrows";
import { SHELL_STACKED_MAX } from "../../shell/shell-layout";
import { dayLabel } from "../../../sidebar-groups";
import type { DocsRow, DocsTab } from "./model";
import { PlaceIcon } from "./PlaceIcon";
import { RowMenu, type OpenMenu, useRowPress } from "./RowMenu";
import { DocsTable } from "./DocsTable";
import "./docs-page.pcss";

const LIST_DEFAULT = 435;
const LIST_MIN = 280;
const LIST_MAX = 640;

const EMPTY: Record<DocsTab, string> = {
    all: "No documents yet",
    "with-you": "Nobody has shared a document with you yet",
    "by-you": "You haven't shared a document yet",
};

export function DocsScreen({
    rows,
    status,
    notice,
    sharing,
    selected,
    onOpen,
    onNew,
    document,
    now,
    onDelete,
    deleted = 0,
    onDeleted,
    trash,
}: {
    onDeleted?: () => void;
    /** The page of the documents that can still be brought back, in the whole page's place. */
    trash?: (stacked: boolean) => React.ReactNode;
    now: number;
    /** Asks before deleting a document of the reader's own. */
    onDelete?: (row: DocsRow) => void;
    /** How many documents can still be brought back. */
    deleted?: number;
    rows: ReadonlyArray<DocsRow>;
    /** Said in the list's place while there is nothing to list. */
    status?: { text: string; retry?: () => void };
    notice?: { text: string; retry?: () => void };
    /** Documents can be shared here. Without it there is one list and no tabs. */
    sharing: boolean;
    selected?: string;
    onOpen: (row: DocsRow) => void;
    /** Starts a document; none where the person can't write here. */
    onNew?: () => void;
    /** The open document: in the pane on a wide window, over the whole screen where it is stacked. */
    document?: (stacked: boolean) => React.ReactNode;
}): React.ReactElement {
    const host = useRef<HTMLDivElement>(null);
    const split = useListSplit(host, "matron-list-width.docs", LIST_DEFAULT, LIST_MIN, LIST_MAX);
    // Unknown until measured, so an address with a document in it opens that once, in its place.
    const [stacked, setStacked] = useState<boolean>();
    const [filter, setTab] = useState<DocsTab>("all");
    // Without the tabs there is no way out of a filter.
    const tab = sharing ? filter : "all";
    const [query, setQuery] = useState("");
    useLayoutEffect(() => {
        const shell = host.current?.closest<HTMLElement>('[data-shell="new"]') ?? host.current;
        if (!shell) return;
        const measure = (): void => setStacked(shell.clientWidth > 0 && shell.clientWidth <= SHELL_STACKED_MAX);
        measure();
        const observer = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : undefined;
        observer?.observe(shell);
        return () => observer?.disconnect();
    }, []);

    // With the keyboard, opening a row goes on to the document, and closing that goes back to the row.
    const detail = useRef<HTMLElement>(null);
    const opener = useRef<string | undefined>(undefined);
    const reading = document !== undefined;
    const away = reading || !!trash;
    const open = (row: DocsRow, keys: boolean): void => {
        onOpen(row);
        if (!keys || stacked !== false) return;
        opener.current = row.key;
        detail.current?.focus({ preventScroll: true });
    };
    useLayoutEffect(() => {
        const from = opener.current;
        // The table made room for the document only now.
        if (reading && from) detail.current?.focus({ preventScroll: true });
        if (away) return;
        const { activeElement } = window.document;
        if (from && (activeElement === window.document.body || detail.current?.contains(activeElement)))
            [...host.current!.querySelectorAll<HTMLElement>("[data-opens]")]
                .find(({ dataset }) => dataset.opens === from)
                ?.focus();
        opener.current = undefined;
    }, [reading, away]);

    const [menu, setMenu] = useState<OpenMenu>();
    const press = useRowPress(setMenu);
    // Nothing open on a wide window: the list has the whole page, as a table.
    const table = stacked === false && (!reading || !!trash);
    const count = (of: DocsTab): number | null => (status ? null : rows.filter((row) => row.tab === of).length || null);
    const wanted = query.trim().toLowerCase();
    const shown = rows.filter((row) => (tab === "all" || row.tab === tab) && row.find.includes(wanted));
    const days: { label: string; rows: DocsRow[] }[] = [];
    for (const row of shown) {
        const label = dayLabel(row.updatedAt, now);
        if (days.at(-1)?.label === label) days.at(-1)!.rows.push(row);
        else days.push({ label, rows: [row] });
    }
    return (
        <div
            ref={host}
            className="mn_DocsPage"
            data-look="new"
            data-stacked={stacked || undefined}
            data-table={table || undefined}
            style={{ "--mn-docs-list-width": `${split.width}px` } as React.CSSProperties}
        >
            {trash && stacked !== undefined ? (
                trash(stacked)
            ) : (
                <section className="mn_DocsList" aria-label="Docs">
                    <header className="mj_ConversationListHeader">
                        <h1 className="mj_ConversationListTitle">Docs</h1>
                        <div className="mj_ConversationListHeaderActions">
                            <ShellHistoryArrows at="tracker" />
                            {onNew && (
                                <button
                                    type="button"
                                    className="mj_IconButton mj_HeaderNavButton mj_IconButton_badged mn_ChatList_new"
                                    aria-label="New document"
                                    title="New document"
                                    onClick={onNew}
                                >
                                    <NewChatLabel />
                                </button>
                            )}
                        </div>
                    </header>
                    <div className="mj_ConversationSearch" role="search">
                        <SearchField
                            id="docs-search-input"
                            className="mj_SearchField_subtle mj_ConversationSearch_field"
                            value={query}
                            onChange={setQuery}
                            placeholder="Search docs"
                            label="Search docs"
                            maxLength={256}
                        />
                    </div>
                    {sharing && (
                        <ListTabs
                            label="Filter docs"
                            selected={tab}
                            onSelect={setTab}
                            tabs={[
                                { id: "all", label: "All", count: null },
                                { id: "with-you", label: "Shared with you", count: count("with-you") },
                                { id: "by-you", label: "Shared by you", count: count("by-you") },
                            ]}
                        />
                    )}
                    <div className="mj_ConversationList">
                        {notice && (
                            <p className="mj_ConversationListEmpty" role="status">
                                {notice.text}{" "}
                                {notice.retry && (
                                    <button type="button" className="mj_RetryButton" onClick={notice.retry}>
                                        Retry
                                    </button>
                                )}
                            </p>
                        )}
                        {status ? (
                            <p className="mj_ConversationListEmpty" role="status">
                                {status.text}{" "}
                                {status.retry && (
                                    <button type="button" className="mj_RetryButton" onClick={status.retry}>
                                        Retry
                                    </button>
                                )}
                            </p>
                        ) : shown.length === 0 ? (
                            <p className="mj_ConversationListEmpty" role="status">
                                {wanted ? "No documents match" : EMPTY[tab]}
                            </p>
                        ) : table ? (
                            <DocsTable rows={shown} press={press} onOpen={open} />
                        ) : (
                            days.map(({ label, rows }) => (
                                <section key={label} className="mj_ConversationListGroup" aria-label={label}>
                                    <div className="mj_ConversationListGroup_label" aria-hidden="true">
                                        {label}
                                    </div>
                                    {rows.map((row) => (
                                        <div key={row.key} className="mj_ConversationListItem_wrapper">
                                            <button
                                                type="button"
                                                className={`mj_ConversationListItem mn_ChatRow${
                                                    row.key === selected ? " mj_ConversationListItem_selected" : ""
                                                }`}
                                                aria-current={row.key === selected ? "true" : undefined}
                                                {...press(row)}
                                                data-opens={row.key}
                                                onClick={(event) => open(row, event.detail === 0)}
                                            >
                                                <span className="mn_ChatRow_text">
                                                    <span className="mn_ChatRow_title mn_DocRow_line">
                                                        <span className="mn_ChatRow_titleLabel">{row.title}</span>
                                                    </span>
                                                    <span className="mn_ChatRow_meta mn_DocRow_line">
                                                        <span className="mn_ChatRow_box">{row.changed}</span>
                                                        {row.partOf && (
                                                            <>
                                                                <span className="mn_DocRow_dot" aria-hidden="true">
                                                                    {" · "}
                                                                </span>
                                                                <PlaceIcon kind={row.partOf.kind} />
                                                                <span
                                                                    className="mn_ChatRow_mission"
                                                                    title={row.partOf.name}
                                                                >
                                                                    {row.partOf.name}
                                                                </span>
                                                            </>
                                                        )}
                                                        {row.share && (
                                                            <span className="mn_DocRow_share">{row.share}</span>
                                                        )}
                                                    </span>
                                                </span>
                                            </button>
                                        </div>
                                    ))}
                                </section>
                            ))
                        )}
                        {!status && !wanted && deleted > 0 && (
                            <button
                                type="button"
                                className="mn_ChatList_morePins mn_DocsDeleted"
                                data-opens="deleted"
                                onClick={() => {
                                    opener.current = "deleted";
                                    onDeleted?.();
                                }}
                            >
                                Recently deleted ({deleted})
                            </button>
                        )}
                    </div>
                </section>
            )}
            <ListSplitDivider split={split} label="Resize the list" />
            <section ref={detail} className="mn_DocsDetail" aria-label="Document" tabIndex={-1}>
                {stacked === false && document?.(false)}
            </section>
            {stacked && document?.(true)}
            {menu && <RowMenu {...menu} onDelete={onDelete} close={() => setMenu(undefined)} />}
        </div>
    );
}
