/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { baseKeymap, chainCommands, exitCode } from "prosemirror-commands";
import { history, redo, undo } from "prosemirror-history";
import { keymap } from "prosemirror-keymap";
import type { Mark, MarkType } from "prosemirror-model";
import { EditorState, Plugin, PluginKey, Selection, type Command } from "prosemirror-state";
import { tableEditing } from "prosemirror-tables";
import { Decoration, DecorationSet, EditorView } from "prosemirror-view";
import { markdownParser } from "../../../markdown-parser";
import { documentLinkKind } from "../../../markdown";
import { open, save, type Saved } from "./bridge";
import { backTab, commands, enterTable, inCode, item, lineBreak, startOfHeading, tab, typedMarkdown } from "./commands";
import { listKeys, listPlugins } from "./lists";
import type { Clash } from "./merge";
import { change, offers, offersFor, offersOf } from "./offers";
import { pasting } from "./paste";
import { schema } from "./schema";
import { adopt } from "./sync";
import { codeColours, nodeViews } from "./views";

const { nodes: n, marks: m } = schema;
export const parse = (text: string) => markdownParser.parse(text);

export type Box = Record<"left" | "right" | "top" | "bottom", number>;
/** Where the caret or the chosen words are, and what they are. */
export interface Place {
    words: boolean;
    style: "p" | "h2" | "h3";
    bold: boolean;
    italic: boolean;
    list?: "ul" | "check";
    link?: string;
    rect: Box;
    end: Box;
    /** What stands after "/" when the caret is right behind it. */
    slash?: string;
}
export interface Engine {
    dom: HTMLElement;
    focused(): boolean;
    focus(): void;
    /** The caret before the first word. */
    start(): void;
    place(): Place;
    run(id: string): void;
    link(address: string): void;
    /** Marks the chosen words while the address is typed elsewhere. */
    hold(on: boolean): void;
    /** Shows the caret above whatever covers the page. */
    reveal(): void;
    saved(): Saved;
    /** Takes a newer text that holds this page's own changes too. The reader can undo what they chose. */
    take(text: string, clashes: Clash[], chosen?: boolean): void;
    /** Leaves only these choices open, with the names known by now. */
    ask(clashes: Clash[]): void;
    /** Whether words chosen here are part of a line nobody chose between yet. */
    disputed(range: Range): boolean;
    /** Reads what the keyboard has put in the page but not told yet. */
    catchUp(): void;
    /** Runs now, or once a letter being composed is done. */
    quiet(run: () => void): void;
    destroy(): void;
}
export interface EngineOptions {
    markdown: string;
    label: string;
    /** The caret goes up from the first line, to what stands above the page. False where nothing does. */
    above(): boolean;
    scroller(): HTMLElement | null;
    changed(place: Place, typed: boolean): void;
    /** The reader chose between their own line and the other version's. */
    choose(id: number, theirs: boolean): void;
    /** The text is all of the document: nothing was taken off its start. */
    whole(): boolean;
    openLink(): void;
    copied(ok: boolean): void;
    /** Follows a link inside the app; false where it leads outside. */
    follow?(href: string): boolean;
}
const held = new PluginKey<boolean>("held");
const slashed = /(?:^|\s)\/(\w{0,12})$/;

