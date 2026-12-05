/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The list and detail split (design shell spec, SH-10): the detail never drops under 416; the list
 * gives way first, down to 280, and only then does anything else give. One rule for every
 * list-and-detail screen and for what sits beside them (the file preview squeezes the detail only
 * where this split still holds).
 */

/** A list never goes under this. */
export const SPLIT_LIST_MIN = 280;
/** The pane beside a list never goes under this. */
export const SPLIT_DETAIL_MIN = 416;

/**
 * The list's width in a split `room` wide (the divider already taken off): the width the user
 * chose, narrowed so the detail keeps SPLIT_DETAIL_MIN, but never under SPLIT_LIST_MIN.
 */
export function splitListWidth(room: number, preferred: number): number {
    return Math.max(SPLIT_LIST_MIN, Math.min(preferred, Math.floor(room - SPLIT_DETAIL_MIN)));
}

/** The least room a list and its detail need side by side, divider included. */
export function splitMinimum(divider: number): number {
    return SPLIT_LIST_MIN + divider + SPLIT_DETAIL_MIN;
}
