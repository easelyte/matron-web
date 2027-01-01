/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import type { Node } from "prosemirror-model";
import { Plugin, PluginKey, type EditorState } from "prosemirror-state";
import { Decoration, DecorationSet } from "prosemirror-view";
import { open, type Opened, type Parse } from "./bridge";
import type { Clash } from "./merge";
import { schema } from "./schema";
import { places } from "./sync";
import { otherVersion } from "./who";

/** Lines that two people changed: the reader's stand in the page, the other's wait under them. */
export interface Offer {
    id: number;
    /** The blocks that hold the reader's lines. */
    from: number;
    to: number;
    theirs: string[];
    who: string;
}
/** All offers anew, or the ones still open, as they are now. */
type Change = { all?: Offer[]; still?: Clash[] };
const key = new PluginKey<Offer[]>("offers");
export const offersOf = (state: EditorState): Offer[] => key.getState(state) ?? [];
export const change = (state: EditorState, what: Change) => state.tr.setMeta(key, what).setMeta("addToHistory", false);

/** Finds the page's blocks for the merged text's lines. */
export function offersFor(doc: Node, merged: Opened, clashes: Clash[]): Offer[] {
    const blocks = clashes.length ? places(doc, merged) : undefined;
    if (!blocks) return [];
    const starts = lineStarts(merged.text);
    return clashes.map(({ id, at, size, theirs, who = "" }) => {
        const [first, end] = [starts[at] ?? merged.text.length, starts[at + size] ?? merged.text.length + 1];
        const held = size ? blocks.filter((place) => place.from < end && place.to > first) : [];
        const before = blocks.filter((place) => place.to <= first).at(-1)?.end ?? 0;
        return {
            id,
            from: held[0]?.pos ?? before,
            to: held.at(-1)?.end ?? before,
            theirs,
            who,
        };
    });
}
const lineStarts = (text: string) =>
    text.split("\n").reduce((all, line) => [...all, all.at(-1)! + line.length + 1], [0]);

/** What the lines say, without their Markdown signs. */
const said = (theirs: string[], parse: Parse) => {
    const { doc } = open(theirs.join("\n"), schema, parse);
    return doc.textBetween(0, doc.content.size, "\n", " ").trim();
};

export function offers(parse: Parse, choose: (id: number, theirs: boolean) => void): Plugin<Offer[]> {
    const draw = (offer: Offer) => () => {
        const box = document.createElement("div");
        box.className = "mn_DocBoth";
        box.contentEditable = "false";
        box.dataset.unquoted = "";
        box.setAttribute("role", "group");
        const gone = !offer.theirs.join("").trim();
        const { says, use } = otherVersion("line", offer.who, gone);
        box.setAttribute("aria-label", says);
        const text = box.appendChild(document.createElement("p"));
        text.appendChild(document.createElement("span")).textContent = says;
        text.append(said(offer.theirs, parse));
        const row = box.appendChild(document.createElement("div"));
        for (const [label, theirs] of [
            ["Keep mine", false],
            [use, true],
        ] as const) {
            const button = row.appendChild(document.createElement("button"));
            button.type = "button";
            button.className = "mn_DocTool";
            button.dataset.text = "";
            button.textContent = label;
            button.addEventListener("mousedown", (event) => event.preventDefault());
            button.addEventListener("click", () => choose(offer.id, theirs));
        }
        return box;
    };
    return new Plugin<Offer[]>({
        key,
        state: {
            init: () => [],
            apply(tr, now) {
                const what = tr.getMeta(key) as Change | undefined;
                const moved = tr.docChanged
                    ? now.map((offer) => {
                          const at = tr.doc.resolve(tr.mapping.map(offer.from, -1));
                          // In a line that was joined with the one above, all of it is disputed.
                          const from = at.parent.isTextblock ? at.before() : at.pos;
                          return { ...offer, from, to: Math.max(from, tr.mapping.map(offer.to, 1)) };
                      })
                    : now;
                if (what?.all) return what.all;
                if (!what?.still) return moved;
                const still = new Map(what.still.map((clash) => [clash.id, clash]));
                return moved.flatMap((offer) => {
                    const { who = "", theirs } = still.get(offer.id) ?? {};
                    return theirs ? [{ ...offer, who, theirs }] : [];
                });
            },
        },
        props: {
            decorations(state) {
                const list = offersOf(state);
                if (!list.length) return null;
                return DecorationSet.create(
                    state.doc,
                    list.map((offer) =>
                        Decoration.widget(offer.to, draw(offer), {
                            key: JSON.stringify([offer.id, offer.who, offer.theirs]),
                            side: -1,
                            stopEvent: () => true,
                            ignoreSelection: true,
                        }),
                    ),
                );
            },
        },
    });
}
