/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

export interface Anchor {
    quote: string;
    occurrence: number;
    occurrences: number;
}

const block = "p,li,blockquote,pre,h1,h2,h3,h4,h5,h6,dt,dd,tr,td,th";

/** Whether a line ends right before this text, also where the next one begins with bold or linked words. */
function afterBreak(text: Node, container: Element) {
    let node = text;
    while (!node.previousSibling && node.parentNode && node.parentNode !== container) node = node.parentNode;
    let before = node.previousSibling;
    while (before?.nodeType === Node.ELEMENT_NODE && before.lastChild) before = before.lastChild;
    return before?.nodeName === "BR";
}

// Map rendered characters back to DOM points. Inline markup contributes no separator.
function rendered(body: HTMLElement) {
    const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    const parts: { node: Text; start: number; end: number }[] = [];
    let text = "";
    let previous: Element | null = null;
    for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
        const parent = node.parentElement;
        if (!parent || parent.closest("button,[hidden],[aria-hidden=true],[data-unquoted]")) continue;
        const container = parent.closest(block) ?? body;
        if (parent.matches("ul,ol,table,thead,tbody,tr,article") && !node.data.trim()) continue;
        if (previous && previous !== container && !text.endsWith("\n") && !node.data.startsWith("\n")) {
            text += container.matches("td,th") && previous.parentElement === container.parentElement ? "\t" : "\n";
        } else if (previous && afterBreak(node, container)) {
            // The reading page has a line end after its break, the page being typed in has the break alone.
            text += parent.closest(".ProseMirror") ? "\n\n" : "\n";
        }
        // The reading page has a space between a task's box and its words.
        if (previous !== container && container.matches(".ProseMirror .task-list-item > div > p:first-child"))
            text += " ";
        parts.push({ node, start: text.length, end: text.length + node.length });
        // A line wrapped in the Markdown shows as a space where it is typed in, and stays a line end here.
        text += parent.closest("[data-wrap]") ? "\n" : node.data;
        previous = container;
    }
    function offset(range: Range, end: boolean) {
        const node = end ? range.endContainer : range.startContainer;
        const at = end ? range.endOffset : range.startOffset;
        for (const part of parts) {
            if (part.node === node) return part.start + at;
            if (range.comparePoint(part.node, 0) >= 0 && !end) return part.start;
            if (end && range.comparePoint(part.node, 0) > 0) {
                return parts[parts.indexOf(part) - 1]?.end ?? 0;
            }
        }
        return text.length;
    }
    return { text, parts, offset };
}

function matches(text: string, quote: string) {
    const starts: number[] = [];
    if (!quote) return starts;
    for (let at = text.indexOf(quote); at !== -1; at = text.indexOf(quote, at + 1)) starts.push(at);
    return starts;
}

export function anchorFor(body: HTMLElement, range: Range): Anchor | undefined {
    if (!body.contains(range.commonAncestorContainer) || range.collapsed) return;
    const { text, offset } = rendered(body);
    const start = offset(range, false);
    const quote = text.slice(start, offset(range, true)).trim();
    if (!quote || quote.length > 500) return;
    const starts = matches(text, quote);
    const occurrence = starts.indexOf(text.indexOf(quote, start)) + 1;
    if (occurrence) return { quote, occurrence, occurrences: starts.length };
}

export function anchorRanges(body: HTMLElement) {
    const { text, parts } = rendered(body);
    const cached = new Map<string, number[]>();
    return (anchor: Anchor): Range | undefined => {
        let starts = cached.get(anchor.quote);
        if (!starts) cached.set(anchor.quote, (starts = matches(text, anchor.quote)));
        const from = starts[anchor.occurrence - 1];
        if (starts.length !== anchor.occurrences || from === undefined) return;
        const to = from + anchor.quote.length;
        const first = parts.find((part) => part.start <= from && from < part.end);
        const last = parts.find((part) => part.start < to && to <= part.end);
        if (!first || !last) return;
        const range = document.createRange();
        range.setStart(first.node, from - first.start);
        range.setEnd(last.node, to - last.start);
        return range;
    };
}
