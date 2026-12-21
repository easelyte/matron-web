/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import {
    ALWAYS_VISIBLE,
    HEADER_PRIORITY,
    type HeaderItemKey,
    METER_MIN_WIDTH,
    codexWindowMinutes,
    estimateHeaderFit,
    fitHeaderItems,
    headerMeterColumns,
    headerMeterWord,
    observeHeaderFit,
    phoneHeaderStep,
    phoneHiddenItems,
    subtitleTail,
} from "../../../src/journal/new/chats/header-fit";

describe("Coordinator phone header action fit", () => {
    const actions: HeaderItemKey[] = ["tasks", "requests", "gauge", "compact", "find", "media"];

    it.each([
        [252, 6, []],
        [251, 5, ["compact"]],
        [215, 4, ["tasks", "compact"]],
        [179, 3, ["gauge", "tasks", "compact"]],
        [143, 2, ["media", "gauge", "tasks", "compact"]],
        [107, 2, ["media", "gauge", "tasks", "compact"]],
        [0, 2, ["media", "gauge", "tasks", "compact"]],
    ])("fits %i px of controls into %i action slots plus ⋯", (available, step, hidden) => {
        expect(phoneHeaderStep(available, 36)).toBe(step);
        expect(phoneHiddenItems(step, actions)).toEqual(hidden);
    });

    it("gives available actions the slots of absent actions", () => {
        expect(phoneHiddenItems(2, ["find", "media", "gauge", "tasks"])).toEqual(["gauge", "tasks"]);
        expect(phoneHiddenItems(3, ["find", "requests", "tasks", "compact"])).toEqual(["compact"]);
        expect(phoneHiddenItems(4, ["find", "media", "tasks"])).toEqual([]);
    });
});

// The two headers' items, as the design lists them (gauge above Tasks, Find always).
const CHAT: HeaderItemKey[] = [
    "find",
    "gauge",
    "tasks",
    "box",
    "col1",
    "col2",
    "agent",
    "model",
    "folder",
    "media",
    "compact",
    "rooms",
];
const COORDINATOR: HeaderItemKey[] = [
    "find",
    "requests",
    "gauge",
    "tasks",
    "box",
    "col1",
    "col2",
    "agent",
    "model",
    "folder",
    "media",
    "quiet",
];

// A row that fits while its items' widths add up to the room it has.
const widths: Partial<Record<HeaderItemKey, number>> = {
    col1: 150,
    col2: 150,
    box: 40,
    agent: 50,
    model: 70,
    folder: 120,
};
const byWidth =
    (present: HeaderItemKey[], room: number) =>
    (hidden: ReadonlySet<HeaderItemKey>): boolean =>
        present.filter((key) => !hidden.has(key)).reduce((sum, key) => sum + (widths[key] ?? 36), 0) <= room;

