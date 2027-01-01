/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act } from "react";
import { createRoot } from "react-dom/client";

import type { ChatDocs } from "../new/docs/context";
import { documentQuote, markdownFile } from "../new/docs/document";
import { addQuote, resetQuotesForTests } from "../quote-lists";
import { quotedSend } from "../quote-reply";
import DocsPanel from "../new/docs/panel";
import { noneDocsSource, type DocSummary } from "../new/docs/source";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("renders safe Markdown, reuses the active version and scopes delete conflicts to one reading", async () => {
    const container = document.body.appendChild(document.createElement("div"));
    const root = createRoot(container);
    const open = jest.fn();
    const close = jest.fn();
    const deleteDoc = jest.fn().mockRejectedValueOnce(Error()).mockResolvedValueOnce(undefined);
    const onTrackerLink = jest.fn();
    const doc: DocSummary = {
        id: "packing",
        title: "Packing plan",
        home: { kind: "chat", id: "trip" },
        version: 2,
        updated_at: 0,
        updated_by: "agent",
        bytes: 12,
    };
    const body = [
        "## Road trip",
        "",
        "Check the car.",
        "",
        "- [x] Snacks",
        "- [ ] Water",
        "",
        "| Stop | Time |",
        "| --- | --- |",
        "| Beach | 10:00 |",
        "",
        "```text",
        "hello",
        "```",
        "",
        "> Load the bag last.",
        "",
        "[Map](https://example.com) [Mail](mailto:alice@example.com) [Trip chat](matron://convo/trip)",
        "[Unsafe](javascript:alert%281%29) [Data](data:text/html,test) [Relative](/somewhere) [Protocol relative](//example.com)",
        "[Invalid](matron://item/0)",
        "",
        "![remote](https://example.com/remote.png) ![second][image]",
        "",
        "[image]: https://example.com/second.png",
        "",
        "<b>Raw text</b>",
        "",
        "<img src='https://example.com/raw.png'>",
        "<script>throw new Error('test')</script>",
    ].join("\n");
    const getVersion = jest.fn(async () => ({
        ...doc,
        markdown: body,
    }));
    const docs = {
        agent: "Claude",
        conversationId: "trip",
        source: { ...noneDocsSource, getVersion, remove: deleteDoc },
        documents: [doc, { ...doc, id: "budget", title: "Budget" }],
        selected: doc,
        reading: true,
        narrow: false,
        open,
        close,
        setReading: jest.fn(),
    } as unknown as ChatDocs;
    try {
        await act(async () => root.render(<DocsPanel docs={docs} narrow={false} onTrackerLink={onTrackerLink} />));
        expect(getVersion).toHaveBeenCalledWith("trip", "packing", 2, expect.any(AbortSignal));
        expect(container.querySelector<HTMLButtonElement>('[aria-label="Download document"]')?.disabled).toBe(false);
        expect(container.querySelector("h1")?.textContent).toBe("Packing plan");
        expect(container.querySelector("h2")?.textContent).toBe("Road trip");
        expect(container.querySelectorAll('input[type="checkbox"][disabled]')).toHaveLength(2);
        expect(container.querySelector<HTMLInputElement>("input")?.checked).toBe(true);
        expect(container.querySelector("table")?.textContent).toContain("Beach");
        expect(container.querySelector("pre code")?.textContent).toContain("hello");
        expect(container.querySelector("blockquote")?.textContent).toContain("Load the bag last.");
        expect([...container.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual([
            "https://example.com",
            "mailto:alice@example.com",
        ]);
        expect(container.querySelector("img, script")).toBeNull();

        expect(container.textContent).toContain("<b>Raw text</b>");
        expect(container.textContent).toContain("<script>throw new Error('test')</script>");

        await act(async () =>
            root.render(
                <DocsPanel docs={{ ...docs, selected: { ...doc } }} narrow={false} onTrackerLink={onTrackerLink} />,
            ),
        );
        expect(getVersion).toHaveBeenCalledTimes(1);
        container.querySelector<HTMLButtonElement>(".mn_DocsRoute")!.click();
        expect(onTrackerLink).toHaveBeenCalledWith("convo", "trip");
        const budget = [...container.querySelectorAll("button")].find((button) => button.textContent === "Budget")!;
        await act(async () => budget.click());
        expect(open).toHaveBeenCalledWith("budget", null);
        expect(container.textContent).toContain("BudgetClaude · ");
        const remove = container.querySelector<HTMLButtonElement>('[aria-label="Delete document"]')!;
        await act(async () => remove.click());
        const dialog = () => document.querySelector('[role="dialog"]');
        const action = (name: string) => [...dialog()!.querySelectorAll("button")].find((b) => b.textContent === name)!;
        expect(dialog()?.textContent).toContain("cannot be undone");
        await act(async () => action("Cancel").click());
        const closeButton = container.querySelector('[aria-label="Close document"]');
        expect(deleteDoc).not.toHaveBeenCalled();
        await act(async () => remove.click());
        await act(async () => action("Delete permanently").click());
        expect(dialog()?.textContent).toContain("Retry");
        await act(async () => action("Retry").click());
        expect(deleteDoc).toHaveBeenCalledTimes(2);
        expect(dialog()).toBeNull();
        await act(async () => remove.click());
        deleteDoc.mockReset().mockResolvedValue("stale");
        await act(async () => action("Delete permanently").click());
        expect(container.querySelector('[role="alert"]')?.textContent).toContain("document changed");
        await act(async () =>
            root.render(<DocsPanel docs={{ ...docs, selected: docs.documents[1] }} narrow={false} />),
        );
        expect(container.querySelector('[role="alert"]')).toBeNull();
        await act(async () => root.render(<DocsPanel docs={docs} narrow={false} />));
        expect(container.querySelector('[role="alert"]')).toBeNull();
        await act(async () =>
            closeButton?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })),
        );
        expect(close).toHaveBeenCalledWith(true);
    } finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

it("exports UTF-8 Markdown with a single title and a safe filename", () => {
    const file = (title: string, markdown: string) => markdownFile({ title, markdown });
    expect(file("Été / 旅行", "## List")).toEqual({ filename: "Été _ 旅行.md", body: "# Été / 旅行\n\n## List" });
    for (const body of ["# Trip\nText", "\n# Trip ###\r\nText", "Trip\n====\nText"])
        expect(file("Trip", body).body).toBe(body);
    expect(file("..", "").filename).toBe("Document.md");
    expect(file("CON", "").filename).toBe("_CON.md");
    expect(file("🧳".repeat(90), "").filename.length).toBeLessThan(128);
});

it("keeps the document reference and escaped selection through a failed queue and retry", () => {
    const summary = { id: "plan", title: "Trip", version: 2 };
    const make = (text: string) => documentQuote(summary, "draft", "chat", "Bag", text);
    resetQuotesForTests();
    try {
        const first = make("A *pair*\n\n> [link](file)");
        expect(first.block).toBe("> Trip · v2 · Bag\n>\n> A \\*pair\\*\n>\n> &gt; \\[link\\]\\(file\\)");
        expect(make("x".repeat(1998) + "🎒xyz").text).toBe("x".repeat(1998) + "…");
        expect(make("a  b\n\n\n c").text).toBe("a  b\n\n\n c");
        addQuote(first);
        const failed = quotedSend("draft", "Why?");
        expect(failed.text).toBe(first.block + "\n\nWhy?");
        const retry = quotedSend("draft", "Why?");
        expect(retry.text).toBe(failed.text);
        retry.drop();
        expect(quotedSend("draft", "Next").text).toBe("Next");
    } finally {
        resetQuotesForTests();
    }
});
