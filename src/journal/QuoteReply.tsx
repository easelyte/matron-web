/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Reply with a quote, in the timeline and above the composer (the lists and the sent text are in
 * quote-reply.ts).
 *
 * - Hover a message (a mouse) and a small Reply button shows beside its bubble.
 * - Select text inside one message and a floating Reply button quotes just that passage.
 * - On a touch screen, swipe a message to the right to reply (the message menu, on a long-press,
 *   offers Reply too: EventRowMenu).
 * - The composer shows the quotes as chips in the attachment tray's look: who and when, the start
 *   of the text, and a remove button.
 *
 * The timeline parts work from the rendered rows (`[data-event-id]`), so every row layout (one
 * row per event, one block per turn, either look) gets them without new props on the memoised rows.
 */

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { CloseIcon } from "./icons";
import { ReplyIcon } from "./reply-icon";
import type { ChatsSkin } from "./chats-look";
import { clampToViewport } from "./context-menu";
import { type Feedback, useFeedback } from "./feedback";
import { markdownToPlainText } from "./markdown";
import { addQuote, makeQuote, removeQuote, useQuotes, withoutQuoteBlocks } from "./quote-lists";
import { MAX_QUOTES, quoteDraftKey } from "./quote-reply";
import { formatMessageTime } from "./room-sender";
import { asString, displaySender, type JournalEvent, type Session } from "./types";
import "./quote-reply.pcss";

/** The text messages a quote can come from. */
export function quotableEvent(event: JournalEvent | undefined): event is JournalEvent {
    return Boolean(event && event.type === "text" && asString(event.payload.body).trim());
}

/** The row's message bubble, for placing the hover button. */
function bubbleOf(row: HTMLElement): HTMLElement {
    return row.querySelector<HTMLElement>(".mj_Markdown") ?? row.querySelector<HTMLElement>(".mj_TextBody") ?? row;
}

/** Rows inside these keep their own horizontal gestures (a wide table or code block scrolls sideways). */
const OWN_GESTURE = "pre, table, [role='region'], input, textarea, button, a, audio, video";

/** How far a swipe must travel to reply, and how far the row follows the finger. */
export const SWIPE_REPLY_PX = 56;
const SWIPE_MAX_PX = 64;
/** A touch held this long before moving is the long-press (500 ms), not a swipe. */
const SWIPE_HOLD_MS = 400;

interface Placed {
    seq: number;
    /** The conversation the message is in: a click after a chat switch quotes nothing. */
    convoId: string;
    left: number;
    top: number;
}

/** The mounted layers, so the message menu's Reply (replyFromMenu) reaches its timeline's. */
const layers = new Set<{ panel: React.RefObject<HTMLElement | null>; quote: (event: JournalEvent) => void }>();

/** Reply in the message menu: the layer whose timeline shows the message quotes it. */
export function replyFromMenu(event: JournalEvent): void {
    const all = [...layers];
    const shown = all.find((layer) => layer.panel.current?.querySelector(`[data-event-id="${event.seq}"]`));
    (shown ?? all[0])?.quote(event);
}