describe("desktop header priority", () => {
    it("ranks Your requests and Find, then the gauge above Tasks, the box, the meters and the subtitle", () => {
        const rank = (key: HeaderItemKey): number => HEADER_PRIORITY.indexOf(key);
        expect(rank("find")).toBeLessThan(rank("gauge"));
        expect(rank("requests")).toBeLessThan(rank("gauge"));
        expect(rank("gauge")).toBeLessThan(rank("tasks"));
        expect(rank("tasks")).toBeLessThan(rank("box"));
        expect(rank("box")).toBeLessThan(rank("col1"));
        expect(rank("col1")).toBeLessThan(rank("col2"));
        expect(rank("col2")).toBeLessThan(rank("agent"));
        expect(rank("agent")).toBeLessThan(rank("model"));
        expect(rank("model")).toBeLessThan(rank("folder"));
        expect(rank("folder")).toBeLessThan(rank("media"));
        expect(rank("media")).toBeLessThan(rank("quiet"));
        expect(rank("media")).toBeLessThan(rank("compact"));
        expect(rank("compact")).toBeLessThan(rank("rooms"));
        expect([...ALWAYS_VISIBLE]).toEqual(["find"]);
        expect(METER_MIN_WIDTH).toEqual({ col1: 860, col2: 1000 });
    });

    it("keeps everything when it fits and drops the meter columns by pane width alone", () => {
        expect(fitHeaderItems(CHAT, 1600, () => true)).toEqual([]);
        expect(fitHeaderItems(CHAT, 1000, () => true)).toEqual([]);
        expect(fitHeaderItems(CHAT, 999, () => true)).toEqual(["col2"]);
        expect(fitHeaderItems(CHAT, 860, () => true)).toEqual(["col2"]);
        expect(fitHeaderItems(CHAT, 859, () => true)).toEqual(["col1", "col2"]);
        // A header without a second column has nothing to gate there.
        expect(fitHeaderItems(["find", "col1"], 900, () => true)).toEqual([]);
    });

    it("moves the lowest priority out first and never moves Find", () => {
        expect(fitHeaderItems(CHAT, 1600, () => false)).toEqual(
            CHAT.filter((key) => key !== "find").sort(
                (a, b) => HEADER_PRIORITY.indexOf(a) - HEADER_PRIORITY.indexOf(b),
            ),
        );
        let calls = 0;
        const hidden = fitHeaderItems(CHAT, 1600, () => ++calls > 3);
        expect(hidden).toEqual(["media", "compact", "rooms"]);
        expect(fitHeaderItems(COORDINATOR, 1600, (set) => set.size >= 2)).toEqual(["media", "quiet"]);
    });

    it("keeps an item whose panel is open, moving the others out around it", () => {
        const keep = new Set<HeaderItemKey>(["gauge"]);
        expect(fitHeaderItems(CHAT, 1600, () => false, keep)).not.toContain("gauge");
        // Without room for Gauge, everything else but Find leaves and Gauge stays.
        expect(fitHeaderItems(CHAT, 1600, (set) => set.size >= 11)).toContain("gauge");
        expect(fitHeaderItems(CHAT, 1600, (set) => set.size >= 11, keep)).toEqual([
            "tasks",
            "box",
            "col1",
            "col2",
            "agent",
            "model",
            "folder",
            "media",
            "compact",
            "rooms",
        ]);
        // A kept meter column stays below its pane width too.
        expect(fitHeaderItems(CHAT, 859, () => true, new Set<HeaderItemKey>(["col1"]))).toEqual(["col2"]);
    });

    it.each([
        ["chat", CHAT],
        ["Coordinator", COORDINATOR],
    ])("keeps a strict prefix of the priority as the %s row's room shrinks", (_name, present) => {
        const order = HEADER_PRIORITY.filter((key) => present.includes(key));
        let previous = new Set<HeaderItemKey>();
        for (let room = 1200; room >= 0; room -= 7) {
            // Above the meter gates, so only the room decides.
            const hidden = new Set(fitHeaderItems(present, 1600, byWidth(present, room)));
            expect(hidden.has("find")).toBe(false);
            // What leaves stays out at every narrower width.
            for (const key of previous) expect(hidden.has(key)).toBe(true);
            previous = hidden;
            // Find is locked in the row; everything else is a prefix of the order.
            const movable = order.filter((key) => key !== "find");
            const shown = movable.filter((key) => !hidden.has(key));
            expect(shown).toEqual(movable.slice(0, shown.length));
        }
        expect(previous).toEqual(new Set(order.filter((key) => key !== "find")));
    });

    it("keeps the Coordinator's Your requests while Tasks and the gauge leave", () => {
        const hidden = fitHeaderItems(COORDINATOR, 360, byWidth(COORDINATOR, 3 * 36));
        expect(hidden).not.toContain("requests");
        expect(hidden).toContain("tasks");
        expect(hidden).not.toContain("find");
    });

    it("ends the subtitle at its last field still shown", () => {
        expect(subtitleTail(CHAT, new Set())).toBe("folder");
        expect(subtitleTail(CHAT, new Set(["folder"]))).toBe("model");
        expect(subtitleTail(CHAT, new Set(["agent", "model", "folder"]))).toBe("box");
        expect(subtitleTail(["find", "box", "model"], new Set())).toBe("model");
        expect(subtitleTail(CHAT, new Set(["box", "agent", "model", "folder"]))).toBeUndefined();
    });
});

