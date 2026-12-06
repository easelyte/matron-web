/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Text-box behaviour for the chat composer: which keypress sends, and how the box grows with its
 * content.
 */

import type React from "react";
import { useCallback, useLayoutEffect, useState, useSyncExternalStore } from "react";

/** The composer grows with its content up to this height (eight lines), then scrolls. */
export const COMPOSER_MAX_HEIGHT_PX = 144;

/**
 * True while an IME composition is in flight. Enter then commits the candidate, it must not send.
 * keyCode 229 covers browsers that report the composing keydown without `isComposing`.
 */
export function isImeComposing(event: React.KeyboardEvent): boolean {
    return event.nativeEvent.isComposing || event.keyCode === 229;
}

/*
 * Touch typing: an on-screen keyboard has no Shift+Return, so there Return must insert a new line
 * and only the Send button sends. We treat typing as on-screen when the only pointer is coarse (a
 * phone or a tablet without a trackpad) and no hardware keyboard has been seen. A hardware keyboard
 * shows itself by keys an on-screen keyboard does not send (Tab, Escape, arrows, a lone modifier)
 * or by a Cmd/Ctrl/Alt chord; from then on Return sends again, as on desktop.
 */
const HARDWARE_ONLY_KEYS = new Set([
    "Tab",
    "Escape",
    "ArrowUp",
    "ArrowDown",
    "ArrowLeft",
    "ArrowRight",
    "Shift",
    "Control",
    "Alt",
    "Meta",
    "CapsLock",
]);
let hardwareKeyboardSeen = false;
const touchListeners = new Set<() => void>();
let listening = false;

function onAnyKeyDown(event: KeyboardEvent): void {
    if (hardwareKeyboardSeen) return;
    if (HARDWARE_ONLY_KEYS.has(event.key) || event.metaKey || event.ctrlKey || event.altKey) {
        hardwareKeyboardSeen = true;
        document.removeEventListener("keydown", onAnyKeyDown, true);
        touchListeners.forEach((listener) => listener());
    }
}

function coarseOnly(): boolean {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
    return window.matchMedia("(pointer: coarse)").matches && !window.matchMedia("(any-pointer: fine)").matches;
}

/** True when Return should insert a new line because typing is on an on-screen keyboard. */
export function isTouchTyping(): boolean {
    if (hardwareKeyboardSeen || !coarseOnly()) return false;
    if (!listening && typeof document !== "undefined") {
        listening = true;
        document.addEventListener("keydown", onAnyKeyDown, true);
    }
    return true;
}

function subscribeTouchTyping(listener: () => void): () => void {
    touchListeners.add(listener);
    return () => touchListeners.delete(listener);
}

/**
 * The `enterKeyHint` for a composer: "enter" while typing on an on-screen keyboard (Return makes a
 * new line there), otherwise "send".
 */
export function useComposerEnterKeyHint(): "enter" | "send" {
    return useSyncExternalStore(
        subscribeTouchTyping,
        () => (isTouchTyping() ? "enter" : "send"),
        () => "send",
    );
}

/** Test hook: forget a hardware keyboard seen by an earlier test. */
export function resetTouchTypingForTests(): void {
    hardwareKeyboardSeen = false;
    if (listening) document.removeEventListener("keydown", onAnyKeyDown, true);
    listening = false;
}

/**
 * The send key: Enter without Shift (Shift+Enter inserts a newline), and not mid-composition. On an
 * on-screen keyboard Return always inserts a newline; the Send button sends.
 */
export function isSendKey(event: React.KeyboardEvent): boolean {
    if (isImeComposing(event)) return false;
    if (event.key !== "Enter" || event.shiftKey) return false;
    return !isTouchTyping();
}

/**
 * Size a textarea to its content, capped at `maxPx`. An empty box falls back to its natural
 * one-row height. A box that is not laid out (display:none, detached) reports a scrollHeight of 0;
 * it keeps its natural height rather than collapsing to 0px.
 */
export function autoGrow(node: HTMLTextAreaElement, maxPx: number = COMPOSER_MAX_HEIGHT_PX): void {
    // Measuring collapses the box for a moment. Its wrapper holds its height meanwhile, so the
    // layout around it (the timeline above the composer) never sees the collapse: otherwise the
    // browser clamps a timeline scrolled to the bottom on every keystroke, and the list jitters.
    const holder = node.parentElement;
    const held = holder?.style.minHeight ?? "";
    if (holder && node.offsetHeight > 0) holder.style.minHeight = `${holder.offsetHeight}px`;
    node.style.height = "auto";
    if (node.value) {
        const height = node.scrollHeight;
        if (height > 0) node.style.height = `${Math.min(height, maxPx)}px`;
    }
    if (holder) holder.style.minHeight = held;
}

/**
 * Keep a textarea sized to its value. Runs on mount and on every value change, whether it came
 * from typing, a restored draft, a cleared send or a programmatic insert, so a restored draft
 * opens at its full height instead of one row. It also re-measures when the box's width changes
 * (a hidden pane becoming visible, a rotation, a pane resize), since the wrap, and so the height,
 * depends on it.
 *
 * The hook tracks the element itself, not the ref object: the composer unmounts its textarea while
 * a voice note records and mounts a new one afterwards, and a ref object would not change across
 * that. Attach the returned callback ref to the textarea; it also keeps `ref` up to date.
 */
export function useAutoGrow(
    ref: React.MutableRefObject<HTMLTextAreaElement | null>,
    value: string,
    maxPx: number = COMPOSER_MAX_HEIGHT_PX,
): (node: HTMLTextAreaElement | null) => void {
    const [node, setNode] = useState<HTMLTextAreaElement | null>(null);
    const attach = useCallback(
        (el: HTMLTextAreaElement | null) => {
            ref.current = el;
            setNode(el);
        },
        [ref],
    );

    useLayoutEffect(() => {
        if (node) autoGrow(node, maxPx);
    }, [node, value, maxPx]);

    useLayoutEffect(() => {
        if (!node || typeof ResizeObserver === "undefined") return;
        let lastWidth = node.clientWidth;
        const observer = new ResizeObserver(() => {
            // Height changes are our own doing; only a width change can change the wrap.
            if (node.clientWidth === lastWidth) return;
            lastWidth = node.clientWidth;
            autoGrow(node, maxPx);
        });
        observer.observe(node);
        return () => observer.disconnect();
    }, [node, maxPx]);

    return attach;
}
