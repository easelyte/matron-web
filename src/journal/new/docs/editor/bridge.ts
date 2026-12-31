/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// Markdown in, Markdown out, touching only what changed. No editor code: it needs a ProseMirror
// schema and an mdast parser. Every block remembers where it came from in the file; a block that is
// still the same is copied from the file, not written again.
import type { Mark, Node, Schema } from "prosemirror-model";

/** What the app's Markdown parser gives, with the fields of each kind side by side. */
interface Ast {
    type: string;
    position?: { start: { offset?: number }; end: { offset?: number } };
    children: Ast[];
    value: string;
    depth?: number;
    ordered?: boolean | null;
    start?: number | null;
    checked?: boolean | null;
    lang?: string | null;
    meta?: string | null;
    align: (string | null)[];
    url?: string;
    alt?: string | null;
    title?: string | null;
    label?: string | null;
    identifier?: string;
}
export type Parse = (markdown: string) => unknown;
export interface Src {
    node: Node;
    /** The same block as the page holds it: it says the same, but was typed there. */
    shown?: Node;
    from: number;
    to: number;
    /** Where the block's own text starts and ends (without `#`, pipes or the underline). */
    a: number;
    b: number;
    /** What a new line inside this block starts with: `> `, or a list item's indent. */
    prefix: string;
    parent: number | null;
    index: number;
}
export interface Opened {
    doc: Node;
    text: string;
    /** By the number a block carries. Numbers go on counting when a newer text is opened, so an undone
     * block never finds another block's source. */
    table: Map<number, Src>;
    next: number;
    /** The text is all of the document. Under a title taken off it, a `---` is a divider, not front matter. */
    whole: boolean;
}

const BLANK = /^[\s>]*$/;
const lines = (text: string) => text.split(/\r\n|\r|\n/);

