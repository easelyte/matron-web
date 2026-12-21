/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";
import remarkParse from "remark-parse";
import { type Processor, unified } from "unified";

export const MARKDOWN_MAX = 200_000;
export const MARKDOWN_MAX_LINES = 2_000;

/**
 * Shared resource guard: above this size/line budget the parser is skipped and the raw text
 * is shown/copied instead. Rendering and clipboard conversion both gate on
 * this so a ~220KB / 20k-node message never parses on the main thread (~5.6s / 305MB → wedge).
 */
export function exceedsMarkdownRenderLimit(text: string): boolean {
    if (text.length > MARKDOWN_MAX) return true;
    // Count logical line endings — CR, LF, and CRLF each as ONE (CRLF matches once, not twice).
    // Counting only LF let a CR-only / CRLF payload slip past the line budget and still parse
    // to tens of thousands of nodes → a multi-second main-thread wedge in render AND Copy.
    const lineEndings = text.match(/\r\n|\r|\n/g)?.length ?? 0;
    return lineEndings >= MARKDOWN_MAX_LINES;
}

// Parse markdown SOURCE to an mdast tree with the SAME GFM extensions MarkdownBody renders
// from, so the plain-text extraction agrees with what the operator sees. A regex stripper is
// wrong here: it deletes paired intraword underscores (AWS_ACCESS_KEY_ID, foo_bar_baz) that
// CommonMark never treats as emphasis, silently corrupting identifiers/paths/config on paste.
export const markdownParser = unified().use(remarkParse).use(remarkGfmParse);

// remark-gfm, without its Markdown serializer. The app only parses Markdown, and remark-gfm
// also registers the GFM to-Markdown handlers, which bring the whole mdast-util-to-markdown
// serializer (and markdown-table) into the entry chunk for nothing. The grammar and the mdast
// handlers are the same ones remark-gfm adds.
function remarkGfmParse(this: Processor): void {
    const data = this.data();
    (data.micromarkExtensions ??= []).push(gfm());
    (data.fromMarkdownExtensions ??= []).push(gfmFromMarkdown());
}

// ReactMarkdown creates a processor for each message. The GFM grammar and mdast
// handlers are independent of the document (the copy processor already reuses
// them across parses). Share those extensions, while each render keeps its own
// processor, extension arrays and syntax tree.
export function renderGfm(this: Processor): void {
    const { micromarkExtensions, fromMarkdownExtensions } = markdownParser.freeze().data();
    const data = this.data();
    (data.micromarkExtensions ??= []).push(...(micromarkExtensions ?? []));
    (data.fromMarkdownExtensions ??= []).push(...(fromMarkdownExtensions ?? []));
}
