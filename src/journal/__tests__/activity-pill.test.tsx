/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { readFileSync } from "node:fs";
import { join } from "node:path";
import postcss, { type AtRule, type Rule } from "postcss";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ActivityText, activityElapsed, useActivityNow } from "../new/chats/ChatScreen";
import { ActivityDots, WorkingIndicator } from "../tracker/working";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const START = Date.parse("2026-06-10T10:42:00Z");
let root: Root;
let container: HTMLDivElement;
let hidden: boolean;

beforeEach(() => {
    jest.useFakeTimers({ now: START });
    hidden = false;
    jest.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
});

afterEach(() => {
    act(() => root.unmount());
    container.remove();
    jest.restoreAllMocks();
    jest.useRealTimers();
});

function visibility(value: boolean): void {
    act(() => {
        hidden = value;
        document.dispatchEvent(new Event("visibilitychange"));
    });
}

function advance(ms: number): void {
    act(() => jest.advanceTimersByTime(ms));
}

describe("new activity pill", () => {
    it.each([
        [0, "0 s"],
        [1, "1 s"],
        [12, "12 s"],
        [59, "59 s"],
        [60, "1 min"],
        [65, "1 min"],
        [3600, "60 min"],
    ])("formats %i seconds as %s", (seconds, text) => {
        expect(activityElapsed(seconds)).toBe(text);
    });

    it("uses the known action start, ticks, and resets on the next step", () => {
        act(() => root.render(<ActivityText text="Reading…" since={START - 12000} />));
        expect(container.textContent).toBe("Reading · 12 s");
        advance(1000);
        expect(container.textContent).toBe("Reading · 13 s");
        advance(47000);
        expect(container.textContent).toBe("Reading · 1 min");
        act(() => root.render(<ActivityText text="Searching…" since={Date.now()} />));
        expect(container.textContent).toBe("Searching · 0 s");
        advance(1000);
        expect(container.textContent).toBe("Searching · 1 s");
    });

    it("starts a fresh fallback clock when the verb changes", () => {
        act(() => root.render(<ActivityText text="Thinking…" />));
        expect(container.textContent).toBe("Thinking · 0 s");
        advance(2000);
        expect(container.textContent).toBe("Thinking · 2 s");
        act(() => root.render(<ActivityText text="Working…" />));
        expect(container.textContent).toBe("Working · 0 s");
        advance(1000);
        expect(container.textContent).toBe("Working · 1 s");
    });

    it("shares one timer, pauses when hidden, catches up on resume and stops when idle", () => {
        function StepClock(): React.ReactElement {
            const now = useActivityNow();
            return <span>{now}</span>;
        }
        expect(jest.getTimerCount()).toBe(0);
        visibility(true);
        act(() =>
            root.render(
                <>
                    <ActivityText text="Reading…" since={START} />
                    <StepClock />
                </>,
            ),
        );
        expect(jest.getTimerCount()).toBe(0);
        advance(12000);
        visibility(false);
        expect(jest.getTimerCount()).toBe(1);
        expect(container.querySelector(".mn_ActivityText")?.textContent).toBe("Reading · 12 s");
        advance(1000);
        expect(container.querySelector(".mn_ActivityText")?.textContent).toBe("Reading · 13 s");
        visibility(true);
        expect(jest.getTimerCount()).toBe(0);
        advance(9000);
        expect(container.querySelector(".mn_ActivityText")?.textContent).toBe("Reading · 13 s");
        visibility(false);
        expect(container.querySelector(".mn_ActivityText")?.textContent).toBe("Reading · 22 s");
        expect(jest.getTimerCount()).toBe(1);
        act(() => root.render(<ActivityText text="Reading…" since={START} />));
        expect(jest.getTimerCount()).toBe(1);
        act(() => root.render(null));
        expect(jest.getTimerCount()).toBe(0);
        visibility(true);
        visibility(false);
        expect(jest.getTimerCount()).toBe(0);
    });
});

describe("activity pill dot wave", () => {
    const css = postcss.parse(readFileSync(join(__dirname, "../new/composer.pcss"), "utf8"));
    const DOT = '[data-look="new"] .mn_ActivityDots > i';
    const decls = (selector: string, inReducedMotion: boolean): Record<string, string> => {
        const out: Record<string, string> = {};
        css.walkRules((rule: Rule) => {
            const media = rule.parent?.type === "atrule" ? (rule.parent as AtRule).params : "";
            if (rule.selector !== selector || media.includes("reduced-motion") !== inReducedMotion) return;
            rule.walkDecls((d) => {
                out[d.prop] = d.value;
            });
        });
        return out;
    };

    it("renders three decorative dots, in the chat pill and the item's floating pill", () => {
        act(() => root.render(<ActivityDots />));
        const dots = container.querySelector(".mn_ActivityDots");
        expect(dots?.getAttribute("aria-hidden")).toBe("true");
        expect(dots?.querySelectorAll(":scope > i")).toHaveLength(3);
        act(() => root.render(<WorkingIndicator label="Working" floating />));
        expect(container.querySelectorAll(".mj_TrackerWorking > .mn_ActivityDots > i")).toHaveLength(3);
        expect(container.textContent).toBe("Working");
        act(() => root.render(<WorkingIndicator label={null} floating />));
        expect(container.querySelector(".mn_ActivityDots")).toBeNull();
    });

    it("bobs the dots in a 1.1 s wave, 0.14 s apart, moving only transform and opacity", () => {
        expect(decls(DOT, false)).toMatchObject({
            animation: "mn-activity-wave 1.1s ease-in-out infinite",
            "will-change": "transform, opacity",
            opacity: "0.45",
            background: "var(--matron-status-working)",
        });
        expect(decls(`${DOT}:nth-child(2)`, false)["animation-delay"]).toBe("0.14s");
        expect(decls(`${DOT}:nth-child(3)`, false)["animation-delay"]).toBe("0.28s");
        const animated = new Set<string>();
        css.walkAtRules("keyframes", (at) => {
            if (at.params === "mn-activity-wave") at.walkDecls((d) => void animated.add(d.prop));
        });
        expect([...animated].sort()).toEqual(["opacity", "transform"]);
    });

    it("holds still under reduced motion, stepping the dots' opacity 1, .65, .35", () => {
        expect(decls(DOT, true)).toEqual({ animation: "none", opacity: "1" });
        expect(decls(`${DOT}:nth-child(2)`, true)).toEqual({ opacity: "0.65" });
        expect(decls(`${DOT}:nth-child(3)`, true)).toEqual({ opacity: "0.35" });
    });
});
