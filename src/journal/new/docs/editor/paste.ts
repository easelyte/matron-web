/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { Fragment, Slice, type Node } from "prosemirror-model";
import type { EditorProps } from "prosemirror-view";
import { open, type Parse } from "./bridge";
import { schema } from "./schema";

const { nodes: n, marks: m } = schema;

/** Pasted blocks come from no place in this file. */
const strip = (content: Fragment): Fragment =>
    Fragment.from(
        content.content.map((node: Node) =>
            node.isText
                ? node.mark(node.marks.filter((mark) => mark.type !== m.esc))
                : node.type.create(
                      "s" in node.attrs ? { ...node.attrs, s: null } : node.attrs,
                      strip(node.content),
                      node.marks,
                  ),
        ),
    );

/** Word writes list lines as paragraphs with a drawn sign. */
function wordLists(html: string): string {
    if (!/mso-list/i.test(html)) return html;
    const page = new DOMParser().parseFromString(html, "text/html");
    let list: HTMLElement | undefined;
    for (const line of [...page.querySelectorAll<HTMLElement>("p")]) {
        if (!/mso-list:(?!\s*none)/i.test(line.getAttribute("style") ?? "")) {
            list = undefined;
            continue;
        }
        const sign = [...line.querySelectorAll<HTMLElement>("span")].find((span) =>
            /mso-list:\s*Ignore/i.test(span.getAttribute("style") ?? ""),
        );
        const tag = /^\s*\w{1,3}[.)]/.test(sign?.textContent ?? "") ? "ol" : "ul";
        sign?.remove();
        if (!list || list.localName !== tag || line.previousElementSibling !== list) {
            list = page.createElement(tag);
            line.before(list);
        }
        const item = list.appendChild(page.createElement("li"));
        item.append(...line.childNodes);
        line.remove();
    }
    return page.body.innerHTML;
}

export const pasting = (parse: Parse): EditorProps => ({
    transformPastedHTML: wordLists,
    transformPasted: (slice) => new Slice(strip(slice.content), slice.openStart, slice.openEnd),
    clipboardTextParser(text, $at) {
        if ($at.parent.type === n.code_block) return new Slice(Fragment.from(schema.text(text)), 0, 0);
        const [, before, words, after] = /^([ \t]*)([^\r\n]*?)([ \t]*)$/.exec(text) ?? [];
        const { doc } = open(words ?? text, schema, parse);
        const line = words !== undefined && doc.childCount === 1 ? doc.firstChild! : undefined;
        if (line?.type !== n.paragraph) return Slice.maxOpen(doc.content);
        // Words copied with a space at either end keep it. Markdown has no such thing.
        const spaces = (text: string) => (text ? Fragment.from(schema.text(text)) : Fragment.empty);
        const content = spaces(before).append(line.content).append(spaces(after));
        return new Slice(Fragment.from(n.paragraph.create(null, content)), 1, 1);
    },
    clipboardTextSerializer: (slice) => slice.content.textBetween(0, slice.content.size, "\n", "\n"),
});
