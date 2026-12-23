/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act } from "react";
import { createRoot } from "react-dom/client";

import type { ChatDocs } from "../new/docs/context";
import DocsPanel from "../new/docs/panel";
import { noneDocsSource, type DocSummary } from "../new/docs/source";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("renders a read-only Markdown version without loading embedded content", async () => {
    const env = jest.replaceProperty(process, "env", { ...process.env, MATRON_DOCS: "1" });
    const container = document.body.appendChild(document.createElement("div"));
    const root = createRoot(container);
    const open = jest.fn();
    const close = jest.fn();
    const onTrackerLink = jest.fn();
    const actor = { name: "Claude", kind: "agent" } as const;
    const doc: DocSummary = {
        id: "packing",
        title: "Packing plan",
        home: { kind: "chat", conversationId: "trip" },
        originConversationId: "trip",
        originDeviceId: 1,
        ownerId: 2,
        private: false,
        currentVersion: 2,
        currentVersionAt: 0,
        changeStamp: 3,
        actor,
        createdAt: 0,
        updatedAt: 0,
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
        "![remote](https://example.com/remote.png)",
        "",
        "<img src='https://example.com/raw.png'>",
        "<script>throw new Error('test')</script>",
    ].join("\n");
    const getVersion = jest.fn(async () => ({
        docId: doc.id,
        number: 2,
        title: doc.title,
        format: "markdown-v1" as const,
        body,
        actor,
        createdAt: 0,
        byteSize: body.length,
    }));
    const docs: ChatDocs = {
        conversationId: "trip",
        source: { ...noneDocsSource, getVersion },
        documents: [doc, { ...doc, id: "budget", title: "Budget" }],
        selected: doc,
        reading: true,
        narrow: false,
        open,
        close,
        setReading: jest.fn(),
    };
    try {
        await act(async () => root.render(<DocsPanel docs={docs} narrow={false} onTrackerLink={onTrackerLink} />));
        expect(getVersion).toHaveBeenCalledWith("trip", "packing", 2, expect.any(AbortSignal));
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
        expect(container.textContent).not.toContain("throw new Error");
        container.querySelector<HTMLButtonElement>(".mn_DocsRoute")!.click();
        expect(onTrackerLink).toHaveBeenCalledWith("convo", "trip");
        const budget = [...container.querySelectorAll("button")].find((button) => button.textContent === "Budget")!;
        await act(async () => budget.click());
        expect(open).toHaveBeenCalledWith("budget", null);
        const closeButton = container.querySelector('[aria-label="Close document"]');
        expect(document.activeElement).toBe(closeButton);
        await act(async () =>
            closeButton?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })),
        );
        expect(close).toHaveBeenCalledWith(true);
    } finally {
        await act(async () => root.unmount());
        container.remove();
        env.restore();
    }
});
