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
import { CloseIcon, ReplyIcon } from "./icons";
import { type Quote, removeQuote } from "./quote-reply";
import { asString, type JournalEvent } from "./types";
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

interface Placed {
    seq: number;
    left: number;
    top: number;
}

export function QuoteReplyLayer({
    panel,
    eventFor,
    onQuote,
    newLook,
}: {
    newLook: boolean;
    /** The scrolling message panel the rows live in. */
    panel: React.RefObject<HTMLElement | null>;
    eventFor: (seq: number) => JournalEvent | undefined;
    /** Adds a quote: the whole message (text undefined) or a selected passage. */
    onQuote: (event: JournalEvent, text?: string) => void;
}): React.ReactElement {
    const [hover, setHover] = useState<Placed>();
    const [selection, setSelection] = useState<Placed & { text: string; below: boolean }>();
    const [swipe, setSwipe] = useState<{ left: number; top: number; armed: boolean }>();
    const hoverRef = useRef<HTMLButtonElement>(null);
    const eventForRef = useRef(eventFor);
    eventForRef.current = eventFor;
    const onQuoteRef = useRef(onQuote);
    onQuoteRef.current = onQuote;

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
                current?.seq === event.seq && current.left === left && current.top === top
                    ? current
                    : { seq: event.seq, left, top },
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
    useEffect(() => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const check = (): void => {
            const current = document.getSelection();
            if (!current || current.isCollapsed || !current.rangeCount) return setSelection(undefined);
            const range = current.getRangeAt(0);
            const found = rowAt(range.commonAncestorContainer);
            const text = current.toString().trim();
            if (!found || !text) return setSelection(undefined);
            const rect = range.getBoundingClientRect();
            const below = window.matchMedia?.("(pointer: coarse)").matches ?? false;
            setSelection({
                seq: found.event.seq,
                text,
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
    }, [rowAt]);
    const selectionRef = useRef<HTMLDivElement>(null);
    // Keep the button on screen once its width is known.
    useLayoutEffect(() => {
        const button = selectionRef.current;
        if (!button || !selection) return;
        const width = button.offsetWidth;
        const height = button.offsetHeight;
        const left = Math.max(8, Math.min(selection.left - width / 2, window.innerWidth - width - 8));
        const top = selection.below ? selection.top + 6 : selection.top - height - 6;
        button.style.left = `${left}px`;
        button.style.top = `${Math.max(8, Math.min(top, window.innerHeight - height - 8))}px`;
    }, [selection]);

    // ---- a swipe right on a touch screen. Touch events, so the page can keep the gesture from the
    // scroller once it reads as sideways; a mostly vertical move stays a scroll.
    useEffect(() => {
        const node = panel.current;
        if (!node) return undefined;
        let track: { row: HTMLElement; event: JournalEvent; x: number; y: number; on: boolean; dx: number } | undefined;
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
            track = { ...found, x: point.clientX, y: point.clientY, on: false, dx: 0 };
        };
        const onMove = (touch: TouchEvent): void => {
            if (!track) return;
            const point = touch.touches[0];
            const dx = point.clientX - track.x;
            const dy = point.clientY - track.y;
            if (!track.on) {
                if (Math.abs(dy) > 10 && Math.abs(dy) >= dx) return reset();
                if (dx < 12 || dx < Math.abs(dy) * 1.5) return;
                track.on = true;
            }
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
                        const event = eventForRef.current(hover.seq);
                        setHover(undefined);
                        if (quotableEvent(event)) onQuote(event);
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
                            const event = eventForRef.current(selection.seq);
                            const text = selection.text;
                            setSelection(undefined);
                            document.getSelection()?.removeAllRanges();
                            if (quotableEvent(event)) onQuote(event, text);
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

/** The quotes above the composer, in the attachment tray's chip look. */
export function QuoteTray({
    convoId,
    quotes,
    onRemoved,
}: {
    convoId: string;
    quotes: readonly Quote[];
    onRemoved: () => void;
}): React.ReactElement {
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
                            removeQuote(convoId, quote.key);
                            onRemoved();
                        }}
                    >
                        <CloseIcon aria-hidden />
                    </button>
                </div>
            ))}
        </div>
    );
}
