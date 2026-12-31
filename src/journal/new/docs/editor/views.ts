/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import type { Node } from "prosemirror-model";
import { Plugin } from "prosemirror-state";
import { Decoration, DecorationSet, type EditorView, type NodeView, type NodeViewConstructor } from "prosemirror-view";
import { copyText } from "../../../clipboard";
import type { Highlighter } from "../../../highlighter";
import { HIGHLIGHT_MAX, type HighlightNode } from "../../../markdown";
import { drawingFrom } from "../Drawing";
import { schema } from "./schema";

const n = schema.nodes;

/** What the page needs beyond its nodes: the same elements a reader sees, with the parts one can use. */
export function nodeViews(copied: (ok: boolean) => void): Record<string, NodeViewConstructor> {
    return {
        list_item: itemView,
        bullet_list(node) {
            const dom = document.createElement("ul");
            dom.setAttribute("role", "list");
            const show = (now: Node) =>
                dom.classList.toggle("contains-task-list", now.firstChild!.attrs.checked !== null);
            show(node);
            return listView(dom, node, show);
        },
        ordered_list(node) {
            const dom = document.createElement("ol");
            dom.setAttribute("role", "list");
            const show = (now: Node) => {
                dom.start = now.attrs.start;
                const digits = `${now.attrs.start + now.childCount - 1}`.length;
                dom.style.setProperty("--mn-list-before", `${now.attrs.start - 1}`);
                dom.style.setProperty("--mn-list-extra-digits", `${digits - 1}`);
            };
            show(node);
            return listView(dom, node, show);
        },
        table() {
            const dom = document.createElement("div");
            dom.className = "mn_MarkdownTable";
            return {
                dom,
                contentDOM: dom
                    .appendChild(document.createElement("table"))
                    .appendChild(document.createElement("tbody")),
            };
        },
        code_block: (node) => drawingView(node) ?? codeView(node, copied),
    };
}

const listView = (dom: HTMLElement, node: Node, show: (now: Node) => void): NodeView => ({
    dom,
    contentDOM: dom,
    update: (next) => next.type === node.type && (show(next), true),
    ignoreMutation: (change) => change.type === "attributes",
});

function itemView(node: Node, view: EditorView, pos: () => number | undefined): NodeView {
    const dom = document.createElement("li");
    if (node.attrs.checked === null)
        return {
            dom,
            contentDOM: dom,
            update: (next) => next.type === n.list_item && next.attrs.checked === null,
        };
    dom.className = "task-list-item";
    const box = dom.appendChild(document.createElement("input"));
    box.type = "checkbox";
    box.contentEditable = "false";
    const show = (now: Node) => {
        box.checked = now.attrs.checked;
        box.setAttribute("aria-label", now.firstChild?.textContent || "Done");
    };
    show(node);
    // Ticking must not call up the keyboard.
    box.addEventListener("mousedown", (event) => event.preventDefault());
    box.addEventListener("change", () => {
        const at = pos();
        const now = at === undefined ? null : view.state.doc.nodeAt(at);
        if (now) view.dispatch(view.state.tr.setNodeMarkup(at!, null, { ...now.attrs, checked: box.checked }));
    });
    return {
        dom,
        contentDOM: dom.appendChild(document.createElement("div")),
        update(next) {
            if (next.type !== n.list_item || next.attrs.checked === null) return false;
            show(next);
            return true;
        },
        stopEvent: (event) => event.target === box,
        ignoreMutation: (change) =>
            change.type !== "selection" &&
            (change.target === box || (change.target === dom && change.type === "attributes")),
    };
}

const language = (node: Node): string => /^\S*/.exec(node.attrs.info)![0].slice(0, 16);

