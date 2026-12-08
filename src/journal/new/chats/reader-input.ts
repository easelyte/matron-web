/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { isNearBottom } from "../../types";

/** Track the reader's directional gesture only in the new chat skin. */
export function readerInput(
    node: HTMLElement,
    lastScrollInput: { current: number },
    readerScrolled: { current: boolean },
    scrollingDown: { current: boolean },
    setFollow: (follow: boolean) => void,
): (event: Event) => void {
    let touchY: number | undefined;
    const mark = (event: Event): void => {
        lastScrollInput.current = performance.now();
        readerScrolled.current = true;
        const y =
            typeof TouchEvent !== "undefined" && event instanceof TouchEvent ? event.touches[0]?.clientY : undefined;
        const up =
            (event instanceof WheelEvent && event.deltaY < 0) ||
            (event.type === "touchmove" && y !== undefined && touchY !== undefined && y > touchY) ||
            (event instanceof KeyboardEvent && ["ArrowUp", "PageUp", "Home"].includes(event.key));
        const down =
            (event instanceof WheelEvent && event.deltaY > 0) ||
            (event.type === "touchmove" && y !== undefined && touchY !== undefined && y < touchY) ||
            (event instanceof KeyboardEvent && ["ArrowDown", "PageDown", "End"].includes(event.key));
        if (up || down || event.type === "touchstart" || event.type === "pointerdown") scrollingDown.current = down;
        touchY = y;
        if (up && node.scrollHeight > node.clientHeight) setFollow(false);
    };
    return mark;
}

/** Return true when a scroll is only the already-settled tail pin, not a reader gesture. */
export function followReaderScroll(
    node: HTMLElement,
    movedUp: boolean,
    followingTail: { current: boolean },
    readerScrolled: { current: boolean },
    lastClientHeight: { current: number },
    lastScrollTop: { current: number },
    lastScrollHeight: { current: number },
    setFollow: (follow: boolean) => void,
): boolean {
    const top = node.scrollTop;
    const height = node.scrollHeight;
    const clientHeight = node.clientHeight;
    const near = isNearBottom(top, height, clientHeight, 1);
    if (movedUp && !near && clientHeight === lastClientHeight.current) readerScrolled.current = true;
    lastClientHeight.current = clientHeight;
    // The layout effects/resize observer have already settled a following list.
    // A scroll notification from that work doesn't need another range/anchor pass
    // or a follow-state update. In particular, an intermediate scroll position
    // while history is arriving must not turn following off.
    // Growth between a tail pin and its scroll notification is not a reader
    // scroll, even after earlier input. Only an actual move up releases it.
    if (followingTail.current && (near || !readerScrolled.current || !movedUp)) {
        lastScrollTop.current = top;
        lastScrollHeight.current = height;
        return true;
    }
    // Do not let an upward gesture re-arm following merely because it is within the
    // near-bottom threshold. Only a return to the actual tail resumes it.
    const resumeTail = near && (followingTail.current || top > lastScrollTop.current);
    if (resumeTail) readerScrolled.current = false;
    setFollow(resumeTail);
    return false;
}
