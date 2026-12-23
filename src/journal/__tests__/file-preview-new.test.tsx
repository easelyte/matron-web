/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import { ChatsLookContext } from "../chats-look";
import { JournalApiError } from "../api";
import { trackerItem } from "./tracker-fixtures";
import { MatronJournalClient } from "../client";
import { EventContent } from "../components";
import { parseMatronHref } from "../markdown";
import { reloadLooks } from "../look";
import { makeFilePreviewHost } from "../new/file-preview/host";
import * as chatsSkin from "../new/chats/skin";
import { makeFilePreviewPanel, parseTable } from "../new/file-preview/FilePreviewPanel";
import { previewParts } from "../new/file-preview/parts";
import {
    fileChipAttrs,
    filePreviewViewKey,
    type FilePreviewRequest,
    type FileLinkIntercept,
} from "../new/file-preview/open";
import {
    attachmentPreviewMime,
    fileBadge,
    fileKindLabel,
    filePreviewRoom,
    placePreview,
    previewRoom,
} from "../new/file-preview/place";
import { FileCard } from "../new/chats/FileCard";
import { FilePreviewRoot } from "../new/file-preview/FilePreviewRoot";
import { splitMinimum, SPLIT_DETAIL_MIN } from "../new/shell/split";
import { AttachmentChip } from "../tracker/ItemAttachments";
import type { ClientState, NumberLookupOutcome, TrackerAttachment } from "../types";
import { sidePanelMemory } from "../new/side-panel/side-panel";

jest.mock("../../../res/matron-logo-simple.svg", () => "matron-logo.svg");

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const zip: TrackerAttachment = { blob_ref: "zz1", mime: "application/zip", name: "logs.zip", size: 2048 };

let root: Root | undefined;
let container: HTMLDivElement | undefined;

async function mount(element: React.ReactElement): Promise<HTMLDivElement> {
    container = document.createElement("div");
    document.body.append(container);
    await act(async () => {
        root = createRoot(container!);
        root.render(element);
    });
    return container;
}

/** A desktop window `width` wide (a mouse, not a phone), as matchMedia's width queries see it. */
function windowWide(width: number): void {
    Object.defineProperty(window, "matchMedia", {
        configurable: true,
        value: (query: string) => ({
            matches:
                !query.includes("pointer: coarse") &&
                (query === "(width < 1000px)"
                    ? width < 1000
                    : Number(/max-width:\s*(\d+)px/.exec(query)?.[1] ?? Number.NaN) >= width),
            media: query,
            addEventListener: () => undefined,
            removeEventListener: () => undefined,
        }),
    });
}

afterEach(async () => {
    await act(async () => root?.unmount());
    container?.remove();
    document.body.innerHTML = "";
    jest.restoreAllMocks();
    delete (window as { matchMedia?: unknown }).matchMedia;
    delete (globalThis as { fetch?: unknown }).fetch;
    window.localStorage.clear();
    reloadLooks({ fresh: true });
});

describe("where the file preview goes", () => {
    const split = splitMinimum(5);

    it("lies over the item where squeezing would take it under 416 beside a 280 list", () => {
        // A 1280 window less a 422 sidebar leaves 858: the item would get under 416.
        expect(placePreview({ windowWidth: 1280, room: 858, hostMin: split, preferred: 380 })).toEqual({
            mode: "over",
            width: 380,
        });
    });

    it("squeezes where the list at 280, the item at 416 and the panel at 320 all fit", () => {
        expect(placePreview({ windowWidth: 1100, room: 1036, hostMin: split, preferred: 380 })).toEqual({
            mode: "squeeze",
            width: 1036 - split,
        });
        expect(placePreview({ windowWidth: 1600, room: 1536, hostMin: split, preferred: 380 })).toEqual({
            mode: "squeeze",
            width: 380,
        });
    });

    it.each([1000, 1050, 1099])("always overlays at %ipx even with spare room", (windowWidth) => {
        expect(placePreview({ windowWidth, room: 2000, hostMin: SPLIT_DETAIL_MIN, preferred: 380 }).mode).toBe("over");
    });

    it("measures the room without a side pane beside the chat (1400 wide)", () => {
        const row = document.createElement("div");
        const host = document.createElement("div");
        const pane = document.createElement("aside");
        const panel = document.createElement("aside");
        row.append(host, pane, panel);
        document.body.append(row);
        const rects = new Map<Element, Partial<DOMRect>>([
            [row, { right: 1400, width: 1400 }],
            [host, { left: 64, width: 556 }],
            [pane, { width: 400 }],
            [panel, { width: 380 }],
        ]);
        jest.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
            return { left: 0, right: 0, width: 0, ...rects.get(this) } as DOMRect;
        });
        const room = previewRoom(row, host, panel);
        expect(room).toBe(1400 - 64 - 400);
        // Beside a 400 side pane the chat still keeps 416 once the panel squeezes it.
        const placed = placePreview({ windowWidth: 1400, room, hostMin: SPLIT_DETAIL_MIN, preferred: 380 });
        expect(room - placed.width).toBeGreaterThanOrEqual(SPLIT_DETAIL_MIN);
    });

    it("counts only the new Chats list's spare room when placing a file preview", () => {
        const frame = document.createElement("div");
        frame.dataset.shell = "new";
        const row = document.createElement("div");
        const list = document.createElement("div");
        list.className = "mj_ConversationListPanel";
        const host = document.createElement("div");
        row.append(list, host);
        frame.append(row);
        document.body.append(frame);
        const rects = new Map<Element, Partial<DOMRect>>([
            [row, { right: 1100, width: 1100 }],
            [list, { width: 435 }],
            [host, { left: 517, width: 583 }],
        ]);
        jest.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
            return { left: 0, right: 0, width: 0, ...rects.get(this) } as DOMRect;
        });
        const room = filePreviewRoom(row, host, null);
        expect(room).toBe(738);
        expect(placePreview({ windowWidth: 1100, room, hostMin: SPLIT_DETAIL_MIN, preferred: 380 })).toEqual({
            mode: "squeeze",
            width: 322,
        });
        expect(previewRoom(row, host, null)).toBe(583);
        frame.dataset.chatList = "hidden";
        expect(filePreviewRoom(row, host, null)).toBe(583);
        delete frame.dataset.chatList;
        delete frame.dataset.shell;
        expect(filePreviewRoom(row, host, null)).toBe(583);
    });

    it("keeps the width between 320 and 520", () => {
        expect(placePreview({ windowWidth: 1600, room: 1536, hostMin: split, preferred: 900 }).width).toBe(520);
        expect(placePreview({ windowWidth: 1000, room: 900, hostMin: split, preferred: 100 }).width).toBe(320);
    });
});

