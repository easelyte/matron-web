/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import { ChannelHeader, ChannelsList, ChannelsScreen } from "../new/channels/ChannelsScreen";
import { channelsFixture } from "../new/channels/fixtures";
import { channelRows, channelsUnread, channelTime, channelTone, isChannel } from "../new/channels/model";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = new Date(2026, 11, 5, 15).getTime();
const { conversations, agents } = channelsFixture(NOW);
const rows = channelRows(conversations, agents);

describe("channels model", () => {
    it("only includes top-level non-UUID conversations without an agent kind", () => {
        expect(isChannel({ id: "box-a-alerts" })).toBe(true);
        expect(isChannel({ id: "ABCDEF00-0000-4000-8000-000000000001" })).toBe(false);
        expect(isChannel({ id: "box-a-alerts", agent_kind: "codex" })).toBe(false);
        expect(isChannel({ id: "box-a-alerts", parent_convo_id: "box-a-digests" })).toBe(false);
        // Ids the journal mints for People, inbound sources and guest rooms are never channels.
        expect(isChannel({ id: "room_0123456789abcdef01234567" })).toBe(false);
        expect(isChannel({ id: "people_0123456789abcdef01234567" })).toBe(false);
        expect(isChannel({ id: "inbound_0123456789abcdef01234567" })).toBe(false);
        // A subagent's id, a room (joined or by title) and the Coordinator are never channels.
        expect(isChannel({ id: "00000000-0000-4000-8000-000000000001:sub:a1" })).toBe(false);
        expect(isChannel({ id: "00000000-0000-4000-8000-000000000001:codex:a1" })).toBe(false);
        expect(isChannel({ id: "box-a-room", participant_convos: ["box-b-room"] })).toBe(false);
        expect(isChannel({ id: "box-a-room", title: "alice \u2194 bob" })).toBe(false);
        expect(isChannel({ id: "box-a-coordinator" }, "box-a-coordinator")).toBe(false);
        expect(isChannel({ id: "box-a-alerts" }, "box-a-coordinator")).toBe(true);
        // A bridge's control conversation is not a channel.
        expect(isChannel({ id: "bridge-box-a" })).toBe(false);
        // The journal's kind, when present, decides: either way, and over the id rule.
        expect(isChannel({ id: "box-a-alerts", kind: null })).toBe(false);
        expect(isChannel({ id: "00000000-0000-4000-8000-000000000009", kind: "channel" })).toBe(true);
        expect(isChannel({ id: "box-a-alerts", kind: "channel" }, "box-a-alerts")).toBe(false);
        expect(isChannel({ id: "box-a-alerts", agent_kind: null, parent_convo_id: null })).toBe(true);
    });

    it.each([
        ["🔴 Failed", "fail"],
        ["🟠 Down", "fail"],
        ["❌ Failed", "fail"],
        ["🟡 Slow", "warn"],
        ["⚠️ Warning", "warn"],
        ["✅ Resolved", "ok"],
        ["Wednesday brief", null],
        ["Status ✅", null],
        ["", null],
    ])("gets the tone of %s", (snippet, tone) => {
        expect(channelTone(snippet!)).toBe(tone);
    });

    it("sorts newest first, resolves sources, and uses the id for ties", () => {
        expect(rows).toEqual([
            {
                id: "box-a-alerts",
                title: "Alerts",
                source: "box-a",
                snippet: "✅ Resolved · The service is responding again",
                tone: "ok",
                at: NOW - 14 * 60_000,
                unread: 2,
            },
            {
                id: "box-a-digests",
                title: "Digests",
                source: "box-a",
                snippet: "Wednesday brief",
                tone: null,
                at: NOW - 6 * 3_600_000,
                unread: 1,
            },
        ]);
        const tied = [
            { ...conversations[1], last_ts: undefined, created_at: NOW },
            { ...conversations[0], last_ts: NOW },
        ];
        expect(channelRows(tied, []).map(({ id, at, source }) => ({ id, at, source }))).toEqual([
            { id: "box-a-alerts", at: NOW, source: null },
            { id: "box-a-digests", at: NOW, source: null },
        ]);
    });

    it("sums only channel unread counts", () => {
        expect(channelsUnread(conversations)).toBe(3);
        expect(channelsUnread([])).toBe(0);
    });

    it("formats relative time and older dates", () => {
        expect(channelTime(NOW - 14 * 60_000, NOW)).toBe("14m");
        expect(channelTime(NOW - 6 * 3_600_000, NOW)).toBe("6h");
        expect(channelTime(NOW - 86_400_000, NOW)).toBe("Yesterday");
        expect(channelTime(new Date(2026, 11, 3, 12).getTime(), NOW, "en-GB")).toBe("3 Dec");
        expect(channelTime(NOW + 1000, NOW)).toBe("0m");
    });
});

