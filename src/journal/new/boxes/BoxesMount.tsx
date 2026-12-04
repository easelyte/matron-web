/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Mounts the new Boxes screen on the Ops page: the page's own GET /devices list (fetched and
 * refreshed by OpsPane), merged with the live `box_status` frames and the per-box defaults the
 * client keeps. Shown in place of the box cards when `look.boxes` is `new`. No fetching or timers
 * here: `now` is the page's clock.
 */

import React, { useMemo } from "react";

import { effectiveStatus } from "../../ops/model";
import type { BoxDefaults, ClientState, DeviceDTO } from "../../types";
import { boxRows } from "./model";
import { BoxesScreen } from "./BoxesScreen";

export function BoxesMount({
    devices,
    error,
    state,
    now,
}: {
    /** null while the first load is in flight. */
    devices: DeviceDTO[] | null;
    error: string | null;
    state: Pick<ClientState, "boxStatuses" | "boxDefaults">;
    now: number;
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

    return <BoxesScreen rows={rows} notice={notice} />;
}
