/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { toString } from "hast-util-to-string";

import { FILE_VIEWER_OPEN } from "../../../src/journal/files-link";
import { copyText } from "../../../src/journal/clipboard";
import {
    HIGHLIGHT_MAX,
    MARKDOWN_MAX,
    MARKDOWN_MAX_LINES,
    MarkdownBody,
    RichTextContext,
    loadHighlighter,
    isSameOriginImage,
    markdownToPlainText,
} from "../../../src/journal/markdown";
import type { TrackerLinkHandler } from "../../../src/journal/types";

jest.mock("../../../src/journal/clipboard", () => ({
    ...jest.requireActual("../../../src/journal/clipboard"),
    copyText: jest.fn(),
}));
jest.mock("hast-util-to-string", () => {
    const actual = jest.requireActual("hast-util-to-string");
    return { ...actual, toString: jest.fn(actual.toString) };
});

const copyTextMock = jest.mocked(copyText);
const actualToString = jest.requireActual<typeof import("hast-util-to-string")>("hast-util-to-string").toString;
const toStringMock = jest.mocked(toString);

interface RenderedMarkdown {
    container: HTMLDivElement;
    root: Root;
}

const rendered: RenderedMarkdown[] = [];

// The highlighter is loaded on first use; load it up front so these tests see highlighted output
// on the first render, as before. markdown-lazy-highlight-test.ts covers the loading itself.
beforeAll(() => loadHighlighter());

async function renderMarkdown(text: string, streaming = false, richText = false): Promise<HTMLDivElement> {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    rendered.push({ container, root });
    await act(async () => {
        root.render(
            React.createElement(
                RichTextContext.Provider,
                { value: richText },
                React.createElement(MarkdownBody, { text, streaming, label: "test-message" }),
            ),
        );
    });
    return container;
}

