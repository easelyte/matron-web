/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The New Chat sheet's box picker in the new look, as data. Each row is the Boxes screen's own
 * row (new/boxes/model.ts: state, live sessions, weekly meters, disk, Near limit and Most spare),
 * so the picker and the Boxes page can't disagree; this file only adds the one-line capacity
 * summary under a box name, and keeps the roster's order. Pure: `now` is passed in.
 */

import { boxRow, spareOf, withMostSpare, type AccountSpare, type BoxRow, type Meter } from "../boxes/model";
import type { BoxDefaults, BoxStatus, DeviceDTO } from "../../types";

export interface PickerBox {
    device: DeviceDTO;
    row: BoxRow;
    /** The fullest weekly meter the row shows; null when it shows none. */
    fullest: Meter | null;
}

/** The fullest weekly meter a row shows, or null with no meter reading. */
export function fullestMeter(row: BoxRow): Meter | null {
    let top: Meter | null = null;
    for (const group of row.usage)
        for (const meter of group.meters)
            if (meter.percent !== null && (top === null || meter.percent > (top.percent ?? 0))) top = meter;
    return top;
}

/**
 * One picker row per agent box, in the roster's order (the sheet never reorders under a pick).
 * Near limit and Most spare come from the Boxes model, computed over the same boxes.
 */
export function pickerBoxes(
    devices: DeviceDTO[],
    statusOf: (device: DeviceDTO) => BoxStatus | undefined,
    defaultsOf: (id: number) => BoxDefaults | undefined,
    now: number,
): PickerBox[] {
    const spares = new Map<number, AccountSpare[]>();
    const plain = devices.map((device) => {
        const status = statusOf(device);
        spares.set(device.device_id, spareOf(device.device_id, status, now));
        return boxRow(device, status, defaultsOf(device.device_id), now);
    });
    const rows = withMostSpare(plain, spares);
    return devices.map((device, index) => ({ device, row: rows[index], fullest: fullestMeter(rows[index]) }));
}

/** "Online", "Asleep", "Offline": the state word beside the box name. */
export function stateWord(row: BoxRow): string {
    return row.state === "online" ? "Online" : row.state === "asleep" ? "Asleep" : "Offline";
}

/** "2 live · Week 34% · 212 GiB free": the line under a box name; empty parts are left out. */
export function capacityLine(box: PickerBox): string {
    const { row } = box;
    const parts: string[] = [];
    if (row.live) parts.push(`${row.live} live`);
    if (box.fullest) parts.push(`${box.fullest.label} ${box.fullest.percent}%`);
    if (row.disk) parts.push(`${row.disk.free} free`);
    return parts.join(" · ");
}