describe("file preview header words", () => {
    it("names the kind and the type badge", () => {
        expect(fileKindLabel("notes.md", "")).toBe("Markdown");
        expect(fileKindLabel("benchmark.csv", "text/csv")).toBe("Table");
        expect(fileKindLabel("chart.png", "image/png")).toBe("Image");
        expect(fileKindLabel("deploy.ts", "")).toBe("Code");
        expect(fileKindLabel("blob", "application/octet-stream")).toBe("File");
        expect(fileBadge("chart.png")).toBe("PNG");
        expect(fileBadge("README")).toBe("FILE");
    });

    it("types an untyped audio or video attachment from its extension, and leaves typed files alone", () => {
        expect(attachmentPreviewMime("reel.mp4", "application/octet-stream")).toBe("video/mp4");
        expect(attachmentPreviewMime("clip.MOV", "")).toBe("video/quicktime");
        expect(attachmentPreviewMime("note.m4a", "application/octet-stream")).toBe("audio/mp4");
        expect(attachmentPreviewMime("logs.zip", "application/octet-stream")).toBe("application/octet-stream");
        expect(attachmentPreviewMime("reel.mp4", "application/zip")).toBe("application/zip");
        expect(attachmentPreviewMime("clip.webm", "video/webm")).toBe("video/webm");
    });

    it("reads a table's first rows, quotes and all", () => {
        expect(parseTable('a,b\n1,"x, y"\n2,"say ""hi"""\n3,z\n', ",", 3)).toEqual([
            ["a", "b"],
            ["1", "x, y"],
            ["2", 'say "hi"'],
        ]);
    });
});

