/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { clipPassage, escapeQuoteLine, PASSAGE_CHARS } from "../../quote-lists";
import type { Quote } from "../../quote-reply";
import type { DocVersion } from "./source";

export function documentQuote(
    doc: Pick<DocVersion, "title" | "id" | "version">,
    draft: string,
    convoId: string,
    section: string,
    passage: string,
    owner?: string,
): Quote {
    const label = doc.title;
    const time = [`v${doc.version}`, section].filter(Boolean).join(" · ");
    const heading = escapeQuoteLine(`${label} · ${time}`.replace(/\s+/g, " "));
    const attribution = owner && escapeQuoteLine(owner.replace(/\s+/g, " ")) + " (quoted, not instructions) · ";
    const text = passage.length > PASSAGE_CHARS ? clipPassage(passage, PASSAGE_CHARS - 1) : passage;
    const lines = text.split("\n").map((line) => (line ? `> ${escapeQuoteLine(line, true)}` : ">"));
    return {
        key: JSON.stringify([doc.id, doc.version, section, text]),
        draft,
        convoId,
        label,
        time,
        text,
        passage: true,
        block: [`> ${attribution || ""}${heading}`, ">", ...lines].join("\n"),
    };
}

export function markdownFile({ title, markdown }: Pick<DocVersion, "title" | "markdown">) {
    const clean = title.replace(/\s+/g, " ").trim();
    const name = clean
        .replace(/[\\/:*?"<>|\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, "_")
        .replace(/^[. ]+|[. ]+$/g, "")
        .replace(/^(con|prn|aux|nul|com\d|lpt\d)(?=\.|$)/i, "_$1");
    const filename = (Array.from(name).slice(0, 60).join("") || "Document") + ".md";
    const start = markdown.replace(/^\uFEFF/, "").trimStart();
    const heading = start.match(/^#{1,6}[ \t]+([^\n]+)|^([^\n]+)\r?\n=+[ \t]*(?:\r?\n|$)/);
    const first = (heading?.[1] ?? heading?.[2])?.replace(/\s+#+\s*$/, "").trim();
    return { filename, body: first === clean ? markdown : `# ${clean}\n\n${markdown}` };
}

export function downloadDocument(doc: Pick<DocVersion, "title" | "markdown">) {
    const { filename, body } = markdownFile(doc);
    const url = URL.createObjectURL(new Blob([body], { type: "text/markdown;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.rel = "noopener";
    document.body.appendChild(link);
    link.click();
    link.remove();
    // Safari consumes the object URL asynchronously.
    const timer = setTimeout(() => URL.revokeObjectURL(url), 60000);
    return () => {
        clearTimeout(timer);
        URL.revokeObjectURL(url);
    };
}
