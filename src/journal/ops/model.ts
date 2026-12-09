/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/* Shared box report helpers for Boxes and the New session picker. */

import type { BoxStatus, BoxStatusLimitLine, DeviceDTO } from "../types";

export type { BoxStatus };
export type BoxLimitLine = BoxStatusLimitLine;

/** Claude lines first (ids without a `codex:` prefix), then Codex; each keeps its bridge order. */
export function splitLimitLines(lines: BoxLimitLine[] | undefined): { claude: BoxLimitLine[]; codex: BoxLimitLine[] } {
    const claude: BoxLimitLine[] = [];
    const codex: BoxLimitLine[] = [];
    for (const line of lines ?? []) (line.id.startsWith("codex:") ? codex : claude).push(line);
    return { claude, codex };
}

/** Merge the persisted report with a newer live frame (newest reported_at wins). */
export function effectiveStatus(device: DeviceDTO, live: Record<number, BoxStatus> | undefined): BoxStatus | undefined {
    const pushed = live?.[device.device_id];
    if (!pushed) return device.status;
    if (!device.status) return pushed;
    return (pushed.reported_at ?? 0) >= (device.status.reported_at ?? 0) ? pushed : device.status;
}