beforeAll(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(async () => {
    while (rendered.length) {
        const current = rendered.pop()!;
        await act(async () => current.root.unmount());
        current.container.remove();
    }
    copyTextMock.mockReset();
    toStringMock.mockImplementation(actualToString);
    jest.useRealTimers();
});

test("renders inline markdown formatting with semantic tags", async () => {
    const container = await renderMarkdown("**bold** *emphasis* `inline` [link](/journal)");

    expect(container.querySelector("strong")?.textContent).toBe("bold");
    expect(container.querySelector("em")?.textContent).toBe("emphasis");
    expect(container.querySelector("code.mj_InlineCode")?.textContent).toBe("inline");
    expect(container.querySelector("a")?.getAttribute("href")).toBe("/journal");
});

test("renders GFM tables, task lists, and strikethrough", async () => {
    const container = await renderMarkdown(
        "| Name | Done |\n| --- | --- |\n| Test | yes |\n\n- [x] shipped\n\n~~removed~~",
    );

    expect(container.querySelector("table tbody td")?.textContent).toBe("Test");
    expect(container.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked).toBe(true);
    expect(container.querySelector("del")?.textContent).toBe("removed");
});

test("sizes new-look ordered lists from their own start and direct items", async () => {
    const text = "8. First\n   1. Nested\n   2. Nested again\n9. Last\n\nNext list\n\n999999999. First\n1. Last";
    const container = await renderMarkdown(text, false, true);
    const lists = [...container.querySelectorAll("ol")];
    expect(lists.map((list) => list.start)).toEqual([8, 1, 999999999]);
    expect(lists.map((list) => list.style.getPropertyValue("--mn-list-extra-digits"))).toEqual(["", "", "9"]);

    const currentLook = await renderMarkdown(text);
    expect(currentLook.querySelector("ol[style]")).toBeNull();
});

test("shares GFM grammar without sharing document state between renders and copies", async () => {
    const first = await renderMarkdown("One[^note]\n\n[^note]: first note");
    expect(first.querySelector(".footnotes")?.textContent).toContain("first note");
    expect(markdownToPlainText("| A | B |\n| --- | --- |\n| one | two |")).toBe("A\tB\none\ttwo");
    const second = await renderMarkdown("Two[^note]\n\n[^note]: second note");
    expect(second.querySelector(".footnotes")?.textContent).toContain("second note");
    expect(second.textContent).not.toContain("first note");
    expect(markdownToPlainText("~~done~~")).toBe("done");
});

test("highlights a TypeScript fence using its ts alias", async () => {
    const container = await renderMarkdown("```ts\nconst answer: number = 42;\n```");
    const code = container.querySelector("code");

    expect(code?.classList.contains("hljs")).toBe(true);
    expect(code?.querySelectorAll('[class^="hljs-"]').length).toBeGreaterThan(0);
});

test("does not autodetect an untyped fence", async () => {
    const container = await renderMarkdown("```\nconst answer = 42;\n```");
    const code = container.querySelector("code");

    expect(code?.classList.contains("hljs")).toBe(false);
    expect(code?.querySelectorAll('[class^="hljs-"]').length).toBe(0);
});

test("leaves an oversized labeled fence unhighlighted", async () => {
    const source = "a".repeat(HIGHLIGHT_MAX + 1);
    const container = await renderMarkdown(`\`\`\`js\n${source}\n\`\`\``);
    const code = container.querySelector("code");

    expect(code?.textContent).toBe(`${source}\n`);
    expect(code?.classList.contains("hljs")).toBe(false);
    expect(code?.querySelectorAll('[class^="hljs-"]').length).toBe(0);
});

test("leaves an unknown language fence unhighlighted without throwing", async () => {
    const container = await renderMarkdown("```notalang\nsome words\n```");
    const code = container.querySelector("code");

    expect(code?.className).toBe("hljs language-notalang");
    expect(code?.querySelectorAll('[class^="hljs-"]').length).toBe(0);
});

test.each(["bash", "go", "python", "rust", "sql", "yaml", "diff", "json", "css", "html"])(
    "highlights a %s fence",
    async (lang) => {
        const container = await renderMarkdown(`\`\`\`${lang}\nfoo = "bar" # 1\n\`\`\``);
        expect(container.querySelector("code")?.classList.contains("hljs")).toBe(true);
    },
);

test("leaves a language outside the curated set plain", async () => {
    const container = await renderMarkdown("```java\nclass A {}\n```");
    const code = container.querySelector("code");

    expect(code?.className).toBe("hljs language-java");
    expect(code?.querySelectorAll('[class^="hljs-"]').length).toBe(0);
});

test("omits highlighting while streaming", async () => {
    const container = await renderMarkdown("```ts\nconst answer: number = 42;\n```", true);
    const code = container.querySelector("code");

    expect(code?.classList.contains("hljs")).toBe(false);
    expect(code?.querySelectorAll('[class^="hljs-"]').length).toBe(0);
});

test("uses the raw fallback above the markdown size limit", async () => {
    const text = "x".repeat(MARKDOWN_MAX + 1);
    const container = await renderMarkdown(text);
    const fallback = container.querySelector(".mj_MessageText.mj_MarkdownRaw");

    expect(fallback?.textContent).toBe(text);
    expect(container.querySelector("p")).toBeNull();
});

test("uses the raw fallback for dense markdown below the size limit", async () => {
    const text = "- x\n".repeat(MARKDOWN_MAX_LINES);
    expect(text.length).toBeLessThan(MARKDOWN_MAX);

    const container = await renderMarkdown(text);
    const fallback = container.querySelector(".mj_MessageText.mj_MarkdownRaw");

    expect(fallback?.textContent).toBe(text);
    expect(container.querySelector("li")).toBeNull();
});

test("renders markdown images as hardened links without fetching them", async () => {
    const container = await renderMarkdown("![diagram](https://example.com/diagram.png)");
    const link = container.querySelector("a");

    expect(container.querySelector("img")).toBeNull();
    expect(link?.textContent).toBe("diagram");
    expect(link?.getAttribute("href")).toBe("https://example.com/diagram.png");
    expect(link?.getAttribute("target")).toBe("_blank");
    expect(link?.getAttribute("rel")).toBe("noopener noreferrer nofollow");
});

test("escapes raw HTML, strips unsafe URLs, and hardens external links", async () => {
    const container = await renderMarkdown(
        '<img src="x" onerror="alert(1)"> [unsafe](javascript:alert(1)) [safe](https://example.com)',
    );
    const links = container.querySelectorAll("a");

    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toContain('<img src="x" onerror="alert(1)">');
    expect(links[0]?.hasAttribute("href")).toBe(false);
    expect(links[0]?.hasAttribute("target")).toBe(false);
    expect(links[1]?.getAttribute("target")).toBe("_blank");
    expect(links[1]?.getAttribute("rel")).toBe("noopener noreferrer nofollow");
});

test("hardens scheme-relative external links", async () => {
    const container = await renderMarkdown("[sign in](//attacker.example/phish)");
    const link = container.querySelector("a");

    expect(link?.getAttribute("href")).toBe("//attacker.example/phish");
    expect(link?.getAttribute("target")).toBe("_blank");
    expect(link?.getAttribute("rel")).toBe("noopener noreferrer nofollow");
});

test("renders an unterminated TypeScript fence safely while streaming", async () => {
    const container = await renderMarkdown("```ts\nconst partial: string =", true);

    expect(container.querySelector("code")?.textContent).toBe("const partial: string =\n");
    expect(container.querySelector(".hljs")).toBeNull();
});

test("renders one code-block header with language and a wired copy button", async () => {
    copyTextMock.mockResolvedValue(true);
    const container = await renderMarkdown("```ts\nconst answer = 42;\n```");
    const headers = container.querySelectorAll(".mj_CodeBlock_header");
    const header = headers[0];
    const language = header?.querySelector(".mj_CodeBlock_lang");
    const button = header?.querySelector<HTMLButtonElement>('button[aria-label="Copy code"]');

    expect(headers).toHaveLength(1);
    expect(language?.textContent).toBe("ts");
    expect(button).not.toBeNull();
    await act(async () => button!.click());
    expect(copyTextMock).toHaveBeenCalledWith("const answer = 42;");
});

test.each([
    ["bash", "bash"],
    ["", "text"],
])("new look code fence %s has a language and Copy code label", async (fence, label) => {
    jest.useFakeTimers();
    copyTextMock.mockResolvedValue(true);
    const container = await renderMarkdown("\`\`\`" + fence + "\nrelease status\n\`\`\`", false, true);
    const button = container.querySelector<HTMLButtonElement>('button[aria-label="Copy code"]')!;
    expect(container.querySelector(".mj_CodeBlock_lang")?.textContent).toBe(label);
    expect(button.textContent).toBe("Copy code");
    await act(async () => button.click());
    expect(copyTextMock).toHaveBeenCalledWith("release status");
    expect(button.textContent).toBe("copied");
    await act(async () => jest.advanceTimersByTime(1_500));
    expect(button.textContent).toBe("Copy code");
});

test("copies a one-line URL without a trailing line break", async () => {
    copyTextMock.mockResolvedValue(true);
    const container = await renderMarkdown("```\nhttps://example.com/repo\n```");
    const button = container.querySelector<HTMLButtonElement>('button[aria-label="Copy code"]')!;

    await act(async () => button.click());

    expect(copyTextMock).toHaveBeenCalledWith("https://example.com/repo");
});

test("preserves indentation, spaces and an internal blank line when copying a fence", async () => {
    copyTextMock.mockResolvedValue(true);
    const container = await renderMarkdown("```ts\n  const first = 1;\n\n  const indented = 2;  \n\n```");
    const button = container.querySelector<HTMLButtonElement>('button[aria-label="Copy code"]');

    expect(button).not.toBeNull();
    await act(async () => button!.click());

    expect(copyTextMock).toHaveBeenCalledWith("  const first = 1;\n\n  const indented = 2;  ");
    expect(button?.textContent).toBe("copied");
});

test("preserves internal CRLF line endings when copying a fence", async () => {
    copyTextMock.mockResolvedValue(true);
    const container = await renderMarkdown("```ts\r\nconst first = 1;\r\n  const indented = 2;\r\n```");
    const button = container.querySelector<HTMLButtonElement>('button[aria-label="Copy code"]');

    await act(async () => button!.click());

    expect(copyTextMock).toHaveBeenCalledWith("const first = 1;\r\n  const indented = 2;");
});

test("drops the blank lines at the end of a fenced block and keeps the ones inside", async () => {
    copyTextMock.mockResolvedValue(true);
    const container = await renderMarkdown("```sh\nfirst\n\nsecond\n\n\n```");
    const button = container.querySelector<HTMLButtonElement>('button[aria-label="Copy code"]');

    await act(async () => button!.click());

    expect(copyTextMock).toHaveBeenCalledWith("first\n\nsecond");
});

test("does not add a trailing newline when copying an unterminated fence", async () => {
    copyTextMock.mockResolvedValue(true);
    const container = await renderMarkdown("```ts\nconst partial = 1;");
    const button = container.querySelector<HTMLButtonElement>('button[aria-label="Copy code"]');

    await act(async () => button!.click());

    expect(copyTextMock).toHaveBeenCalledWith("const partial = 1;");
});

test("shows copy failure when copyText returns false", async () => {
    copyTextMock.mockResolvedValue(false);
    const container = await renderMarkdown("```js\nalert('no');\n```");
    const button = container.querySelector<HTMLButtonElement>('button[aria-label="Copy code"]');

    await act(async () => button!.click());

    expect(button?.textContent).toBe("copy failed");
});

test("a second copy clears the first label timeout", async () => {
    jest.useFakeTimers();
    copyTextMock.mockResolvedValue(true);
    const container = await renderMarkdown("```ts\nconst value = 1;\n```");
    const button = container.querySelector<HTMLButtonElement>('button[aria-label="Copy code"]')!;

    await act(async () => button.click());
    await act(async () => jest.advanceTimersByTime(1_000));
    await act(async () => button.click());
    await act(async () => jest.advanceTimersByTime(600));

    expect(button.textContent).toBe("copied");

    await act(async () => jest.advanceTimersByTime(900));
    expect(button.textContent).toBe("copy");
});

test("ignores a stale copy result when overlapping copies finish out of order", async () => {
    let resolveFirst!: (copied: boolean) => void;
    let resolveSecond!: (copied: boolean) => void;
    const first = new Promise<boolean>((resolve) => {
        resolveFirst = resolve;
    });
    const second = new Promise<boolean>((resolve) => {
        resolveSecond = resolve;
    });
    copyTextMock.mockReturnValueOnce(first).mockReturnValueOnce(second);
    const container = await renderMarkdown("```ts\nconst value = 1;\n```");
    const button = container.querySelector<HTMLButtonElement>('button[aria-label="Copy code"]')!;

    act(() => button.click());
    act(() => button.click());
    await act(async () => resolveSecond(true));
    expect(button.textContent).toBe("copied");

    await act(async () => resolveFirst(false));
    expect(button.textContent).toBe("copied");
});

test("clears the copy label timeout when its code block unmounts", async () => {
    jest.useFakeTimers();
    copyTextMock.mockResolvedValue(true);
    const container = await renderMarkdown("```ts\nconst value = 1;\n```");
    const button = container.querySelector<HTMLButtonElement>('button[aria-label="Copy code"]')!;
    const setTimeoutSpy = jest.spyOn(globalThis, "setTimeout");
    const clearTimeoutSpy = jest.spyOn(globalThis, "clearTimeout");

    await act(async () => button.click());
    const timerCall = setTimeoutSpy.mock.calls.findIndex(([, delay]) => delay === 1_500);
    const copyTimer = setTimeoutSpy.mock.results[timerCall]?.value;
    expect(timerCall).toBeGreaterThanOrEqual(0);
    await act(async () => rendered.at(-1)!.root.unmount());

    expect(clearTimeoutSpy).toHaveBeenCalledWith(copyTimer);
    expect(() => jest.runOnlyPendingTimers()).not.toThrow();
    setTimeoutSpy.mockRestore();
    clearTimeoutSpy.mockRestore();
    container.remove();
    rendered.pop();
});

test("truncates long fence labels and omits a label for an untyped fence", async () => {
    const longLabel = await renderMarkdown("```averyverylonglanguage\nvalue\n```");
    const label = longLabel.querySelector(".mj_CodeBlock_lang");

    expect(label?.textContent?.length).toBeLessThanOrEqual(16);

    const untyped = await renderMarkdown("```\nvalue\n```");
    expect(untyped.querySelector(".mj_CodeBlock_lang")).toBeNull();
});

test("isolates markdown render failures and logs the failing label", async () => {
    const error = new Error("code block render failed");
    toStringMock.mockImplementation((node) => {
        const text = actualToString(node);
        if (text.includes("failed")) throw error;
        return text;
    });
    const consoleError = jest.spyOn(console, "error").mockImplementation(() => undefined);
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    rendered.push({ container, root });

    const badText = "    failed";
    await act(async () => {
        root.render(
            React.createElement(React.Fragment, null, [
                React.createElement(MarkdownBody, { text: badText, label: "bad-row", key: "bad" }),
                React.createElement(MarkdownBody, { text: "**healthy**", label: "good-row", key: "good" }),
            ]),
        );
    });

    expect(container.querySelector(".mj_MarkdownRaw")?.textContent).toBe(badText);
    expect(container.querySelector("strong")?.textContent).toBe("healthy");
    expect(consoleError).toHaveBeenCalledWith("[markdown] render failed", { label: "bad-row", err: error });
    consoleError.mockRestore();
});

test("resets a tripped boundary when the same row receives new text", async () => {
    const error = new Error("transient render failure");
    toStringMock.mockImplementation((node) => {
        const text = actualToString(node);
        if (text.includes("failed")) throw error;
        return text;
    });
    const consoleError = jest.spyOn(console, "error").mockImplementation(() => undefined);
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    rendered.push({ container, root });

    await act(async () => {
        root.render(React.createElement(MarkdownBody, { text: "    failed", label: "stream-row" }));
    });
    expect(container.querySelector(".mj_MarkdownRaw")).not.toBeNull();

    await act(async () => {
        root.render(React.createElement(MarkdownBody, { text: "**recovered**", label: "stream-row" }));
    });

    expect(container.querySelector(".mj_MarkdownRaw")).toBeNull();
    expect(container.querySelector("strong")?.textContent).toBe("recovered");
    consoleError.mockRestore();
});

describe("Files deep links (#files=<abs>) open in the current window", () => {
    const FILE = "/home/user/workspace/docs/plan.md";
    const HREF = `${window.location.origin}/#files=${encodeURIComponent(FILE)}`;
    let openedPaths: string[];
    const onViewerOpen = (event: Event): void => {
        openedPaths.push((event as CustomEvent<{ path: string }>).detail.path);
    };

    beforeEach(() => {
        openedPaths = [];
        window.addEventListener(FILE_VIEWER_OPEN, onViewerOpen);
    });

    afterEach(() => {
        window.removeEventListener(FILE_VIEWER_OPEN, onViewerOpen);
        window.history.replaceState(null, "", "/");
    });

    test("an absolute same-origin Files link renders without target=_blank", async () => {
        const container = await renderMarkdown(`[plan](${HREF})`);
        const link = container.querySelector("a");

        expect(link?.getAttribute("href")).toBe(HREF);
        expect(link?.hasAttribute("target")).toBe(false);
    });

    test("a plain click opens the viewer in-app without navigating or adding history", async () => {
        const container = await renderMarkdown(`see ${HREF}`);
        const link = container.querySelector("a")!;
        const historyLength = window.history.length;
        const event = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });

        await act(async () => {
            link.dispatchEvent(event);
        });

        expect(event.defaultPrevented).toBe(true);
        expect(openedPaths).toEqual([FILE]);
        expect(window.history.length).toBe(historyLength);
    });

    test.each([{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { button: 1 }])(
        "a modified or non-primary click (%o) keeps the browser default",
        async (init) => {
            const container = await renderMarkdown(`[plan](${HREF})`);
            const link = container.querySelector("a")!;
            const event = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ...init });
            // Record whether the app claimed the click, then cancel jsdom's own fragment navigation
            // (a real browser opens a new tab here) so its async hashchange cannot leak into a
            // later test. Bound on the React root AFTER render, so it runs after React's handler
            // on the same node (React's stopPropagation does not stop same-node listeners).
            let claimedByApp: boolean | undefined;
            container.addEventListener("click", (clickEvent) => {
                claimedByApp = clickEvent.defaultPrevented;
                clickEvent.preventDefault();
            });

            await act(async () => {
                link.dispatchEvent(event);
            });

            expect(claimedByApp).toBe(false);
            expect(openedPaths).toEqual([]);
        },
    );

    test("a relative #files= link is handled in-app too", async () => {
        const container = await renderMarkdown(`[plan](#files=${encodeURIComponent(FILE)})`);
        const link = container.querySelector("a")!;
        const event = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });

        await act(async () => {
            link.dispatchEvent(event);
        });

        expect(event.defaultPrevented).toBe(true);
        expect(openedPaths).toEqual([FILE]);
    });

    test("a Files-shaped link on a foreign origin stays an external new-tab link", async () => {
        const foreign = `https://elsewhere.example/#files=${encodeURIComponent(FILE)}`;
        const container = await renderMarkdown(`[plan](${foreign})`);
        const link = container.querySelector("a")!;
        const event = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
        link.addEventListener("click", (clickEvent) => clickEvent.preventDefault()); // jsdom: no navigation

        await act(async () => {
            link.dispatchEvent(event);
        });

        expect(link.getAttribute("target")).toBe("_blank");
        expect(openedPaths).toEqual([]);
    });

    test("a signed viewer link previews in-app and keeps its new-tab target for modified clicks", async () => {
        const token = Buffer.from(JSON.stringify({ path: FILE })).toString("base64url") + ".sig";
        const container = await renderMarkdown(`[plan](https://files.example/view?token=${token})`);
        const link = container.querySelector("a")!;
        expect(link.getAttribute("target")).toBe("_blank");
        const event = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
        await act(async () => {
            link.dispatchEvent(event);
        });
        expect(event.defaultPrevented).toBe(true);
        expect(openedPaths).toEqual([FILE]);
    });

    test("an ordinary same-origin https link is unchanged (still a new tab)", async () => {
        const container = await renderMarkdown(`[root](${window.location.origin}/#other)`);

        expect(container.querySelector("a")?.getAttribute("target")).toBe("_blank");
    });
});

