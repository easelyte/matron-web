/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Mounts the new Boxes screen on the Ops page: the page's own GET /devices list (fetched and
 * refreshed by OpsPane), merged with the live `box_status` frames and the per-box defaults the
 * client keeps. Shown in place of the box cards when `look.boxes` is `new`. No timers here: `now`
 * is the page's clock. Requests only on a user action: Wake asks the box once (the journal boots a
 * box a request is aimed at); a box that turns out to be awake already reloads the roster.
 */

import React, { useCallback, useMemo } from "react";

import { effectiveStatus } from "../../ops/model";
import type { BoxDefaults, ClientState, DeviceDTO } from "../../types";
import { boxRows } from "./model";
import { BoxesScreen, type WakeOutcome } from "./BoxesScreen";

export function BoxesMount({
    devices,
    error,
    state,
    now,
    probe,
    reload,
}: {
    /** null while the first load is in flight. */
    devices: DeviceDTO[] | null;
    error: string | null;
    state: Pick<ClientState, "boxStatuses" | "boxDefaults">;
    now: number;
    /** One request to a box (MatronJournalClient.probeAgent); absent = no Wake button. */
    probe?: (deviceId: number) => Promise<WakeOutcome>;
    /** Re-read the roster (GET /devices). */
    reload?: () => Promise<void> | void;
}): React.ReactElement {
    const live = state.boxStatuses;
    // Settings → Boxes holds the freshest defaults (unsaved picks included) once loaded; otherwise
    // the roster's own copy.
    const stored = state.boxDefaults?.boxes;
    const rows = useMemo(() => {
        const defaults = new Map<number, BoxDefaults>((stored ?? []).map((box) => [box.device_id, box.defaults]));
        return boxRows(
            devices ?? [],
            (device) => effectiveStatus(device, live),
            (id) => defaults.get(id),
            now,
        );
    }, [devices, live, stored, now]);

    const notice = error
        ? { text: devices ? `Couldn't refresh the boxes: ${error}` : error, tone: "error" as const }
        : devices === null
          ? { text: "Loading boxes…" }
          : rows.length === 0
            ? { text: "No agent boxes on this account yet." }
            : undefined;

    const wake = useCallback(
        async (id: number): Promise<WakeOutcome> => {
            const outcome = await probe!(id);
            // Already awake: the roster is behind, so re-read it now rather than at the next poll.
            if (outcome === "up") void reload?.();
            return outcome;
        },
        [probe, reload],
    );

    return <BoxesScreen rows={rows} notice={notice} now={now} onWake={probe ? wake : undefined} />;
}
