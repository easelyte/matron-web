/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * For you in the new look (screens/for-you/spec.md in the design repository). Presentational: it
 * takes items already shaped by model.ts and reports taps; ForYouMount wires it to the client.
 *
 * Wide (Mac and web): a list column, its divider draggable, and the selected item's detail beside
 * it. Narrow: the list alone, and the detail in its place once a row is opened. Both come from a
 * container query on the screen, so nothing here measures the window. Side by side, the list
 * gives way down to 280 before the item goes under 416 (SH-10, ../shell/split.ts), measured from
 * the screen's own width.
 *
 * Row ages are computed when the screen renders; nothing ticks them on a timer.
 */

import { snippetText } from "../../plain-text";
import React, { useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { ChevronRightIcon, CheckIcon, ClipboardIcon, CloseIcon, ProjectsIcon, SearchIcon } from "../../icons";
import { lookAttribute } from "../../look";
import { DetailVariantContext } from "../../tracker/detail-variant";
import { ShellHistoryArrows, TrackerHeadStacked } from "../shell/HistoryArrows";
import { usePersistedSplit } from "../../use-persisted-split";
import { SPLIT_LIST_MIN, splitListWidth } from "../shell/split";
import { SHELL_STACKED_MAX } from "../shell/shell-layout";
import { ChatBubbleIcon } from "../shell/rail-icons";
import { createLongPressController, type LongPressController } from "../../longPress";
import { CountBadge, KindGlyph, PillButton, PopoverMenu, SearchCapsule, type MenuItem } from "../primitives/primitives";
import {
    consentChoices,
    inTab,
    inTabOrder,
    matchesQuery,
    TABS,
    tabCounts,
    toRow,
    type ForYouItem,
    type ForYouRow,
    type ForYouTab,
} from "./model";
import { RichTextContext } from "../../markdown";
import "../legacy-palette.pcss";
import "../rich-text.pcss";
import "../composer-drop.pcss";
import "../composer.pcss";
import "./for-you.pcss";
import "./item-detail.pcss";

export type RowMenuAction = "secondary" | "mark-done" | "open" | "go-to-chat" | "copy-link" | "dismiss";

export interface ForYouScreenProps {
    items: ForYouItem[];
    /** The Done tab's rows when they come from their own list (live); else Done is derived from `items`. */
    doneItems?: ForYouItem[];
    /** Overrides for tab counts the screen cannot derive (the Done list is paged). */
    counts?: Partial<Record<ForYouTab, number | null>>;
    now: number;
    selectedNum?: number | null;
    initialTab?: ForYouTab;
    initialQuery?: string;
    /** The selected item's detail, shown beside the list (wide) or instead of it (narrow). */
    detail?: React.ReactNode;
    needsYouBanner?: React.ReactNode;
    onOpen: (num: number) => void;
    onAnswer: (num: number, label: string) => void;
    onMenu: (num: number, action: RowMenuAction, label?: string) => void;
    onTabChange?: (tab: ForYouTab) => void;
    /** Rows whose answer is being sent: their button is disabled. */
    busy?: ReadonlySet<number>;
    /** The list has not loaded: shown in place of the rows (loading, or a failed load with a retry). */
    listStatus?: { title: string; retry?: () => void };
    /** Notices above the rows (a failed refresh, a partial list), each with an optional retry. */
    notices?: Array<{ text: string; retry?: () => void }>;
}

// SH-10: a list stops at 280, and gives way to that before the detail goes under 416 (split.ts).
const LIST_MIN = SPLIT_LIST_MIN;
const LIST_MAX = 640;
const LIST_DEFAULT = 435;
/** The current frame stacks by the width of the For you pane, not the whole shell. */
const STACKED_MAX = 700;

/** The row menu's items (FY-15): the secondary option, Mark done, Open in detail, Go to chat (when the
 *  item's owner chat can be opened), Copy link, Dismiss. */
export function rowMenuItems(
    item: ForYouItem,
    row: ForYouRow,
    run: (action: RowMenuAction, label?: string) => void,
): MenuItem[] {
    const items: MenuItem[] = [];
    const consent = consentChoices(item);
    // An answer that must be signed on a device (step-up, multi-select) is given in the detail only.
    const secondary = item.needsDetail
        ? undefined
        : consent
          ? consent.no
          : (item.options ?? []).find((option) => option !== row.button?.label);
    if (secondary && item.open && !item.spare) {
        items.push({ label: secondary, icon: <CloseIcon />, onSelect: () => run("secondary", secondary) });
    }
    // An open approval is never closed from here: closing it would hide an ask that stays open on
    // the journal, and the journal closes it itself once the ask is decided (as in the item detail).
    const closable = item.open && item.kind !== "approval";
    if (closable) items.push({ label: "Mark done", icon: <CheckIcon />, onSelect: () => run("mark-done") });
    items.push({ label: "Open in detail", icon: <ChevronRightIcon />, onSelect: () => run("open") });
    if (item.ownerChat)
        items.push({ label: "Go to chat", icon: <ChatBubbleIcon />, onSelect: () => run("go-to-chat") });
    items.push({ label: "Copy link", icon: <ClipboardIcon />, onSelect: () => run("copy-link") });
    if (closable) {
        items.push({
            label: "Dismiss",
            icon: <CloseIcon />,
            destructive: true,
            separated: true,
            onSelect: () => run("dismiss"),
        });
    }
    return items;
}

/** A row's touch handlers: a long-press opens the row menu (the phone's right-click). */
interface RowPress {
    onPointerDown: (num: number, event: React.PointerEvent<HTMLElement>) => void;
    onPointerMove: (event: React.PointerEvent<HTMLElement>) => void;
    onPointerUp: (event: React.PointerEvent<HTMLElement>) => void;
    onPointerCancel: (event: React.PointerEvent<HTMLElement>) => void;
    onClickCapture: (event: React.MouseEvent<HTMLElement>) => void;
    /** A touch is held on a row: its long-press opens the menu, not the browser's own contextmenu. */
    pressing: () => boolean;
}

/**
 * Long-press on a row (touch only): held 500 ms without moving, it opens the row menu under the
 * row, and the tap that ends the press is swallowed so it does not open the item as well.
 */
function useRowLongPress(open: (num: number, row: HTMLElement) => void): RowPress {
    const openRef = useRef(open);
    openRef.current = open;
    const target = useRef<{ num: number; row: HTMLElement; pointerId: number } | null>(null);
    const fired = useRef(false);
    const controller = useRef<LongPressController | null>(null);
    if (!controller.current) {
        controller.current = createLongPressController({
            delayMs: 500,
            onFire: () => {
                const press = target.current;
                if (!press?.row.isConnected) return;
                fired.current = true;
                openRef.current(press.num, press.row);
            },
        });
    }
    useEffect(() => () => controller.current?.onPointerCancel(), []);
    return useMemo(
        (): RowPress => ({
            onPointerDown(num, event) {
                if (event.pointerType !== "touch") return;
                fired.current = false;
                target.current = { num, row: event.currentTarget, pointerId: event.pointerId };
                controller.current!.onPointerDown(event.clientX, event.clientY);
            },
            onPointerMove(event) {
                if (target.current?.pointerId !== event.pointerId) return;
                controller.current!.onPointerMove(event.clientX, event.clientY);
            },
            onPointerUp(event) {
                if (target.current?.pointerId !== event.pointerId) return;
                controller.current!.onPointerUp();
                if (!fired.current) target.current = null;
            },
            onPointerCancel(event) {
                if (target.current?.pointerId !== event.pointerId) return;
                controller.current!.onPointerCancel();
                fired.current = false;
                target.current = null;
            },
            onClickCapture(event) {
                if (!fired.current) return;
                event.preventDefault();
                event.stopPropagation();
                fired.current = false;
                target.current = null;
            },
            pressing: () => target.current !== null,
        }),
        [],
    );
}

const Row = React.memo(function Row({
    item,
    row,
    selected,
    busy,
    onOpen,
    onAnswer,
    onContextMenu,
    press,
}: {
    item: ForYouItem;
    row: ForYouRow;
    selected: boolean;
    busy: boolean;
    onOpen: (num: number) => void;
    onAnswer: (num: number, label: string) => void;
    onContextMenu: (num: number, at: { x: number; y: number }) => void;
    press: RowPress;
}): React.ReactElement {
    return (
        <li
            className={`mn_FyRow${selected ? " mn_FyRow_selected" : ""}${row.muted ? " mn_FyRow_muted" : ""}`}
            data-num={row.num}
            onContextMenu={(event) => {
                event.preventDefault();
                // A touch browser's own long-press contextmenu: the row's long-press opens the menu.
                if (press.pressing()) return;
                onContextMenu(row.num, { x: event.clientX, y: event.clientY });
            }}
            onPointerDown={(event) => press.onPointerDown(row.num, event)}
            onPointerMove={press.onPointerMove}
            onPointerUp={press.onPointerUp}
            onPointerCancel={press.onPointerCancel}
            onClickCapture={press.onClickCapture}
        >
            <button
                type="button"
                className="mn_FyRow_open"
                aria-current={selected ? "true" : undefined}
                onClick={() => onOpen(row.num)}
            >
                <KindGlyph kind={row.kind} />
                <span className="mn_FyRow_head">
                    <span className="mn_FyRow_title">{row.title}</span>
                    <span className="mn_FyRow_time">{row.time}</span>
                </span>
                <span className="mn_FyRow_summary">{snippetText(row.latestMessage)}</span>
                <span className="mn_FyRow_meta">
                    <span className="mn_FyRow_num">#{row.num}</span>
                    {row.status && <span className="mn_FyRow_status">{row.status}</span>}
                    {row.box && (
                        <span className="mn_FyRow_box">
                            <span className="mn_FyRow_dot" aria-hidden="true" />
                            {row.box}
                        </span>
                    )}
                    {row.comments !== undefined && (
                        <span className="mn_FyRow_comments" aria-label={`${row.comments} comments`}>
                            <svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden="true" fill="none">
                                <path
                                    d="M5 5h14v10H10l-4 4v-4H5z"
                                    stroke="currentColor"
                                    strokeWidth="2"
                                    strokeLinejoin="round"
                                />
                            </svg>
                            {row.comments}
                        </span>
                    )}
                    {row.mission && (
                        <span className="mn_FyRow_mission">
                            <ProjectsIcon aria-hidden="true" />
                            <span className="mn_FyRow_missionName">{row.mission}</span>
                        </span>
                    )}
                </span>
            </button>
            {row.button && (
                <PillButton
                    className="mn_FyRow_button"
                    variant={row.button.filled ? "filled" : "outline"}
                    disabled={busy}
                    title={row.button.label}
                    aria-label={row.button.label}
                    onClick={() => (item.needsDetail ? onOpen(row.num) : onAnswer(row.num, row.button!.label))}
                >
                    <span>{row.button.label}</span>
                </PillButton>
            )}
        </li>
    );
});

function Empty({ tab, searching }: { tab: ForYouTab; searching: boolean }): React.ReactElement {
    const [title, body] = searching
        ? ["No matches", "Nothing in this list matches your search."]
        : tab === "needs-you"
          ? ["Nothing needs you", "You are caught up."]
          : tab === "done"
            ? ["Nothing done yet", "Questions and decisions move here once they are closed."]
            : tab === "spare"
              ? ["The backlog is empty", "Spare allowance tasks queue here."]
              : ["No open items", ""];
    return (
        <div className="mn_FyEmpty" role="status">
            <p className="mn_FyEmpty_title">{title}</p>
            {body && <p className="mn_FyEmpty_body">{body}</p>}
        </div>
    );
}

export function ForYouScreen({
    items,
    doneItems,
    counts: countOverrides,
    now,
    selectedNum = null,
    initialTab = "needs-you",
    initialQuery = "",
    detail,
    needsYouBanner,
    onOpen,
    onAnswer,
    onMenu,
    onTabChange,
    busy,
    listStatus,
    notices,
}: ForYouScreenProps): React.ReactElement {
    const [tab, setTab] = useState<ForYouTab>(initialTab);
    const [query, setQuery] = useState(initialQuery);
    // Narrow layout: the field opens from the header's search button and closes with Cancel. On a
    // wide layout the field is always shown and this is ignored (see for-you.pcss).
    const [searchOpen, setSearchOpen] = useState(initialQuery !== "");
    // FY-3: the field opened from the phone's search button reads "Search"; the always-shown wide
    // field reads "Search For you". Only the phone layout shows the button, so its tap says which.
    const [openedFromButton, setOpenedFromButton] = useState(false);
    const deferredQuery = useDeferredValue(query);
    // The row menu: at the pointer (right-click), or under the row's end (long-press, `touch`).
    const [menu, setMenu] = useState<{ num: number; at: { x: number; y: number }; touch?: boolean } | null>(null);
    // The split's room (the screen less the divider), measured as it resizes; the list shows
    // narrower than chosen where the detail would otherwise go under 416.
    const screenRef = useRef<HTMLDivElement>(null);
    const dividerRef = useRef<HTMLDivElement>(null);
    const [room, setRoom] = useState<number | null>(null);
    // The stacked layout: the item takes the list's place, using the same state as the header.
    const [stacked, setStacked] = useState(false);
    useLayoutEffect(() => {
        const screen = screenRef.current;
        if (!screen) return undefined;
        const measure = (): void => {
            const width = screen.getBoundingClientRect().width;
            const divider = dividerRef.current?.getBoundingClientRect().width ?? 0;
            setRoom(width > 0 ? width - divider : null);
            const shell = screen.closest<HTMLElement>('[data-shell="new"]');
            const shellWidth = shell?.clientWidth ?? 0;
            setStacked(shellWidth > 0 ? shellWidth <= SHELL_STACKED_MAX : width > 0 && width <= STACKED_MAX);
        };
        measure();
        window.addEventListener("resize", measure);
        const observer = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : undefined;
        observer?.observe(screen);
        const shell = screen.closest<HTMLElement>('[data-shell="new"]');
        if (shell) observer?.observe(shell);
        return () => {
            window.removeEventListener("resize", measure);
            observer?.disconnect();
        };
    }, []);
    // Only what is shown is narrowed; the stored choice is never overwritten by the room.
    const split = usePersistedSplit("matron-list-width.for-you", LIST_DEFAULT, (width) =>
        Math.min(LIST_MAX, Math.max(LIST_MIN, width)),
    );
    const shownWidth = room === null ? split.width : splitListWidth(room, split.width);
    const searchBox = useRef<HTMLDivElement>(null);
    // The field is always mounted (CSS hides it on narrow layouts), so autoFocus would never fire on
    // the phone's button: focus it when the button opens it.
    useEffect(() => {
        if (searchOpen && openedFromButton) searchBox.current?.querySelector("input")?.focus();
    }, [searchOpen, openedFromButton]);

    const counts = useMemo((): Record<ForYouTab, number | null> => {
        const derived: Record<ForYouTab, number | null> = tabCounts(items);
        if (doneItems) derived.done = doneItems.length;
        return { ...derived, ...countOverrides };
    }, [items, doneItems, countOverrides]);

    const source = tab === "done" && doneItems ? doneItems : items;
    const shown = useMemo(
        () =>
            inTabOrder(
                source.filter(
                    (item) =>
                        (tab === "done" && doneItems ? true : inTab(item, tab)) && matchesQuery(item, deferredQuery),
                ),
                tab,
            ),
        [source, tab, doneItems, deferredQuery],
    );
    const rows = useMemo(() => shown.map((item) => ({ item, row: toRow(item, now) })), [shown, now]);
    const byNum = useMemo(() => new Map(rows.map((entry) => [entry.item.num, entry])), [rows]);

    const openMenu = useCallback((num: number, at: { x: number; y: number }) => setMenu({ num, at }), []);
    const closeMenu = useCallback(() => setMenu(null), []);
    const press = useRowLongPress((num, element) => {
        const rect = element.getBoundingClientRect();
        setMenu({ num, at: { x: rect.right, y: rect.bottom }, touch: true });
    });
    const menuEntry = menu ? byNum.get(menu.num) : undefined;

    const selectTab = (next: ForYouTab): void => {
        setTab(next);
        onTabChange?.(next);
    };

    return (
        <div {...lookAttribute("new")} className="mn_ForYouHost" data-stacked={stacked ? "true" : undefined}>
            <div
                ref={screenRef}
                className="mn_ForYou"
                data-has-detail={detail ? "true" : undefined}
                style={{ "--mn-fy-list-width": `${shownWidth}px` } as React.CSSProperties}
            >
                <section className="mn_FyList" aria-label="For you">
                    <header className="mn_FyHeader">
                        <h1 className="mn_FyHeader_title">For you</h1>
                        <CountBadge count={counts["needs-you"] ?? 0} label={`${counts["needs-you"] ?? 0} need you`} />
                        <button
                            type="button"
                            className="mn_FySearchToggle mn_Glass mn_Glass_capsule mn_Glass_header"
                            aria-label="Search For you"
                            aria-expanded={searchOpen}
                            onClick={() => {
                                setSearchOpen(true);
                                setOpenedFromButton(true);
                            }}
                        >
                            <SearchIcon />
                        </button>
                        <ShellHistoryArrows at="tracker" />
                    </header>
                    <div
                        ref={searchBox}
                        className="mn_FySearch"
                        role="search"
                        // A query that filters the list keeps the field (and its Cancel) shown, also
                        // after a wide window narrows.
                        data-open={searchOpen || query !== "" ? "true" : undefined}
                    >
                        <SearchCapsule
                            value={query}
                            onChange={setQuery}
                            placeholder={openedFromButton ? "Search" : "Search For you"}
                            onCancel={() => {
                                setQuery("");
                                setSearchOpen(false);
                                setOpenedFromButton(false);
                            }}
                        />
                    </div>
                    <div className="mn_FyTabs" role="tablist" aria-label="For you lists">
                        {TABS.map(({ id, label }) => (
                            <button
                                key={id}
                                type="button"
                                role="tab"
                                aria-selected={tab === id}
                                data-tab={id}
                                className={`mn_FyTab${tab === id ? " mn_FyTab_selected" : ""}`}
                                onClick={() => selectTab(id)}
                            >
                                {label}
                                {counts[id] !== null && <span className="mn_FyTab_count">{counts[id]}</span>}
                            </button>
                        ))}
                    </div>
                    {tab === "needs-you" && !query.trim() && !deferredQuery.trim() && !(stacked && detail)
                        ? needsYouBanner
                        : null}
                    {notices?.map((notice) => (
                        <p key={notice.text} className="mn_FyNotice" role="status">
                            {notice.text}
                            {notice.retry && (
                                <>
                                    {" "}
                                    <button type="button" className="mn_FyNotice_retry" onClick={notice.retry}>
                                        Try again
                                    </button>
                                </>
                            )}
                        </p>
                    ))}
                    {listStatus ? (
                        <div className="mn_FyEmpty" role="status">
                            <p className="mn_FyEmpty_title">{listStatus.title}</p>
                            {listStatus.retry && (
                                <button type="button" className="mn_FyNotice_retry" onClick={listStatus.retry}>
                                    Try again
                                </button>
                            )}
                        </div>
                    ) : rows.length === 0 ? (
                        <Empty tab={tab} searching={deferredQuery.trim() !== ""} />
                    ) : (
                        <ul className="mn_FyRows" role="list">
                            {rows.map(({ item, row }) => (
                                <Row
                                    key={row.num}
                                    item={item}
                                    row={row}
                                    selected={row.num === selectedNum}
                                    busy={busy?.has(row.num) ?? false}
                                    onOpen={onOpen}
                                    onAnswer={onAnswer}
                                    onContextMenu={openMenu}
                                    press={press}
                                />
                            ))}
                        </ul>
                    )}
                </section>
                <div
                    ref={dividerRef}
                    className="mn_FyDivider"
                    role="separator"
                    aria-orientation="vertical"
                    aria-label="Resize the list"
                    aria-valuemin={LIST_MIN}
                    aria-valuemax={LIST_MAX}
                    aria-valuenow={shownWidth}
                    tabIndex={0}
                    onKeyDown={(event) => {
                        const step = event.key === "ArrowLeft" ? -16 : event.key === "ArrowRight" ? 16 : 0;
                        if (!step) return;
                        event.preventDefault();
                        // From the stored choice: only the shown width is narrowed by the room.
                        split.resize(split.width + step);
                    }}
                    {...split.handle}
                />
                <section className="mn_FyDetail" aria-label="Item">
                    {detail ? (
                        <DetailVariantContext.Provider value="new">
                            <RichTextContext.Provider value>
                                <TrackerHeadStacked.Provider value={stacked}>{detail}</TrackerHeadStacked.Provider>
                            </RichTextContext.Provider>
                        </DetailVariantContext.Provider>
                    ) : (
                        <p className="mn_FyDetail_none">Select an item</p>
                    )}
                </section>
                {menu && menuEntry && (
                    <PopoverMenu
                        variant="glass"
                        at={menu.at}
                        align={menu.touch ? "end" : "start"}
                        label={`#${menuEntry.row.num}`}
                        items={rowMenuItems(menuEntry.item, menuEntry.row, (action, label) =>
                            onMenu(menuEntry.row.num, action, label),
                        )}
                        onClose={closeMenu}
                    />
                )}
            </div>
        </div>
    );
}