export function QuoteReplyLayer({
    panel,
    events,
    session,
    skin,
    coordinator,
}: {
    /** The scrolling message panel the rows live in. */
    panel: React.RefObject<HTMLElement | null>;
    /** The loaded events: a row resolves to its event on demand (a click, a hover). */
    events: readonly JournalEvent[];
    session: Session | null | undefined;
    /** The new look's skin, when it is on. */
    skin: ChatsSkin | undefined;
    coordinator: string | null | undefined;
}): React.ReactElement {
    const newLook = Boolean(skin);
    /** The newest event's seq: the newest message is the timeline's keyboard stop. */
    const lastSeq = events[events.length - 1]?.seq;
    const feedback = useFeedback();
    /** Adds a quote: the whole message (text undefined) or a selected passage. */
    const onQuote = (event: JournalEvent, text?: string): void =>
        quoteEvent(event, text, { session, skin, coordinator, feedback, panel });
    const [hover, setHover] = useState<Placed>();
    const [selection, setSelection] = useState<Placed & { text: string; below: boolean }>();
    const [swipe, setSwipe] = useState<{ left: number; top: number; armed: boolean }>();
    const hoverRef = useRef<HTMLButtonElement>(null);
    const eventsRef = useRef(events);
    eventsRef.current = events;
    const eventForRef = useRef((seq: number) => eventsRef.current.find((event) => event.seq === seq));
    const onQuoteRef = useRef(onQuote);
    onQuoteRef.current = onQuote;
    useEffect(() => {
        const layer = { panel, quote: (event: JournalEvent) => onQuoteRef.current(event) };
        layers.add(layer);
        return () => void layers.delete(layer);
    }, [panel]);

    /** The event a click resolves to, only while it is still in the conversation it was in. */
    const eventIn = (placed: Pick<Placed, "seq" | "convoId">): JournalEvent | undefined => {
        const event = eventForRef.current(placed.seq);
        return quotableEvent(event) && event.convo_id === placed.convoId ? event : undefined;
    };

    const rowAt = useCallback(
        (node: Node | null): { row: HTMLElement; event: JournalEvent } | undefined => {
            const element = node instanceof Element ? node : node?.parentElement;
            const row = element?.closest<HTMLElement>("[data-event-id]");
            if (!row || !panel.current?.contains(row)) return undefined;
            const event = eventForRef.current(Number(row.dataset.eventId));
            return quotableEvent(event) ? { row, event } : undefined;
        },
        [panel],
    );

    // ---- hover (a mouse): the button sits just outside the bubble, level with its top: right of
    // an agent's bubble, left of your own. A bubble as wide as the lane leaves no room outside, so
    // there it sits inside the bubble's top-right corner.
    useEffect(() => {
        const node = panel.current;
        if (!node) return undefined;
        const place = (row: HTMLElement, event: JournalEvent): void => {
            const bubble = bubbleOf(row).getBoundingClientRect();
            const lane = node.getBoundingClientRect();
            const size = hoverRef.current?.offsetWidth || 24;
            const gap = 6;
            const own = event.sender.startsWith("user:");
            let left = own ? bubble.left - size - gap : bubble.right + gap;
            let top = bubble.top;
            if (left < lane.left || left + size > lane.right) {
                left = bubble.right - size - gap;
                top = bubble.top + gap;
            }
            setHover((current) =>
                current?.seq === event.seq &&
                current.convoId === event.convo_id &&
                current.left === left &&
                current.top === top
                    ? current
                    : { seq: event.seq, convoId: event.convo_id, left, top },
            );
        };
        const onOver = (pointer: PointerEvent): void => {
            if (pointer.pointerType !== "mouse") return;
            const found = rowAt(pointer.target as Node);
            if (found) place(found.row, found.event);
            else setHover(undefined);
        };
        const onLeave = (pointer: PointerEvent): void => {
            if (pointer.relatedTarget instanceof Node && hoverRef.current?.contains(pointer.relatedTarget)) return;
            setHover(undefined);
        };
        const onScroll = (): void => {
            setHover(undefined);
            setSelection(undefined);
        };
        node.addEventListener("pointerover", onOver);
        node.addEventListener("pointerleave", onLeave);
        node.addEventListener("scroll", onScroll, { passive: true });
        return () => {
            node.removeEventListener("pointerover", onOver);
            node.removeEventListener("pointerleave", onLeave);
            node.removeEventListener("scroll", onScroll);
        };
    }, [panel, rowAt]);

    // ---- a selected passage inside one message: Reply floats above it (below it on a touch
    // screen, where the system's own selection menu sits above).
    /** The live selection, when it lies inside one quotable message. */
    const readSelection = useCallback(():
        (Omit<Placed, "left" | "top"> & { text: string; rect: DOMRect }) | undefined => {
        const current = document.getSelection();
        if (!current || current.isCollapsed || !current.rangeCount) return undefined;
        const range = current.getRangeAt(0);
        const found = rowAt(range.commonAncestorContainer);
        // Both ends in the same message: a selection across two messages quotes neither.
        if (!found || rowAt(range.startContainer)?.row !== found.row || rowAt(range.endContainer)?.row !== found.row)
            return undefined;
        const text = current.toString().trim();
        if (!text) return undefined;
        return { seq: found.event.seq, convoId: found.event.convo_id, text, rect: range.getBoundingClientRect() };
    }, [rowAt]);
    useEffect(() => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const check = (): void => {
            const found = readSelection();
            if (!found) return setSelection(undefined);
            const below = window.matchMedia?.("(pointer: coarse)").matches ?? false;
            const { rect, ...placed } = found;
            setSelection({
                ...placed,
                below,
                left: rect.left + rect.width / 2,
                top: below ? rect.bottom : rect.top,
            });
        };
        const onChange = (): void => {
            clearTimeout(timer);
            // A caret (no selection) clears at once; a selection settles first, as the drag goes on.
            if (document.getSelection()?.isCollapsed !== false) return setSelection(undefined);
            timer = setTimeout(check, 120);
        };
        document.addEventListener("selectionchange", onChange);
        return () => {
            clearTimeout(timer);
            document.removeEventListener("selectionchange", onChange);
        };
    }, [readSelection]);
    const selectionRef = useRef<HTMLDivElement>(null);
    // Keep the button on screen once its width is known.
    useLayoutEffect(() => {
        const button = selectionRef.current;
        if (!button || !selection) return;
        const width = button.offsetWidth;
        const height = button.offsetHeight;
        const { left, top } = clampToViewport(
            selection.left - width / 2,
            selection.below ? selection.top + 6 : selection.top - height - 6,
            width,
            height,
            window.innerWidth,
            window.innerHeight,
        );
        button.style.left = `${left}px`;
        button.style.top = `${top}px`;
    }, [selection]);

    // ---- a swipe right on a touch screen. Touch events, so the page can keep the gesture from the
    // scroller once it reads as sideways; a mostly vertical move stays a scroll.
    useEffect(() => {
        const node = panel.current;
        if (!node) return undefined;
        let track:
            | { row: HTMLElement; event: JournalEvent; x: number; y: number; at: number; on: boolean; dx: number }
            | undefined;
        const reset = (): void => {
            if (track?.on) track.row.style.transform = "";
            track = undefined;
            setSwipe(undefined);
        };
        const onStart = (touch: TouchEvent): void => {
            if (touch.touches.length !== 1) return reset();
            const target = touch.target as Element;
            if (target.closest?.(OWN_GESTURE)) return;
            const found = rowAt(target);
            if (!found) return;
            const point = touch.touches[0];
            track = { ...found, x: point.clientX, y: point.clientY, at: Date.now(), on: false, dx: 0 };
        };
        const onMove = (touch: TouchEvent): void => {
            if (!track) return;
            const point = touch.touches[0];
            const dx = point.clientX - track.x;
            const dy = point.clientY - track.y;
            if (!track.on) {
                if (Math.abs(dy) > 10 && Math.abs(dy) >= dx) return reset();
                if (dx < 12 || dx < Math.abs(dy) * 1.5) return;
                // A hold is the long-press (the message menu): it never turns into a swipe too.
                if (Date.now() - track.at >= SWIPE_HOLD_MS || document.querySelector(".mj_EventRowMenu"))
                    return reset();
                track.on = true;
            }
            // Once the move turns mostly vertical it is a scroll after all: the swipe is off.
            if (Math.abs(dy) > Math.abs(dx)) return reset();
            if (touch.cancelable) touch.preventDefault();
            track.dx = Math.max(0, Math.min(dx, SWIPE_MAX_PX));
            track.row.style.transform = `translateX(${track.dx}px)`;
            const rect = track.row.getBoundingClientRect();
            setSwipe({
                left: rect.left - track.dx,
                top: rect.top + rect.height / 2,
                armed: track.dx >= SWIPE_REPLY_PX,
            });
        };
        const onEnd = (): void => {
            const done = track?.on && track.dx >= SWIPE_REPLY_PX ? track.event : undefined;
            reset();
            if (done) onQuoteRef.current(done);
        };
        node.addEventListener("touchstart", onStart, { passive: true });
        node.addEventListener("touchmove", onMove, { passive: false });
        node.addEventListener("touchend", onEnd);
        node.addEventListener("touchcancel", reset);
        return () => {
            reset();
            node.removeEventListener("touchstart", onStart);
            node.removeEventListener("touchmove", onMove);
            node.removeEventListener("touchend", onEnd);
            node.removeEventListener("touchcancel", reset);
        };
    }, [panel, rowAt]);

    // ---- the keyboard: the newest message is the timeline's one Tab stop; Up and Down move between
    // messages, Enter (or Shift+F10, the Menu key) opens the focused message's menu, R replies.
    useEffect(() => {
        const node = panel.current;
        if (!node) return undefined;
        const placeStop = (): void => {
            const rows = [...node.querySelectorAll<HTMLElement>("[data-event-id]")].filter(
                (row) => rowAt(row)?.row === row,
            );
            const newest = rows[rows.length - 1];
            const stops = [...node.querySelectorAll<HTMLElement>('[data-event-id][tabindex="0"]')];
            // The stop follows the newest message, unless the reader is on another one right now.
            if (!newest || stops.some((stop) => stop === document.activeElement)) return;
            for (const stop of stops) if (stop !== newest) stop.tabIndex = -1;
            if (newest.tabIndex !== 0) newest.tabIndex = 0;
        };
        placeStop();
        // Rows re-render as new nodes (a skin switch, a turn regrouping): put the stop back on them.
        let queued = false;
        const observer = new MutationObserver(() => {
            if (queued) return;
            queued = true;
            queueMicrotask(() => {
                queued = false;
                placeStop();
            });
        });
        observer.observe(node, { childList: true, subtree: true });
        return () => observer.disconnect();
    }, [panel, rowAt, lastSeq]);
    useEffect(() => {
        const node = panel.current;
        if (!node) return undefined;
        const onKey = (key: KeyboardEvent): void => {
            const row = key.target instanceof HTMLElement && key.target.matches("[data-event-id]") ? key.target : null;
            const found = row ? rowAt(row) : undefined;
            if (!row || found?.row !== row || key.altKey || key.metaKey || key.ctrlKey) return;
            if (key.key === "ArrowUp" || key.key === "ArrowDown") {
                const rows = [...node.querySelectorAll<HTMLElement>("[data-event-id]")].filter(
                    (candidate) => rowAt(candidate)?.row === candidate,
                );
                const next = rows[rows.indexOf(row) + (key.key === "ArrowUp" ? -1 : 1)];
                if (!next) return;
                key.preventDefault();
                row.tabIndex = -1;
                next.tabIndex = 0;
                next.focus();
            } else if (key.key === "Enter" && !key.shiftKey) {
                key.preventDefault();
                row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
            } else if ((key.key === "r" || key.key === "R") && !key.shiftKey) {
                key.preventDefault();
                onQuoteRef.current(found.event);
            }
        };
        node.addEventListener("keydown", onKey);
        return () => node.removeEventListener("keydown", onKey);
    }, [panel, rowAt]);

    return (
        <>
            {hover && (
                <button
                    ref={hoverRef}
                    type="button"
                    className="mj_QuoteReplyHover"
                    style={{ left: hover.left, top: hover.top }}
                    aria-label="Reply"
                    title="Reply"
                    onPointerLeave={(pointer) => {
                        const next = pointer.relatedTarget;
                        if (!(next instanceof Node) || !panel.current?.contains(next)) setHover(undefined);
                    }}
                    onClick={() => {
                        const event = eventIn(hover);
                        setHover(undefined);
                        if (event) onQuote(event);
                    }}
                >
                    <ReplyIcon aria-hidden />
                </button>
            )}
            {selection && (
                // The message menu's look (a one-item menu), so it needs no styles of its own.
                <div
                    ref={selectionRef}
                    className="mj_HeaderMenu mj_QuoteReplySelection"
                    data-look={newLook ? "new" : undefined}
                    role="toolbar"
                    aria-label="Selected text"
                >
                    <button
                        type="button"
                        className="mj_ConversationMenu_item"
                        aria-label="Reply with the selected text"
                        // Keep the selection while the button is pressed.
                        onPointerDown={(pointer) => pointer.preventDefault()}
                        onMouseDown={(mouse) => mouse.preventDefault()}
                        onClick={() => {
                            // What is selected now, not what was when the button appeared: it must
                            // still be the same message of the same chat.
                            const live = readSelection();
                            setSelection(undefined);
                            const event =
                                live && live.seq === selection.seq && live.convoId === selection.convoId
                                    ? eventIn(live)
                                    : undefined;
                            if (!event || !live) return;
                            document.getSelection()?.removeAllRanges();
                            onQuote(event, live.text);
                        }}
                    >
                        <ReplyIcon aria-hidden />
                        <span>Reply</span>
                    </button>
                </div>
            )}
            {swipe && (
                <span
                    className={`mj_QuoteReplySwipe${swipe.armed ? " mj_QuoteReplySwipe_armed" : ""}`}
                    style={{ left: swipe.left, top: swipe.top }}
                    aria-hidden="true"
                >
                    <ReplyIcon />
                </span>
            )}
        </>
    );
}