describe("a file chip with the new file preview", () => {
    const FILE_ATTRS = ["data-file-ref", "data-file-name", "data-file-type", "data-file-size", "data-file-action"];

    type Where = "view" | "outside" | "dialog";

    async function scene(
        onOwnAction: () => void,
        where: Where = "view",
        rootProps: { othersOpen?: boolean; viewKey?: string } = {},
        content?: (client: MatronJournalClient) => React.ReactElement,
    ): Promise<{
        chip: HTMLButtonElement;
        intercept: { current?: FileLinkIntercept };
        rerender: (props: { othersOpen?: boolean; viewKey?: string }) => Promise<void>;
    }> {
        (globalThis as { fetch?: unknown }).fetch = jest.fn(
            async () => ({ ok: true, text: async () => "x" }) as Response,
        );
        const client = {
            mediaUrl: jest.fn(async (id: string) => `blob:test/${id}`),
            filesApi: () => undefined,
            isMediaExpired: () => false,
        } as unknown as MatronJournalClient;
        const intercept: { current?: FileLinkIntercept } = {};
        const row = React.createRef<HTMLDivElement>();
        const host = React.createRef<HTMLDivElement>();
        const chip = content ? (
            content(client)
        ) : (
            <button
                type="button"
                {...fileChipAttrs("zz1", "logs.zip", "application/zip", 2048, true)}
                onClick={onOwnAction}
            >
                logs.zip
            </button>
        );
        function Scene({ othersOpen = false, viewKey = "a" }: { othersOpen?: boolean; viewKey?: string }) {
            return (
                <div ref={row}>
                    <div ref={host}>
                        {where === "view" ? chip : null}
                        {where === "dialog" ? (
                            <div role="dialog" aria-modal="true">
                                {chip}
                            </div>
                        ) : null}
                    </div>
                    {where === "outside" ? <div className="mj_MediaBrowser_scrim">{chip}</div> : null}
                    <FilePreviewRoot
                        client={client}
                        parts={previewParts}
                        row={row}
                        host={host}
                        split={false}
                        intercept={intercept as { current: FileLinkIntercept | undefined }}
                        othersOpen={othersOpen}
                        closeOthers={() => undefined}
                        viewKey={viewKey}
                    />
                </div>
            );
        }
        const view = await mount(<Scene {...rootProps} />);
        return {
            chip: view.querySelector<HTMLButtonElement>("[data-file-ref]")!,
            intercept,
            rerender: async (props) => {
                await act(async () => root!.render(<Scene {...props} />));
            },
        };
    }

    it("restores focus to the file card Expand button when its preview closes", async () => {
        await scene(jest.fn(), "view", {}, (client) => (
            <FileCard client={client} mediaId="table" filename="table.csv" size={100} />
        ));
        const expand = document.querySelector<HTMLButtonElement>(".mn_MediaExpand")!;
        expand.focus();
        await act(async () => expand.click());
        expect(document.querySelector("aside.mn_FilePreview")).not.toBeNull();
        await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Close preview"]')!.click());
        expect(document.activeElement).toBe(expand);
    });

    it("takes only a chip in the view beside it, never one in a sheet or a dialog", async () => {
        for (const where of ["outside", "dialog"] as const) {
            const own = jest.fn();
            const { chip } = await scene(own, where);
            await act(async () => chip.click());
            expect(own).toHaveBeenCalledTimes(1);
            expect(document.querySelector("aside.mn_FilePreview")).toBeNull();
            await act(async () => root?.unmount());
            container?.remove();
        }
    });

    it("closes when the view changes (a chat to Ops) or another panel opens in its place", async () => {
        expect(filePreviewViewKey(["c1", undefined], false)).not.toBe(filePreviewViewKey(["c1", undefined], true));
        const { chip, rerender } = await scene(jest.fn());
        await act(async () => chip.click());
        expect(document.querySelector("aside.mn_FilePreview")).not.toBeNull();
        await rerender({ viewKey: filePreviewViewKey(["c1"], true) });
        expect(document.querySelector("aside.mn_FilePreview")).toBeNull();
        await act(async () => chip.click());
        expect(document.querySelector("aside.mn_FilePreview")).not.toBeNull();
        await rerender({ viewKey: filePreviewViewKey(["c1"], true), othersOpen: true });
        expect(document.querySelector("aside.mn_FilePreview")).toBeNull();
    });

    it("marks a chip with its file and nothing more", async () => {
        const view = await mount(
            <AttachmentChip client={{ mediaUrl: jest.fn() } as unknown as MatronJournalClient} attachment={zip} />,
        );
        const chip = view.querySelector<HTMLButtonElement>("button.mj_TrackerAttachmentChip_download")!;
        expect(FILE_ATTRS.map((name) => chip.getAttribute(name))).toEqual([
            "zz1",
            "logs.zip",
            "application/zip",
            "2048",
            "download",
        ]);
    });

    it("names a download-only chip for what a tap does", async () => {
        const view = await mount(
            <AttachmentChip client={{ mediaUrl: jest.fn() } as unknown as MatronJournalClient} attachment={zip} />,
        );
        const chip = view.querySelector<HTMLButtonElement>("button.mj_TrackerAttachmentChip_download")!;
        expect(chip.getAttribute("aria-label")).toBe("Preview logs.zip");
        expect(chip.getAttribute("data-file-action")).toBe("download");
    });

    it("when the preview's code cannot be fetched, a tap does the chip's own action", async () => {
        const FailingHost = makeFilePreviewHost(() => Promise.reject(new Error("offline")));
        const own = jest.fn();
        const view = await mount(
            <>
                <button type="button" {...fileChipAttrs("zz1", "logs.zip", "application/zip", 2048)} onClick={own}>
                    logs.zip
                </button>
                <FailingHost
                    client={{ mediaUrl: jest.fn() } as unknown as MatronJournalClient}
                    row={{ current: null }}
                    host={{ current: null }}
                    split={false}
                    intercept={{ current: undefined }}
                    othersOpen={false}
                    closeOthers={() => undefined}
                    viewKey="a"
                />
            </>,
        );
        // Let the failed load settle.
        await act(async () => undefined);
        await act(async () => view.querySelector("button")!.click());
        expect(own).toHaveBeenCalledTimes(1);
        expect(document.querySelector("aside.mn_FilePreview")).toBeNull();
    });

    it("with no preview mounted, the chip does its own action", async () => {
        const own = jest.fn();
        const view = await mount(
            <button type="button" {...fileChipAttrs("zz1", "logs.zip", "application/zip", 2048)} onClick={own}>
                logs.zip
            </button>,
        );
        await act(async () => view.querySelector("button")!.click());
        expect(own).toHaveBeenCalledTimes(1);
        expect(document.querySelector("aside.mn_FilePreview")).toBeNull();
    });

    it("a tap opens the preview, and Download saves the file", async () => {
        const own = jest.fn();
        const clicked = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
        const { chip } = await scene(own);
        await act(async () => chip.click());
        expect(own).not.toHaveBeenCalled();
        const aside = document.querySelector<HTMLElement>("aside.mn_FilePreview")!;
        expect(aside.querySelector(".mn_FilePreview_name")!.textContent).toBe("logs.zip");
        const open = aside.querySelector<HTMLButtonElement>(".mn_FilePreview_open")!;
        expect(open.textContent).toBe("Download");
        await act(async () => open.click());
        expect(clicked).toHaveBeenCalledTimes(1);
    });

    it("in the new Chats look, an archive card downloads without opening a preview", async () => {
        const event = {
            seq: 1,
            convo_id: "c1",
            ts: 0,
            sender: "agent",
            type: "file",
            payload: { blob_ref: "zz1", name: "logs.zip", content_type: "application/zip", size: 2048 },
        };
        const chatChip = (client: MatronJournalClient): React.ReactElement => (
            <ChatsLookContext.Provider value={chatsSkin}>
                <EventContent client={client} event={event} answeredPromptReplies={new Map()} />
            </ChatsLookContext.Provider>
        );
        const { chip } = await scene(jest.fn(), "view", {}, chatChip);
        expect(chip.getAttribute("data-file-ref")).toBe("zz1");
        expect(chip.getAttribute("data-file-name")).toBe("logs.zip");
        const clicked = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
        const download = chip.querySelector<HTMLButtonElement>('[aria-label="Download logs.zip"]')!;
        await act(async () => download.click());
        const aside = document.querySelector<HTMLElement>("aside.mn_FilePreview")!;
        expect(aside).toBeNull();
        expect(clicked).toHaveBeenCalledTimes(1);
    });

    it.each([390, 1440])("opens a text card in the existing preview at width %s", async (width) => {
        windowWide(width);
        await scene(jest.fn(), "view", {}, (client) => (
            <ChatsLookContext.Provider value={chatsSkin}>
                <EventContent
                    client={client}
                    event={{
                        seq: 1,
                        convo_id: "c1",
                        ts: 0,
                        sender: "agent:bob",
                        type: "file",
                        payload: { blob_ref: "blob-a", name: "notes.txt", content_type: "text/plain", size: 2048 },
                    }}
                    answeredPromptReplies={new Map()}
                />
            </ChatsLookContext.Provider>
        ));
        const expand = document.querySelector<HTMLButtonElement>('[aria-label="Open notes.txt full screen"]')!;
        await act(async () => expand.click());
        const aside = document.querySelector("aside.mn_FilePreview");
        expect(aside?.querySelector(".mn_FilePreview_name")?.textContent).toBe("notes.txt");
    });

    it("opens the viewer directly below 1000px, and previews from 1000px", async () => {
        windowWide(999.5);
        const own = jest.fn();
        const first = await scene(own);
        await act(async () => first.chip.click());
        expect(own).toHaveBeenCalledTimes(1);
        expect(document.querySelector("aside.mn_FilePreview")).toBeNull();
        await act(async () => root?.unmount());
        container?.remove();
        windowWide(1000);
        const second = await scene(own);
        await act(async () => second.chip.click());
        expect(own).toHaveBeenCalledTimes(1);
        expect(document.querySelector("aside.mn_FilePreview")).not.toBeNull();
    });

    it.each([390, 777, 900])("at %ipx, a tap does the chip's own action with no preview step", async (width) => {
        windowWide(width);
        const own = jest.fn();
        const { chip } = await scene(own);
        await act(async () => chip.click());
        expect(own).toHaveBeenCalledTimes(1);
        expect(document.querySelector("aside.mn_FilePreview")).toBeNull();
    });

    it("previews a file link, and Open goes on to today's file viewer", async () => {
        const { intercept } = await scene(jest.fn());
        const showViewer = jest.fn();
        const opener = document.createElement("a");
        let taken = false;
        await act(async () => {
            taken = intercept.current!({ path: "/w/README.md", opener }, showViewer);
        });
        expect(taken).toBe(true);
        const aside = document.querySelector<HTMLElement>("aside.mn_FilePreview")!;
        expect(aside.querySelector(".mn_FilePreview_name")!.textContent).toBe("README.md");
        await act(async () => aside.querySelector<HTMLButtonElement>(".mn_FilePreview_open")!.click());
        expect(showViewer).toHaveBeenCalledWith(expect.objectContaining({ path: "/w/README.md" }));
        expect(document.querySelector("aside.mn_FilePreview")).toBeNull();
    });
});

