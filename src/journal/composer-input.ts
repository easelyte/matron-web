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
import { useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";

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
 * Size both composers with CSS where possible. Older engines measure a hidden textarea in the same
 * styling context so the live field, its scroll position, and the timeline stay put while measuring.
 */
export function useAutoGrow(
    ref: React.MutableRefObject<HTMLTextAreaElement | null>,
    value: string,
    maxPx: number = COMPOSER_MAX_HEIGHT_PX,
): (node: HTMLTextAreaElement | null) => void {
    const [node, setNode] = useState<HTMLTextAreaElement | null>(null);
    const resize = useRef<() => void>(undefined);
    const attach = useCallback(
        (el: HTMLTextAreaElement | null) => {
            ref.current = el;
            setNode(el);
        },
        [ref],
    );

    useLayoutEffect(() => {
        if (!node || globalThis.CSS?.supports?.("field-sizing", "content")) return;
        const doc = node.ownerDocument;
        const view = doc.defaultView!;
        const fonts = doc.fonts;
        const gauge = doc.createElement("textarea");
        gauge.className = node.className;
        gauge.wrap = node.wrap;
        gauge.dir = node.dir;
        gauge.rows = 1;
        gauge.tabIndex = -1;
        gauge.readOnly = true;
        gauge.setAttribute("aria-hidden", "true");
        gauge.dataset.composerMeasure = "";
        gauge.style.cssText =
            "position:fixed;top:0;left:0;visibility:hidden;pointer-events:none;height:0;min-height:0;max-height:none;overflow:hidden";
        node.after(gauge);

        const measure = (): void => {
            if (!node.isConnected) return;
            gauge.value = node.value || " ";
            const height = gauge.scrollHeight;
            if (height === 0) return;
            const style = view.getComputedStyle(node);
            const min = parseFloat(style.minHeight) || 0;
            const max = Math.min(parseFloat(style.maxHeight) || maxPx, maxPx);
            const next = `${Math.max(min, Math.min(height, max))}px`;
            if (node.style.height !== next) node.style.height = next;
        };
        const fitWidth = (): void => {
            gauge.style.width = view.getComputedStyle(node).width;
        };
        let fontReady: Promise<FontFaceSet> | undefined;
        let disposed = false;
        const waitForFonts = (): void => {
            if (fonts?.status !== "loading" || fontReady === fonts.ready) return;
            fontReady = fonts.ready;
            void fontReady.then(() => {
                if (!disposed) measure();
            });
        };

        fitWidth();
        resize.current = () => {
            measure();
            waitForFonts();
        };

        let lastWidth = node.clientWidth;
        const observer =
            typeof ResizeObserver === "undefined"
                ? undefined
                : new ResizeObserver(() => {
                      if (node.clientWidth === lastWidth) return;
                      lastWidth = node.clientWidth;
                      fitWidth();
                      measure();
                  });
        observer?.observe(node);
        fonts?.addEventListener("loading", waitForFonts);
        fonts?.addEventListener("loadingdone", measure);
        view.addEventListener("resize", measure);
        return () => {
            disposed = true;
            resize.current = undefined;
            observer?.disconnect();
            fonts?.removeEventListener("loading", waitForFonts);
            fonts?.removeEventListener("loadingdone", measure);
            view.removeEventListener("resize", measure);
            gauge.remove();
        };
    }, [node, maxPx]);

    useLayoutEffect(() => resize.current?.(), [node, value, maxPx]);

    return attach;
}
