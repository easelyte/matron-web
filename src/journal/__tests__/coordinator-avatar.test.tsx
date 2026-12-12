/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import { JournalApi } from "../api";
import { MatronJournalClient } from "../client";
import { CoordinatorAvatar } from "../CoordinatorAvatar";
import { reloadLooks } from "../look";
import { resetSettingsGroup } from "../new/settings/SettingsLayout";
import { CoordinatorIcon } from "../new/shell/rail-icons";
import { SettingsSheet } from "../SettingsSheet";
import type { ClientState, UserSettings } from "../types";

const SERVER = "https://journal.example";
const TOKEN = "test-token";
const PICTURE = "picture-1";
const PICTURE_URL = "blob:preview";

function clientWithPicture(coordinator_avatar: UserSettings["coordinator_avatar"]): MatronJournalClient {
    const client = new MatronJournalClient();
    const internal = client as unknown as { api: JournalApi; state: ClientState };
    internal.api = new JournalApi(SERVER, TOKEN);
    internal.state.userSettings = { notices: false, coordinator_avatar };
    return client;
}

function reply(body: unknown, status = 200): Pick<Response, "status" | "headers" | "arrayBuffer"> {
    return {
        status,
        headers: new Headers({ "content-type": "application/json" }),
        arrayBuffer: async () => new TextEncoder().encode(JSON.stringify(body)).buffer,
    };
}

function previewReply(): Pick<Response, "status" | "headers" | "arrayBuffer"> {
    return {
        status: 200,
        headers: new Headers({ "content-type": "image/webp" }),
        arrayBuffer: async () => new ArrayBuffer(8),
    };
}

