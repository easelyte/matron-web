/*
Copyright 2026 Matron Contributors.
SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
    FileCard,
    fileCardGroup,
    AUTO_FILE_MAX_BYTES,
    PHONE_AUTO_FILE_MAX_BYTES,
    AUTO_PDF_MAX_BYTES,
} from "../new/chats/FileCard";
import { MatronJournalClient } from "../client";
import { JournalApiError } from "../api";
import { loadPdf } from "../pdf-render";

jest.mock("../pdf-render", () => ({
    loadPdf: jest.fn().mockResolvedValue({
        numPages: 12,
        renderPageToWidth: jest.fn().mockResolvedValue(undefined),
        destroy: jest.fn(),
    }),
}));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let client: MatronJournalClient;
let enter: () => void;
let phone: boolean;
let source: string;
const originalFetch = globalThis.fetch;
const originalObserver = globalThis.IntersectionObserver;
const originalMatch = window.matchMedia;

beforeEach(() => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    client = new MatronJournalClient();
    jest.spyOn(client, "mediaUrl").mockResolvedValue("blob:fixture");
    phone = false;
    source = "one\ntwo\nthree\nfour\nfive\nsix";
    window.matchMedia = jest.fn((query) => ({ matches: phone && query === "(max-width: 700px)" }) as MediaQueryList);
    globalThis.IntersectionObserver = class {
        constructor(callback: IntersectionObserverCallback) {
            enter = () =>
                callback(
                    [{ isIntersecting: true } as IntersectionObserverEntry],
                    this as unknown as IntersectionObserver,
                );
        }
        observe() {}
        disconnect() {}
    } as unknown as typeof IntersectionObserver;
    globalThis.fetch = jest.fn(
        async () =>
            ({
                ok: true,
                text: async () => source,
                arrayBuffer: async () => new ArrayBuffer(1),
            }) as Response,
    );
    jest.clearAllMocks();
});

afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    globalThis.fetch = originalFetch;
    globalThis.IntersectionObserver = originalObserver;
    window.matchMedia = originalMatch;
    jest.restoreAllMocks();
});

async function mount(filename: string, size: number | null = 100) {
    await act(async () =>
        root.render(<FileCard client={client} mediaId="blob-a" filename={filename} size={size ?? undefined} />),
    );
}
const tap = () => container.querySelector<HTMLButtonElement>(".mn_FileCardTap")!;
const near = () => act(async () => enter());

it.each([
    ["report.pdf", "pdf"],
    ["budget.csv", "table"],
    ["budget.tsv", "table"],
    ["notes.md", "text"],
    ["source.tsx", "text"],
    ["page.html", "text"],
    ["data.json", "text"],
    ["plan.docx", "office"],
    ["data.ods", "office"],
    ["bundle.zip", "archive"],
    ["unknown.bin", "binary"],
])("classifies %s as %s", (name, group) => expect(fileCardGroup(name)).toBe(group));

it.each(["plan.docx", "bundle.zip", "unknown.bin"])("renders %s as download-only", async (name) => {
    await mount(name);
    expect(container.querySelectorAll("button")).toHaveLength(1);
    expect(container.querySelector("button")?.getAttribute("aria-label")).toBe(`Download ${name}`);
    expect(client.mediaUrl).not.toHaveBeenCalled();
});

it("draws a caption as its own bubble under the card, as media does", async () => {
    await act(async () =>
        root.render(
            <FileCard client={client} mediaId="blob-a" filename="plan.docx" size={100} caption="Random pick" />,
        ),
    );
    const card = container.querySelector(".mn_FileCard")!;
    expect(card.querySelector(".mn_FileCardCaption")).toBeNull();
    const caption = card.nextElementSibling!;
    expect(caption.className).toBe("mn_FileCardCaption mn_CaptionBubble");
    expect(caption.textContent).toBe("Random pick");
    expect(card.parentElement?.className).toBe("mn_MediaWithCaption");
});

it("leaves an uncaptioned card unwrapped", async () => {
    await act(async () => root.render(<FileCard client={client} mediaId="blob-a" filename="plan.docx" size={100} />));
    expect(container.firstElementChild?.className).toBe("mn_FileCard");
});

it("shows five escaped source lines and the count, with both accessible actions", async () => {
    source = "<h1>heading</h1>\ntwo\nthree\nfour\nfive\nsix";
    await mount("page.html");
    expect(client.mediaUrl).not.toHaveBeenCalled();
    await near();
    expect(container.querySelector("pre")?.textContent).toBe(source.split("\n").slice(0, 5).join("\n"));
    expect(container.querySelector("h1")).toBeNull();
    expect(container.textContent).toContain("6 lines");
    expect(container.querySelector('[aria-label="Download page.html"]')).not.toBeNull();
    expect(container.querySelector('[aria-label="Open page.html full screen"]')).not.toBeNull();
});

it("shows a four by four sample and full data row and column counts", async () => {
    source = 'a,b,c,d,e\n1,"2,3",4,5,6\n1,2,3,4,5\n1,2,3,4,5\n1,2,3,4,5';
    await mount("budget.csv");
    await near();
    expect(container.querySelectorAll("tr")).toHaveLength(4);
    expect(container.querySelectorAll("th,td")).toHaveLength(16);
    expect(container.textContent).toContain("4 rows · 5 columns");
    expect(container.querySelectorAll("td")[1].textContent).toBe("2,3");
});

it("counts one row and one column as one", async () => {
    source = "name\nPrint";
    await mount("one.csv");
    await near();
    expect(container.textContent).toContain("1 row · 1 column");
});

it.each([false, true])("gates above the size limit (phone=%s)", async (narrow) => {
    phone = narrow;
    await mount("notes.md", (phone ? PHONE_AUTO_FILE_MAX_BYTES : AUTO_FILE_MAX_BYTES) + 1);
    expect(tap().textContent).toBe("Preview");
    expect(client.mediaUrl).not.toHaveBeenCalled();
    await act(async () => tap().click());
    expect(client.mediaUrl).toHaveBeenCalledTimes(1);
    expect(container.querySelector("pre")).not.toBeNull();
});

it.each([false, true])("automatically loads at the exact limit (phone=%s)", async (narrow) => {
    phone = narrow;
    await mount("notes.md", phone ? PHONE_AUTO_FILE_MAX_BYTES : AUTO_FILE_MAX_BYTES);
    expect(tap()).toBeNull();
    await near();
    expect(client.mediaUrl).toHaveBeenCalledTimes(1);
});

it.each([false, true])("loads PDF only near view or on phone tap (phone=%s)", async (narrow) => {
    phone = narrow;
    await mount("report.pdf");
    expect(loadPdf).not.toHaveBeenCalled();
    expect(client.mediaUrl).not.toHaveBeenCalled();
    if (phone) await act(async () => tap().click());
    else await near();
    expect(loadPdf).toHaveBeenCalledTimes(1);
    expect(container.querySelector("canvas")).not.toBeNull();
    expect(container.textContent).toContain("12 pages");
});

it("loads a PDF above the text limit near view on a laptop, and asks for a tap above the PDF limit", async () => {
    await mount("report.pdf", 412_000);
    expect(tap()).toBeNull();
    await near();
    expect(loadPdf).toHaveBeenCalledTimes(1);
    await act(async () => root.unmount());
    root = createRoot(container);
    jest.mocked(loadPdf).mockClear();
    await mount("report.pdf", AUTO_PDF_MAX_BYTES + 1);
    expect(tap().textContent).toBe("Preview");
    expect(loadPdf).not.toHaveBeenCalled();
});

it("requires a tap for unknown size", async () => {
    await mount("notes.md", null);
    expect(tap()).not.toBeNull();
    expect(client.mediaUrl).not.toHaveBeenCalled();
});

it.each(["budget.csv", "notes.md", "report.pdf"])("keeps Expand and retries a failed %s excerpt", async (name) => {
    jest.mocked(globalThis.fetch).mockRejectedValueOnce(new Error("Unavailable"));
    await mount(name);
    await near();
    expect(container.querySelector(".mn_FileCardExcerpt")).toBeNull();
    expect(container.querySelector(`[aria-label="Download ${name}"]`)).not.toBeNull();
    expect(container.querySelector(`[aria-label="Open ${name} full screen"]`)).not.toBeNull();
    expect(tap().textContent).toBe("Retry");
    await act(async () => tap().click());
    expect(client.mediaUrl).toHaveBeenCalledTimes(2);
    expect(container.querySelector(".mn_FileCardExcerpt")).not.toBeNull();
});

it("renders the existing expired placeholder after a reaped blob", async () => {
    jest.mocked(client.mediaUrl).mockRejectedValueOnce(new JournalApiError("Expired", 404));
    await mount("notes.md");
    await near();
    expect(container.querySelector(".mj_File_expired")).not.toBeNull();
});

it("leaves PDF and Markdown Expand to their own viewers and sends other text to the preview panel", async () => {
    const expand = (name: string) => container.querySelector(`[aria-label="Open ${name} full screen"]`)!;
    await mount("notes.md");
    expect(expand("notes.md").hasAttribute("data-file-card-open")).toBe(false);
    await mount("report.pdf");
    expect(expand("report.pdf").hasAttribute("data-file-card-open")).toBe(false);
    await mount("server.ts");
    expect(expand("server.ts").hasAttribute("data-file-card-open")).toBe(true);
});
