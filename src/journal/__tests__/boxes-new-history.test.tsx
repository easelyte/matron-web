/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import { JournalApiError } from "../api";
import { MatronJournalClient } from "../client";
import { BoxesScreen } from "../new/boxes/BoxesScreen";
import { BoxesMount } from "../new/boxes/BoxesMount";
import { boxRow } from "../new/boxes/model";
import {
    barsLabel,
    historyRows,
    parseUsageHistory,
    readUsageHistory,
    resetUsageHistoryCache,
    shortDate,
    USAGE_HISTORY_CACHE_MS,
    type UsageHistory,
} from "../new/boxes/history";
import type { ClientState } from "../types";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const WEEK = 7 * 86_400_000;
// Noon UTC, so local month/day labels do not depend on the test machine's zone.
const RESET = Date.UTC(2026, 11, 7, 12);
const NOW = RESET - 2 * 86_400_000;
const iso = (ms: number): string => new Date(ms).toISOString();

/** Finished weeks counted back from the week in progress (1 = the week before it). */
const windows = (unused: Record<number, number>) =>
    Object.entries(unused).map(([back, u]) => ({
        resets_at: iso(RESET - Number(back) * WEEK),
        percent: 100 - u,
        unused: u,
        peak: 100 - u,
        first_at: 0,
        last_at: 0,
    }));

const wire = {
    now: NOW,
    weeks: 12,
    accounts: [
        {
            key: "claude:login:alice@example.com",
            agent: "claude",
            email: "alice@example.com",
            boxes: ["box-a", "box-b"],
            meters: [
                {
                    id: "week_fable",
                    label: "Week (Fable)",
                    primary: false,
                    windows: windows({ 1: 90 }),
                    average_unused: 90,
                },
                {
                    id: "week_all",
                    label: "Week (all models)",
                    primary: true,
                    current: { resets_at: iso(RESET), percent: 61, unused: 39, as_of: NOW },
                    // Only three finished weeks on record (week 2 back has none).
                    windows: windows({ 1: 22, 3: 10, 12: 40 }),
                    average_unused: 24,
                },
            ],
        },
        {
            key: "codex:device:3:1",
            agent: "codex",
            boxes: ["box-c"],
            meters: [
                {
                    id: "codex:codex:secondary",
                    label: "Codex · Weekly",
                    primary: true,
                    windows: windows({ 1: 70, 2: 60 }),
                    average_unused: 65,
                },
                // Nothing to show: dropped.
                { id: "codex:other", label: "Codex · Other", primary: false, windows: [] },
            ],
        },
        { key: "bad", agent: "other", boxes: [], meters: [] },
    ],
};

describe("parseUsageHistory", () => {
    it("reads accounts and meters, newest week first, and drops what it cannot read", () => {
        const history = parseUsageHistory(wire)!;
        expect(history.accounts.map((a) => a.key)).toEqual(["claude:login:alice@example.com", "codex:device:3:1"]);
        const week = history.accounts[0].meters[1];
        expect(week).toMatchObject({ id: "week_all", primary: true, averageUnused: 24 });
        expect(week.current).toEqual({ resetsAt: RESET, unused: 39 });
        expect(week.windows.map((w) => w.unused)).toEqual([22, 10, 40]);
        expect(history.accounts[1].email).toBeNull();
    });

    it("is null for something that is not a history", () => {
        expect(parseUsageHistory(null)).toBeNull();
        expect(parseUsageHistory({ accounts: "x" })).toBeNull();
        expect(parseUsageHistory({ accounts: [] })).toEqual({ weeks: 12, accounts: [] });
    });
});

