/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useRef, useState } from "react";

import { storedSession } from "./client";

function splitStorageKey(id: string): string {
    const session = storedSession();
    return session ? `${id}:${encodeURIComponent(session.serverUrl)}:${session.userId}` : id;
}

export function readSplit(id: string): [string, number?] {
    const key = splitStorageKey(id);
    try {
        const legacy = id === "matron_sidebar_width" ? "mx_lhs_size" : id;
        const saved = localStorage.getItem(key);
        const value = saved ?? localStorage.getItem(id) ?? localStorage.getItem(legacy);
        if (value !== null && saved === null) localStorage.setItem(key, value);
        if (key !== id) localStorage.removeItem(id);
        if (legacy !== id) localStorage.removeItem(legacy);
        const width = Number(value);
        if (width > 0 && width < Infinity) return [key, width];
    } catch {
        // Keep resizing available without storage.
    }
    return [key];
}

/** Only explicit resizing changes the preference, never a layout clamp. */
export function usePersistedSplit(id: string, defaultWidth: number, clamp: (width: number) => number, direction = 1) {
    const [[key, preferred], setPreferred] = useState(() => readSplit(id));
    const width = clamp(preferred ?? defaultWidth);
    const drag = useRef<{ x: number; width: number } | null>(null);

    function resize(value?: number): void {
        if (value !== undefined) value = clamp(value);
        setPreferred([key, value]);
        try {
            if (value === undefined) localStorage.removeItem(key);
            else localStorage.setItem(key, String(value));
        } catch {
            // The user's choice still holds in memory.
        }
    }

    const stop = (): void => {
        drag.current = null;
    };

    return {
        width,
        resize,
        handle: {
            onPointerDown(event: React.PointerEvent<HTMLDivElement>): void {
                if (!direction || event.button !== 0) return;
                event.preventDefault();
                drag.current = { x: event.clientX, width };
                event.currentTarget.setPointerCapture?.(event.pointerId);
            },
            onPointerMove(event: React.PointerEvent<HTMLDivElement>): void {
                if (drag.current) resize(drag.current.width + direction * (event.clientX - drag.current.x));
            },
            onPointerUp: stop,
            onPointerCancel: stop,
            onLostPointerCapture: stop,
            onDoubleClick: () => resize(),
        },
    };
}