export function createEngine(host: HTMLElement, options: EngineOptions): Engine {
    let source = open(options.markdown, schema, parse, undefined, options.whole());
    const flush = () => (view as unknown as { domObserver: { flush(): void } }).domObserver.flush();
    const before = (state: EditorState) => {
        const { $from } = state.selection;
        return $from.parent.textBetween(0, $from.parentOffset, "", "\ufffc");
    };
    const box = (pos: number, side: number): Box => {
        try {
            return view.coordsAtPos(pos, side);
        } catch {
            // A page without a layout has no places.
            return { left: 0, right: 0, top: 0, bottom: 0 };
        }
    };
    const place = (): Place => {
        const { state } = view;
        const { from, to, empty, $from } = state.selection;
        const has = (type: MarkType): Mark | undefined => {
            if (empty) return type.isInSet(state.storedMarks ?? $from.marks()) || undefined;
            let found: Mark | undefined;
            state.doc.nodesBetween(from, to, (node) => {
                if (node.isText) found ??= type.isInSet(node.marks) || undefined;
            });
            return found;
        };
        const now = item(state);
        const level = $from.parent.type === n.heading ? $from.parent.attrs.level : 0;
        return {
            words: !empty && !!state.doc.textBetween(from, to, " ").trim(),
            style: !level ? "p" : level < 3 ? "h2" : "h3",
            bold: !!has(m.strong),
            italic: !!has(m.em),
            list: now && (now.node.attrs.checked !== null ? "check" : "ul"),
            link: has(m.link)?.attrs.href,
            rect: box(from, 1),
            end: box(to, -1),
            slash: empty && !inCode(state) ? slashed.exec(before(state))?.[1] : undefined,
        };
    };
    const show = () => {
        const scroller = options.scroller();
        if (!scroller) return;
        const { top, bottom } = scroller.getBoundingClientRect();
        const caret = box(view.state.selection.head, 1);
        if (caret.top < top + 12) scroller.scrollTop -= top + 12 - caret.top;
        else if (caret.bottom > bottom - 28) scroller.scrollTop += caret.bottom - bottom + 28;
    };
    /** A change from elsewhere is under way: the reader typed nothing. */
    let taking = false;
    let asking: Clash[] | undefined;
    const take: Engine["take"] = (text, clashes, chosen) => {
        asking = undefined;
        taking = true;
        source = open(text, schema, parse, source.next, options.whole());
        const tr = adopt(view.state, source);
        view.dispatch(tr.setMeta("addToHistory", !!chosen).setMeta("taken", true));
        if (clashes.length || offersOf(view.state).length)
            view.dispatch(change(view.state, { all: offersFor(view.state.doc, source, clashes) }));
        taking = false;
    };
    const top =
        (way: "up" | "left"): Command =>
        (state, _dispatch, view) =>
            state.selection.empty &&
            state.selection.from ===
                Selection.atStart(state.doc).$from.start() +
                    (way === "left" ? 0 : state.selection.$from.parentOffset) &&
            !!view?.endOfTextblock(way) &&
            options.above();
    const opened = { focused: false };
    const view: EditorView = new EditorView(
        { mount: host },
        {
            state: EditorState.create({
                doc: source.doc,
                plugins: [
                    typedMarkdown(),
                    history(),
                    keymap({
                        "Mod-b": commands.bold,
                        "Mod-i": commands.italic,
                        "Mod-e": commands.code,
                        "Mod-k": () => (options.openLink(), true),
                        "Mod-z": undo,
                        "Shift-Mod-z": redo,
                        "Mod-y": redo,
                        Enter: enterTable,
                        Backspace: startOfHeading,
                        "Shift-Enter": chainCommands(exitCode, lineBreak),
                        Tab: tab,
                        "Shift-Tab": backTab,
                    }),
                    keymap(listKeys),
                    ...listPlugins(),
                    keymap(baseKeymap),
                    // Last: only where the page has no use for them.
                    keymap({ ArrowUp: top("up"), ArrowLeft: top("left"), Backspace: top("left") }),
                    tableEditing(),
                    codeColours(),
                    offers(parse, options.choose),
                    new Plugin<boolean>({
                        key: held,
                        state: { init: () => false, apply: (tr, on) => tr.getMeta(held) ?? on },
                        props: {
                            decorations(state) {
                                const marks: Decoration[] = [];
                                const { from, to, empty } = state.selection;
                                if (held.getState(state) && !empty)
                                    marks.push(Decoration.inline(from, to, { class: "mn_DocHeld" }));
                                return DecorationSet.create(state.doc, marks);
                            },
                        },
                    }),
                    new Plugin({
                        view: () => ({
                            update(_, old) {
                                const { state } = view;
                                const typed = old.doc !== state.doc;
                                if (
                                    typed ||
                                    !old.selection.eq(state.selection) ||
                                    old.storedMarks !== state.storedMarks
                                )
                                    options.changed(place(), typed && !taking);
                            },
                        }),
                    }),
                ],
            }),
            attributes: {
                class: "mj_Markdown",
                role: "textbox",
                "aria-multiline": "true",
                "aria-label": options.label,
                autocapitalize: "sentences",
                autocorrect: "on",
                spellcheck: "true",
            },
            nodeViews: nodeViews(options.copied),
            handleScrollToSelection: () => (show(), true),
            handleDOMEvents: {
                focus: () => (options.changed(place(), false), false),
                pointerdown: () => ((opened.focused = view.hasFocus()), false),
                click(_, event) {
                    const link = (event.target as Element).closest?.<HTMLElement>("a[href], [data-href]");
                    if (!link) return false;
                    event.preventDefault();
                    // While one writes, a tap puts the caret in the words. Before that it opens the link.
                    if (opened.focused && !event.metaKey && !event.ctrlKey) return false;
                    const href = link.getAttribute("href") ?? link.dataset.href ?? "";
                    if (options.follow?.(href)) return true;
                    if (documentLinkKind(href) === "external") window.open(href, "_blank", "noopener,noreferrer");
                    return true;
                },
            },
            ...pasting(parse),
        },
    );
    const quiet: Engine["quiet"] = (run) => {
        if (!view.isDestroyed && view.composing) return void setTimeout(() => quiet(run), 100);
        if (!view.isDestroyed) flush();
        run();
    };
    return {
        dom: view.dom,
        focused: () => view.hasFocus(),
        focus: () => view.focus(),
        start() {
            view.dispatch(view.state.tr.setSelection(Selection.atStart(view.state.doc)));
            view.focus();
            show();
        },
        place,
        run(id) {
            const { $from, empty } = view.state.selection;
            const slash = empty && slashed.exec(before(view.state));
            if (id.startsWith("/")) {
                if (slash) view.dispatch(view.state.tr.delete($from.pos - slash[1].length - 1, $from.pos));
                id = id.slice(1);
            }
            commands[id]?.(view.state, view.dispatch, view);
            view.focus();
            flush();
            show();
        },
        link(address) {
            const href = /^[a-z][a-z\d+.-]*:/i.test(address)
                ? address
                : /^[^\s/@]+@[^\s/@]+$/.test(address)
                  ? `mailto:${address}`
                  : `https://${address}`;
            const { state } = view;
            const { empty, $from } = state.selection;
            let { from, to } = state.selection;
            const old = empty && m.link.isInSet($from.marks());
            // With the caret in a link, the whole link gets the new address.
            if (old)
                $from.parent.forEach((part, offset) => {
                    const [a, b] = [$from.start() + offset, $from.start() + offset + part.nodeSize];
                    if (old.isInSet(part.marks) && a <= $from.pos && b >= $from.pos) [from, to] = [a, b];
                });
            const mark = m.link.create({ href });
            if (from === to) view.dispatch(state.tr.replaceSelectionWith(schema.text(address, [mark]), false));
            else view.dispatch(state.tr.removeMark(from, to, m.link).addMark(from, to, mark));
        },
        hold: (on) => view.dispatch(view.state.tr.setMeta(held, on)),
        reveal() {
            flush();
            show();
        },
        saved: () => save(source, view.state.doc, parse),
        take,
        ask(still) {
            // Often in the middle of a change to the page.
            if (!asking)
                queueMicrotask(() => {
                    if (asking && !view.isDestroyed) view.dispatch(change(view.state, { still: asking }));
                    asking = undefined;
                });
            asking = still;
        },
        disputed(range) {
            const at = (node: globalThis.Node, offset: number) => view.posAtDOM(node, offset);
            const from = at(range.startContainer, range.startOffset);
            const to = at(range.endContainer, range.endOffset);
            return offersOf(view.state).some((offer) => offer.from < to && offer.to > from);
        },
        catchUp: () => (view.isDestroyed ? undefined : flush()),
        quiet,
        destroy() {
            view.destroy();
        },
    };
}
