/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act } from "react";
import { createRoot } from "react-dom/client";
import { BackHistoryContext, DetailBack, recordVisit, recentVisits, type Visit } from "../new/shell/BackHistory";

const visit = (key: string): Visit => ({ key, title: key, kind: "chat", id: key, room: false, boxLetter: "?" });

it("records the newest visits, dedupes, excludes the current page and caps the menu at five", () => {
    let stack: Visit[] = [];
    for (const key of ["a", "b", "c", "d", "e", "f", "g", "d"]) stack = recordVisit(stack, visit(key));
    expect(recentVisits(stack, "d").map((entry) => entry.key)).toEqual(["g", "f", "e", "c", "b"]);
    expect(recentVisits(stack).map((entry) => entry.key)).toEqual(["d", "g", "f", "e", "c"]);
});

it("a short press goes back, holding for 450ms opens without going back, and a new tap goes back", async () => {
    jest.useFakeTimers();
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const back = jest.fn();
    const choose = jest.fn();
    try {
        await act(async () =>
            root.render(
                <BackHistoryContext.Provider value={{ current: "b", visits: [visit("b"), visit("a")], choose }}>
                    <DetailBack onClick={back}>Back</DetailBack>
                </BackHistoryContext.Provider>,
            ),
        );
        const button = host.querySelector("button")!;
        const event = (name: string) =>
            button.dispatchEvent(new MouseEvent(name, { bubbles: true, button: 0, detail: 1 }));
        await act(async () => {
            event("pointerdown");
            jest.advanceTimersByTime(449);
            event("pointerup");
            event("click");
        });
        expect(back).toHaveBeenCalledTimes(1);
        await act(async () => {
            event("pointerdown");
            jest.advanceTimersByTime(450);
            event("pointerup");
            event("click");
        });
        expect(button.getAttribute("aria-expanded")).toBe("true");
        expect(back).toHaveBeenCalledTimes(1);
        await act(async () => {
            event("pointerdown");
            event("pointerup");
            event("click");
        });
        expect(back).toHaveBeenCalledTimes(2);
        await act(async () => {
            event("contextmenu");
        });
        const recent = document.querySelector<HTMLButtonElement>('[role="menuitem"]')!;
        expect(recent.textContent).toContain("a");
        await act(async () => recent.click());
        expect(choose).toHaveBeenCalledWith(visit("a"));
        expect(back).toHaveBeenCalledTimes(2);
    } finally {
        await act(async () => root.unmount());
        host.remove();
        jest.useRealTimers();
    }
});
