/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Mounts the new Boxes screen on the Ops page: the page's own GET /devices list (fetched and
 * refreshed by BoxesPage), merged with the live `box_status` frames and the per-box defaults the
 * client keeps. No timers here: `now`
 * is the page's clock. Wake asks the box once (the journal boots a box a request is aimed at); a box
 * that turns out to be awake already reloads the roster, and while a wake is pending the roster is
 * re-read on each tick of the page's clock. The Usage tab reads GET /usage/history each
 * time it is opened (the client answers from a short cache; Try again bypasses it).
 */

import React, { useCallback, useContext, useMemo } from "react";
import { DeviceZone } from "../../use-minute-clock";

import type { MatronJournalClient } from "../../client";
import { JournalApiError } from "../../api";
import { effectiveStatus } from "../../ops/model";
import type { BoxDefaults, ClientState, DeviceDTO } from "../../types";
import { parseUsageHistory, readUsageHistory, type UsageHistory } from "./history";
import { boxRows } from "./model";
import { BoxPictureClient } from "./BoxPicture";
import { BoxesScreen, type WakeOutcome } from "./BoxesScreen";

const noSession = (): number => 0;

export function BoxesMount({
    client,
    devices,
    error,
    state,
    now,
    probe,
    reload,
    usageHistory,
    usageTokens,
    onUsageVisible,
    session,
    headerEnd,
}: {
    client?: MatronJournalClient;
    /** null while the first load is in flight. */
    devices: DeviceDTO[] | null;
    error: string | null;
    state: Pick<ClientState, "boxStatuses" | "boxDefaults">;
    now: number;
    /** One request to a box (MatronJournalClient.probeAgent); absent = no Wake button. */
    probe?: (deviceId: number) => Promise<WakeOutcome>;
    /** Re-read the roster (GET /devices). */
    reload?: () => Promise<void> | void;
    /** GET /usage/history, unparsed (MatronJournalClient.usageHistory). Absent = no history tab. */
    usageHistory?: () => Promise<unknown>;
    usageTokens?: () => Promise<unknown>;
    onUsageVisible?: (visible: boolean) => void;
    /** The sign-in session (MatronJournalClient.sessionGeneration), so a cached answer stays in its session. */
    session?: () => number;
    /** The title row's end: the installed window's Back and Forward. */
    headerEnd?: React.ReactNode;
}): React.ReactElement {
    const live = state.boxStatuses;
    // Settings → Boxes holds the freshest defaults (unsaved picks included) once loaded; otherwise
    // the roster's own copy.
    const stored = state.boxDefaults?.boxes;
    const zone = useContext(DeviceZone);
    const rows = useMemo(() => {
        const defaults = new Map<number, BoxDefaults>((stored ?? []).map((box) => [box.device_id, box.defaults]));
        return boxRows(
            devices ?? [],
            (device) => effectiveStatus(device, live),
            (id) => defaults.get(id),
            now,
        );
    }, [devices, live, stored, now, zone]);

    const notice = error
        ? {
              text: devices ? `Couldn't refresh the boxes: ${error}` : error,
              tone: "error" as const,
              retry: reload && (() => void reload()),
          }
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

    const refresh = useCallback((): void => void reload?.(), [reload]);

    const loadHistory = useCallback(
        async (options?: { fresh?: boolean }): Promise<UsageHistory | "unsupported"> => {
            try {
                const history = parseUsageHistory(
                    await readUsageHistory(usageHistory!, session ?? noSession, options?.fresh),
                );
                if (!history) throw new Error("the journal sent an unreadable answer");
                return history;
            } catch (error) {
                if (error instanceof JournalApiError && error.status === 404) return "unsupported";
                throw error;
            }
        },
        [usageHistory, session],
    );

    return (
        <BoxPictureClient.Provider value={client}>
            <BoxesScreen
                rows={rows}
                notice={notice}
                now={now}
                onWake={probe ? wake : undefined}
                onRefresh={reload ? refresh : undefined}
                loadHistory={usageHistory ? loadHistory : undefined}
                loadTokens={usageTokens}
                onUsageVisible={onUsageVisible}
                headerEnd={headerEnd}
            />
        </BoxPictureClient.Provider>
    );
}
