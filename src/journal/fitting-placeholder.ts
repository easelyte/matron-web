/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useLayoutEffect, useState } from "react";

/** The Search field's placeholder, longest first. Each cut ends on a whole word; the last has no "…". */
export const SEARCH_PLACEHOLDERS = [
    "Search chats, items, missions and memories",
    "Search chats, items, missions…",
    "Search chats and items…",
    "Search",
] as const;

/** How much of the field's text width a placeholder may fill: it never runs right up to the edge. */
export const PLACEHOLDER_FILL = 0.75;

/** The longest candidate whose measured width fits `fill` of `available`; the last one when none does. */
export function pickFitting(
    candidates: readonly string[],
    available: number,
    measure: (text: string) => number,
    fill = PLACEHOLDER_FILL,
): string {
    for (const text of candidates) if (measure(text) <= available * fill) return text;
    return candidates[candidates.length - 1];
}

let canvas: CanvasRenderingContext2D | null | undefined;
const widths = new Map<string, number>();

function measureText(font: string, text: string): number | null {
    if (canvas === undefined) {
        try {
            canvas = document.createElement("canvas").getContext("2d");
        } catch {
            canvas = null;
        }
    }
    if (!canvas) return null;
    const key = `${font}|${text}`;
    let width = widths.get(key);
    if (width === undefined) {
        canvas.font = font;
        width = canvas.measureText(text).width;
        widths.set(key, width);
    }
    return width;
}

/**
 * A placeholder that shows as much of `candidates` (longest first) as fits the input, cut only on
 * whole words. Re-fits when the input resizes and once web fonts have loaded. Where nothing can be
 * measured (no layout, no canvas) it keeps the first, full text.
 */
export function useFittingPlaceholder(
    inputRef: React.RefObject<HTMLInputElement | null>,
    candidates: readonly string[],
): string {
    const [text, setText] = useState(candidates[0]);
    useLayoutEffect(() => {
        const input = inputRef.current;
        if (!input) return;
        let dead = false;
        const fit = (): void => {
            const style = getComputedStyle(input);
            const available = input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
            const font = style.font || `${style.fontSize} ${style.fontFamily}`;
            if (!(available > 0) || measureText(font, candidates[0]) === null) {
                setText(candidates[0]);
                return;
            }
            setText(pickFitting(candidates, available, (t) => measureText(font, t) ?? 0));
        };
        fit();
        const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(fit);
        observer?.observe(input);
        void document.fonts?.ready.then(() => {
            if (!dead) fit();
        });
        return () => {
            dead = true;
            observer?.disconnect();
        };
    }, [inputRef, candidates]);
    return text;
}