/**
 * Adds a message (or a passage of it, `text`) to its chat's quotes. A refused one (already there,
 * or the list is full) moves the caret to the field too, as the Reply control pressed goes away.
 */
export function quoteEvent(
    event: JournalEvent,
    text: string | undefined,
    {
        session,
        skin,
        coordinator,
        feedback,
        panel,
    }: {
        session: Session | null | undefined;
        /** The new look's skin, which names an agent by its model. */
        skin: ChatsSkin | undefined;
        coordinator: string | null | undefined;
        feedback?: (feedback: Feedback) => void;
        /** The timeline: the composer it belongs to gets the caret. */
        panel: React.RefObject<HTMLElement | null>;
    },
): void {
    const draft = quoteDraftKey(session, event.convo_id);
    if (!draft) return;
    const own = event.sender.startsWith("user:");
    const author = own
        ? displaySender(event.sender)
        : event.convo_id === coordinator && skin
          ? "Coordinator"
          : (skin?.messageAgentName(event) ?? displaySender(event.sender));
    const quote = makeQuote({
        draft,
        convoId: event.convo_id,
        seq: event.seq,
        author,
        label: own && author === session?.username ? "You" : author,
        time: formatMessageTime(event.ts),
        // A whole message quotes what it said, not the quotes it carried itself.
        text: text ?? markdownToPlainText(withoutQuoteBlocks(asString(event.payload.body))),
        passage: text !== undefined,
    });
    const added = quote ? addQuote(quote) : "duplicate";
    if (added === "full") feedback?.({ message: `${MAX_QUOTES} quotes at most. Remove one first.`, failed: true });
    if (added !== "added")
        panel.current
            ?.closest(".mj_ChatView_body")
            ?.querySelector<HTMLTextAreaElement>("textarea.mj_ComposerInput_input")
            ?.focus();
}

