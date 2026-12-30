/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import { ChatsLookContext, loadChatsSkin, type ChatsSkin } from "../chats-look";
import type { MatronJournalClient } from "../client";
import { MediaViewer } from "../media-viewer";

// Fail the import while offline; the final test allows a retry to succeed.
let mockFailures = Infinity;
const mockLoads = jest.fn();
jest.mock("../media-viewer-panel", () => {
    mockLoads();
    if (mockFailures > 0) {
        mockFailures -= 1;
        throw new Error("Loading chunk media-viewer-panel failed");
    }
    return { MediaViewer: () => <div className="test-panel">viewer</div> };
});

describe.each([false, true])("MediaViewer before its chunk has loaded (new look: %s)", (newLook) => {
    let container: HTMLDivElement;
    let root: Root;
    let outer: jest.Mock;
    let onOuterKey: (event: KeyboardEvent) => void;

    let skin: ChatsSkin | undefined;

    beforeEach(async () => {
        skin = newLook ? await loadChatsSkin() : undefined;
        (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        jest.spyOn(console, "error").mockImplementation(() => undefined);
        container = document.createElement("div");
        document.body.append(container);
        root = createRoot(container);
        // A layer underneath (the subagent pane, the app's back-to-parent rung): it defers to a
        // mounted viewer scrim, as the real ones do.
        outer = jest.fn();
        onOuterKey = (event) => {
            if (event.key !== "Escape" || event.defaultPrevented) return;
            if (document.querySelector(".mj_MediaViewer_scrim")) return;
            outer();
        };
        document.addEventListener("keydown", onOuterKey);
    });

    afterEach(() => {
        act(() => root.unmount());
        container.remove();
        document.removeEventListener("keydown", onOuterKey);
        jest.restoreAllMocks();
    });

    const viewer = (onClose: () => void): React.ReactElement => (
        <ChatsLookContext.Provider value={skin}>
            <MediaViewer
                client={{} as MatronJournalClient}
                items={[]}
                initialMediaId="img-1"
                opener={null}
                onClose={onClose}
            />
        </ChatsLookContext.Provider>
    );

    it("shows the scrim while loading, and Escape closes only the viewer", () => {
        const onClose = jest.fn();
        // Synchronous: the chunk's import has not settled yet.
        act(() => root.render(viewer(onClose)));
        const scrim = document.querySelector(".mj_MediaViewer_scrim");
        expect(scrim).not.toBeNull();
        expect(scrim?.getAttribute("aria-busy")).toBe("true");
        expect(scrim?.classList.contains("mn_MediaViewer")).toBe(newLook);
        expect(scrim?.getAttribute("data-look")).toBe(newLook ? "new" : null);

        expect(scrim?.querySelector(".mj_FilesPreview_status_loading") !== null).toBe(newLook);
        expect(scrim?.querySelector(".mj_FilesPreview_spinner") !== null).toBe(newLook);
        expect(scrim?.querySelector(".mj_MediaViewer_header .mj_MediaViewer_close") !== null).toBe(newLook);

        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(outer).not.toHaveBeenCalled();
    });

    it("says the viewer could not load, with a Close", async () => {
        const onClose = jest.fn();
        await act(async () => root.render(viewer(onClose)));
        expect(document.querySelector('.mj_MediaViewer_scrim [role="alert"]')?.textContent).toMatch(
            /Couldn't load the viewer/,
        );
        const close = [...document.querySelectorAll<HTMLButtonElement>(".mj_MediaViewer_scrim button")].find(
            (button) => (newLook ? button.getAttribute("aria-label") === "Close" : button.textContent === "Close"),
        );
        const scrim = document.querySelector(".mj_MediaViewer_scrim");
        expect(scrim?.classList.contains("mn_MediaViewer")).toBe(newLook);
        expect(scrim?.getAttribute("data-look")).toBe(newLook ? "new" : null);
        expect(scrim?.querySelector(".mj_FilesPreview_status_error") !== null).toBe(newLook);
        expect(close).toBeDefined();
        expect(close?.classList.contains("mj_MediaViewer_close")).toBe(newLook);
        expect(document.activeElement).toBe(close);
        act(() => close?.click());
        expect(onClose).toHaveBeenCalledTimes(1);

        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
        expect(onClose).toHaveBeenCalledTimes(2);
        expect(outer).not.toHaveBeenCalled();
    });
});

it("fetches the chunk again from Retry in the same viewer", async () => {
    mockFailures = 1;
    mockLoads.mockClear();
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const error = jest.spyOn(console, "error").mockImplementation(() => undefined);
    const viewer = (
        <MediaViewer
            client={{} as MatronJournalClient}
            items={[]}
            initialMediaId="img-1"
            opener={null}
            onClose={jest.fn()}
        />
    );
    try {
        await act(async () => root.render(viewer));
        expect(container.querySelector('.mj_MediaViewer_scrim [role="alert"]')).not.toBeNull();
        expect(mockLoads).toHaveBeenCalledTimes(1);
        const retry = [...container.querySelectorAll("button")].find((button) => button.textContent === "Retry");
        expect(retry).toBeDefined();
        await act(async () => retry!.click());
        expect(mockLoads).toHaveBeenCalledTimes(2);
        expect(container.querySelector(".test-panel")?.textContent).toBe("viewer");
        expect(container.querySelector('[role="alert"]')).toBeNull();
    } finally {
        act(() => root.unmount());
        container.remove();
        error.mockRestore();
    }
});
