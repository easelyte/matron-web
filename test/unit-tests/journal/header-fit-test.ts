/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { phoneHeaderStep } from "../../../src/journal/new/chats/header-fit";

describe("phone header action fit", () => {
    it.each([
        [216, 2],
        [215, 3],
        [180, 3],
        [179, 4],
        [144, 4],
        [143, 5],
    ])("fits %i px of controls at step %i", (available, step) => {
        expect(phoneHeaderStep(available, 36, true, true)).toBe(step);
    });

    it("does not reserve space for absent rooms or compact", () => {
        expect(phoneHeaderStep(180, 36, false, true)).toBe(2);
        expect(phoneHeaderStep(179, 36, false, true)).toBe(4);
        expect(phoneHeaderStep(180, 36, true, false)).toBe(2);
        expect(phoneHeaderStep(179, 36, true, false)).toBe(3);
        expect(phoneHeaderStep(144, 36, false, false)).toBe(2);
        expect(phoneHeaderStep(143, 36, false, false)).toBe(5);
    });
});