describe("the file preview panel", () => {
    const FilePreviewPanel = makeFilePreviewPanel(previewParts);
    const markdown = (blobRef: string, name: string): FilePreviewRequest => ({
        source: { kind: "blob", blobRef, name, mime: "text/markdown", size: 4096 },
        open: jest.fn(),
    });

    async function panel(request: FilePreviewRequest, onClose = jest.fn()): Promise<HTMLElement> {
        (globalThis as { fetch?: unknown }).fetch = jest.fn(
            async () => ({ ok: true, text: async () => "# Notes\n\nHello" }) as Response,
        );
        const client = { mediaUrl: async (id: string) => `blob:test/${id}`, filesApi: () => undefined };
        const opener = document.createElement("button");
        document.body.append(opener);
        const row = document.createElement("div");
        const host = document.createElement("div");
        row.append(host);
        document.body.append(row);
        const props = {
            client: client as unknown as MatronJournalClient,
            opener,
            onClose,
            row,
            host,
            split: true,
        };
        await mount(<FilePreviewPanel {...props} request={request} />);
        // Let the text load.
        await act(async () => undefined);
        return document.querySelector<HTMLElement>("aside.mn_FilePreview")!;
    }

    it("is a complementary region with the badge, name, kind and size, Open and close", async () => {
        const request = markdown("md1", "notes.md");
        const aside = await panel(request);
        expect(aside.getAttribute("aria-label")).toBe("File preview");
        expect(aside.getAttribute("data-look")).toBe("new");
        expect(aside.querySelector(".mn_FilePreview_badge")!.textContent).toBe("MD");
        expect(aside.querySelector(".mn_FilePreview_name")!.textContent).toBe("notes.md");
        expect(aside.querySelector(".mn_FilePreview_kind")!.textContent).toBe("Markdown · 4 KiB");
        expect(aside.querySelector(".mn_FilePreview_body h1")?.textContent).toBe("Notes");
        expect(document.activeElement).toBe(aside.querySelector(".mn_FilePreview_close"));
        await act(async () => aside.querySelector<HTMLButtonElement>(".mn_FilePreview_open")!.click());
        expect(request.open).toHaveBeenCalledTimes(1);
    });

    it("plays a video attachment stored without a media type, from a copy typed as video", async () => {
        const created: Blob[] = [];
        Object.assign(URL, {
            createObjectURL: jest.fn((blob: Blob) => {
                created.push(blob);
                return `blob:typed/${created.length}`;
            }),
            revokeObjectURL: jest.fn(),
        });
        (globalThis as { fetch?: unknown }).fetch = jest.fn(
            async () => ({ ok: true, blob: async () => new Blob(["frames"]) }) as unknown as Response,
        );
        const client = { mediaUrl: async (id: string) => `blob:test/${id}`, filesApi: () => undefined };
        const opener = document.createElement("button");
        document.body.append(opener);
        await mount(
            <FilePreviewPanel
                client={client as unknown as MatronJournalClient}
                request={{
                    source: {
                        kind: "blob",
                        blobRef: "vid1",
                        name: "reel.mp4",
                        mime: "application/octet-stream",
                        size: 2048,
                    },
                    open: jest.fn(),
                }}
                opener={opener}
                onClose={jest.fn()}
                row={null}
                host={null}
                split={false}
            />,
        );
        await act(async () => undefined);
        const aside = document.querySelector<HTMLElement>("aside.mn_FilePreview")!;
        expect(aside.querySelector(".mn_FilePreview_kind")!.textContent).toBe("Video · 2 KiB");
        const video = aside.querySelector("video");
        expect(video?.getAttribute("src")).toBe("blob:typed/1");
        expect(created[0].type).toBe("video/mp4");
        await act(async () => root?.unmount());
        root = undefined;
        expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:typed/1");
    });

    it("shows the prototype empty state when a PDF cannot be read", async () => {
        const aside = await panel({
            source: { kind: "blob", blobRef: "pdf1", name: "report.pdf", mime: "application/pdf", size: 1024 },
            open: jest.fn(),
        });
        const empty = aside.querySelector(".mn_EmptyState");
        expect(aside.dataset.look).toBe("new");
        expect(empty?.textContent).toBe("Couldn't show this PDF");
        expect(empty?.querySelector('svg[data-empty-icon="file"]')).not.toBeNull();
        expect(empty?.querySelector("button")).toBeNull();
    });

    it("shares the inline preview status and Retry when an image request fails", async () => {
        const client = {
            mediaUrl: jest
                .fn()
                .mockRejectedValueOnce(new Error("Connection interrupted"))
                .mockReturnValue(new Promise<string>(() => undefined)),
        } as unknown as MatronJournalClient;
        const opener = document.createElement("button");
        document.body.append(opener);
        const request: FilePreviewRequest = {
            source: { kind: "blob", blobRef: "image", name: "chart.png", mime: "image/png", size: 1024 },
            open: jest.fn(),
        };
        const view = await mount(
            <FilePreviewPanel
                client={client}
                request={request}
                opener={opener}
                onClose={jest.fn()}
                row={null}
                host={null}
                split={false}
            />,
        );
        const error = view.querySelector('[role="alert"].mj_FilesPreview_status_error');
        expect(error?.textContent).toBe("Connection interruptedRetry");
        await act(async () => error!.querySelector("button")!.click());
        const loading = view.querySelector('[role="status"].mj_FilesPreview_status_loading');
        expect(loading?.textContent).toBe("Loading image…");
        expect(loading?.querySelector(".mj_FilesPreview_spinner")).not.toBeNull();
    });

    it("closes on Esc, but not while typing in a field", async () => {
        const onClose = jest.fn();
        await panel(markdown("md1", "notes.md"), onClose);
        const field = document.createElement("textarea");
        document.body.append(field);
        field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        expect(onClose).not.toHaveBeenCalled();
        document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    // Room beside the view for the widest panel: the grip reads the width shown, which a narrow
    // view would cap.
    const roomy = (): void => {
        jest.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
            () => ({ left: 0, right: 1400, width: 1400 }) as DOMRect,
        );
    };

    it("remembers the grip width across mounts, clamps it, and resets it", async () => {
        roomy();
        const request = markdown("md1", "notes.md");
        let aside = await panel(request);
        const grip = () => aside.querySelector(".mn_FilePreview_grip")!;
        await act(async () => grip().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })));
        expect(sidePanelMemory.width()).toBe(390);
        await act(async () => root!.unmount());
        aside = await panel(request);
        expect(grip().getAttribute("aria-valuenow")).toBe("390");
        await act(async () => root!.unmount());
        localStorage.setItem("matron-side-panels", JSON.stringify({ width: 700, chats: [] }));
        aside = await panel(request);
        expect(grip().getAttribute("aria-valuenow")).toBe("520");
        await act(async () => grip().dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
        expect(grip().getAttribute("aria-valuenow")).toBe("380");
        expect(sidePanelMemory.width()).toBe(380);
    });

    it("resizes from its grip with the arrow keys, between 320 and 520", async () => {
        roomy();
        const aside = await panel(markdown("md1", "notes.md"));
        const grip = aside.querySelector<HTMLElement>(".mn_FilePreview_grip")!;
        expect(grip.getAttribute("aria-valuenow")).toBe("380");
        await act(async () => grip.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true })));
        expect(grip.getAttribute("aria-valuenow")).toBe("520");
        await act(async () => grip.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true })));
        expect(grip.getAttribute("aria-valuenow")).toBe("320");
    });
});