export function open(text: string, schema: Schema, parse: Parse, first = 0, whole = true): Opened {
    const table = new Map<number, Src>();
    let next = first;
    const n = schema.nodes;
    const m = schema.marks;
    const matter = /^---[ \t]*\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)[ \t]*(?=\r?\n|$)/;
    const front = (whole && matter.exec(text)?.[0].length) || 0;
    const tree = parse(front ? text.slice(0, front).replace(/[^\r\n]/g, " ") + text.slice(front) : text) as Ast;
    const at = (x: Ast) => [x.position!.start.offset!, x.position!.end.offset!] as [number, number];

    function chars(value: string, from: number, to: number, marks: readonly Mark[]): Node[] {
        const out: Node[] = [];
        let plain = "";
        let i = from;
        const flush = () => {
            if (plain) out.push(schema.text(plain, marks));
            plain = "";
        };
        const odd = (shown: string, raw: string) => {
            flush();
            out.push(schema.text(shown, m.esc.create({ raw }).addToSet(marks)));
            i += raw.length;
        };
        for (let k = 0; k < value.length;) {
            const c = value[k];
            const rest = () => text.slice(i, to);
            const wrap = /^[ \t]*(?:\r\n|\r|\n)[ \t>]*/.exec(c === "\n" || c === " " || c === "\r" ? rest() : "");
            if (wrap) {
                odd(" ", wrap[0]);
                k += value.startsWith("\r\n", k) ? 2 : 1;
            } else if (text[i] === "\\" && text[i + 1] === c && c !== "\\") odd(value[k++], "\\" + c);
            else if (c === "\\" && text.startsWith("\\\\", i)) odd(value[k++], "\\\\");
            else if (text[i] === "&" && value.slice(k, k + 1) + text[i + 1] !== "&" + (value[k + 1] ?? "")) {
                const entity = /^&(?:#x?[\da-f]+|\w+);/i.exec(rest())?.[0];
                if (!entity) return [schema.text(value.replace(/\s*\n/g, " "), marks)];
                const next = text[i + entity.length];
                const size = value[k + 1] === next || k + 1 >= value.length ? 1 : /[\ud800-\udbff]/.test(c) ? 2 : 1;
                odd(value.slice(k, k + size), entity);
                k += size;
            } else if (text[i] === c) {
                plain += c;
                i++;
                k++;
            } else return [schema.text(value.replace(/\s*\n/g, " "), marks)];
        }
        flush();
        return out;
    }

    /** The parser gives no position to an address it found inside plain text. Work it out. */
    function place(kids: Ast[], from: number, to: number) {
        kids.forEach((x, i) => {
            if (!x.position) {
                const next = kids.slice(i + 1).find((k) => k.position);
                const end = next ? at(next)[0] : to;
                const shown = x.value ?? x.children?.[0]?.value ?? "";
                const size = chars(shown, from, end, []).reduce(
                    (sum, t) => sum + (t.marks[0]?.attrs.raw ?? t.text).length,
                    0,
                );
                x.position = { start: { offset: from }, end: { offset: from + size } };
                if (x.children?.[0]) x.children[0].position = x.position;
            }
            from = at(x)[1];
        });
    }

    /** Give every inline node below `x` a position. */
    function spots(x: Ast) {
        const kids: Ast[] = x.children ?? [];
        const lost = kids.findIndex((k) => !k.position);
        if (lost >= 0) {
            const known = kids.find((k) => k.position);
            const [from, to] = at(x);
            // Only a text node is ever split this way, so it starts where its parent's text starts.
            const start = lost === 0 ? textStart(x, from) : known ? at(known)[0] : from;
            place(kids, start, x.type === "paragraph" ? to : to - (start - from));
        }
        kids.forEach((k) => k.type !== "text" && spots(k));
    }
    const textStart = (x: Ast, from: number) => {
        if (x.type === "heading") return from + (/^#+[ \t]+/.exec(text.slice(from))?.[0].length ?? 0);
        if (x.type === "tableCell") return from + /^\|?[ \t]*/.exec(text.slice(from))![0].length;
        return from + ({ strong: 2, emphasis: 1, delete: text.startsWith("~~", from) ? 2 : 1 }[x.type as string] ?? 0);
    };

    function inline(kids: Ast[], marks: readonly Mark[], depth = 0): Node[] {
        return kids.flatMap((x, i): Node[] => {
            const [from, to] = at(x);
            const raw = text.slice(from, to);
            const mark = (name: string, attrs: object, a: number, b: number) =>
                m[name]
                    .create({ ...attrs, depth, open: text.slice(from, a), close: text.slice(b, to) })
                    .addToSet(marks);
            const nested = (name: string, attrs: object = {}) =>
                x.children.length
                    ? inline(x.children, mark(name, attrs, at(x.children[0])[0], at(x.children.at(-1)!)[1]), depth + 1)
                    : [n.raw_inline.create({ raw }, null, marks)];
            switch (x.type) {
                case "text":
                    return x.value ? chars(x.value, from, to, marks) : [];
                case "emphasis":
                    return nested("em");
                case "strong":
                    return nested("strong");
                case "delete":
                    return nested("strike");
                case "link":
                    return nested("link", { href: x.url, title: x.title });
                case "linkReference":
                    return nested("link", { href: "#" + (x.label ?? x.identifier) });
                case "inlineCode": {
                    const ticks = /^`+/.exec(raw)![0].length;
                    const pad =
                        raw.length - 2 * ticks - x.value.length >= 2 && /^\s[\s\S]*\s$/.test(raw.slice(ticks, -ticks))
                            ? 1
                            : 0;
                    const [a, b] = [from + ticks + pad, to - ticks - pad];
                    return x.value ? chars(x.value, a, b, mark("code", {}, a, b)) : [];
                }
                case "break": {
                    const next = kids[i + 1];
                    return [n.hard_break.create({ raw: text.slice(from, next ? at(next)[0] : to) }, null, marks)];
                }
                case "image":
                    return [n.image.create({ src: x.url, alt: x.alt, title: x.title, raw }, null, marks)];
                default:
                    return [
                        /^<br *\/?>$/i.test(raw)
                            ? n.hard_break.create({ raw }, null, marks)
                            : n.raw_inline.create({ raw }, null, marks),
                    ];
            }
        });
    }

    function add(x: Ast, parent: number | null, index: number, prefix: string): Node {
        const id = next++;
        const [from, to] = at(x);
        // Lists and quotes continue at the column they really start at, not at the least one allowed.
        if (/^(?:list|listItem|blockquote)$/.test(x.type))
            prefix = text.slice(text.lastIndexOf("\n", from - 1) + 1, from).replace(/[^\s>]/g, " ");
        const src: Src = { node: null!, from, to, a: from, b: to, prefix, parent, index };
        table.set(id, src);
        const kids: Ast[] = x.children ?? [];
        spots(x);
        const leaf = (type: string, attrs: object = {}) => {
            if (kids.length) [src.a, src.b] = [at(kids[0])[0], at(kids.at(-1)!)[1]];
            return n[type].create({ ...attrs, s: id }, inline(kids, []));
        };
        const inside = (type: string, attrs: object, pre: string) => {
            // Text between blocks that is not white space would be lost. Keep the whole block raw.
            const clean = kids.every((k, i) => !i || BLANK.test(text.slice(at(kids[i - 1])[1], at(k)[0])));
            if (!clean) return raw(x.type);
            const list = kids.map((k, i) => add(k, id, i, pre));
            return n[type].create({ ...attrs, s: id }, list.length ? list : n.paragraph.create());
        };
        const raw = (kind: string) => n.raw_block.create({ s: id, kind, raw: text.slice(from, to) });
        const make = (): Node => {
            switch (x.type) {
                case "paragraph":
                    return leaf("paragraph");
                case "heading":
                    return leaf("heading", { level: x.depth });
                case "blockquote":
                    return inside("blockquote", {}, prefix + "> ");
                case "list":
                    return inside(
                        x.ordered ? "ordered_list" : "bullet_list",
                        x.ordered ? { start: x.start } : {},
                        prefix,
                    );
                case "listItem": {
                    const head = /^(?:[-+*]|\d+[.)])(?:[ \t]{1,4}(?=\S))?/.exec(text.slice(from, to))![0];
                    const tab = head.includes("\t");
                    return inside(
                        "list_item",
                        { checked: x.checked ?? null },
                        prefix + (tab ? "\t" : " ".repeat(head.length + (/\s$/.test(head) ? 0 : 1))),
                    );
                }
                case "code":
                    return n.code_block.create(
                        { s: id, info: [x.lang, x.meta].filter(Boolean).join(" ") },
                        x.value ? schema.text(x.value) : null,
                    );
                case "thematicBreak":
                    return n.rule.create({ s: id });
                case "table": {
                    const width = Math.max(...kids.map((r) => r.children.length));
                    const rows = kids.map((row, r) => {
                        const rowId = next++;
                        const [rf, rt] = at(row);
                        const entry: Src = {
                            node: null!,
                            from: rf,
                            to: rt,
                            a: rf,
                            b: rt,
                            prefix,
                            parent: id,
                            index: r,
                        };
                        table.set(rowId, entry);
                        const cells = Array.from({ length: width }, (_, c) => {
                            const cell = row.children[c];
                            const type = r ? n.table_cell : n.table_header;
                            const cellId = cell ? next++ : null;
                            const attrs = { align: x.align[c] ?? null, s: cellId };
                            if (!cell) return type.create(attrs);
                            const [cf, ct] = at(cell);
                            const empty = cf + (/^\|?[ \t]?/.exec(text.slice(cf, ct))?.[0].length ?? 0);
                            const k = cell.children;
                            const [a, b] = k.length ? [at(k[0])[0], at(k.at(-1)!)[1]] : [empty, empty];
                            const made = type.create(attrs, inline(k, []));
                            table.set(cellId!, { node: made, from: cf, to: ct, a, b, prefix, parent: rowId, index: c });
                            return made;
                        });
                        return (entry.node = n.table_row.create({ s: rowId }, cells));
                    });
                    return n.table.create({ s: id }, rows);
                }
                default:
                    return raw(x.type);
            }
        };
        return (src.node = make());
    }

    const kids: Node[] = [];
    if (front) {
        kids.push(n.raw_block.create({ s: next, kind: "frontmatter", raw: text.slice(0, front) }));
        table.set(next++, { node: kids[0], from: 0, to: front, a: 0, b: front, prefix: "", parent: null, index: 0 });
    }
    for (const x of tree.children ?? []) kids.push(add(x, null, kids.length, ""));
    return { doc: n.doc.create(null, kids.length ? kids : n.paragraph.create()), text, table, next, whole };
}

const SPECIAL = /[\\`*_[\]<>~|&]/g;
function escape(text: string, start: boolean) {
    const out = text.replace(SPECIAL, "\\$&");
    return start ? out.replace(/^(\s*)([#+=-])/, "$1\\$2").replace(/^(\s*\d+)([.)])/, "$1\\$2") : out;
}

/** Emphasis cannot start or end with white space in Markdown: move it outside. */
function trimMarks(kids: Node[]) {
    const bits = kids.flatMap((k) => {
        const code = k.type.schema.marks.code;
        if (!k.isText) return [k.mark(code.removeFromSet(k.marks))];
        if (k.marks.some((x) => /^(?:code|esc)$/.test(x.type.name))) return [k];
        return k
            .text!.split(/(\s+)/)
            .filter(Boolean)
            .map((t) => k.type.schema.text(t, k.marks));
    });
    for (const name of ["em", "strong", "strike"]) {
        const type = kids[0]?.type.schema.marks[name];
        const has = (k?: Node) => !!k && !!type.isInSet(k.marks);
        const drop = (i: number) => void (bits[i] = bits[i].mark(type.removeFromSet(bits[i].marks)));
        const empty = (k: Node) => !k.textContent.trim() && (k.isText || k.type.name === "hard_break");
        for (let i = 0; i < bits.length; i++) if (has(bits[i]) && !has(bits[i - 1]) && empty(bits[i])) drop(i);
        for (let i = bits.length - 1; i >= 0; i--) if (has(bits[i]) && !has(bits[i + 1]) && empty(bits[i])) drop(i);
    }
    // Two runs of one kind side by side would read as one marker: make them one run.
    for (let i = 1; i < bits.length; i++) {
        for (const mark of bits[i].marks) {
            const before = /^(?:em|strong|strike|code)$/.test(mark.type.name) && mark.type.isInSet(bits[i - 1].marks);
            if (before) bits[i] = bits[i].mark(before.addToSet(mark.removeFromSet(bits[i].marks)));
        }
    }
    kids.splice(0, kids.length, ...bits);
}

/** Write the document as Markdown. `strict` holds top-level blocks whose new text must be escaped. */
function write({ text, table }: Opened, doc: Node, eol: string, strict: Set<number>): string {
    const used = new Set<number>();
    let careful = false;

    function inline(node: Node, prefix: string, src?: Src): string {
        const cell = node.type.name.startsWith("table_");
        const one = cell || node.type.name === "heading";
        const kids: Node[] = [];
        node.forEach((k) => void kids.push(k));
        const real = (k?: Node) => (k?.marks ?? []).filter((x) => x.type.name !== "esc");
        const reach = (mark: Mark, i: number) => {
            let j = i;
            while (j < kids.length && mark.isInSet(kids[j].marks)) j++;
            return j;
        };
        if (careful) trimMarks(kids);
        // The mark covers this one piece and nothing beside it.
        const whole = (mark: Mark, i: number) => reach(mark, i) === i + 1 && !mark.isInSet(kids[i - 1]?.marks ?? []);
        let out = "";
        let glue = false;
        const stack: Mark[] = [];
        const close = () => {
            const mark = stack.pop()!;
            glue = careful && mark.type.name !== "link" && /[^\s\p{L}\p{N}]$/u.test(out);
            out += ends(mark)[1];
        };
        const bare = (mark: Mark, i: number) => {
            // An address written on its own must still be the address after an edit.
            const shown = whole(mark, i) ? kids[i].text : "";
            return (
                mark.attrs.href === shown ||
                mark.attrs.href === "mailto:" + shown ||
                mark.attrs.href === "http://" + shown
            );
        };
        const cache = new Map<Mark, [string, string]>();
        const ends = (mark: Mark) => cache.get(mark)!;
        const start = (mark: Mark, i: number, fresh: number) => {
            const { open, close, href, title } = mark.attrs;
            let pair: [string, string] = [open, close];
            const made = ({ em: "*", strong: "**", strike: "~~" } as Record<string, string>)[mark.type.name];
            if (made && (open === null || careful)) pair = [made, made];
            if (mark.type.name === "code") {
                let body = "";
                for (let j = i; j < reach(mark, i) && real(kids[j]).length === real(kids[i]).length; j++)
                    body += kids[j].text ?? "";
                const runs = new Set((body.match(/`+/g) ?? []).map((r) => r.length));
                let size = open ? /^`+/.exec(open)![0].length : 1;
                if (open === null || runs.has(size) || /^`|`$/.test(body)) {
                    while (runs.has(size)) size++;
                    const pad = /^`|`$|^ .* $/.test(body) ? " " : "";
                    pair = ["`".repeat(size) + pad, pad + "`".repeat(size)];
                }
            }
            // `[plan]` finds its address by its text. Once the text changes it needs the name beside it.
            if (mark.type.name === "link" && /^\](?:\[\])?$/.test(close ?? "")) {
                const label = href.slice(1);
                if (!whole(mark, i) || kids[i].text !== label || real(kids[i]).length > 1) pair = ["[", `][${label}]`];
            }
            if (mark.type.name === "link" && (open === null || ((open === "" || open === "<") && !bare(mark, i)))) {
                const url = /[\s()<>]/.test(href) ? `<${href.replace(/[<>]/g, encodeURIComponent)}>` : href;
                pair = ["[", `](${url}${title ? ` "${title.replace(/"/g, '\\"')}"` : ""})`];
            }
            cache.set(mark, pair);
            stack.push(mark);
            // A marker between a letter and a sign does not open: write the letter as a number.
            if (careful && made && (fresh > 1 || /^[^\s\p{L}\p{N}]/u.test(kids[i].text ?? "!")))
                out = out.replace(/[\p{L}\p{N}]$/u, (c) => `&#${c.codePointAt(0)};`);
            out += pair[0];
        };
        kids.forEach((k, i) => {
            const marks = real(k);
            while (stack.length && !stack.every((x) => x.isInSet(marks))) close();
            // Nothing can start inside code: end it, and start it again inside the new marker.
            if (
                stack.at(-1)?.type.name === "code" &&
                marks.some((x) => !stack.includes(x) && !stack.some((y) => y.eq(x)))
            )
                close();
            const fresh = marks.filter((x) => !stack.includes(x) && !stack.some((y) => y.eq(x)));
            // Code is always innermost; then what reaches furthest, then the order in the file.
            fresh.sort(
                (x, y) =>
                    +(x.type.name === "code") - +(y.type.name === "code") ||
                    reach(y, i) - reach(x, i) ||
                    x.attrs.depth - y.attrs.depth,
            );
            for (const x of fresh) start(x, i, fresh.length);
            const raw = k.marks.find((x) => x.type.name === "esc")?.attrs.raw as string | undefined;
            if (k.isText) {
                const value = k.text!.replace(/\s*[\r\n]\s*/g, " ");
                const code = marks.some((x) => x.type.name === "code");
                const bareLink = stack.some((x) => x.type.name === "link" && /^<?$/.test(ends(x)[0]));
                if (raw && k.text!.length <= 2)
                    out += /[\r\n]/.test(raw) ? (one ? " " : src ? raw : eol + prefix) : raw;
                else if (code) out += cell ? value.replace(/\|/g, "\\|") : value;
                else if (careful && !bareLink) {
                    const safe = escape(value, !out.trim() || /\n[ \t>]*$/.test(out));
                    out += glue ? safe.replace(/^[\p{L}\p{N}]/u, (c) => `&#${c.codePointAt(0)};`) : safe;
                } else out += cell ? value.replace(/\|/g, "\\|") : value;
            } else if (k.type.name === "hard_break") {
                if (i === kids.length - 1 && !k.attrs.raw) return;
                out += one ? (cell ? "<br>" : " ") : src && k.attrs.raw ? k.attrs.raw : "\\" + eol + prefix;
            } else if (k.type.name === "image") {
                out +=
                    k.attrs.raw ??
                    `![${k.attrs.alt.replace(/[[\]]/g, "\\$&")}](${k.attrs.src.replace(/[\s()]/g, encodeURIComponent)})`;
            } else out += k.attrs.raw;
            glue = false;
        });
        while (stack.length) close();
        return out.replace(/^[ \t]+|(?<!\\)[ \t]+$/g, "");
    }

    const known = (node: Node): Src | undefined => {
        const id = node.attrs.s as number | null;
        // A list cut in two by a line in between: both halves keep the file's signs and spaces.
        return id === null || (used.has(id) && !/_list$/.test(node.type.name)) ? undefined : table.get(id);
    };
    const same = (node: Node, src?: Src) =>
        !!src && [src.node, src.shown].some((was) => !!was && (was === node || was.eq(node)));

    // Markdown cannot hold an empty paragraph or an empty new list item: leave them out.
    const blank = (node: Node): boolean => {
        if (same(node, known(node))) return false;
        return !meaning(node);
    };
    const filled = (node: Node) => node.children.filter((k) => !blank(k));
    /** The indent the file has in front of a block, where only white space and `>` stand there. */
    const lead = (from: Src | undefined, prefix: string) => {
        if (!from) return prefix;
        const was = text.slice(text.lastIndexOf("\n", from.from - 1) + 1, from.from);
        return BLANK.test(was) ? was : prefix;
    };

    /** What stands between two neighbours. A quote may end after its line end: a changed one no longer brings that along. */
    const between = (last: Src, from: Src, out: string) => {
        const tail = /[\r\n][\s>]*$/.exec(text.slice(last.from, last.to))?.[0] ?? "";
        return (out.endsWith(tail) ? "" : tail) + text.slice(last.to, from.from);
    };
    /** A block of several lines that now starts on its parent's first line, at another column, is written fresh. */
    const moved = (from: Src | undefined, i: number, prefix: string) =>
        from && !i && from.index && from.parent !== null && from.prefix.length !== prefix.length ? undefined : from;

    function children(
        node: Node,
        prefix: string,
        src: Src | undefined,
        each: (kid: Node, i: number, kidSrc?: Src) => string,
        gap: string,
    ) {
        let out = "";
        let last: Src | undefined;
        filled(node).forEach((kid, i) => {
            let from = moved(known(kid), i, prefix);
            // A block that moved away from its parent is written fresh: its line starts may differ.
            if (from && (from.parent === null ? node !== doc : table.get(from.parent) !== src)) from = undefined;
            if (from) used.add(kid.attrs.s);
            const body = each(kid, i, from);
            if (i)
                out +=
                    last && from && from.index === last.index + 1 ? between(last, from, out) : gap + lead(from, prefix);
            out += body;
            last = from;
        });
        return out;
    }

    function block(node: Node, prefix: string, src: Src | undefined, sibling?: string): string {
        // Indented code after a list would be read as part of the list: give it fences.
        const indented = careful && node.type.name === "code_block" && !!src && !/[`~]/.test(text[src.from]);
        if (same(node, src) && !indented) return text.slice(src!.from, src!.to);
        const kept = !indented && src && src.node.type === node.type ? src : undefined;
        const loosened = (eol + prefix).replace(/[ \t]+$/, "") + eol;
        switch (node.type.name) {
            case "paragraph":
                return kept
                    ? text.slice(kept.from, kept.a) + inline(node, prefix, kept) + text.slice(kept.b, kept.to)
                    : inline(node, prefix);
            case "heading":
                return kept && kept.node.attrs.level === node.attrs.level && kept.a < kept.b && node.childCount
                    ? text.slice(kept.from, kept.a) + inline(node, prefix, kept) + text.slice(kept.b, kept.to)
                    : `${"#".repeat(node.attrs.level)} ${inline(node, prefix)}`;
            case "blockquote": {
                const head = kept
                    ? text.slice(kept.from, table.get(kept.node.firstChild!.attrs.s)?.from ?? kept.from + 1)
                    : "> ";
                const inner = (kept?.prefix ?? prefix) + "> ";
                return (
                    head +
                    children(node, inner, kept, (kid, _, from) => block(kid, inner, from), eol + inner.trimEnd() + eol)
                );
            }
            case "bullet_list":
            case "ordered_list": {
                const heads = kept && lists(kept);
                if (kept) prefix = kept.prefix;
                let number = node.attrs.start - 1;
                const loose = kept ? heads!.loose : false;
                // From the first item that is new, gone or moved, the numbers count on; before it they stay as written.
                let moved = false;
                return children(
                    node,
                    prefix,
                    kept,
                    (item, i, from) => {
                        const own = from && /^\d+/.exec(text.slice(from.from));
                        moved ||= !own || from.index !== i;
                        number = !moved ? +own![0] : i && heads?.still ? number : number + 1;
                        const mark =
                            node.type.name === "ordered_list"
                                ? number + (heads?.delim ?? ".")
                                : (heads?.delim ?? sibling ?? "-");
                        const body = listItem(item, prefix, from, mark + (heads?.space ?? " "));
                        return own && +own[0] !== number ? renumber(body, own[0], `${number}`, prefix) : body;
                    },
                    loose ? loosened : eol,
                );
            }
            case "list_item":
                return listItem(node, prefix, src, "- ");
            case "code_block": {
                const body = lines(node.textContent);
                if (kept && kept.node.attrs.info === node.attrs.info) {
                    const old = text.slice(kept.from, kept.to).split(/(?<=\r\n|\r(?!\n)|\n)/);
                    const fence = /^(`{3,}|~{3,})/.exec(old[0])?.[1];
                    const was = lines(kept.node.textContent);
                    const top = fence ? 1 : 0;
                    const closed = fence && old.length > was.length + 1;
                    const safe = fence
                        ? !body.some((l) => l.trimStart().startsWith(fence))
                        : body[0].trim() && body.at(-1)!.trim();
                    if (safe && old.length === was.length + top + (closed ? 1 : 0)) {
                        let a = 0;
                        while (a < was.length && a < body.length && was[a] === body[a]) a++;
                        let b = 0;
                        while (b < was.length - a && b < body.length - a && was.at(-1 - b) === body.at(-1 - b)) b++;
                        const lead = fence ? prefix : prefix + "    ";
                        const mid = body
                            .slice(a, body.length - b)
                            .map((l, i) => (a + i || fence || /^[ \t]/.test(old[0]) ? lead : "") + l);
                        const head = old.slice(0, top + a).join("");
                        const tail = old.slice(old.length - (closed ? 1 : 0) - b).join("");
                        const end = tail || closed ? eol : "";
                        return (
                            head +
                            (/[\r\n]$/.test(head) || !head ? "" : eol) +
                            mid.map((l, i) => l + (i < mid.length - 1 ? eol : end)).join("") +
                            tail
                        );
                    }
                }
                const longest = Math.max(2, ...(node.textContent.match(/`{3,}/g) ?? []).map((r) => r.length));
                const fence = "`".repeat(longest + 1);
                return [fence + node.attrs.info, ...body, fence]
                    .map((l, i) => (i ? (l ? prefix : prefix.trimEnd()) : "") + l)
                    .join(eol);
            }
            case "table":
                return tableText(node, prefix, kept);
            case "rule":
                return "---";
            default:
                return node.attrs.raw;
        }
    }

    function lists(src: Src) {
        const first = table.get(src.node.firstChild!.attrs.s)!;
        const [, delim, space] = /^(?:\d+)?([-+*.)])([ \t]*)/.exec(text.slice(first.from, first.to))!;
        const second = src.node.childCount > 1 ? table.get(src.node.child(1).attrs.s) : undefined;
        const number = (x: Src) => /^\d+/.exec(text.slice(x.from))?.[0];
        // Some files write 1. 1. 1. and let the reader count.
        const still = !!second && number(first) === number(second);
        return {
            still,
            delim,
            space: space.length > 4 || !space ? " " : space,
            loose: !!second && /\n[ \t>]*\r?\n/.test(text.slice(first.to, second.from)),
        };
    }

    /** A longer or shorter number moves the item's text, so the lines under it move along. */
    function renumber(body: string, was: string, now: string, prefix: string): string {
        const [first, ...rest] = (now + body.slice(was.length)).split(/(?<=\n)/);
        const by = now.length - was.length;
        const column = /^\d+[.)] */.exec(body)![0].length;
        return [
            first,
            ...rest.map((line) => {
                const own = line.slice(prefix.length);
                if (!by || !line.startsWith(prefix) || !own.trim() || !/^ /.test(own)) return line;
                if (by > 0) return prefix + " ".repeat(by) + own;
                return /^ */.exec(own)![0].length >= column ? prefix + own.slice(-by) : line;
            }),
        ].join("");
    }

    function listItem(node: Node, prefix: string, src: Src | undefined, head: string): string {
        if (same(node, src)) return text.slice(src!.from, src!.to);
        const kid = table.get(src?.node.firstChild?.attrs.s as number);
        const box = !boxed(node) ? "" : node.attrs.checked ? "[x] " : "[ ] ";
        let front = head + box;
        let inner = prefix + (head.includes("\t") ? "\t" : " ".repeat(head.length));
        if (src && kid) {
            const was = text.slice(src.from, kid.from);
            const bullet = /^(?:[-+*]|\d+[.)])[ \t]*/.exec(was)![0];
            inner = kid.prefix;
            if (src.node.attrs.checked === node.attrs.checked && (box || node.attrs.checked === null)) front = was;
            else if (box && src.node.attrs.checked !== null) front = was.replace(/\[[ xX]\]/, box.trim());
            else front = (/\s$/.test(bullet) ? bullet : bullet + " ") + box;
        }
        // A nested list directly under the item's text needs no blank line; anything else does.
        let out = front;
        let last: Src | undefined;
        const all = filled(node);
        all.forEach((k, i) => {
            let from = moved(known(k), i, inner);
            if (from && (from.parent === null || table.get(from.parent) !== src)) from = undefined;
            if (from) used.add(k.attrs.s);
            const body = block(k, inner, from);
            if (i) {
                const near = /_list$/.test(k.type.name) && !/_list$/.test(all[i - 1].type.name);
                out +=
                    last && from && from.index === last.index + 1
                        ? between(last, from, out)
                        : (near ? eol : eol + prefix.trimEnd() + eol) + lead(from, inner);
            }
            out += body;
            last = from;
        });
        return out;
    }

    function tableText(node: Node, prefix: string, src: Src | undefined): string {
        const aligns = (t: Node) => {
            const out: (string | null)[] = [];
            t.firstChild!.forEach((c) => void out.push(c.attrs.align));
            return JSON.stringify(out);
        };
        const keep = src && aligns(src.node) === aligns(node) ? src : undefined;
        const rowText = (row: Node, from?: Src) => {
            if (from && same(row, from)) return text.slice(from.from, from.to);
            let out = "";
            let end = from?.from ?? 0;
            const whole = !!from;
            const cells: string[] = [];
            let spliced = whole && row.childCount === from!.node.childCount;
            row.forEach((c, _, i) => {
                const was = c.attrs.s === null ? undefined : table.get(c.attrs.s);
                const now = was && same(c, was) ? text.slice(was.a, was.b) : inline(c, prefix, was);
                cells.push(now);
                if (!spliced) return;
                if (!was || table.get(was.parent!) !== from)
                    return void (spliced = !c.childCount && from!.node.child(i).attrs.s === null);
                out += text.slice(end, was.a) + now;
                end = was.b;
            });
            const line = out + text.slice(end, from?.to ?? 0);
            return spliced && (cells[0] || line.startsWith("|")) ? line : `| ${cells.join(" | ")} |`;
        };
        const rows: string[] = [];
        node.forEach((row) => {
            const from = keep && known(row);
            if (from) used.add(row.attrs.s);
            rows.push(rowText(row, from && from.parent !== null && table.get(from.parent) === keep ? from : undefined));
        });
        const align = JSON.parse(aligns(node)) as (string | null)[];
        let rule = `| ${align.map((a) => (a === "left" ? ":---" : a === "right" ? "---:" : a === "center" ? ":---:" : "---")).join(" | ")} |`;
        if (keep) {
            const head = table.get(keep.node.firstChild!.attrs.s)!;
            rule = lines(text.slice(head.to, keep.to))[1].replace(/^[ \t>]*(?=[|:-])/, "");
        }
        return [rows[0], rule, ...rows.slice(1)].join(eol + prefix);
    }

    const tops = [...new Set(table.values())].filter((x) => x.parent === null).sort((x, y) => x.from - y.from);
    const first = tops[0];
    const top = first ? text.slice(0, first.from) : text;
    const tail = tops.length ? text.slice(tops.at(-1)!.to) : "";
    return (
        top +
        children(
            doc,
            "",
            undefined,
            (kid, i, from) => {
                careful = strict.has(i);
                return block(kid, "", from);
            },
            eol + eol,
        ) +
        tail
    );
}

/** Only text can follow a checkbox in Markdown. */
const boxed = (item: Node) =>
    item.attrs.checked != null &&
    item.children.find((k) => k.type.name !== "paragraph" || k.childCount)?.type.name === "paragraph";

/** What the document says, without how it was typed. Empty when Markdown has no way to say it. */
export function meaning(node: Node): string {
    const type = node.type.name;
    if (type === "code_block") return `code ${node.attrs.info}\n${node.textContent}`;
    if (node.isTextblock) {
        const parts: [marks: string, text: string][] = [];
        node.forEach((k) => {
            // A bare address is a link for the reader however it was made.
            const bare = (x: Mark) =>
                x.type.name === "link" && k.isText && x.attrs.href.replace(/^mailto:|^http:\/\/(?=www)/, "") === k.text;
            const marks = k.marks
                .filter((x) => x.type.name !== "esc" && !bare(x))
                .map((x) => x.type.name + (x.attrs.href ?? ""))
                .sort()
                .join();
            const shown = k.isText
                ? k.text!.replace(/\s+/g, " ")
                : k.type.name === "hard_break"
                  ? type === "heading"
                      ? " "
                      : "\n"
                  : `\u0001${k.type.name} ${k.attrs.src === undefined ? k.attrs.raw.trim() : [k.attrs.src, k.attrs.alt, k.attrs.title].map((x) => x ?? "").join(" ")}\u0001`;
            for (const bit of shown.split(/(\s)/)) {
                const last = parts.at(-1);
                // White space carries no emphasis, and only one space shows.
                if (!bit || (bit === " " && (!last || /\s$/.test(last[1])))) continue;
                if (bit === "\n" && last) last[1] = last[1].trimEnd();
                if (last && (last[0] === marks || /^\s$/.test(bit))) last[1] += bit;
                else parts.push([marks, bit]);
            }
        });
        const last = parts.at(-1);
        if (last) last[1] = last[1].trimEnd();
        const body = parts
            .filter(([, text]) => text)
            .map(([marks, text]) => `<${marks}>${text}`)
            .join("");
        return body || type !== "paragraph"
            ? `${type.replace("_header", "_cell")}${node.attrs.level ?? ""}${body}`
            : "";
    }
    const out: string[] = [];
    let before = "";
    node.forEach((k) => {
        const said = meaning(k);
        if (!said) return;
        // Markdown reads two lists of one kind in a row as one list.
        const name = /_list$/.test(k.type.name) ? k.type.name + "(" : "";
        if (name && name === before) out.push(out.pop()!.slice(0, -1) + "\u0002" + said.slice(name.length));
        else out.push(said);
        before = name;
    });
    if (!out.length && /list|quote/.test(type)) return "";
    // The first row of a table is its head, whatever the cells are.
    return `${type}${boxed(node) ? node.attrs.checked : ""}${type === "raw_block" ? node.attrs.raw.trim() : ""}(${out.join("\u0002")})`;
}
const says = (doc: Node) => {
    const out: [said: string, index: number][] = [];
    let before = "";
    doc.forEach((k, _, i) => {
        const said = meaning(k);
        if (!said) return;
        const name = /_list$/.test(k.type.name) ? k.type.name + "(" : "";
        const last = out.at(-1);
        if (last && name && name === before) last[0] = last[0].slice(0, -1) + "\u0002" + said.slice(name.length);
        else out.push([said, i]);
        before = name;
    });
    return out;
};

export interface Saved {
    markdown: string;
    /** The saved text, read again, says what the editor shows. */
    exact: boolean;
    rounds: number;
}

export function save(opened: Opened, doc: Node, parse: Parse): Saved {
    if (doc === opened.doc || doc.eq(opened.doc)) return { markdown: opened.text, exact: true, rounds: 0 };
    const eol = /\r\n/.test(opened.text) ? "\r\n" : "\n";
    const strict = new Set<number>();
    const want = says(doc);
    let best = "";
    for (let round = 1; round <= 12; round++) {
        const markdown = write(opened, doc, eol, strict);
        best ||= markdown;
        const got = says(open(markdown, doc.type.schema, parse, 0, opened.whole).doc);
        const bad = want.findIndex(([w], i) => w !== got[i]?.[0]);
        if (bad < 0 && want.length === got.length) return { markdown, exact: true, rounds: round };
        const at = bad < 0 ? want.length - 1 : bad;
        const pick = [at, at + 1, at - 1].map((i) => want[i]?.[1]).find((i) => i !== undefined && !strict.has(i));
        if (pick === undefined) return { markdown, exact: false, rounds: round };
        strict.add(pick);
    }
    return { markdown: best, exact: false, rounds: 12 };
}