describe("desktop header estimate", () => {
    const estimate = (width: number, present = CHAT) =>
        estimateHeaderFit(width, {
            present,
            title: "Port the digest prompt to v2 and rerun the eval",
            parts: { box: "box-a", agent: "Claude", model: "Opus · high", folder: "~/work/studio-digest" },
        });

    it("follows the same order and gates as the measured fit, and narrows monotonically", () => {
        expect(estimate(1600).hidden).toEqual([]);
        expect(estimate(999).hidden).toContain("col2");
        expect(estimate(859).hidden).toEqual(expect.arrayContaining(["col1", "col2"]));
        let previous: readonly HeaderItemKey[] = [];
        for (let width = 1600; width >= 300; width -= 10) {
            const { hidden, tail } = estimate(width);
            expect(hidden).not.toContain("find");
            for (const key of previous) expect(hidden).toContain(key);
            previous = hidden;
            if (tail) expect(hidden).not.toContain(tail);
        }
        expect(estimate(360).hidden).toEqual(expect.arrayContaining(["rooms", "compact", "media", "folder"]));
    });

    it("cuts the folder to its preview before it leaves", () => {
        const wide = estimate(1600);
        expect(wide.tail).toBe("folder");
        const cut = [...Array(1300).keys()]
            .map((n) => 300 + n)
            .find((width) => !estimate(width).hidden.includes("folder"));
        expect(estimate(cut!).tail).toBe("folder");
        expect(estimate(cut! - 1).tail).not.toBe("folder");
    });
});

describe("header meter columns", () => {
    const at = (id: string, label: string, percent: number) => ({ id, label, percent });
    const context = { id: "context", label: "context", percent: 41 };
    const host = [at("host_cpu", "host CPU", 34), at("host_ram", "host RAM", 62)];

    it("reads Claude's Context over the session window and Week over the model's week, by id", () => {
        const [first, second] = headerMeterColumns(
            [
                context,
                at("week_fable", "Week (Fable)", 18),
                at("week_opus", "Week (Opus)", 22),
                at("week_all", "Week (all models)", 63),
                at("session", "Session", 34),
                ...host,
            ],
            [],
            false,
            "claude-opus-4",
        );
        expect(first.map((meter) => meter.id)).toEqual(["context", "session"]);
        expect(second.map((meter) => meter.id)).toEqual(["week_all", "week_opus"]);
        expect([...first, ...second].map(headerMeterWord)).toEqual(["Context", "5h", "Week", null]);
    });

    it("leaves the 5-hour cell empty without a session window and falls back to the first model week", () => {
        const [first, second] = headerMeterColumns(
            [context, at("week_all", "Week (all models)", 63), at("week_fable", "Week (Fable)", 18)],
            [],
            false,
            "claude-opus",
        );
        expect(first.map((meter) => meter.id)).toEqual(["context"]);
        expect(second.map((meter) => meter.id)).toEqual(["week_all", "week_fable"]);
    });

    it("does not take a meter from its label text", () => {
        const [first, second] = headerMeterColumns(
            [context, at("other", "Session (5-hour)", 40), at("week_other_thing", "Week (all models)", 50)],
            [],
            false,
        );
        expect(first.map((meter) => meter.id)).toEqual(["context"]);
        expect(second.map((meter) => meter.id)).toEqual(["week_other_thing"]);
    });

    it("reads a Codex box's 5-hour window over Context and its weekly window alone", () => {
        const lines = [
            at("codex:codex:secondary", "Codex · Weekly", 6),
            at("codex:codex_other:primary", "Other · 5-hour", 90),
            at("codex:codex:primary", "Codex · 5-hour", 52),
            at("week_all", "Week (all models)", 63),
        ];
        const [first, second] = headerMeterColumns([context, ...host], lines, true, "gpt-codex");
        expect(first.map((meter) => meter.id)).toEqual(["context", "codex:codex:primary"]);
        expect(second.map((meter) => meter.id)).toEqual(["codex:codex:secondary"]);
        expect([...first, ...second].map(headerMeterWord)).toEqual(["Context", "5h", "Weekly"]);
    });

    it("leaves a Codex account without a 5-hour window at Context alone", () => {
        const [first, second] = headerMeterColumns([context], [at("codex:codex:primary", "Codex · Weekly", 6)], true);
        expect(first.map((meter) => meter.id)).toEqual(["context"]);
        expect(second.map((meter) => meter.id)).toEqual(["codex:codex:primary"]);
    });

    it("never puts the box vitals in a column", () => {
        const columns = headerMeterColumns([...host], [], false);
        expect(columns).toEqual([[], []]);
    });

    it("decodes a Codex line's window from the bridge's suffix", () => {
        expect(codexWindowMinutes(at("codex:codex:primary", "Codex · 5-hour", 1))).toBe(300);
        expect(codexWindowMinutes(at("codex:codex:primary", "Codex · 90-minute", 1))).toBe(90);
        expect(codexWindowMinutes(at("codex:codex:secondary", "Codex · Weekly", 1))).toBe(10080);
        expect(codexWindowMinutes(at("codex:codex:secondary", "Codex · Secondary", 1))).toBeUndefined();
        expect(codexWindowMinutes(at("session", "Codex · 5-hour", 1))).toBeUndefined();
    });
});