describe("Coordinator picture", () => {
    let container: HTMLDivElement;
    let root: Root;
    const fetchMock = jest.fn();
    const createUrl = jest.fn(() => PICTURE_URL);
    const revokeUrl = jest.fn();

    beforeEach(() => {
        Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, fetch: fetchMock });
        Object.assign(URL, { createObjectURL: createUrl, revokeObjectURL: revokeUrl });
        Object.defineProperty(window, "matchMedia", {
            configurable: true,
            value: () => ({ matches: false, addEventListener: jest.fn(), removeEventListener: jest.fn() }),
        });
        fetchMock.mockReset();
        createUrl.mockClear();
        revokeUrl.mockClear();
        container = document.createElement("div");
        document.body.append(container);
        root = createRoot(container);
    });

    afterEach(async () => {
        await act(async () => root.unmount());
        container.remove();
        localStorage.clear();
        reloadLooks({ fresh: true });
        resetSettingsGroup();
        jest.restoreAllMocks();
    });

    it("renders the robot without fetching when the picture is null", async () => {
        await act(async () =>
            root.render(<CoordinatorAvatar client={clientWithPicture(null)} fallback={CoordinatorIcon} />),
        );
        expect(container.querySelector(".mn_CoordinatorGlyph")).not.toBeNull();
        expect(container.querySelector("img")).toBeNull();
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it("falls back to the robot if fetching the preview fails", async () => {
        fetchMock.mockResolvedValue(reply({ error: "Media not found" }, 404));
        await act(async () =>
            root.render(<CoordinatorAvatar client={clientWithPicture(PICTURE)} fallback={CoordinatorIcon} />),
        );
        expect(container.querySelector(".mn_CoordinatorGlyph")).not.toBeNull();
        expect(container.querySelector("img")).toBeNull();
        expect(fetchMock).toHaveBeenCalledTimes(1);
        const [url, init] = fetchMock.mock.calls[0];
        expect(String(url)).toBe(`${SERVER}/media/${PICTURE}/preview`);
        expect(init.headers.Authorization).toBe(`Bearer ${TOKEN}`);
    });

    it("shares the preview and releases it after the last avatar stops using it", async () => {
        fetchMock.mockResolvedValue(previewReply());
        const client = clientWithPicture(PICTURE);
        await act(async () =>
            root.render(
                <>
                    <CoordinatorAvatar client={client} fallback={CoordinatorIcon} />
                    <CoordinatorAvatar client={client} fallback={CoordinatorIcon} />
                </>,
            ),
        );
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(createUrl).toHaveBeenCalledTimes(1);
        const images = container.querySelectorAll("img");
        expect([...images].map((image) => image.src)).toEqual([PICTURE_URL, PICTURE_URL]);
        await act(async () => images[0].dispatchEvent(new Event("error")));
        expect(container.querySelector(".mn_CoordinatorGlyph")).not.toBeNull();
        expect(revokeUrl).not.toHaveBeenCalled();
        await act(async () => images[1].dispatchEvent(new Event("error")));
        expect(container.querySelectorAll(".mn_CoordinatorGlyph")).toHaveLength(2);
        expect(revokeUrl.mock.calls).toEqual([[PICTURE_URL]]);
    });

    it.each([
        ["current", "image/png"],
        ["new", "image/webp"],
    ])("chooses and removes a picture in the %s settings", async (look, outputType) => {
        localStorage.setItem("matron-look.settings", look);
        reloadLooks({ fresh: true });
        const bytes = new ArrayBuffer(8);
        const output = new Blob([bytes], { type: outputType });
        Object.defineProperty(output, "arrayBuffer", { value: async () => bytes });
        const bitmap = { width: 600, height: 400, close: jest.fn() };
        Object.assign(globalThis, { createImageBitmap: jest.fn().mockResolvedValue(bitmap) });
        const drawImage = jest.fn();
        jest.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
            drawImage,
        } as unknown as CanvasRenderingContext2D);
        jest.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (this: HTMLCanvasElement, done) {
            expect([this.width, this.height]).toEqual([256, 256]);
            done(output);
        });
        const patches: (string | null)[] = [];
        let refuseRemove = true;
        fetchMock.mockImplementation(async (url: URL, init: RequestInit) => {
            if (url.pathname === "/media")
                return reply({ media_id: PICTURE, size: bytes.byteLength, content_type: outputType });
            if (url.pathname === `/media/${PICTURE}/preview`) return previewReply();
            if (url.pathname === "/settings" && init.method === "PATCH") {
                const { coordinator_avatar } = JSON.parse(String(init.body)) as { coordinator_avatar: string | null };
                patches.push(coordinator_avatar);
                if (coordinator_avatar === null && refuseRemove)
                    return reply({ error: "Could not remove picture" }, 400);
                return reply({ notices: false, coordinator_avatar });
            }
            return reply({ error: "Not found" }, 404);
        });
        const client = clientWithPicture(null);
        await act(async () =>
            root.render(
                <SettingsSheet client={client} connection="online" onSignOut={jest.fn()} onClose={jest.fn()} />,
            ),
        );
        if (look === "new") {
            await act(async () =>
                container.querySelector<HTMLButtonElement>('.mn_SetNav_item[data-group="coordinator"]')!.click(),
            );
        }
        const row = container.querySelector<HTMLElement>('[data-setting="coordinator-picture"]')!;
        const glyph = row.querySelector(".mj_SettingsSheet_coordinatorPicture > svg");
        expect(glyph?.getAttribute("aria-hidden")).toBe("true");
        expect(glyph?.classList.contains("mn_CoordinatorGlyph")).toBe(look === "new");
        const button = (label: string): HTMLButtonElement | undefined =>
            [...row.querySelectorAll("button")].find((item) => item.textContent === label);
        const input = row.querySelector<HTMLInputElement>('input[type="file"]')!;
        expect(input.accept).toBe("image/png,image/jpeg,image/webp");
        const openPicker = jest.spyOn(input, "click");
        await act(async () => button("Choose…")!.click());
        expect(openPicker).toHaveBeenCalledTimes(1);
        Object.defineProperty(input, "files", { value: [new File(["image"], "picture.jpg", { type: "image/jpeg" })] });
        await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
        expect(drawImage.mock.calls).toEqual([[bitmap, 100, 0, 400, 400, 0, 0, 256, 256]]);
        expect(bitmap.close).toHaveBeenCalledTimes(1);
        expect(fetchMock).toHaveBeenCalledWith(
            new URL("/media", SERVER),
            expect.objectContaining({
                method: "POST",
                body: bytes,
                headers: expect.objectContaining({ "Content-Type": outputType }),
            }),
        );
        expect(patches).toEqual([PICTURE]);
        expect(row.querySelector("img")?.src).toBe(PICTURE_URL);

        await act(async () => button("Remove")!.click());
        expect(row.querySelector('[role="alert"]')?.textContent).toContain("Couldn't remove the picture.");
        expect(client.getSnapshot().userSettings?.coordinator_avatar).toBe(PICTURE);
        refuseRemove = false;
        await act(async () => button("Remove")!.click());
        expect(patches).toEqual([PICTURE, null, null]);
        expect(client.getSnapshot().userSettings?.coordinator_avatar).toBeNull();
        expect(row.querySelector('[role="alert"], img')).toBeNull();
        expect(button("Remove")).toBeUndefined();
    });
});