/** An `svg` block shows as its picture; its source is changed as Markdown. */
function drawingView(node: Node): NodeView | undefined {
    const drawing = language(node).toLowerCase() === "svg" ? drawingFrom(node.textContent) : null;
    if (!drawing) return;
    const dom = document.createElement("span");
    dom.className = "mn_DocsDrawing";
    dom.contentEditable = "false";
    const image = dom.appendChild(document.createElement("img"));
    image.src = drawing.src;
    image.alt = drawing.name;
    return { dom, update: (next) => next.eq(node), ignoreMutation: () => true };
}

function codeView(node: Node, copied: (ok: boolean) => void): NodeView {
    const dom = document.createElement("pre");
    dom.className = "mj_CodeBlock";
    const head = dom.appendChild(document.createElement("span"));
    head.className = "mj_CodeBlock_header";
    head.contentEditable = "false";
    const name = head.appendChild(document.createElement("span"));
    name.className = "mj_CodeBlock_lang";
    const copy = head.appendChild(document.createElement("button"));
    copy.type = "button";
    copy.className = "mj_CodeBlock_copy";
    copy.textContent = "Copy code";
    const code = dom.appendChild(document.createElement("code"));
    const show = (now: Node) => {
        node = now;
        name.textContent = language(now) || "text";
        code.className = language(now) ? `hljs language-${language(now)}` : "mj_InlineCode";
    };
    show(node);
    copy.addEventListener("mousedown", (event) => event.preventDefault());
    copy.addEventListener("click", () => void copyText(node.textContent).then(copied));
    return {
        dom,
        contentDOM: code,
        update: (next) => next.type === n.code_block && !drawingView(next) && (show(next), true),
        stopEvent: (event) => head.contains(event.target as Element),
        ignoreMutation: (change) => change.type !== "selection" && !code.contains(change.target),
    };
}

/** Colours code as the reader's page does, once the app's highlighter is here. */
export function codeColours(): Plugin<DecorationSet> {
    let highlighter: Highlighter | undefined;
    const known = new WeakMap<Node, { from: number; to: number; names: string }[]>();
    const spans = (node: Node) => {
        let list = known.get(node);
        if (list || !highlighter) return list ?? [];
        known.set(node, (list = []));
        const name = language(node);
        if (!highlighter.registered(name) || node.textContent.length > HIGHLIGHT_MAX) return list;
        let at = 0;
        const walk = (part: HighlightNode) => {
            const from = at;
            if (part.value) at += part.value.length;
            part.children?.forEach(walk);
            const names = part.properties?.className;
            if (Array.isArray(names)) list.push({ from, to: at, names: names.join(" ") });
        };
        walk(highlighter.highlight(name, node.textContent) as HighlightNode);
        return list;
    };
    const colour = (doc: Node) => {
        const out: Decoration[] = [];
        doc.descendants((node, pos) => {
            if (node.type === n.code_block && node.attrs.info)
                for (const { from, to, names } of spans(node))
                    out.push(Decoration.inline(pos + 1 + from, pos + 1 + to, { class: names }));
            return !node.isTextblock;
        });
        return DecorationSet.create(doc, out);
    };
    const plugin: Plugin<DecorationSet> = new Plugin({
        state: {
            init: (_, { doc }) => colour(doc),
            apply: (tr, now) => (tr.docChanged || tr.getMeta(plugin) ? colour(tr.doc) : now),
        },
        props: { decorations: (state) => plugin.getState(state) },
        view(view) {
            const load = () => {
                let coded = false;
                view.state.doc.descendants((node) => {
                    coded ||= node.type === n.code_block && !!node.attrs.info;
                    return !coded;
                });
                if (!coded || highlighter) return;
                void import("../../../highlighter").then(
                    (module) => {
                        highlighter = module.lowlight;
                        if (!view.isDestroyed) view.dispatch(view.state.tr.setMeta(plugin, true));
                    },
                    // Code stays plain.
                    () => undefined,
                );
            };
            load();
            return { update: (_, before) => void (before.doc !== view.state.doc && load()) };
        },
    });
    return plugin;
}