/**
 * The quotes above the composer, in the attachment tray's chip look. A new one puts the caret in
 * the field, ready for the reply; so does removing one, as its button goes away.
 */
export function QuoteTray({
    draft,
    field,
}: {
    /** The list the chips show (quoteDraftKey). */
    draft: string;
    field: React.RefObject<HTMLTextAreaElement | null>;
}): React.ReactElement | null {
    const quotes = useQuotes(draft);
    const seen = useRef({ draft, count: quotes.length });
    useEffect(() => {
        const before = seen.current;
        seen.current = { draft, count: quotes.length };
        if (before.draft === draft && quotes.length > before.count) field.current?.focus();
    }, [draft, quotes.length, field]);
    if (!quotes.length) return null;
    return (
        <div className="mj_AttachmentTray mj_QuoteTray" role="list" aria-label="Quotes">
            {quotes.map((quote) => (
                <div
                    key={quote.key}
                    role="listitem"
                    className="mj_StagedAttachment mj_StagedAttachment_file mj_QuoteChip"
                    aria-label={`Quote from ${quote.label}, ${quote.time}: ${quote.text}`}
                    title={quote.text}
                >
                    <ReplyIcon className="mj_StagedAttachment_icon" aria-hidden />
                    <span className="mj_StagedAttachment_meta">
                        <span className="mj_StagedAttachment_name">
                            {quote.label} · {quote.time}
                        </span>
                        <span className="mj_StagedAttachment_detail mj_QuoteChip_text">{quote.text}</span>
                    </span>
                    <button
                        type="button"
                        className="mj_StagedAttachment_remove"
                        aria-label={`Remove quote from ${quote.label}`}
                        title="Remove"
                        onClick={() => {
                            removeQuote(draft, quote.key);
                            field.current?.focus();
                        }}
                    >
                        <CloseIcon aria-hidden />
                    </button>
                </div>
            ))}
        </div>
    );
}
