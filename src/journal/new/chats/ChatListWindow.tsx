/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The chat list's day groups. A long list draws only the rows near the screen, and an empty block
 * stands in for each run of rows it leaves out, so the list scrolls and measures as if every row
 * were there. A short list draws every row.
 *
 * A row's height follows from which of its three lines it has, so one measured row gives the
 * height of all rows like it. The empty blocks are therefore exact, and nothing here ever moves
 * the scroll position, which would stop a finger's scroll.
 */

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { previewLine } from "../../activity-text";
import { workerKind } from "../../client";
import { isMacPlatform, modalDialogOpen } from "../../jump-to-message";
import { snippetText } from "../../plain-text";
import { dispatchShortcutCommand, isFindInChatShortcut } from "../../shortcuts";
import type { DayGroup } from "../../sidebar-groups";
import type { ClientState, Conversation } from "../../types";
import { chatRowLines } from "./ChatListParts";
import { chatAgentRoster } from "./model";
import { rowRuns, type RowRun, type RowSpan, rowsInBand } from "./list-window";

/** Up to this many rows the list draws them all. */
export const DRAW_ALL_ROWS = 60;
/** Rows are drawn this far past each edge of the screen, whichever is more. On a phone the browser
 *  scrolls ahead of a busy page, and a flick can cross a screen before the next rows are drawn. */
const OVERSCAN_SCREENS = 1.5;
const MIN_OVERSCAN_PX = 600;
/** Layout passes allowed per update while the first heights are measured. */
const MAX_PASSES = 4;
/** A row's height until one like it has been on screen. */
const FIRST_GUESS_PX = 70;
/** Heights closer than this are the same height, measured at another fraction of a pixel. */
const SAME_PX = 0.05;