describe("observeHeaderFit", () => {
    afterEach(() => jest.restoreAllMocks());

    it("hands focus to ⋯ when a confirmed phone fit folds the focused action", async () => {
        const frames: FrameRequestCallback[] = [];
        jest.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => frames.push(callback));
        jest.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
        jest.replaceProperty(window, "innerWidth", 430);
        const flush = (): void => {
            for (const callback of frames.splice(0)) callback(0);
        };
        const header = document.createElement("div");
        header.style.padding = "0 30px";
        header.style.columnGap = "20px";
        header.innerHTML =
            '<button class="mj_BackButton"></button>' +
            '<div class="mj_HeaderControls">' +
            '<button data-header-item="requests"></button><button data-header-item="media"></button>' +
            '<button class="mj_HeaderOverflowTrigger"></button></div>';
        document.body.append(header);
        let width = 430;
        jest.spyOn(header, "clientWidth", "get").mockImplementation(() => width);
        const back = header.querySelector<HTMLElement>(".mj_BackButton")!;
        const overflow = header.querySelector<HTMLElement>(".mj_HeaderOverflowTrigger")!;
        jest.spyOn(back, "getBoundingClientRect").mockReturnValue({ width: 44 } as DOMRect);
        jest.spyOn(overflow, "getBoundingClientRect").mockReturnValue({ width: 36 } as DOMRect);
        const media = header.querySelector<HTMLElement>('[data-header-item="media"]')!;
        const setFit = jest.fn((update) => {
            media.hidden = update(undefined).hidden.includes("media");
        });
        const stop = observeHeaderFit(header, setFit);
        try {
            flush();
            expect(media.hidden).toBe(false);
            media.focus();
            width = 320;
            header.append(document.createTextNode(""));
            await Promise.resolve();
            flush();
            expect(media.hidden).toBe(false);
            expect(document.activeElement).toBe(media);
            flush();
            expect(media.hidden).toBe(true);
            expect(document.activeElement).toBe(overflow);
        } finally {
            stop();
            header.remove();
        }
    });

    it("keeps a focused item through a passing layout, and hands focus to ⋯ once it settles", async () => {
        const frames: FrameRequestCallback[] = [];
        jest.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => frames.push(callback));
        jest.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
        const flush = (): void => {
            for (const callback of frames.splice(0)) callback(0);
        };
        const header = document.createElement("div");
        header.innerHTML =
            '<div class="mj_ChatHeader_heading"><span class="mj_ChatHeader_truncated" style="font-size:16px">A title</span></div>' +
            '<button data-header-item="tasks"></button><button data-header-item="media"></button>' +
            '<button class="mj_HeaderOverflowTrigger"></button>';
        document.body.append(header);
        let width = 392;
        jest.spyOn(header, "clientWidth", "get").mockImplementation(() => width);
        // The title gets what the shown buttons (40px each) and 100px of row leave; it needs 16ch (128px).
        const heading = header.querySelector<HTMLElement>(".mj_ChatHeader_heading")!;
        jest.spyOn(heading, "getBoundingClientRect").mockImplementation(() => {
            const shown = header.querySelectorAll("[data-header-item]:not([hidden])").length;
            return { width: width - 100 - 40 * shown } as DOMRect;
        });
        const rangeRect = Range.prototype.getBoundingClientRect;
        Range.prototype.getBoundingClientRect = () => ({ width: 300 }) as DOMRect;
        const media = header.querySelector<HTMLElement>('[data-header-item="media"]')!;
        const narrowFrame = async (): Promise<void> => {
            width = 294;
            heading.append(document.createTextNode(""));
            await Promise.resolve();
            flush();
        };
        const stop = observeHeaderFit(header, jest.fn());
        try {
            flush();
            media.focus();
            // One frame of a narrow layout would move Media into ⋯: it stays, with focus.
            await narrowFrame();
            expect(media.hidden).toBe(false);
            expect(document.activeElement).toBe(media);
            width = 392;
            flush();
            expect(media.hidden).toBe(false);
            expect(document.activeElement).toBe(media);
            // A narrow layout that is still there a frame later moves Media, and focus goes to ⋯.
            await narrowFrame();
            flush();
            expect(media.hidden).toBe(true);
            expect(document.activeElement).toBe(header.querySelector(".mj_HeaderOverflowTrigger"));
        } finally {
            stop();
            header.remove();
            Range.prototype.getBoundingClientRect = rangeRect;
        }
    });

    it("keeps an item with an open panel in the row while the layout stays narrow, then moves it", async () => {
        const frames: FrameRequestCallback[] = [];
        jest.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => frames.push(callback));
        jest.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
        const flush = (): void => {
            for (const callback of frames.splice(0)) callback(0);
        };
        const header = document.createElement("div");
        header.innerHTML =
            '<div class="mj_ChatHeader_heading"><span class="mj_ChatHeader_truncated" style="font-size:16px">A title</span></div>' +
            '<span data-header-item="gauge"><button aria-expanded="true"></button><div class="panel" tabindex="-1"></div></span>' +
            '<button data-header-item="media"></button>' +
            '<button class="mj_HeaderOverflowTrigger"></button>';
        document.body.append(header);
        let width = 392;
        jest.spyOn(header, "clientWidth", "get").mockImplementation(() => width);
        // The title gets what the shown items (40px each) and 100px of row leave; it needs 16ch (128px).
        const heading = header.querySelector<HTMLElement>(".mj_ChatHeader_heading")!;
        jest.spyOn(heading, "getBoundingClientRect").mockImplementation(() => {
            const shown = header.querySelectorAll("[data-header-item]:not([hidden])").length;
            return { width: width - 100 - 40 * shown } as DOMRect;
        });
        const rangeRect = Range.prototype.getBoundingClientRect;
        Range.prototype.getBoundingClientRect = () => ({ width: 300 }) as DOMRect;
        const gauge = header.querySelector<HTMLElement>('[data-header-item="gauge"]')!;
        const media = header.querySelector<HTMLElement>('[data-header-item="media"]')!;
        const panel = gauge.querySelector<HTMLElement>(".panel")!;
        const stop = observeHeaderFit(header, jest.fn());
        try {
            flush();
            panel.focus();
            // No room for any item, over several frames: Gauge's panel is open, so it stays and Media leaves.
            width = 250;
            heading.append(document.createTextNode(""));
            await Promise.resolve();
            flush();
            flush();
            flush();
            expect(gauge.hidden).toBe(false);
            expect(media.hidden).toBe(true);
            expect(document.activeElement).toBe(panel);
            // The panel closes: the row is refitted and Gauge leaves too.
            panel.remove();
            gauge.querySelector("button")!.setAttribute("aria-expanded", "false");
            await Promise.resolve();
            flush();
            flush();
            expect(gauge.hidden).toBe(true);
        } finally {
            stop();
            header.remove();
            Range.prototype.getBoundingClientRect = rangeRect;
        }
    });

    it("refits when the width a fit saw was a passing one", () => {
        const frames: FrameRequestCallback[] = [];
        jest.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => frames.push(callback));
        jest.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
        const flush = (): void => {
            for (const callback of frames.splice(0)) callback(0);
        };
        const header = document.createElement("div");
        header.innerHTML =
            '<div class="mj_ChatHeader_heading"><span class="mj_ChatHeader_truncated" style="font-size:16px">A title</span></div>' +
            '<button data-header-item="tasks"></button><button data-header-item="media"></button>';
        document.body.append(header);
        let width = 294;
        jest.spyOn(header, "clientWidth", "get").mockImplementation(() => width);
        // The title gets what the shown buttons (40px each) and 100px of row leave; it needs 16ch (128px).
        const heading = header.querySelector<HTMLElement>(".mj_ChatHeader_heading")!;
        jest.spyOn(heading, "getBoundingClientRect").mockImplementation(() => {
            const shown = header.querySelectorAll("[data-header-item]:not([hidden])").length;
            return { width: width - 100 - 40 * shown } as DOMRect;
        });
        // jsdom has no Range geometry: the title's natural width is 300px.
        const rangeRect = Range.prototype.getBoundingClientRect;
        Range.prototype.getBoundingClientRect = () => ({ width: 300 }) as DOMRect;
        const setFit = jest.fn();
        const stop = observeHeaderFit(header, setFit);
        try {
            // The fit runs inside a narrow passing layout: Media leaves.
            expect(setFit.mock.calls.at(-1)![0](undefined).hidden).toEqual(["media"]);
            // The header is back to its width before any ResizeObserver report.
            width = 392;
            flush();
            flush();
            expect(setFit.mock.calls.at(-1)![0](undefined).hidden).toEqual([]);
        } finally {
            stop();
            header.remove();
            Range.prototype.getBoundingClientRect = rangeRect;
        }
    });
});
