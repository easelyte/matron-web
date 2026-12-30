/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import { ChatsLookContext, loadChatsSkin } from "../chats-look";
import type { MatronJournalClient } from "../client";
import { reloadLooks, setLook } from "../look";
import { type MediaItem, MediaViewer } from "../media-viewer";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const client = {
    mediaUrl: jest.fn().mockResolvedValue("blob:https://journal.example/abc"),
    mediaPreviewUrl: jest.fn().mockResolvedValue("blob:https://journal.example/preview"),
    isMediaExpired: jest.fn().mockReturnValue(false),
} as unknown as MatronJournalClient;

const gallery: MediaItem[] = [
    {
        mediaId: "a",
        kind: "raster",
        fileKind: "image",
        isImageEvent: true,
        filename: "build.png",
        contentType: "image/png",
        dims: { width: 1280, height: 800 },
        size: 86_016,
    },
    { mediaId: "b", kind: "raster", fileKind: "image", isImageEvent: true, filename: "after.png" },
];

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
    jest.clearAllMocks();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
});

afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    window.localStorage.clear();
    reloadLooks({ fresh: true });
});

async function open(skinned: boolean, onClose: () => void = () => {}): Promise<void> {
    if (skinned) setLook("chats", "new");
    const skin = skinned ? await loadChatsSkin() : undefined;
    await act(async () =>
        root.render(
            <ChatsLookContext.Provider value={skin}>
                <MediaViewer client={client} items={gallery} initialMediaId="a" opener={null} onClose={onClose} />
            </ChatsLookContext.Provider>,
        ),
    );
    await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
    });
}

const scrim = (): HTMLElement => container.querySelector<HTMLElement>(".mj_MediaViewer_scrim")!;