describe("bare matron://item links", () => {
    async function renderWithTracker(
        text: string,
        onTrackerLink: TrackerLinkHandler = jest.fn(),
    ): Promise<HTMLDivElement> {
        const container = document.createElement("div");
        document.body.append(container);
        const root = createRoot(container);
        rendered.push({ container, root });
        await act(async () => {
            root.render(React.createElement(MarkdownBody, { text, label: "test-message", onTrackerLink }));
        });
        return container;
    }

    function trackerHrefs(container: HTMLElement): string[] {
        return Array.from(container.querySelectorAll("a.mj_TrackerLink")).map(
            (node) => node.getAttribute("href") ?? "",
        );
    }

    test("links a bare canonical item URL in prose and opens it in-app", async () => {
        const onTrackerLink = jest.fn();
        const container = await renderWithTracker("the steps are on #68 (matron://item/68).", onTrackerLink);

        const link = container.querySelector<HTMLAnchorElement>("a.mj_TrackerLink");
        expect(link?.textContent).toBe("matron://item/68");
        expect(container.textContent).toBe("the steps are on #68 (matron://item/68).");
        await act(async () => link!.click());
        expect(onTrackerLink).toHaveBeenCalledWith("item", 68);
    });

    test("links several bare item URLs in lists, quotes and emphasis", async () => {
        const container = await renderWithTracker(
            "- see matron://item/1, matron://item/2\n\n> quoted matron://item/3\n\n*em matron://item/4*",
        );
        expect(trackerHrefs(container)).toEqual([
            "matron://item/1",
            "matron://item/2",
            "matron://item/3",
            "matron://item/4",
        ]);
    });

    test("leaves item URLs in inline code and fenced code alone", async () => {
        const container = await renderWithTracker("run `matron://item/5`\n\n```\nmatron://item/6\n```");
        expect(container.querySelectorAll("a")).toHaveLength(0);
        expect(container.querySelector("code.mj_InlineCode")?.textContent).toBe("matron://item/5");
    });

    test("does not re-link an existing link, autolink, or URL that embeds an item URL", async () => {
        const container = await renderWithTracker(
            "[label matron://item/7](https://example.com) <matron://item/8> https://example.com/?next=matron://item/9 x?next=matron://item/10",
        );
        // Only the explicit autolink is a tracker link; the link text and query-embedded URLs stay as they are.
        expect(trackerHrefs(container)).toEqual(["matron://item/8"]);
        expect(container.querySelector('a[href="https://example.com"]')?.textContent).toBe("label matron://item/7");
    });

    test("ignores non-canonical forms and bare convo URLs", async () => {
        const container = await renderWithTracker(
            [
                "MATRON://item/5",
                "matron://ITEM/5",
                "matron://item/0",
                "matron://item/05",
                "matron://item/5xyz",
                "matron://item/5/more",
                "matron://item/5?x=1",
                "matron://item/5.6",
                "matron://item/99999999999999999999",
                "matron://convo/c1",
                "foomatron://item/5",
            ].join(" "),
        );
        expect(container.querySelectorAll("a")).toHaveLength(0);
    });

    test("does not linkify item URLs inside raw HTML attributes", async () => {
        const container = await renderWithTracker('<span title="matron://item/5">x</span>');
        expect(container.querySelectorAll("a")).toHaveLength(0);
    });

    test("leaves bare item URLs as text where no in-app handler is wired", async () => {
        const container = await renderMarkdown("see matron://item/5");
        expect(container.querySelectorAll("a")).toHaveLength(0);
        expect(container.textContent).toBe("see matron://item/5");
    });
});

