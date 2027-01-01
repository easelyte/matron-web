/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Which rows of a long chat list to draw: pure arithmetic over row heights, no DOM. The component
 * that uses it is ChatListWindow.tsx.
 */

/** The rows of one group that are drawn: `start` up to, not including, `end`. */
export interface RowSpan {
    start: number;
    end: number;
}

/** A run of a group's rows: drawn one by one, or stood in for by an empty block of their height. */
export interface RowRun extends RowSpan {
    drawn: boolean;
}

/** The range grows and shrinks this many rows at a time, so a scroll redraws once every few rows. */
export const ROW_STEP = 8;

/** Index of the first row that ends after `position`; the row count when there is none. */
function firstEndingAfter(offsets: readonly number[], position: number): number {
    let low = 0;
    let high = offsets.length - 1;
    while (low < high) {
        const middle = (low + high) >>> 1;
        if (offsets[middle + 1] > position) high = middle;
        else low = middle + 1;
    }
    return low;
}

/**
 * The rows that touch the band from `from` to `to`, widened to whole steps. `offsets` holds each
 * row's top and, last, the total height; the band is measured from the group's first row.
 */
export function rowsInBand(offsets: readonly number[], from: number, to: number): RowSpan {
    const count = offsets.length - 1;
    if (count === 0 || to <= 0 || from >= offsets[count]) return { start: 0, end: 0 };
    const first = firstEndingAfter(offsets, from);
    const last = Math.min(count - 1, firstEndingAfter(offsets, to));
    return {
        start: Math.floor(first / ROW_STEP) * ROW_STEP,
        end: Math.min(count, Math.ceil((last + 1) / ROW_STEP) * ROW_STEP),
    };
}

/**
 * A group's rows as runs, top to bottom: the drawn span, single rows that stay drawn wherever
 * they are (`kept`), and the gaps between them.
 */
export function rowRuns(count: number, span: RowSpan, kept: (index: number) => boolean): RowRun[] {
    const runs: RowRun[] = [];
    for (let index = 0; index < count; index++) {
        const drawn = (index >= span.start && index < span.end) || kept(index);
        const last = runs[runs.length - 1];
        if (last?.drawn === drawn) last.end = index + 1;
        else runs.push({ start: index, end: index + 1, drawn });
    }
    return runs;
}
