/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useLayoutEffect, useState } from "react";

import { usePersistedSplit } from "../../use-persisted-split";
import { SPLIT_DETAIL_MIN } from "./split";
import "../primitives/layout-styles";

/** Measure the local split, not the window; a temporary layout clamp never changes the preference. */
export function useListSplit(
    host: React.RefObject<HTMLElement | null>,
    id: string,
    defaultWidth: number,
    min: number,
    max: number,
    defaultShare = 1,
) {
    const [room, setRoom] = useState(0);
    useLayoutEffect(() => {
        const node = host.current;
        if (!node) return;
        const measure = (): void => setRoom(node.clientWidth);
        measure();
        const observer = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : undefined;
        observer?.observe(node);
        window.addEventListener("resize", measure);
        return () => {
            observer?.disconnect();
            window.removeEventListener("resize", measure);
        };
    }, [host]);
    const cap = room > 0 ? Math.max(min, Math.min(max, room - SPLIT_DETAIL_MIN - 1)) : max;
    const split = usePersistedSplit(
        id,
        room > 0 ? Math.min(defaultWidth, Math.floor(room * defaultShare)) : defaultWidth,
        (width) => Math.max(min, Math.min(cap, width)),
    );
    return { ...split, min, max: cap };
}

export function ListSplitDivider({
    split,
    label,
}: {
    split: ReturnType<typeof useListSplit>;
    label: string;
}): React.ReactElement {
    return (
        <div
            className="mn_ListSplitDivider"
            role="separator"
            aria-label={label}
            aria-orientation="vertical"
            aria-valuemin={split.min}
            aria-valuemax={split.max}
            aria-valuenow={split.width}
            tabIndex={0}
            {...split.handle}
            onKeyDown={(event) => {
                const step = event.shiftKey ? 64 : 16;
                let next: number;
                if (event.key === "ArrowLeft") next = split.width - step;
                else if (event.key === "ArrowRight") next = split.width + step;
                else if (event.key === "Home") next = split.min;
                else if (event.key === "End") next = split.max;
                else return;
                event.preventDefault();
                split.resize(next);
            }}
        />
    );
}