describe("https /u/<name>/<n> links to this deployment", () => {
    async function render(text: string, onTrackerLink: TrackerLinkHandler): Promise<HTMLDivElement> {
        const container = document.createElement("div");
        document.body.append(container);
        const root = createRoot(container);
        rendered.push({ container, root });
        await act(async () => {
            root.render(React.createElement(MarkdownBody, { text, label: "test-message", onTrackerLink }));
        });
        return container;
    }

    test("an own-origin link opens in-app; a modified click is left to the browser", async () => {
        const url = `${window.location.origin}/u/alice/412`;
        const onTrackerLink = jest.fn();
        const container = await render(`see [#412](${url}) and ${url}`, onTrackerLink);

        const links = container.querySelectorAll<HTMLAnchorElement>("a.mj_TrackerLink");
        expect(links).toHaveLength(2);
        expect(links[0].getAttribute("target")).toBeNull();
        await act(async () => links[0].click());
        expect(onTrackerLink).toHaveBeenCalledWith("link", url);

        onTrackerLink.mockClear();
        const modified = new MouseEvent("click", { bubbles: true, cancelable: true, metaKey: true });
        await act(async () => links[1].dispatchEvent(modified));
        expect(onTrackerLink).not.toHaveBeenCalled();
        expect(modified.defaultPrevented).toBe(false);
    });

    test("without an in-app handler it is an ordinary external link", async () => {
        const url = `${window.location.origin}/u/alice/412`;
        const container = document.createElement("div");
        document.body.append(container);
        const root = createRoot(container);
        rendered.push({ container, root });
        await act(async () => {
            root.render(React.createElement(MarkdownBody, { text: `[#412](${url})`, label: "test-message" }));
        });
        const link = container.querySelector("a");
        expect(link?.getAttribute("href")).toBe(url);
        expect(link?.getAttribute("target")).toBe("_blank");
    });

    test("the same path on another host stays an external link", async () => {
        const onTrackerLink = jest.fn();
        const container = await render("[#412](https://elsewhere.example/u/alice/412)", onTrackerLink);
        expect(container.querySelector("a.mj_TrackerLink")).toBeNull();
        expect(container.querySelector("a")?.getAttribute("target")).toBe("_blank");
    });
});

describe("isSameOriginImage", () => {
    it("accepts root-relative paths on this origin", () => {
        expect(isSameOriginImage("/icons/180.png")).toBe(true);
        expect(isSameOriginImage("/%5Chost.example/x.png")).toBe(true);
    });

    it("rejects paths a browser would resolve to another host", () => {
        expect(isSameOriginImage("//host.example/x.png")).toBe(false);
        expect(isSameOriginImage("/\\host.example/x.png")).toBe(false);
        expect(isSameOriginImage("/\\/host.example/x.png")).toBe(false);
        expect(isSameOriginImage("https://host.example/x.png")).toBe(false);
        expect(isSameOriginImage("icons/180.png")).toBe(false);
    });
});