describe("the file preview panel follows the page", () => {
    const FilePreviewPanel = makeFilePreviewPanel(previewParts);

    async function open(source: FilePreviewRequest["source"], onClose = jest.fn()): Promise<HTMLElement> {
        (globalThis as { fetch?: unknown }).fetch = jest.fn(
            async () => ({ ok: true, text: async () => "# A" }) as Response,
        );
        const client = { mediaUrl: async (id: string) => `blob:test/${id}`, filesApi: () => undefined };
        const opener = document.createElement("button");
        opener.setAttribute("data-file-ref", "md1");
        const row = document.createElement("div");
        const host = document.createElement("div");
        host.tabIndex = -1;
        host.append(opener);
        row.append(host);
        document.body.append(row);
        await mount(
            <FilePreviewPanel
                client={client as unknown as MatronJournalClient}
                request={{ source, open: jest.fn() }}
                opener={opener}
                onClose={onClose}
                row={row}
                host={host}
                split={false}
            />,
        );
        await act(async () => undefined);
        return document.querySelector<HTMLElement>("aside.mn_FilePreview")!;
    }

    const notes = { kind: "blob" as const, blobRef: "md1", name: "notes.md", mime: "text/markdown", size: 4096 };

    it("restores the displayed preferred width when the page has room again", async () => {
        jest.replaceProperty(window, "innerWidth", 1280);
        windowWide(1280);
        sidePanelMemory.setWidth(undefined, 520);
        let room = 840;
        jest.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
            const right = this.querySelector("[data-file-ref]") ? room : 0;
            return { left: 0, right, width: right } as DOMRect;
        });
        const aside = await open(notes);
        expect(aside.style.width).toBe("424px");
        expect(sidePanelMemory.width()).toBe(520);
        // The separator reads the width shown, and moves from it.
        const grip = aside.querySelector<HTMLElement>(".mn_FilePreview_grip")!;
        expect(grip.getAttribute("aria-valuenow")).toBe("424");
        expect(grip.getAttribute("aria-valuemax")).toBe("424");
        await act(async () => grip.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
        expect(sidePanelMemory.width()).toBe(414);
        expect(aside.style.width).toBe("414px");
        // Below what the room allows, it still says how far it can go, and Home saves that.
        await act(async () => sidePanelMemory.setWidth(undefined, 350));
        expect(grip.getAttribute("aria-valuemax")).toBe("424");
        await act(async () => grip.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true })));
        expect(sidePanelMemory.width()).toBe(424);
        sidePanelMemory.setWidth(undefined, 520);
        room = 1200;
        await act(async () => {
            window.dispatchEvent(new Event("resize"));
            await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
        });
        expect(aside.style.width).toBe("520px");
        expect(sidePanelMemory.width()).toBe(520);
    });

    it("closes when the window narrows under 1000", async () => {
        const onClose = jest.fn();
        await open(notes, onClose);
        windowWide(999);
        await act(async () => {
            window.dispatchEvent(new Event("resize"));
            await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
        });
        expect(onClose).toHaveBeenCalled();
    });

    it("takes Esc ahead of the chat's own Esc (back to the parent chat)", async () => {
        const onClose = jest.fn();
        await open(notes, onClose);
        const parent = jest.fn((event: KeyboardEvent) => {
            if (!event.defaultPrevented) parentWent();
        });
        const parentWent = jest.fn();
        document.addEventListener("keydown", parent);
        document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
        document.removeEventListener("keydown", parent);
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(parentWent).not.toHaveBeenCalled();
    });

    it("reads nothing for a text file over the inline limit", async () => {
        const aside = await open({ ...notes, size: 50_000_000 });
        expect(aside.querySelector(".mn_FilePreview_body")!.textContent).toContain("too large to preview here");
        expect((globalThis as unknown as { fetch: jest.Mock }).fetch).not.toHaveBeenCalled();
    });

    it("returns focus to the same file's chip when the opener is gone", async () => {
        await open(notes);
        const host = document.querySelector<HTMLElement>("[data-file-ref]")!.parentElement!;
        host.querySelector("[data-file-ref]")!.remove();
        const again = document.createElement("button");
        again.setAttribute("data-file-ref", "md1");
        host.append(again);
        (document.activeElement as HTMLElement | null)?.blur();
        await act(async () => root!.unmount());
        root = undefined;
        expect(document.activeElement).toBe(again);
    });
});

