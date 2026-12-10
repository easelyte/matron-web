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
import { reloadAppVersion } from "../app-worker";

jest.mock("../app-worker", () => ({
    ...jest.requireActual("../app-worker"),
    reloadAppVersion: jest.fn(),
}));
import { mainBundleHash, runningBundleHash, UPDATE_CHECK_MIN_GAP_MS, UpdatePrompt } from "../update-check";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const page = (hash: string): string =>
    `<!doctype html><html><head><script defer="defer" src="/assets/main.${hash}.js"></script></head></html>`;

let host: HTMLDivElement;
let root: Root;
let script: HTMLScriptElement;
let hidden = false;
let deployed = "aaaa1111";
let standalone = false;
const update = jest.fn(async () => undefined);
const fetchMock = jest.fn(async (_url: string, _init?: RequestInit) => ({
    ok: true,
    text: async () => page(deployed),
}));

beforeAll(() => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
    Object.defineProperty(navigator, "standalone", { configurable: true, get: () => standalone });
    Object.defineProperty(navigator, "serviceWorker", {
        configurable: true,
        value: { getRegistration: async () => ({ update }) },
    });
});

beforeEach(() => {
    jest.useFakeTimers();
    hidden = false;
    deployed = "aaaa1111";
    standalone = false;
    update.mockClear();
    jest.mocked(reloadAppVersion).mockClear();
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
    it("checks on first focus, coalesces focus bursts, and checks each return to visibility", async () => {
        act(() => root.render(<UpdatePrompt />));
        await focusWindow();
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(fetchMock.mock.calls[0][0]).toMatch(/\/index\.html\?build-check=\d+-\d+$/);
        expect(fetchMock.mock.calls[0][1]).toMatchObject({ cache: "no-store", credentials: "same-origin" });
        expect(host.textContent).toBe("");
        await focusWindow();
        expect(fetchMock).toHaveBeenCalledTimes(1);
        setHidden(true);
        setHidden(false);
        await settle();
        expect(fetchMock).toHaveBeenCalledTimes(2);
        act(() => jest.advanceTimersByTime(UPDATE_CHECK_MIN_GAP_MS));
        await focusWindow();
        expect(fetchMock).toHaveBeenCalledTimes(3);
        expect(fetchMock.mock.calls[2][0]).not.toBe(fetchMock.mock.calls[0][0]);
        act(() => jest.advanceTimersByTime(UPDATE_CHECK_MIN_GAP_MS * 2));
        await settle();
        expect(fetchMock).toHaveBeenCalledTimes(3); // no polling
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

    it("checks persisted pageshow without waiting for the focus gap and auto-reloads an idle installed app", async () => {
        standalone = true;
        act(() => root.render(<UpdatePrompt />));
        await focusWindow();
        deployed = "bbbb2222";
        act(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
        await settle();
        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(reloadAppVersion).toHaveBeenCalledTimes(1);
        expect(host.textContent).toBe("");
        const [, idle, defer] = jest.mocked(reloadAppVersion).mock.calls[0];
        expect(idle?.()).toBe(true);
        const field = document.createElement("textarea");
        field.value = "typed during install";
        document.body.append(field);
        try {
            expect(idle?.()).toBe(false);
            act(() => defer?.());
            expect(host.textContent).toContain("New version available");
        } finally {
            field.remove();
        }
    });

    it.each(["draft", "focused", "sheet"])("prompts and updates the worker when busy: %s", async (busy) => {
        standalone = true;
        const field = document.createElement("textarea");
        if (busy === "draft") field.value = "unsent";
        if (busy === "sheet") field.setAttribute("role", "dialog");
        document.body.append(field);
        if (busy === "focused") field.focus();
        try {
            act(() => root.render(<UpdatePrompt />));
            deployed = "bbbb2222";
            await focusWindow();
            expect(reloadAppVersion).not.toHaveBeenCalled();
            expect(update).toHaveBeenCalledTimes(1);
            expect(host.textContent).toContain("New version available");
            if (busy === "draft") expect(field.value).toBe("unsent");
        } finally {
            field.remove();
        }
    });

    it("cancels a pre-suspension request and starts a fresh check on becoming visible", async () => {
        act(() => root.render(<UpdatePrompt />));
        let finish!: (value: { ok: boolean; text: () => Promise<string> }) => void;
        fetchMock.mockImplementationOnce(
            () =>
                new Promise((resolve) => {
                    finish = resolve;
                }),
        );
        await focusWindow();
        const signal = fetchMock.mock.calls[0][1]!.signal;
        setHidden(true);
        expect(signal?.aborted).toBe(true);
        deployed = "bbbb2222";
        setHidden(false);
        await settle();
        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(host.textContent).toContain("New version available");
        finish({ ok: true, text: async () => page("aaaa1111") });
        await settle();
        expect(host.textContent).toContain("New version available");
    });

    it("respects Later for that build but auto-reloads a subsequent release", async () => {
        standalone = true;
        const field = document.createElement("textarea");
        field.value = "draft";
        document.body.append(field);
        try {
            act(() => root.render(<UpdatePrompt />));
            deployed = "bbbb2222";
            await focusWindow();
            expect(host.textContent).toContain("New version available");
            field.value = "";
            act(() => host.querySelectorAll("button")[1].click());
            setHidden(true);
            setHidden(false);
            await settle();
            expect(reloadAppVersion).not.toHaveBeenCalled();

            deployed = "cccc3333";
            setHidden(true);
            setHidden(false);
            await settle();
            expect(reloadAppVersion).toHaveBeenCalledTimes(1);
        } finally {
            field.remove();
        }
    });

    it("does nothing where the running bundle is unknown (a dev server, a test page)", async () => {
        script.remove();
        act(() => root.render(<UpdatePrompt />));
        act(() => jest.advanceTimersByTime(UPDATE_CHECK_MIN_GAP_MS * 2));
        await focusWindow();
        expect(fetchMock).not.toHaveBeenCalled();
    });
});