describe("historyRows", () => {
    const rows = historyRows(parseUsageHistory(wire)!, NOW);

    it("gives one row per account and meter, headline first, named by login or box", () => {
        expect(rows.map((r) => r.title)).toEqual([
            "Claude · alice@example.com",
            "Fable · Claude · alice@example.com",
            "Codex · box-c",
        ]);
        expect(rows[0].sub).toBe("2 boxes on one login: box-a, box-b");
        expect(rows[2].sub).toBe("box-c");
        expect(rows.map((r) => r.average)).toEqual([24, 90, 65]);
        expect(rows.map((r) => r.level)).toEqual(["low", "high", "high"]);
    });

    it("pairs weeks by order: newest finished week next to this one, gaps only at the old end", () => {
        const bars = rows[0].bars;
        expect(bars).toHaveLength(13);
        expect(bars.map((b) => b.unused)).toEqual([
            null,
            null,
            null,
            null,
            null,
            null,
            null,
            null,
            null,
            40,
            10,
            22,
            39,
        ]);
        // Two days before the reset: five of seven days gone, 61% used.
        expect(bars[12]).toMatchObject({
            current: true,
            used: 61,
            elapsed: 71,
            title: "Week in progress: 61% used of 71% elapsed",
        });
        const lastStart = shortDate(RESET - 2 * WEEK);
        expect(bars[11].title).toBe(`Week of ${lastStart}: 22% unused`);
        expect(bars[10].title).toBe(`Week of ${shortDate(RESET - 4 * WEEK)}: 10% unused`);
        // A gap is dated a whole week before the oldest reading.
        expect(bars[8].title).toBe(`Week of ${shortDate(RESET - 14 * WEEK)}: no reading`);
        expect(bars.map((b) => b.axis !== null)).toEqual([
            true,
            false,
            false,
            true,
            false,
            false,
            true,
            false,
            false,
            true,
            false,
            false,
            false,
        ]);
        expect(barsLabel(rows[0])).toContain(`${lastStart} 22%. Week in progress: 61% used of 71% elapsed.`);
    });

    it("keeps every week when the reset time moved", () => {
        // Twelve finished weeks whose resets sit four days off this week's (the plan's reset moved).
        const shifted = {
            accounts: [
                {
                    key: "claude:login:bob@example.com",
                    agent: "claude",
                    email: "bob@example.com",
                    boxes: ["box-b"],
                    meters: [
                        {
                            id: "week_all",
                            label: "Week (all models)",
                            primary: true,
                            current: { resets_at: iso(RESET), unused: 80 },
                            windows: Array.from({ length: 12 }, (_, i) => ({
                                resets_at: iso(RESET - (i + 1) * WEEK - 4 * 86_400_000),
                                unused: i + 1,
                            })),
                            average_unused: 6,
                        },
                    ],
                },
            ],
        };
        const bars = historyRows(parseUsageHistory(shifted)!, NOW)[0].bars;
        expect(bars.map((b) => b.unused)).toEqual([12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 80]);
    });

    it("the week in progress at its start reads as barely used, not as a good week", () => {
        const fresh = {
            accounts: [
                {
                    key: "k",
                    agent: "claude",
                    boxes: ["box-a"],
                    meters: [
                        {
                            id: "week_all",
                            label: "Week",
                            primary: true,
                            current: { resets_at: iso(NOW + WEEK - 86_400_000), unused: 95 },
                            windows: [],
                        },
                    ],
                },
            ],
        };
        const now = historyRows(parseUsageHistory(fresh)!, NOW)[0].bars[12];
        expect(now).toMatchObject({ used: 5, elapsed: 14, title: "Week in progress: 5% used of 14% elapsed" });
    });

    it("anchors on the last finished week when there is no week in progress", () => {
        const bars = rows[2].bars;
        expect(bars.slice(-3).map((b) => b.unused)).toEqual([60, 70, null]);
        expect(bars[12]).toMatchObject({ title: "Week in progress: no reading yet", used: null, elapsed: null });
    });
});