/** A message that starts with none of the characters snippetText can take away. */
const PLAIN_START = /^[^\s\d#>*+\-![(<`~_]/u;

const ROW = ".mj_ConversationListItem_wrapper";
const NO_ROWS: RowSpan = { start: 0, end: 0 };
const NO_SPANS: ReadonlyMap<string, RowSpan> = new Map();

export interface ChatListWindowProps {
    groups: readonly DayGroup[];
    /** Draws one row, keyed by its conversation. */
    renderRow: (conversation: Conversation) => React.ReactElement;
    // The rest decides which lines a row has.
    developerView: boolean;
    subagents: ReadonlyMap<string, { count: number }> | undefined;
    /** The pins, the boxes, the Coordinator's chat, and whether anything is open beside the list. */
    state: Pick<
        ClientState,
        | "journalPins"
        | "agents"
        | "agentDevices"
        | "coordinatorConvoId"
        | "selectedConversationId"
        | "trackerView"
        | "opsView"
    >;
}

interface Drawn {
    key: string;
    label: string;
    rows: readonly Conversation[];
    /** Each row's top and, last, the height of them all. Empty when every row is drawn. */
    offsets: number[];
    runs: RowRun[];
}

export function ChatListWindow({
    groups,
    renderRow,
    developerView,
    subagents,
    state,
}: ChatListWindowProps): React.ReactElement {
    const { coordinatorConvoId: coordinatorId, journalPins, agentDevices } = state;
    const pins = useMemo(() => new Map(journalPins?.map((pin) => [pin.convo_id, pin])), [journalPins]);
    const agents = useMemo(() => chatAgentRoster(agentDevices, state.agents), [agentDevices, state.agents]);
    const firstSection = useRef<HTMLElement>(null);
    const [spans, setSpans] = useState(NO_SPANS);
    // Measured heights: by kind of row, and by kind and row for the odd row that differs.
    const heights = useRef(new Map<string, number>()).current;
    const idOf = useRef(new WeakMap<Element, string>()).current;
    // The rows last focused and last pressed stay drawn when they scroll away: focus, an open
    // menu's way back to its row and a long press all live on the row's own element.
    const focused = useRef<string>(undefined);
    const pressed = useRef<string>(undefined);
    /** What the last commit drew: a scroll or a resize reads the page against this. */
    const committed = useRef({ drawn: [] as Drawn[], spans, windowed: false });

    // Which lines a row has, worked out once per conversation until something it reads changes.
    const kinds = useMemo(
        () => new WeakMap<Conversation, string>(),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [developerView, pins, agents, coordinatorId, subagents],
    );
    const kindOf = (conversation: Conversation): string => {
        let kind = kinds.get(conversation);
        if (!kind) {
            const pin = pins.get(conversation.id);
            // Only whether there is a preview matters here, and a message with any text has one, so
            // hardly a row needs the preview itself worked out.
            const snippet = conversation.snippet ?? "";
            let preview = PLAIN_START.exec(snippet)?.[0] ?? snippetText(snippet);
            // As the row does (ConversationRow), for a message with nothing but markup.
            if (!preview && !developerView)
                preview = previewLine({ ...conversation, worker: workerKind(conversation) });
            const { hasMeta, hasPreview } = chatRowLines({
                conversation,
                pin: pin?.missing ? undefined : pin,
                coordinator: conversation.id === coordinatorId,
                agents,
                preview,
                subagentCount: subagents?.get(conversation.id)?.count ?? 0,
            });
            kind = `${hasMeta} ${hasPreview} `;
            kinds.set(conversation, kind);
        }
        return kind;
    };
    const heightOf = (row: Conversation): number => {
        const kind = kindOf(row);
        return heights.get(kind + row.id) ?? heights.get(kind) ?? FIRST_GUESS_PX;
    };

    const order = groups.flatMap((group) => group.rows);
    const windowed = order.length > DRAW_ALL_ROWS;
    const kept = new Set([pressed.current]);
    // With its neighbours, so Tab goes on from the focused row wherever the list is scrolled to.
    const at = order.findIndex((row) => row.id === focused.current);
    if (at >= 0) for (const row of order.slice(Math.max(0, at - 1), at + 2)) kept.add(row.id);
    // One row of each kind not measured yet, so every gap is exact from the first paint.
    const sampled = new Set<string>();
    if (windowed)
        for (const row of order) {
            const kind = kindOf(row);
            if (heights.has(kind) || sampled.has(kind)) continue;
            sampled.add(kind);
            kept.add(row.id);
        }
    // The rows a list was showing whole when it grew long, so none of them is replaced.
    if (!committed.current.windowed)
        for (const { rows } of committed.current.drawn) for (const row of rows) kept.add(row.id);
    const seen = new Map<string, number>();
    const drawn = groups.map(({ label, rows }): Drawn => {
        // The same day can head two groups when the rows are not in time order.
        const nth = seen.get(label) ?? 0;
        seen.set(label, nth + 1);
        const key = `${label}:${nth}`;
        let top = 0;
        return {
            key,
            label,
            rows,
            offsets: windowed ? [0, ...rows.map((row) => (top += heightOf(row)))] : [],
            runs: rowRuns(rows.length, spans.get(key) ?? NO_ROWS, (index) => !windowed || kept.has(rows[index].id)),
        };
    });

    /** Calls `visit` with each group's list element. The groups are siblings, in order. */
    const eachList = (visit: (list: Element, group: Drawn) => void): void => {
        let section: Element | null = firstSection.current;
        for (const group of committed.current.drawn) {
            if (!section?.lastElementChild) return;
            visit(section.lastElementChild, group);
            section = section.nextElementSibling;
        }
    };

    /** Calls `visit` with each drawn row's element. A list's children are its runs, in order. */
    const eachRow = (visit: (element: Element, row: Conversation, index: number, group: Drawn) => void): void =>
        eachList((list, group) => {
            let element = list.firstElementChild;
            for (const { start, end, drawn } of group.runs) {
                for (let index = start; element && index < (drawn ? end : start + 1); index++) {
                    if (drawn) visit(element, group.rows[index], index, group);
                    element = element.nextElementSibling;
                }
            }
        });

    /** The rows to draw for where the list is now; the same map when nothing changes. Reads only
     *  refs, so the one the scroll listener holds stays right. */
    const spansNow = (): ReadonlyMap<string, RowSpan> => {
        const { spans, windowed } = committed.current;
        const scroller = firstSection.current?.parentElement;
        if (!windowed) return NO_SPANS;
        // A hidden list keeps its rows: it comes back to the same place.
        if (!scroller?.clientHeight) return spans;
        const height = scroller.clientHeight;
        const overscan = Math.max(OVERSCAN_SCREENS * height, MIN_OVERSCAN_PX);
        const edge = scroller.getBoundingClientRect().top;
        const next = new Map<string, RowSpan>();
        let changed = false;
        eachList((list, { key, offsets }) => {
            const top = edge - list.getBoundingClientRect().top;
            const span = rowsInBand(offsets, top - overscan, top + height + overscan);
            const before = spans.get(key);
            next.set(key, span);
            changed ||= before?.start !== span.start || before.end !== span.end;
        });
        return changed ? next : spans;
    };

    /** Measures the drawn rows not measured yet. Whether any height differs from the one used. */
    const measure = (): boolean => {
        let changed = false;
        const rechecked = new Set<string>();
        eachRow((element, row) => {
            const kind = kindOf(row);
            const own = heights.get(kind + row.id);
            if (own && rechecked.has(kind)) return;
            const { height } = element.getBoundingClientRect();
            // Nothing has a height in a hidden list.
            if (!height) return;
            const used = heightOf(row);
            if (own) {
                // One known row of each kind is measured again each time: a different height means
                // the text size or the layout changed, and every height with it.
                rechecked.add(kind);
                if (Math.abs(own - height) < SAME_PX) return;
                heights.clear();
            }
            if (!heights.has(kind)) heights.set(kind, height);
            heights.set(kind + row.id, height);
            changed ||= Math.abs(used - height) >= SAME_PX;
        });
        return changed;
    };

    /**
     * The browser keeps the reader's place when a chat jumps to the top (scroll anchoring). Drawing
     * other rows moves nothing, but WebKit takes the change for a move and scrolls after it, so
     * anchoring is off until those rows are laid out.
     */
    const holdPlace = (hold: boolean): void => {
        const scroller = firstSection.current?.parentElement;
        if (scroller) scroller.style.overflowAnchor = hold ? "" : "none";
    };
    const drawSpans = (next: ReadonlyMap<string, RowSpan>): void => {
        holdPlace(false);
        setSpans(next);
    };

    const passes = useRef(0);
    const [, redraw] = useState(0);
    useLayoutEffect(() => {
        committed.current = { drawn, spans, windowed };
        // Tell assistive tech each row's place among the ones left out.
        eachRow((element, row, index, group) => {
            idOf.set(element, row.id);
            element.setAttribute("aria-posinset", String(index + 1));
            element.setAttribute("aria-setsize", String(group.rows.length));
        });
        const remeasured = windowed && measure();
        const next = spansNow();
        if ((remeasured || next !== spans) && passes.current++ < MAX_PASSES) {
            drawSpans(next);
            if (remeasured) redraw((count) => count + 1);
        } else {
            passes.current = 0;
            holdPlace(true);
        }
    });

    // The scroller is the caller's element around the groups.
    const empty = !groups.length;
    useLayoutEffect(() => {
        const scroller = firstSection.current?.parentElement;
        if (!scroller) return;
        // Both come before the frame is painted: drawn right away, no empty block ever shows.
        const onScroll = (): void => {
            const next = spansNow();
            if (next !== committed.current.spans) flushSync(() => drawSpans(next));
        };
        // Another width can bring another text size, and a hidden list has just been shown. The first
        // report only says what the list was drawn at, and a redraw for nothing would also draw
        // what the rest of the page has waiting, while the browser is still reporting sizes.
        const sizeNow = (): string => `${scroller.clientWidth} ${scroller.clientHeight}`;
        let size = committed.current.windowed ? sizeNow() : "";
        const onResize = (): void => {
            const before = size;
            size = sizeNow();
            if (size === before || !committed.current.windowed || !scroller.clientHeight) return;
            flushSync(() => redraw((count) => count + 1));
        };
        scroller.addEventListener("scroll", onScroll, { passive: true });
        const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(onResize);
        observer?.observe(scroller);
        return () => {
            scroller.removeEventListener("scroll", onScroll);
            observer?.disconnect();
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [empty]);

    // Ctrl/⌘F with no chat to find in: the browser's own Find would miss the rows left out, so the
    // key goes to the search over all chats. A list drawn whole leaves the key to the browser.
    const findsHere = windowed && !state.selectedConversationId && !state.trackerView?.open && !state.opsView?.open;
    useEffect(() => {
        if (!findsHere) return;
        const onKeyDown = (event: KeyboardEvent): void => {
            // keyCode 229: a key the IME is still holding (Safari sets it without isComposing).
            if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
            if (!isFindInChatShortcut(event, isMacPlatform()) || modalDialogOpen()) return;
            // The list is hidden: another screen covers it.
            if (!firstSection.current?.parentElement?.clientHeight) return;
            event.preventDefault();
            if (!event.repeat) dispatchShortcutCommand("searchAllChats");
        };
        document.addEventListener("keydown", onKeyDown);
        return () => document.removeEventListener("keydown", onKeyDown);
    }, [findsHere]);

    const rowId = (event: React.SyntheticEvent): string | undefined => {
        const row = (event.target as Element).closest(ROW);
        return row ? idOf.get(row) : undefined;
    };
    return (
        <>
            {drawn.map(({ key, label, rows, offsets, runs }, position) => (
                <section
                    className="mj_ConversationListGroup"
                    key={key}
                    aria-label={label}
                    ref={position ? undefined : firstSection}
                    onFocus={(event) => (focused.current = rowId(event))}
                    onPointerDown={(event) => (pressed.current = rowId(event))}
                >
                    <div className="mj_ConversationListGroup_label" aria-hidden="true">
                        {label}
                    </div>
                    {/* The full height up front: WebKit takes the list for shorter while it lays out new
                        rows, and would pull a reader near the end back up. */}
                    <div
                        role="list"
                        className={windowed ? "mn_ChatListWindow" : undefined}
                        style={{ height: offsets[rows.length] }}
                    >
                        {/* One flat list, so a row keeps its element while the gaps around it change. */}
                        {runs.flatMap(({ start, end, drawn }, run) =>
                            drawn
                                ? rows.slice(start, end).map((row) => renderRow(row))
                                : [
                                      <div
                                          key={`gap:${run}`}
                                          role="presentation"
                                          style={{ height: offsets[end] - offsets[start] }}
                                      />,
                                  ],
                        )}
                    </div>
                </section>
            ))}
        </>
    );
}
