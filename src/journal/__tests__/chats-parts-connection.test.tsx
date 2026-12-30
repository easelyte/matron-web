/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import type { MatronJournalClient } from "../client";
import { CONNECTION_BANNER_DELAY_MS, ConnectionBanner } from "../mobile-shell";
import * as skin from "../new/chats/skin";
import type { ClientState } from "../types";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const reconnect = jest.fn();
const client = { reconnect } as unknown as MatronJournalClient;

beforeEach(() => {
    jest.useFakeTimers();
    reconnect.mockClear();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
});

afterEach(() => {
    act(() => root.unmount());
    host.remove();
    jest.useRealTimers();
});

function show(connection: ClientState["connection"], withSkin: boolean): void {
    act(() =>
        root.render(<ConnectionBanner client={client} connection={connection} skin={withSkin ? skin : undefined} />),
    );
    act(() => jest.advanceTimersByTime(CONNECTION_BANNER_DELAY_MS));
}

describe("connection warning in the new Chats look", () => {
    it("shows the offline strip without a navigation or reconnect action", () => {
        show("offline", true);
        const strip = host.querySelector(".mn_ConnectionStrip")!;
        expect(strip).not.toBeNull();
        expect(strip.getAttribute("role")).toBe("alert");
        expect(strip.closest("[data-look='new']")).not.toBeNull();
        expect(strip.textContent).toBe("Offline");
        expect(strip.querySelector("svg")).not.toBeNull();
        expect(strip.querySelector("button")).toBeNull();
        expect(host.querySelector(".mj_ConnectionBanner, .mn_Toast")).toBeNull();
    });

    it("reads as reconnecting, without an icon, until online", () => {
        show("connecting", true);
        const strip = host.querySelector(".mn_ConnectionStrip")!;
        expect(strip.getAttribute("role")).toBe("status");
        expect(strip.textContent).toBe("Reconnecting…");
        expect(strip.querySelector("svg")).toBeNull();
        show("online", true);
        expect(host.querySelector(".mn_ConnectionStrip")).toBeNull();
    });

    it("shows nothing while online", () => {
        show("online", true);
        expect(document.querySelector(".mn_Toast, .mn_ConnectionStrip")).toBeNull();
    });

    it("keeps the current banner when the look is off", () => {
        show("offline", false);
        expect(document.querySelector(".mn_Toast, .mn_ConnectionStrip")).toBeNull();
        expect(host.querySelector(".mj_ConnectionBanner")!.textContent).toBe("Offline");
        expect(host.querySelector(".mj_ConnectionBanner_action")).toBeNull();
        show("connecting", false);
        act(() => host.querySelector<HTMLButtonElement>(".mj_ConnectionBanner_action")!.click());
        expect(reconnect).toHaveBeenCalledTimes(1);
    });
});
