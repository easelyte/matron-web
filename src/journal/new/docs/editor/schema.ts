/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { Schema, type NodeSpec, type MarkSpec, type DOMOutputSpec } from "prosemirror-model";
import { tableNodes } from "prosemirror-tables";
import { documentLinkKind, parseMatronHref } from "../../../markdown";

// `s` is the block's number in the source table (bridge.ts). It never reaches the DOM or the clipboard.
const s = { s: { default: null } };
const block = (spec: NodeSpec): NodeSpec => ({ group: "block", ...spec, attrs: { ...s, ...spec.attrs } });
// The exact marker text from the file, so a changed line keeps the writer's own style.
const marker = { open: { default: null }, close: { default: null }, depth: { default: 0 } };

const tables = tableNodes({
    tableGroup: "block",
    cellContent: "inline*",
    cellAttributes: {
        align: {
            default: null,
            getFromDOM: (dom) => dom.style.textAlign || null,
            setDOMAttr: (v, a) => v && (a.style = `text-align:${v}`),
        },
        ...({ s: { default: null } } as object),
    },
});
const withS = (spec: NodeSpec): NodeSpec => ({ ...spec, attrs: { ...spec.attrs, ...s } });

const nodes: Record<string, NodeSpec> = {
    doc: { content: "block+" },
    paragraph: block({ content: "inline*", parseDOM: [{ tag: "p" }], toDOM: () => ["p", 0] }),
    heading: block({
        content: "inline*",
        defining: true,
        attrs: { level: { default: 1 } },
        parseDOM: [1, 2, 3, 4, 5, 6].map((level) => ({ tag: `h${level}`, attrs: { level } })),
        toDOM: (n) => [`h${n.attrs.level}`, 0],
    }),
    blockquote: block({
        content: "block+",
        defining: true,
        parseDOM: [{ tag: "blockquote" }],
        toDOM: () => ["blockquote", 0],
    }),
    bullet_list: block({ content: "list_item+", parseDOM: [{ tag: "ul" }], toDOM: () => ["ul", 0] }),
    ordered_list: block({
        content: "list_item+",
        attrs: { start: { default: 1 } },
        parseDOM: [{ tag: "ol", getAttrs: (d) => ({ start: (d as HTMLOListElement).start || 1 }) }],
        toDOM: (n) => ["ol", { start: n.attrs.start }, 0],
    }),
    list_item: {
        content: "block+",
        defining: true,
        attrs: { ...s, checked: { default: null } },
        parseDOM: [
            {
                tag: "li",
                getAttrs: (d) => {
                    const box = (d as HTMLElement).querySelector(
                        ":scope > input[type=checkbox], :scope > label input[type=checkbox]",
                    ) as HTMLInputElement | null;
                    return { checked: box ? box.checked : null };
                },
            },
        ],
        toDOM: (n) => ["li", n.attrs.checked === null ? {} : { "data-checked": String(n.attrs.checked) }, 0],
    },
    code_block: block({
        content: "text*",
        marks: "",
        code: true,
        defining: true,
        attrs: { info: { default: "" } },
        parseDOM: [{ tag: "pre", preserveWhitespace: "full" }],
        toDOM: () => ["pre", ["code", 0]],
    }),
    rule: block({ parseDOM: [{ tag: "hr" }], toDOM: () => ["hr"] }),
    // What the page cannot draw stays as it is written in the file. A comment is never about it, save for
    // HTML, which a reader sees written out too.
    raw_block: block({
        atom: true,
        attrs: { raw: { default: "" }, kind: { default: "html" } },
        toDOM: (n) => [
            "div",
            { class: "mn_DocRaw", ...(n.attrs.kind !== "html" && { "data-unquoted": "" }) },
            n.attrs.raw,
        ],
    }),
    table: withS(tables.table),
    table_row: withS(tables.table_row),
    table_cell: tables.table_cell,
    table_header: tables.table_header,
    text: { group: "inline" },
    hard_break: {
        inline: true,
        group: "inline",
        selectable: false,
        attrs: { raw: { default: null } },
        parseDOM: [{ tag: "br" }],
        toDOM: () => ["br"],
    },
    // Nothing in a document loads from outside: a picture shows as its words, as it does for a reader.
    image: {
        inline: true,
        group: "inline",
        attrs: { src: { default: "" }, alt: { default: "" }, title: { default: null }, raw: { default: null } },
        parseDOM: [
            {
                tag: "img[src]",
                getAttrs: (d) => ({ src: d.getAttribute("src"), alt: d.getAttribute("alt") ?? "" }),
            },
            {
                tag: "span[data-src]",
                getAttrs: (d) => ({ src: d.dataset.src, alt: d.textContent === d.dataset.src ? "" : d.textContent }),
            },
        ],
        toDOM: ({ attrs: { src, alt } }) => [
            "span",
            { class: "mj_MdImageAlt", title: src, "data-src": src },
            alt || src || "image",
        ],
    },
    raw_inline: {
        inline: true,
        group: "inline",
        atom: true,
        attrs: { raw: { default: "" } },
        toDOM: (n) => ["span", { class: "mn_DocRaw" }, n.attrs.raw],
    },
};

const wrap = (tag: string, tags: string[]): MarkSpec => ({
    attrs: marker,
    parseDOM: tags.map((t) => ({ tag: t })),
    toDOM: (): DOMOutputSpec => [tag, 0],
});
const marks: Record<string, MarkSpec> = {
    link: {
        attrs: { ...marker, href: { default: "" }, title: { default: null } },
        inclusive: false,
        parseDOM: [
            { tag: "a[href]", getAttrs: (d) => ({ href: d.getAttribute("href") }) },
            { tag: "[data-href]", getAttrs: (d) => ({ href: d.dataset.href }) },
        ],
        toDOM: ({ attrs: { href, title } }) =>
            documentLinkKind(href) === "external"
                ? ["a", { href, title, rel: "noopener noreferrer nofollow" }, 0]
                : [
                      parseMatronHref(href) ? "a" : "span",
                      {
                          class: parseMatronHref(href) ? "mj_TrackerLink" : "mj_MdLinkInert",
                          title,
                          "data-href": href,
                      },
                      0,
                  ],
    },
    em: { ...wrap("em", ["em", "i"]), parseDOM: [{ tag: "em" }, { tag: "i" }, { style: "font-style=italic" }] },
    strong: {
        ...wrap("strong", ["strong"]),
        parseDOM: [
            { tag: "strong" },
            { tag: "b", getAttrs: (d) => (d as HTMLElement).style.fontWeight !== "normal" && null },
            { style: "font-weight", getAttrs: (v) => /^(bold|[6-9]00)$/.test(v as string) && null },
        ],
    },
    strike: wrap("del", ["del", "s"]),
    code: { ...wrap("code", ["code"]), toDOM: () => ["code", { class: "mj_InlineCode" }, 0] },
    // One character whose source text is not itself: `\*`, `&amp;`, or a wrapped line shown as a space.
    esc: {
        attrs: { raw: {} },
        inclusive: false,
        excludes: "",
        toDOM: ({ attrs: { raw } }) => ["span", /[\r\n]/.test(raw) ? { "data-wrap": "" } : {}, 0],
    },
};

export const schema = new Schema({ nodes, marks });
