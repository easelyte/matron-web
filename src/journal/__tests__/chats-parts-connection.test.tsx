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
    const state = { connection, connectionError: "socket closed" } as ClientState;
    act(() => root.render(<ConnectionBanner client={client} state={state} skin={withSkin ? skin : undefined} />));
    act(() => jest.advanceTimersByTime(CONNECTION_BANNER_DELAY_MS));
}

describe("connection warning in the new Chats look", () => {
    it("shows a toast with Reconnect when the connection stays down", () => {
        show("offline", true);
        const toast = document.querySelector(".mn_Toast");
        expect(toast).not.toBeNull();
        expect(toast!.getAttribute("role")).toBe("alert");
        expect(toast!.closest("[data-look='new']")).not.toBeNull();
        // At the bottom, so it never covers the chat header's buttons.
        expect(toast!.closest(".mn_ToastRegion_bottom")).not.toBeNull();
        expect(toast!.textContent).toContain("Offline");
        expect(document.querySelector(".mj_ConnectionBanner")).toBeNull();
        act(() => (toast!.querySelector(".mn_Toast_action") as HTMLButtonElement).click());
        expect(reconnect).toHaveBeenCalledTimes(1);
    });

    it("reads as working while reconnecting", () => {
        show("connecting", true);
        const toast = document.querySelector(".mn_Toast");
        expect(toast!.getAttribute("role")).toBe("status");
        expect(toast!.textContent).toContain("Reconnecting…");
    });

    it("shows nothing while online", () => {
        show("online", true);
        expect(document.querySelector(".mn_Toast")).toBeNull();
    });

    it("keeps the current banner when the look is off", () => {
        show("offline", false);
        expect(document.querySelector(".mn_Toast")).toBeNull();
        expect(host.querySelector(".mj_ConnectionBanner")!.textContent).toContain("Offline");
    });
});