describe("media viewer in the new Chats look", () => {
    it("keeps the current viewer while the look is off", async () => {
        await open(false);
        expect(scrim().hasAttribute("data-look")).toBe(false);
        expect(container.querySelector(".mj_MediaViewer_count")!.textContent).toBe("1 / 2");
        expect(container.querySelector(".mj_MediaViewer_nav_next")).not.toBeNull();
        expect(container.querySelector(".mn_MediaViewer_stepper")).toBeNull();
    });

    it("fills the pane with one toolbar: kind tile, name over type · size · dimensions, stepper, Download, Close", async () => {
        const onClose = jest.fn();
        await open(true, onClose);
        expect(scrim().getAttribute("data-look")).toBe("new");
        expect(scrim().classList.contains("mn_MediaViewer")).toBe(true);

        const header = container.querySelector(".mj_MediaViewer_header")!;
        expect(header.querySelector(".mn_MediaViewer_tile svg")).not.toBeNull();
        expect(header.querySelector(".mj_MediaViewer_name")!.textContent).toBe("build.png");
        expect(header.querySelector(".mj_MediaViewer_meta")!.textContent).toBe("PNG · 1280 × 800 · 86 KB");
        expect(header.querySelector(".mj_MediaViewer_count")!.textContent).toBe("File 1 of 2");
        // The stepper lives in the toolbar; there are no arrows over the file.
        expect(container.querySelector(".mj_MediaViewer_nav")).toBeNull();
        expect(header.querySelector(".mj_MediaViewer_download")).not.toBeNull();
        expect(header.lastElementChild!.classList.contains("mj_MediaViewer_close")).toBe(true);

        await act(async () => header.querySelector<HTMLButtonElement>('[aria-label="Next file"]')!.click());
        expect(header.querySelector(".mj_MediaViewer_count")!.textContent).toBe("File 2 of 2");

        // It is a page, not a modal over a scrim: a click on the ground does not close it.
        await act(async () => scrim().click());
        expect(onClose).not.toHaveBeenCalled();
        await act(async () => header.querySelector<HTMLButtonElement>(".mj_MediaViewer_close")!.click());
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("loads the active original but only previews for the gallery thumbnails", async () => {
        await open(true);
        expect(client.mediaPreviewUrl).toHaveBeenCalledWith("a");
        expect(client.mediaPreviewUrl).toHaveBeenCalledWith("b");
        expect(client.mediaUrl).toHaveBeenCalledWith("a");
        expect(client.mediaUrl).not.toHaveBeenCalledWith("b");
    });

    it("leaves navigation available and closes when a rail button is clicked", async () => {
        const rail = document.createElement("nav");
        rail.className = "mj_NavRail";
        const button = document.createElement("button");
        rail.append(button);
        document.body.append(rail);
        const onClose = jest.fn();
        const onNavigate = jest.fn();
        button.addEventListener("click", onNavigate);
        await open(true, onClose);
        try {
            expect(scrim().getAttribute("aria-modal")).not.toBe("true");
            await act(async () => button.click());
            expect(onNavigate).toHaveBeenCalledTimes(1);
            expect(onClose).toHaveBeenCalledTimes(1);
        } finally {
            rail.remove();
        }
    });

    it("keeps keyboard navigation and traps Tab in the new viewer", async () => {
        const onClose = jest.fn();
        await open(true, onClose);
        const press = async (key: string, shiftKey = false): Promise<void> => {
            await act(async () =>
                document.dispatchEvent(new KeyboardEvent("keydown", { key, shiftKey, cancelable: true })),
            );
        };
        expect(document.activeElement?.getAttribute("aria-label")).toBe("Close");
        await press("ArrowRight");
        expect(container.querySelector(".mj_MediaViewer_count")?.textContent).toBe("File 2 of 2");
        const controls = scrim().querySelectorAll<HTMLElement>(
            'button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
        );
        controls[controls.length - 1].focus();
        await press("Tab");
        expect(document.activeElement).toBe(controls[0]);
        await press("Tab", true);
        expect(document.activeElement).toBe(controls[controls.length - 1]);
        await press("Escape");
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("uses the shared status, spinner and Retry for loading and errors", async () => {
        const mediaUrl = client.mediaUrl as jest.Mock;
        let reject!: (error: Error) => void;
        mediaUrl.mockReturnValue(
            new Promise<string>((_resolve, fail) => {
                reject = fail;
            }),
        );
        try {
            await open(true);
            const loading = container.querySelector('[role="status"].mj_FilesPreview_status_loading');
            expect(loading?.textContent).toBe("Loading image…");
            expect(loading?.querySelector(".mj_FilesPreview_spinner")).not.toBeNull();
            await act(async () => reject(new Error("Connection interrupted")));
            const error = container.querySelector('[role="alert"].mj_FilesPreview_status_error');
            expect(error?.textContent).toBe("Connection interruptedRetry");
            mediaUrl.mockResolvedValue("blob:https://journal.example/retry");
            await act(async () => error!.querySelector("button")!.click());
            expect(container.querySelector(".mj_FilesPreview_status_error")).toBeNull();
            expect(container.querySelector(".mj_MediaViewer_img")).not.toBeNull();
        } finally {
            mediaUrl.mockResolvedValue("blob:https://journal.example/abc");
        }
    });

    it.each([true, false])("retries a failed PDF fetch under the correct look (%s)", async (skinned) => {
        const skin = skinned ? await loadChatsSkin() : undefined;
        const mediaUrl = jest.fn().mockRejectedValue(new Error("Download failed"));
        const failedClient = { mediaUrl } as unknown as MatronJournalClient;
        const items: MediaItem[] = [
            { mediaId: "pdf", kind: "pdf", fileKind: "pdf", isImageEvent: false, filename: "report.pdf" },
        ];
        await act(async () =>
            root.render(
                <ChatsLookContext.Provider value={skin}>
                    <MediaViewer
                        client={failedClient}
                        items={items}
                        initialMediaId="pdf"
                        opener={null}
                        onClose={() => {}}
                    />
                </ChatsLookContext.Provider>,
            ),
        );
        expect(scrim().hasAttribute("data-look")).toBe(skinned);
        const status = scrim().querySelector(skinned ? ".mj_FilesPreview_status_error" : ".mj_MediaViewer_errorGroup");
        expect(status?.textContent).toContain("Download failed");
        const retry = status?.querySelector<HTMLButtonElement>("button");
        expect(retry?.textContent).toBe("Retry");
        const attempts = mediaUrl.mock.calls.length;
        await act(async () => retry!.click());
        expect(mediaUrl).toHaveBeenCalledTimes(attempts + 1);
        expect(mediaUrl).toHaveBeenLastCalledWith("pdf");
    });

    it("styles only under the new look, on the sunken ground", () => {
        const css = readFileSync(join(__dirname, "../new/chats/media-viewer.pcss"), "utf8").replace(
            /\/\*[\s\S]*?\*\//g,
            "",
        );
        for (const selector of css.match(/^[^\s@/*}][^{]*\{/gm) ?? []) expect(selector).toMatch(/^\[data-look="new"\]/);
        expect(css).toMatch(/\.mn_MediaViewer \{[^}]*background: var\(--matron-surface-sunken\)/);
        const shared = readFileSync(join(__dirname, "../new/file-preview/preview-chrome.pcss"), "utf8");
        expect(shared).toMatch(/\.mj_MediaViewer_close \{[^}]*border-radius: 50%/);
    });
});