describe("chat item previews", () => {
    it.each([1440, 390])(
        "opens a table from the item panel at %ipx and returns to its Expand button",
        async (width) => {
            windowWide(width);
            globalThis.fetch = jest.fn(async () => ({ ok: true, text: async () => "a,b\n1,2" }) as Response);
            const client = new MatronJournalClient();
            jest.spyOn(client, "mediaUrl").mockResolvedValue("blob:table");
            jest.spyOn(client, "readItem").mockResolvedValue({
                item: trackerItem({
                    num: 21,
                    attachments: [{ blob_ref: "table", name: "table.csv", mime: "text/csv", size: 100 }],
                }),
                comments: [],
            });
            const download = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
            const row = React.createRef<HTMLDivElement>();
            const host = React.createRef<HTMLDivElement>();
            const view = await mount(
                <div ref={row}>
                    <div ref={host}>
                        <a href="matron://item/21">Item</a>
                    </div>
                    <FilePreviewRoot
                        client={client}
                        row={row}
                        host={host}
                        split={false}
                        intercept={{ current: undefined }}
                        items
                        othersOpen={false}
                        closeOthers={() => undefined}
                        viewKey="chat"
                    />
                </div>,
            );
            await act(async () =>
                view
                    .querySelector<HTMLAnchorElement>("a")!
                    .dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })),
            );
            const expand = view.querySelector<HTMLButtonElement>(".mn_ItemPreview .mn_MediaExpand")!;
            expect(expand).not.toBeNull();
            expect(view.querySelector(".mn_ItemPreview")?.getAttribute("role")).toBe(width === 390 ? "dialog" : null);
            expand.focus();
            await act(async () => expand.click());
            expect(download).not.toHaveBeenCalled();
            expect(view.querySelector('[aria-label="File preview"] .mn_FilePreview_table')).not.toBeNull();
            await act(async () => view.querySelector<HTMLButtonElement>('[aria-label="Close preview"]')!.click());
            expect(view.querySelector('[aria-label="File preview"]')).toBeNull();
            expect(document.activeElement).toBe(expand);
        },
    );

    it.each([1440, 1050, 390])("routes chat item links at %ipx, swaps and closes", async (width) => {
        windowWide(width);
        const client = new MatronJournalClient();
        const lookup = jest.spyOn(client, "lookupNumber");
        jest.spyOn(client, "readItem").mockImplementation(async (num) => ({
            item: trackerItem({ num, title: `Item #${num}` }),
            comments: [],
        }));
        const navigate = jest.spyOn(client, "openTrackerLink").mockImplementation(() => undefined);
        const openItem = jest.spyOn(client, "openTrackerItem").mockImplementation(() => undefined);
        const row = React.createRef<HTMLDivElement>();
        const host = React.createRef<HTMLDivElement>();
        const intercept = { current: undefined };
        const view = await mount(
            <div ref={row}>
                <div ref={host}>
                    {["item/21", "item/22", "mission/23", "project/24", "convo/example"].map((path) => (
                        <a
                            key={path}
                            href={`matron://${path}`}
                            onClick={(e) => {
                                e.preventDefault();
                                const link = parseMatronHref(`matron://${path}`)!;
                                client.openTrackerLink(link.kind, link.target);
                            }}
                        >
                            {path}
                        </a>
                    ))}
                    <button {...fileChipAttrs("example-file", "example.zip", "application/zip", 1, true)}>File</button>
                </div>
                <FilePreviewRoot
                    client={client}
                    parts={previewParts}
                    row={row}
                    host={host}
                    split={false}
                    intercept={intercept}
                    items
                    othersOpen={false}
                    closeOthers={() => undefined}
                    viewKey="chat"
                />
            </div>,
        );
        const click = async (path: string) =>
            act(async () => view.querySelector<HTMLAnchorElement>(`a[href="matron://${path}"]`)!.click());
        await click("item/21");
        expect(view.querySelector(".mn_ItemPreview")?.textContent).toContain("Item #21");
        expect(view.querySelector(".mn_ItemPreview")?.textContent).not.toContain("Couldn't load this part");
        await click("item/22");
        expect(view.querySelectorAll(".mn_ItemPreview")).toHaveLength(1);
        expect(view.querySelector(".mn_ItemPreview")?.textContent).toContain("Item #22");
        for (const path of ["mission/23", "project/24", "convo/example"]) await click(path);
        expect(navigate.mock.calls).toEqual([
            ["mission", 23],
            ["project", 24],
            ["convo", "example"],
        ]);
        expect(openItem).not.toHaveBeenCalled();
        await click("item/22");
        if (width >= 1000) {
            await act(async () => view.querySelector<HTMLButtonElement>("[data-file-ref]")!.click());
            expect(view.querySelector(".mn_ItemPreview")).toBeNull();
            expect(view.querySelector(".mn_FilePreview")).not.toBeNull();
            await click("item/21");
            expect(view.querySelectorAll(".mn_FilePreview")).toHaveLength(1);
        }
        await act(async () => view.querySelector<HTMLButtonElement>('[aria-label="Close item preview"]')!.click());
        expect(view.querySelector(".mn_ItemPreview")).toBeNull();
        await click("item/21");
        await act(async () => view.querySelector<HTMLButtonElement>('[aria-label="Open in For you"]')!.click());
        expect(openItem).toHaveBeenCalledWith(21);
        expect(lookup).not.toHaveBeenCalled();
    });
    it("releases a pending item preview when Docs takes the slot", async () => {
        const env = jest.replaceProperty(process, "env", { ...process.env, MATRON_DOCS: "1" });
        try {
            windowWide(1440);
            const client = new MatronJournalClient();
            const resolve = jest.spyOn(client, "resolveLinkedItem").mockImplementation(() => new Promise(() => {}));
            const row = React.createRef<HTMLDivElement>();
            const host = React.createRef<HTMLDivElement>();
            const intercept = { current: undefined };
            const contents = (docsOpen: boolean) => (
                <div ref={row}>
                    <div ref={host}>
                        <a href="matron://item/21">Item</a>
                    </div>
                    {docsOpen && <aside aria-label="Document" />}
                    <FilePreviewRoot
                        client={client}
                        row={row}
                        host={host}
                        split={false}
                        intercept={intercept}
                        items
                        othersOpen={false}
                        docsOpen={docsOpen}
                        closeOthers={() => undefined}
                        viewKey="chat"
                    />
                </div>
            );
            const view = await mount(contents(false));
            await act(async () => view.querySelector<HTMLAnchorElement>("a")!.click());
            expect(view.querySelector(".mn_ItemPreview")).not.toBeNull();
            const signal = resolve.mock.calls[0][2];
            expect(signal?.aborted).toBe(false);
            await act(async () => root!.render(contents(true)));
            expect(view.querySelector(".mn_ItemPreview")).toBeNull();
            expect(signal?.aborted).toBe(true);
            await act(async () => root!.render(contents(false)));
            expect(view.querySelector(".mn_ItemPreview")).toBeNull();
        } finally {
            env.restore();
        }
    });

    it("resolves own-number HTTPS links into the matching view, and leaves the current look alone", async () => {
        windowWide(1440);
        const client = new MatronJournalClient();
        jest.spyOn(client, "getSnapshot").mockReturnValue({
            ...client.getSnapshot(),
            session: { serverUrl: "https://example.com", token: "fixture", deviceId: 1, userId: 1, username: "alice" },
        });
        const read = jest.spyOn(client, "readItem").mockImplementation(async (num) => {
            if (num === 22) throw new JournalApiError("not_found", 404, "not_found");
            return { item: trackerItem({ num, title: `Item #${num}` }), comments: [] };
        });
        const lookup = jest
            .spyOn(client, "lookupNumber")
            .mockResolvedValue({ status: "found", hit: { kind: "mission", id: "example-mission", num: 22 } });
        const navigate = jest.spyOn(client, "openTrackerLink").mockImplementation(() => undefined);
        const mission = jest.spyOn(client, "openTrackerMission");
        const row = React.createRef<HTMLDivElement>();
        const host = React.createRef<HTMLDivElement>();
        const intercept = { current: undefined };
        const url = (num: number, owner = "alice") => `${window.location.origin}/journal/u/${owner}/${num}`;
        const scene = (items: boolean) => (
            <div ref={row}>
                <div ref={host}>
                    {[21, 22].map((num) => (
                        <a
                            key={num}
                            className="mj_TrackerLink"
                            href={url(num)}
                            onClick={(e) => {
                                e.preventDefault();
                                client.openTrackerLink("link", url(num));
                            }}
                        >
                            #{num}
                        </a>
                    ))}
                    <a
                        className="mj_TrackerLink"
                        href={url(21, "Alice")}
                        onClick={(e) => {
                            e.preventDefault();
                            client.openTrackerLink("link", url(21, "Alice"));
                        }}
                    >
                        Foreign #21
                    </a>
                </div>
                <FilePreviewRoot
                    client={client}
                    parts={previewParts}
                    row={row}
                    host={host}
                    split={false}
                    intercept={intercept}
                    items={items}
                    othersOpen={false}
                    closeOthers={() => undefined}
                    viewKey="chat"
                />
            </div>
        );
        const view = await mount(scene(false));
        const click = (num: number) =>
            act(async () => view.querySelector<HTMLAnchorElement>(`a[href="${url(num)}"]`)!.click());
        await click(21);
        expect(navigate).toHaveBeenCalledWith("link", url(21));
        expect(view.querySelector(".mn_ItemPreview")).toBeNull();
        await act(async () => root!.render(scene(true)));
        await click(21);
        expect(view.querySelector(".mn_ItemPreview")?.textContent).toContain("Item #21");
        expect(lookup).not.toHaveBeenCalled();
        await click(22);
        expect(read).toHaveBeenCalledWith(22, expect.any(AbortSignal));
        expect(lookup).toHaveBeenCalledWith(22, expect.any(AbortSignal));
        expect(navigate).not.toHaveBeenCalledWith("link", url(22));
        expect(view.querySelector(".mn_ItemPreview")).toBeNull();
        expect(mission).toHaveBeenCalledWith(22);
        read.mockClear();
        await act(async () => view.querySelector<HTMLAnchorElement>(`a[href="${url(21, "Alice")}"]`)!.click());
        expect(navigate).toHaveBeenCalledWith("link", url(21, "Alice"));
        expect(read).not.toHaveBeenCalled();
        expect(view.querySelector(".mn_ItemPreview")).toBeNull();
    });
    it.each(["retap", "row", "close"])("ignores an obsolete preview redirect after %s", async (later) => {
        windowWide(1440);
        const client = new MatronJournalClient();
        jest.spyOn(client, "readItem")
            .mockRejectedValueOnce(new JournalApiError("not_found", 404, "not_found"))
            .mockResolvedValue({ item: trackerItem({ num: 22, title: "New item" }), comments: [] });
        let finish!: (outcome: NumberLookupOutcome) => void;
        const lookup = jest.spyOn(client, "lookupNumber").mockImplementation(
            () =>
                new Promise((resolve) => {
                    finish = resolve;
                }),
        );
        const row = React.createRef<HTMLDivElement>();
        const host = React.createRef<HTMLDivElement>();
        const view = await mount(
            <div ref={row}>
                <div ref={host}>
                    <a href="matron://item/21">Slow</a>
                    <a href="matron://item/22">New</a>
                </div>
                <FilePreviewRoot
                    client={client}
                    row={row}
                    host={host}
                    split={false}
                    intercept={{ current: undefined }}
                    items
                    othersOpen={false}
                    closeOthers={() => undefined}
                    viewKey="chat"
                />
            </div>,
        );
        await act(async () => view.querySelector<HTMLAnchorElement>('a[href="matron://item/21"]')!.click());
        expect(lookup).toHaveBeenCalledWith(21, expect.any(AbortSignal));
        if (later === "retap")
            await act(async () => view.querySelector<HTMLAnchorElement>('a[href="matron://item/22"]')!.click());
        else if (later === "row") await act(async () => client.openTrackerMission(99));
        else await act(async () => view.querySelector<HTMLButtonElement>('[aria-label="Close item preview"]')!.click());
        await act(async () => finish({ status: "found", hit: { kind: "mission", id: "old", num: 21 } }));
        expect(client.getSnapshot().trackerView?.selectedMissionId).toBe(later === "row" ? 99 : undefined);
        if (later === "retap") expect(view.querySelector(".mn_ItemPreview")?.textContent).toContain("New item");
        if (later === "close") expect(view.querySelector(".mn_ItemPreview")).toBeNull();
    });

    it.each(["pending", "loaded", "failed"])("closes a %s item preview on a same-chat rail tap", async (phase) => {
        windowWide(1440);
        const client = new MatronJournalClient();
        (client as unknown as { state: ClientState }).state = {
            ...client.getSnapshot(),
            selectedConversationId: "chat",
        };
        const detail = { item: trackerItem({ num: 21, title: "Loaded item" }), comments: [] };
        let finish!: (value: typeof detail) => void;
        const read = jest.spyOn(client, "readItem");
        if (phase === "pending")
            read.mockReturnValueOnce(
                new Promise((resolve) => {
                    finish = resolve;
                }),
            );
        else if (phase === "failed") read.mockRejectedValueOnce(new Error("offline"));
        else read.mockResolvedValueOnce(detail);
        read.mockResolvedValue(detail);
        const row = React.createRef<HTMLDivElement>();
        const host = React.createRef<HTMLDivElement>();
        const view = await mount(
            <div ref={row}>
                <div ref={host}>
                    <a href="matron://item/21">Item</a>
                </div>
                <FilePreviewRoot
                    client={client}
                    row={row}
                    host={host}
                    split={false}
                    intercept={{ current: undefined }}
                    items
                    othersOpen={false}
                    closeOthers={() => undefined}
                    viewKey="chat"
                />
            </div>,
        );
        const click = () => act(async () => view.querySelector<HTMLAnchorElement>("a")!.click());
        await click();
        const preview = () => view.querySelector(".mn_ItemPreview");
        expect(preview()?.textContent).toContain(
            phase === "pending" ? "Loading" : phase === "loaded" ? "Loaded item" : "Check your connection",
        );
        await act(async () => client.showChats(false));
        expect(client.getSnapshot().selectedConversationId).toBe("chat");
        expect(preview()).toBeNull();
        if (phase === "pending") await act(async () => finish(detail));
        expect(preview()).toBeNull();
        await click();
        expect(preview()?.textContent).toContain("Loaded item");
    });

    it("opens a generic mission link, renders missing numbers, and retries real item reads", async () => {
        windowWide(390);
        const client = new MatronJournalClient();
        const lookup = jest.spyOn(client, "lookupNumber").mockImplementation(async (num) => {
            if (num === 23) return { status: "found", hit: { kind: "mission", id: "m23", num } };
            return { status: "none" };
        });
        const read = jest
            .spyOn(client, "readItem")
            .mockRejectedValueOnce(new JournalApiError("not_found", 404, "not_found"))
            .mockRejectedValueOnce(new JournalApiError("not_found", 404, "not_found"))
            .mockRejectedValueOnce(new JournalApiError("offline", 0))
            .mockResolvedValueOnce({ item: trackerItem({ num: 21, title: "An item" }), comments: [] })
            .mockRejectedValueOnce(new JournalApiError("not_found", 404, "not_found"))
            .mockResolvedValueOnce({ item: trackerItem({ num: 21, title: "Item recovered" }), comments: [] });
        const row = React.createRef<HTMLDivElement>();
        const host = React.createRef<HTMLDivElement>();
        const view = await mount(
            <div ref={row}>
                <div ref={host}>
                    {[21, 23, 24].map((num) => (
                        <a key={num} href={`matron://item/${num}`}>
                            #{num}
                        </a>
                    ))}
                </div>
                <FilePreviewRoot
                    client={client}
                    row={row}
                    host={host}
                    split={false}
                    intercept={{ current: undefined }}
                    items
                    othersOpen={false}
                    closeOthers={() => undefined}
                    viewKey="chat"
                />
            </div>,
        );
        const click = (num: number) =>
            act(async () => view.querySelector<HTMLAnchorElement>(`a[href="matron://item/${num}"]`)!.click());
        const text = () => view.querySelector(".mn_ItemPreview")?.textContent;
        await click(23);
        expect(client.getSnapshot().trackerView).toEqual(
            expect.objectContaining({ view: "missions", selectedMissionId: 23 }),
        );
        expect(view.querySelector(".mn_ItemPreview")).toBeNull();
        expect(read).toHaveBeenCalledWith(23, expect.any(AbortSignal));
        await click(24);
        expect(text()).toContain("Not found");
        expect(text()).not.toContain("Check your connection");
        expect(read).toHaveBeenCalledWith(24, expect.any(AbortSignal));
        await click(21);
        expect(text()).toContain("Check your connection");
        await act(async () => view.querySelector<HTMLButtonElement>(".mn_ErrorButton")!.click());
        expect(text()).toContain("An item");
        await click(21);
        expect(text()).toContain("Not found");
        expect(text()).not.toContain("Check your connection");
        await click(21);
        expect(text()).toContain("Item recovered");
        expect(read).toHaveBeenCalledTimes(6);
        expect(lookup.mock.calls).toEqual([
            [23, expect.any(AbortSignal)],
            [24, expect.any(AbortSignal)],
            [21, expect.any(AbortSignal)],
        ]);
    });
});
