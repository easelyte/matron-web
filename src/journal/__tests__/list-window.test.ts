/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { ROW_STEP, rowRuns, rowsInBand } from "../new/chats/list-window";

const offsets = (count: number, height = 10): number[] => Array.from({ length: count + 1 }, (_, i) => i * height);
const none = (): boolean => false;
const only =
    (...rows: number[]) =>
    (index: number): boolean =>
        rows.includes(index);

describe("rowsInBand", () => {
    it("covers every row that touches the band, in whole steps", () => {
        const span = rowsInBand(offsets(100), 205, 395);
        expect(span).toEqual({ start: 16, end: 40 });
        expect(span.start % ROW_STEP).toBe(0);
    });

    it("draws nothing for a group wholly above or below the band", () => {
        expect(rowsInBand(offsets(10), 100, 500)).toEqual({ start: 0, end: 0 });
        expect(rowsInBand(offsets(10), -500, 0)).toEqual({ start: 0, end: 0 });
        expect(rowsInBand([0], 0, 500)).toEqual({ start: 0, end: 0 });
    });

    it("stops at the group's ends", () => {
        expect(rowsInBand(offsets(10), -300, 500)).toEqual({ start: 0, end: 10 });
        expect(rowsInBand(offsets(100), 955, 2000)).toEqual({ start: 88, end: 100 });
    });

    it("stays the same while the band moves inside one step", () => {
        expect(rowsInBand(offsets(100), 165, 395)).toEqual(rowsInBand(offsets(100), 175, 398));
    });
});

describe("rowRuns", () => {
    it("puts one gap on each side of the drawn rows", () => {
        expect(rowRuns(100, { start: 16, end: 40 }, none)).toEqual([
            { start: 0, end: 16, drawn: false },
            { start: 16, end: 40, drawn: true },
            { start: 40, end: 100, drawn: false },
        ]);
    });

    it("keeps a single far row in its own place", () => {
        expect(rowRuns(100, { start: 40, end: 56 }, only(3))).toEqual([
            { start: 0, end: 3, drawn: false },
            { start: 3, end: 4, drawn: true },
            { start: 4, end: 40, drawn: false },
            { start: 40, end: 56, drawn: true },
            { start: 56, end: 100, drawn: false },
        ]);
    });

    it("joins a kept row that borders or falls inside the drawn rows", () => {
        expect(rowRuns(60, { start: 8, end: 16 }, only(10, 16))).toEqual([
            { start: 0, end: 8, drawn: false },
            { start: 8, end: 17, drawn: true },
            { start: 17, end: 60, drawn: false },
        ]);
    });

    it("copes with a span left over from a longer list, and with nothing to draw", () => {
        expect(rowRuns(10, { start: 8, end: 40 }, only(99))).toEqual([
            { start: 0, end: 8, drawn: false },
            { start: 8, end: 10, drawn: true },
        ]);
        expect(rowRuns(5, { start: 0, end: 0 }, none)).toEqual([{ start: 0, end: 5, drawn: false }]);
        expect(rowRuns(0, { start: 0, end: 0 }, none)).toEqual([]);
    });
});
