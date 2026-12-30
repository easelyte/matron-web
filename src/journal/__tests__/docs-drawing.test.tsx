/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import { MarkdownBody } from "../markdown";
import { Drawing, drawingFrom } from "../new/docs/Drawing";
import { DocumentPaper } from "../new/docs/version-body";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const svg = (inside: string, attributes = 'xmlns="http://www.w3.org/2000/svg" ') =>
    `<svg ${attributes}viewBox="0 0 40 20">${inside}</svg>`;
const fence = (source: string, language = "svg") => `Before\n\n\`\`\`${language}\n${source}\n\`\`\`\n\nAfter`;

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
    container = document.body.appendChild(document.createElement("div"));
    root = createRoot(container);
});
afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
});

const render = (text: string) =>
    act(async () => root.render(<MarkdownBody text={text} label="document" variant="document" drawing={Drawing} />));
const picture = () => container.querySelector<HTMLImageElement>(".mn_DocsDrawing img");

it("shows an svg block as a picture named by its title", async () => {
    await render(fence(svg("<title>Site map</title><rect width='4' height='4'/>")));
    expect(picture()?.alt).toBe("Site map");
    expect(decodeURIComponent(picture()!.src)).toContain("<rect");
    expect(container.querySelector(".mj_CodeBlock")).toBeNull();
    expect(container.textContent).toMatch(/^Before\s*After$/);
});

it("keeps everything in the drawing inside the image", async () => {
    await render(fence(svg('<script>alert(1)</script><a href="javascript:alert(1)"><text onclick="x()">a</text></a>')));
    expect(picture()?.src).toMatch(/^data:image\/svg\+xml;/);
    expect(container.querySelector("svg, script, a, text, iframe, object")).toBeNull();
});

it("adds a missing namespace, and refuses anything that isn't one whole drawing", () => {
    expect(decodeURIComponent(drawingFrom(svg("<rect/>", ""))!.src)).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(drawingFrom(svg("<rect/>", 'aria-label="Plan" xmlns="http://www.w3.org/2000/svg" '))?.name).toBe("Plan");
    for (const source of ["", "hello", "<svg", svg("<rect>"), svg("") + svg(""), "<html/>", svg("", 'xmlns="urn:x" ')])
        expect(drawingFrom(source)).toBeNull();
});

it("tries a missing namespace only once", () => {
    expect(drawingFrom(`<!-- <svg --><svg><rect width="1" height="1"/></svg>`)).toBeNull();
});

it("draws a block inside a quote or a list", async () => {
    for (const mark of ["> ", "- "]) {
        const indent = mark === "> " ? mark : "  ";
        await render(`${mark}~~~svg\n${indent}<svg>\n${indent}<circle r="5"/></svg>\n${indent}~~~`);
        expect(decodeURIComponent(picture()?.src ?? "")).toContain("<circle");
    }
});

it("falls back to the code when the drawing is broken or the browser can't show it", async () => {
    await render(fence("<svg viewBox="));
    expect(picture()).toBeNull();
    expect(container.querySelector(".mj_CodeBlock")?.textContent).toContain("<svg viewBox=");
    await render(fence(svg("<rect/>")));
    await act(async () => picture()!.dispatchEvent(new Event("error")));
    expect(picture()).toBeNull();
    expect(container.querySelector(".mj_CodeBlock")?.textContent).toContain("<rect/>");
});

it("draws only in Docs, and only svg blocks", async () => {
    await act(async () => root.render(<MarkdownBody text={fence(svg("<rect/>"))} label="file" variant="document" />));
    expect(picture()).toBeNull();
    await render(fence(svg("<rect/>"), "html"));
    expect(picture()).toBeNull();
});

it("shows a title the text repeats only once", async () => {
    const headings = async (markdown: string) => {
        const version = { title: "Spring launch plan", markdown };
        await act(async () => root.render(<DocumentPaper version={version} body={{ current: null }} />));
        return [...container.querySelectorAll("h1, h2")].map((heading) => heading.textContent);
    };
    expect(await headings("# Spring **launch**  plan #\n\nHello.")).toEqual(["Spring launch plan"]);
    expect(container.textContent).toContain("Hello.");
    expect(await headings("## spring launch plan")).toEqual(["Spring launch plan"]);
    expect(await headings("# Spring launch plan, part 2\n\nHello.")).toEqual([
        "Spring launch plan",
        "Spring launch plan, part 2",
    ]);
    expect(await headings("Hello.\n\n# Spring launch plan")).toEqual(["Spring launch plan", "Spring launch plan"]);
});