describe("channels screen", () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(() => {
        container = document.createElement("div");
        document.body.append(container);
        root = createRoot(container);
    });

    afterEach(() => {
        act(() => root.unmount());
        container.remove();
    });

    function button(selector: string): HTMLButtonElement {
        const element = container.querySelector<HTMLButtonElement>(selector);
        if (!element) throw new Error(`No button matching ${selector}`);
        return element;
    }

    it("renders channel rows with times, badges and tone pills, and opens a row", () => {
        const onOpen = jest.fn();
        act(() =>
            root.render(
                <ChannelsList
                    rows={[
                        { ...rows[0], tone: "fail" },
                        { ...rows[1], tone: "warn" },
                    ]}
                    selectedId={rows[0].id}
                    now={NOW}
                    onOpen={onOpen}
                />,
            ),
        );
        expect(container.querySelector("h1")?.textContent).toBe("Channels");
        const alert = button('[data-channel="box-a-alerts"]');
        expect(alert.getAttribute("aria-current")).toBe("page");
        expect(alert.textContent).toContain("Channel · box-a");
        expect(alert.textContent).toContain(rows[0].snippet);
        expect(alert.textContent).toContain("14m");
        // The unread count is in the row's name (screen-reader text); the badge itself is hidden.
        expect(alert.querySelector(".mj_SrOnly")?.textContent).toBe(", 2 unread,");
        expect(alert.querySelector(".mn_ChUnread")?.getAttribute("aria-hidden")).toBe("true");
        expect(alert.querySelector('[data-tone="fail"]')?.textContent).toBe("Failing");
        const digest = button('[data-channel="box-a-digests"]');
        expect(digest.hasAttribute("aria-current")).toBe(false);
        expect(digest.querySelector('[data-tone="warn"]')?.textContent).toBe("Warning");
        act(() => digest.click());
        expect(onOpen).toHaveBeenCalledWith("box-a-digests");
        expect(container.textContent).toContain("Channels carry alerts and digests from your agents.");
    });

    it("renders the empty list", () => {
        act(() => root.render(<ChannelsList rows={[]} selectedId={null} now={NOW} onOpen={jest.fn()} />));
        expect(container.textContent).toContain(
            "No channels yet. Channels carry alerts and digests from your agents' scripts.",
        );
        expect(container.querySelector("button")).toBeNull();
    });

    it("renders a header with the bell slot and an optional back control", () => {
        const onBack = jest.fn();
        act(() =>
            root.render(<ChannelHeader row={rows[0]} onBack={onBack} bell={<button type="button" data-bell />} />),
        );
        expect(container.querySelector("h1")?.textContent).toBe("Alerts");
        expect(container.querySelector(".mn_ChHeaderMeta")?.textContent).toContain("box-a");
        expect(container.querySelector("[data-bell]")).not.toBeNull();
        act(() => button('[aria-label="Back to Channels"]').click());
        expect(onBack).toHaveBeenCalledTimes(1);
        act(() => root.render(<ChannelHeader row={rows[0]} />));
        expect(container.querySelector('[aria-label="Back to Channels"]')).toBeNull();
        expect(container.querySelector("[data-bell]")).toBeNull();
    });

    it("switches the responsive screen state and renders the supplied detail", () => {
        act(() =>
            root.render(<ChannelsScreen rows={rows} selectedId={null} now={NOW} onOpen={jest.fn()} detail={null} />),
        );
        expect(container.querySelector(".mn_ChHost")?.getAttribute("data-open")).toBe("list");
        expect(container.textContent).toContain("Pick a channel");
        act(() =>
            root.render(
                <ChannelsScreen
                    rows={rows}
                    selectedId={rows[0].id}
                    now={NOW}
                    onOpen={jest.fn()}
                    detail={<p>Channel chat</p>}
                />,
            ),
        );
        expect(container.querySelector(".mn_ChHost")?.getAttribute("data-open")).toBe("detail");
        expect(container.textContent).toContain("Channel chat");
        expect(container.textContent).not.toContain("Pick a channel");
    });

    it("moves focus to the channel's heading when it covers the list, and back to its row", () => {
        // jsdom lays nothing out, so the list reads as hidden: the stacked layout.
        const screen = (selectedId: string | null) => (
            <ChannelsScreen rows={rows} selectedId={selectedId} now={NOW} onOpen={jest.fn()} detail={<h1>Alerts</h1>} />
        );
        act(() => root.render(screen(null)));
        button('[data-channel="box-a-alerts"]').focus();
        act(() => root.render(screen(rows[0].id)));
        expect(document.activeElement).toBe(container.querySelector(".mn_ChDetail h1"));
        act(() => (document.activeElement as HTMLElement).blur());
        act(() => root.render(screen(null)));
        expect(document.activeElement).toBe(container.querySelector('[data-channel="box-a-alerts"]'));
    });
});
