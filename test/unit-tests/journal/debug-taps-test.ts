/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { installDebugTaps } from "../../../src/journal/debug-taps";

it("redacts non-app IDs and classes from both tap target and hit element", () => {
    jest.useFakeTimers();
    const target = document.createElement("a");
    target.id = "user-content-fnref-example-label";
    target.className = "mj_Link markdown-example-label mn_Link";
    const hit = document.createElement("code");
    hit.id = "mj_Code";
    hit.className = "language-example-label mx_Code mn_Code";
    document.body.append(target, hit);
    const original = Object.getOwnPropertyDescriptor(document, "elementFromPoint");
    Object.defineProperty(document, "elementFromPoint", { configurable: true, value: () => hit });
    const listeners = jest.spyOn(window, "addEventListener");
    try {
        installDebugTaps();
        target.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 10, clientY: 20 }));
        jest.runOnlyPendingTimers();
        const output = document.getElementById("matron-debug-taps")?.textContent;
        expect(output).toContain("target=a#….mj_Link.….mn_Link hit=code#mj_Code.….mx_Code.mn_Code");
        expect(output).not.toContain("example-label");
    } finally {
        for (const [type, listener, options] of listeners.mock.calls)
            window.removeEventListener(type, listener, options);
        listeners.mockRestore();
        if (original) Object.defineProperty(document, "elementFromPoint", original);
        else Reflect.deleteProperty(document, "elementFromPoint");
        target.remove();
        hit.remove();
        document.getElementById("matron-debug-taps")?.remove();
        jest.useRealTimers();
    }
});
