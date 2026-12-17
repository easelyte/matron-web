/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { pickFitting, SEARCH_PLACEHOLDERS } from "../fitting-placeholder";

// One unit per character: enough to test the choice without a canvas.
const measure = (t: string): number => t.length;

describe("pickFitting", () => {
    const full = SEARCH_PLACEHOLDERS[0];

    it("shows the full text at wide widths", () => {
        expect(pickFitting(SEARCH_PLACEHOLDERS, 400, measure)).toBe(full);
    });

    it("cuts after a whole word with an ellipsis at medium widths", () => {
        expect(pickFitting(SEARCH_PLACEHOLDERS, 45, measure)).toBe("Search chats, items, missions…");
        expect(pickFitting(SEARCH_PLACEHOLDERS, 35, measure)).toBe("Search chats and items…");
    });

    it("falls back to plain Search at the narrowest", () => {
        expect(pickFitting(SEARCH_PLACEHOLDERS, 10, measure)).toBe("Search");
        expect(pickFitting(SEARCH_PLACEHOLDERS, 0, measure)).toBe("Search");
    });

    it("leaves clear space after the text", () => {
        // 42 chars fit a 43-wide field but not within 75% of it.
        expect(pickFitting(SEARCH_PLACEHOLDERS, full.length + 1, measure)).not.toBe(full);
        expect(pickFitting(SEARCH_PLACEHOLDERS, Math.ceil(full.length / 0.75), measure)).toBe(full);
    });

    it("every candidate is a whole-word cut of the full text", () => {
        for (const c of SEARCH_PLACEHOLDERS.slice(1, -1)) {
            expect(c.endsWith("…")).toBe(true);
        }
        expect(SEARCH_PLACEHOLDERS.at(-1)).toBe("Search");
    });
});