describe("the Usage history tab", () => {
    let container: HTMLDivElement;
    let root: Root;
    beforeEach(() => {
        container = document.createElement("div");
        document.body.append(container);
        root = createRoot(container);
    });
    afterEach(() => {
        act(() => root.unmount());
        document.body.innerHTML = "";
    });
    const tab = (name: string): HTMLButtonElement =>
        [...container.querySelectorAll<HTMLButtonElement>("[role='tab']")].find((b) => b.textContent === name)!;
    const flush = () =>
        act(async () => {
            await new Promise((r) => setTimeout(r, 0));
        });

    it("has no tabs without a loader", () => {
        act(() => root.render(<BoxesScreen rows={[]} />));
        expect(container.querySelector("[role='tablist']")).toBeNull();
    });

    it("reads the history once each time the tab is opened, and draws its rows", async () => {
        const load = jest.fn().mockResolvedValue(parseUsageHistory(wire) as UsageHistory);
        act(() => root.render(<BoxesScreen rows={[]} loadHistory={load} now={NOW} />));
        expect(tab("Now").getAttribute("aria-selected")).toBe("true");
        expect(load).not.toHaveBeenCalled();
        act(() => tab("Usage history").click());
        expect(container.textContent).toContain("Loading usage history…");
        await flush();
        expect(load).toHaveBeenCalledTimes(1);
        const items = container.querySelectorAll(".mn_BxHist_row");
        expect(items).toHaveLength(3);
        expect(items[0].textContent).toContain("Claude · alice@example.com");
        expect(items[0].textContent).toContain("24%average unused");
        expect(items[0].textContent).not.toContain("High waste");
        expect(items[1].className).toContain("mn_BxHist_high");
        // High waste is said in words, not by colour alone.
        expect(items[1].querySelector(".mn_BxHist_avg")!.textContent).toBe("90%average unusedHigh waste");
        expect(items[0].querySelectorAll(".mn_BxHist_bar")).toHaveLength(13);
        // The week in progress: used so far, with a line at the share of the week gone by.
        const current = items[0].querySelector(".mn_BxHist_bar_now")!;
        expect(current.querySelector("i")!.getAttribute("style")).toContain("height: 61%");
        expect(current.querySelector(".mn_BxHist_elapsed")!.getAttribute("style")).toContain("bottom: 71%");
        expect(current.getAttribute("title")).toBe("Week in progress: 61% used of 71% elapsed");
        expect(items[0].querySelector(".mn_BxHist_axis")!.lastElementChild!.textContent).toBe("so far");
        expect(container.querySelector(".mn_BxHist > .mn_BxNote")!.textContent).toContain(
            "The average covers finished weeks only.",
        );
        expect(items[0].querySelector("[role='img']")!.getAttribute("aria-label")).toMatch(/^Unused per week/);
        act(() => tab("Now").click());
        act(() => tab("Usage history").click());
        await flush();
        expect(load).toHaveBeenCalledTimes(2);
    });

    it("says when the journal has no history, and offers a retry on a failure", async () => {
        const unsupported = jest.fn().mockResolvedValue("unsupported");
        act(() => root.render(<BoxesScreen rows={[]} loadHistory={unsupported} initialTab="history" />));
        await flush();
        expect(container.querySelector("[role='alert']")!.textContent).toBe(
            "This journal does not keep usage history.",
        );
        expect(container.querySelector("[role='alert'] button")).toBeNull();

        const failing = jest
            .fn()
            .mockRejectedValueOnce(new Error("offline"))
            .mockResolvedValue({ weeks: 12, accounts: [] });
        act(() => root.render(<BoxesScreen key="b" rows={[]} loadHistory={failing} initialTab="history" />));
        await flush();
        expect(container.querySelector("[role='alert']")!.textContent).toContain(
            "Couldn't load the usage history: offline",
        );
        await act(async () => container.querySelector<HTMLButtonElement>("[role='alert'] button")!.click());
        await flush();
        expect(failing).toHaveBeenCalledTimes(2);
        // Opening the tab may use a cached answer; Try again asks afresh.
        expect(failing.mock.calls[0]).toEqual([undefined]);
        expect(failing.mock.calls[1]).toEqual([{ fresh: true }]);
        expect(container.textContent).toContain("No weekly usage recorded yet");
    });

    it("is a set of ARIA tabs: one tab stop, arrow keys, Home and End, each tab controls its panel", async () => {
        const load = jest.fn().mockResolvedValue({ weeks: 12, accounts: [] });
        const row = boxRow(
            { device_id: 1, kind: "agent", name: "box-a", connected: true, is_self: false },
            undefined,
            undefined,
            NOW,
        );
        act(() => root.render(<BoxesScreen rows={[row]} loadHistory={load} now={NOW} />));
        const now = tab("Now");
        const hist = tab("Usage history");
        expect(container.querySelector("[role='tablist']")!.getAttribute("aria-label")).toBe("Boxes view");
        expect([now.tabIndex, hist.tabIndex]).toEqual([0, -1]);
        const panel = (): Element => container.querySelector("[role='tabpanel']")!;
        expect(panel().id).toBe(now.getAttribute("aria-controls"));
        expect(panel().getAttribute("aria-labelledby")).toBe(now.id);
        expect(panel().querySelector("table")).not.toBeNull();
        now.focus();
        await act(async () => now.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
        await flush();
        expect(tab("Usage history").getAttribute("aria-selected")).toBe("true");
        expect(document.activeElement).toBe(tab("Usage history"));
        expect([tab("Now").tabIndex, tab("Usage history").tabIndex]).toEqual([-1, 0]);
        expect(panel().id).toBe(tab("Usage history").getAttribute("aria-controls"));
        await act(async () =>
            tab("Usage history").dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true })),
        );
        expect(tab("Now").getAttribute("aria-selected")).toBe("true");
        await act(async () =>
            tab("Now").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })),
        );
        await flush();
        expect(tab("Usage history").getAttribute("aria-selected")).toBe("true");
        await act(async () =>
            tab("Usage history").dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true })),
        );
        expect(tab("Usage history").getAttribute("aria-selected")).toBe("true");
    });

    it("maps the journal's 404 to unsupported in the mount", async () => {
        const usageHistory = jest.fn().mockRejectedValue(new JournalApiError("not found", 404));
        const state = { boxStatuses: {} } as unknown as Pick<ClientState, "boxStatuses" | "boxDefaults">;
        act(() =>
            root.render(<BoxesMount devices={[]} error={null} state={state} now={NOW} usageHistory={usageHistory} />),
        );
        act(() => tab("Usage history").click());
        await flush();
        expect(usageHistory).toHaveBeenCalledTimes(1);
        expect(container.textContent).toContain("This journal does not keep usage history.");
    });
});

