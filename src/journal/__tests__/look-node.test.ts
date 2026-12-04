/**
 * @jest-environment node
 */
/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// The look switch is imported by the tracker pane, so it must load where there is no window (a
// server render, a node test) and fall back to the default look there.
describe("look switch without a window", () => {
    it("loads, reads the default look, and saves without throwing", () => {
        expect(typeof window).toBe("undefined");
        jest.isolateModules(() => {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const look = require("../look") as typeof import("../look");
            expect(look.getLook("for-you")).toBe("current");
            expect(() => look.setLook("for-you", "new")).not.toThrow();
            expect(look.getLook("for-you")).toBe("new");
        });
    });
});
