/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The update prompt: a window left open learns that a newer build is deployed by reading
 * index.html's main bundle name, on focus and on being shown, and
 * never while hidden.
 */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import * as skin from "../new/chats/skin";
import { mainBundleHash, runningBundleHash, UPDATE_CHECK_MIN_GAP_MS, UpdatePrompt } from "../update-check";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const page = (hash: string): string =>
    `<!doctype html><html><head><script defer="defer" src="/assets/main.${hash}.js"></script></head></html>`;

let host: HTMLDivElement;
let root: Root;
let script: HTMLScriptElement;
let hidden = false;
let deployed = "aaaa1111";
const fetchMock = jest.fn(async (_url: string, _init?: RequestInit) => ({
    ok: true,
    text: async () => page(deployed),
}));

beforeAll(() => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
});

beforeEach(() => {
    jest.useFakeTimers();
    hidden = false;
    deployed = "aaaa1111";
    fetchMock.mockClear();
    (globalThis as unknown as { fetch: unknown }).fetch = fetchMock;
    script = document.createElement("script");
    script.src = "/assets/main.aaaa1111.js";
    document.head.append(script);
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
});

afterEach(() => {
    act(() => root.unmount());
    host.remove();
    script.remove();
    jest.useRealTimers();
});

/** Let a check's fetch and its reads settle. */
async function settle(): Promise<void> {
    await act(async () => {
        for (let i = 0; i < 5; i += 1) await Promise.resolve();
    });
}

async function focusWindow(): Promise<void> {
    act(() => {
        window.dispatchEvent(new Event("focus"));
    });
    await settle();
}

function setHidden(next: boolean): void {
    hidden = next;
    act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
    });
}

describe("the main bundle's name", () => {
    it("is read from a page and from the running script", () => {
        expect(mainBundleHash(page("0123abcd"))).toBe("0123abcd");
        expect(mainBundleHash('<script src="/assets/vendor.0123abcd.js">')).toBeUndefined();
        expect(runningBundleHash()).toBe("aaaa1111");
    });
});

describe("the update prompt", () => {
    it("asks again on focus once the quiet gap has passed, and says nothing while the build is the same", async () => {
        act(() => root.render(<UpdatePrompt />));
        await focusWindow();
        // Just loaded: the page is current.
        expect(fetchMock).not.toHaveBeenCalled();
        act(() => jest.advanceTimersByTime(UPDATE_CHECK_MIN_GAP_MS));
        await focusWindow();
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(fetchMock.mock.calls[0][0]).toMatch(/\/index\.html$/);
        expect(fetchMock.mock.calls[0][1]).toMatchObject({ cache: "no-store" });
        expect(host.textContent).toBe("");
        await focusWindow();
        setHidden(true);
        setHidden(false);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        act(() => jest.advanceTimersByTime(UPDATE_CHECK_MIN_GAP_MS * 2));
        await settle();
        expect(fetchMock).toHaveBeenCalledTimes(1); // no polling
    });

    it("shows a Reload banner once a newer build is deployed", async () => {
        act(() => root.render(<UpdatePrompt />));
        deployed = "bbbb2222";
        act(() => jest.advanceTimersByTime(UPDATE_CHECK_MIN_GAP_MS));
        await focusWindow();
        expect(fetchMock).toHaveBeenCalledTimes(1);
        const banner = host.querySelector(".mj_UpdateBanner");
        expect(banner?.textContent).toContain("New version available");
        expect(banner?.getAttribute("role")).toBe("status");
        expect(banner?.querySelector("button")?.textContent).toBe("Reload");
    });

    it("shows as a toast in the new look, and Dismiss puts it away", async () => {
        act(() => root.render(<UpdatePrompt skin={skin} />));
        deployed = "bbbb2222";
        act(() => jest.advanceTimersByTime(UPDATE_CHECK_MIN_GAP_MS));
        await focusWindow();
        const toast = document.querySelector(".mn_Toast");
        expect(toast?.textContent).toContain("New version available");
        expect(toast?.closest("[data-look='new']")).not.toBeNull();
        expect(toast?.querySelector(".mn_Toast_action")?.textContent).toBe("Reload");
        act(() => toast!.querySelector<HTMLButtonElement>(".mn_Toast_dismiss")!.click());
        expect(document.querySelector(".mn_Toast")).toBeNull();
    });

    it("does not poll while the window is hidden, and checks when it is shown again", async () => {
        act(() => root.render(<UpdatePrompt />));
        setHidden(true);
        act(() => jest.advanceTimersByTime(UPDATE_CHECK_MIN_GAP_MS * 6));
        await settle();
        expect(fetchMock).not.toHaveBeenCalled();
        deployed = "bbbb2222";
        setHidden(false);
        await settle();
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(host.querySelector(".mj_UpdateBanner")).not.toBeNull();
    });

    it("does nothing where the running bundle is unknown (a dev server, a test page)", async () => {
        script.remove();
        act(() => root.render(<UpdatePrompt />));
        act(() => jest.advanceTimersByTime(UPDATE_CHECK_MIN_GAP_MS * 2));
        await focusWindow();
        expect(fetchMock).not.toHaveBeenCalled();
    });
});
