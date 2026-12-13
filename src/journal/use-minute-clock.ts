/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useEffect, useState } from "react";

export function useMinuteClock(now?: number): number {
    const [clockNow, setClockNow] = useState(Date.now);
    useEffect(() => {
        if (now !== undefined) return;
        const interval = window.setInterval(() => setClockNow(Date.now()), 60_000);
        return () => window.clearInterval(interval);
    }, [now]);
    return now ?? clockNow;
}