describe("the usage history cache", () => {
    let session = 1;
    const sessionOf = (): number => session;
    beforeEach(() => {
        session = 1;
        resetUsageHistoryCache();
    });
    afterEach(() => jest.useRealTimers());

    const reader = (): jest.Mock => {
        const read: jest.Mock = jest.fn().mockImplementation(async () => ({ accounts: [], n: read.mock.calls.length }));
        return read;
    };

    it("reuses an answer for ten minutes, unless asked for a fresh one", async () => {
        jest.useFakeTimers({ now: NOW });
        const read = reader();
        expect(await readUsageHistory(read, sessionOf)).toEqual({ accounts: [], n: 1 });
        jest.setSystemTime(NOW + USAGE_HISTORY_CACHE_MS - 1);
        expect(await readUsageHistory(read, sessionOf)).toEqual({ accounts: [], n: 1 });
        expect(read).toHaveBeenCalledTimes(1);
        expect(await readUsageHistory(read, sessionOf, true)).toEqual({ accounts: [], n: 2 });
        expect(read).toHaveBeenCalledTimes(2);
        jest.setSystemTime(NOW + 2 * USAGE_HISTORY_CACHE_MS);
        expect(await readUsageHistory(read, sessionOf)).toEqual({ accounts: [], n: 3 });
        expect(USAGE_HISTORY_CACHE_MS).toBe(10 * 60_000);
    });

    it("does not keep a failure, and does not carry an answer into another session", async () => {
        const read = reader();
        read.mockRejectedValueOnce(new Error("offline"));
        await expect(readUsageHistory(read, sessionOf)).rejects.toThrow("offline");
        await readUsageHistory(read, sessionOf);
        expect(read).toHaveBeenCalledTimes(2);
        // Signed out and in again (a new session): its own read.
        session = 2;
        const other = jest.fn().mockResolvedValue({ accounts: ["other"] });
        expect(await readUsageHistory(other, sessionOf)).toEqual({ accounts: ["other"] });
    });

    it("drops an answer that arrives after sign-out", async () => {
        const read = jest.fn().mockImplementation(async () => {
            session = 2;
            return { accounts: ["stale"] };
        });
        await readUsageHistory(read, sessionOf);
        const next = jest.fn().mockResolvedValue({ accounts: [] });
        await readUsageHistory(next, sessionOf);
        expect(next).toHaveBeenCalledTimes(1);
    });

    it("rejects when signed out", async () => {
        await expect(new MatronJournalClient().usageHistory()).rejects.toThrow("Not signed in.");
    });
});
