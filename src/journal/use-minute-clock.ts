/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { createContext, useEffect, useState, useSyncExternalStore } from "react";

import { deviceZoneKey } from "./date-format";

const ticks = new Set<() => void>();
let timer: number;

function onMinute(tick: () => void): () => void {
    if (!ticks.size) timer = window.setInterval(() => ticks.forEach((run) => run()), 60_000);
    ticks.add(tick);
    return () => {
        ticks.delete(tick);
        if (!ticks.size) window.clearInterval(timer);
    };
}

// The app watches once. Context also reaches rows behind React.memo.
export const DeviceZone = createContext("");

function watchZone(changed: () => void): () => void {
    const check = (): void => {
        deviceZoneKey(true);
        changed();
    };
    const stop = onMinute(check);
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
        stop();
        window.removeEventListener("focus", check);
        document.removeEventListener("visibilitychange", check);
    };
}

/** Changes only when the zone or its offset does, so the app re-renders just then. */
export const useDeviceZone = (): string => useSyncExternalStore(watchZone, deviceZoneKey);

export function useMinuteClock(now?: number): number {
    const [clockNow, setClockNow] = useState(Date.now);
    useEffect(() => {
        if (now === undefined) return onMinute(() => setClockNow(Date.now()));
    }, [now]);
    return now ?? clockNow;
}
