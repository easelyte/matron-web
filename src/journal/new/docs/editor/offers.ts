/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import type { Node } from "prosemirror-model";
import { Plugin, PluginKey, type EditorState } from "prosemirror-state";
import { Decoration, DecorationSet } from "prosemirror-view";
import { open, type Opened, type Parse } from "./bridge";
import { apart, type Clash } from "./merge";
import { schema } from "./schema";
import { places } from "./sync";

/** Lines that two people changed: the reader's stand in the page, the other's wait under them. */
export interface Offer {
    id: number;
    /** The blocks that hold the reader's lines. */
    from: number;
    to: number;
    theirs: string[];
    who: string;
}
type Change = { add?: Offer[]; done?: number };
const key = new PluginKey<Offer[]>("offers");
export const offersOf = (state: EditorState): Offer[] => key.getState(state) ?? [];
export const change = (state: EditorState, what: Change) => state.tr.setMeta(key, what).setMeta("addToHistory", false);

let ids = 0;
/** Finds the page's blocks for the merged text's lines. */
export function offersFor(doc: Node, merged: Opened, clashes: Clash[], who: string): Offer[] {
    const blocks = clashes.length ? places(doc, merged) : undefined;
    if (!blocks) return [];
    const starts = lineStarts(merged.text);
    return clashes.map(({ at, size, theirs }) => {
        const [first, end] = [starts[at] ?? merged.text.length, starts[at + size] ?? merged.text.length + 1];
        const held = size ? blocks.filter((place) => place.from < end && place.to > first) : [];
        const before = blocks.filter((place) => place.to <= first).at(-1)?.end ?? 0;
        return {
            id: ++ids,
            from: held[0]?.pos ?? before,
            to: held.at(-1)?.end ?? before,
            theirs,
            who,
        };
    });
}
const lineStarts = (text: string) =>
    text.split("\n").reduce((all, line) => [...all, all.at(-1)! + line.length + 1], [0]);

/** The text with the other person's lines in place of the reader's. `now` is the page's text, opened again. */
export function withTheirs(doc: Node, now: Opened, offer: Offer): string | undefined {
    const blocks = places(doc, now);
    if (!blocks) return;
    const lines = now.text.split("\n");
    const starts = lineStarts(now.text);
    const line = (at: number) => starts.filter((start) => start <= at).length - 1;
    const held = blocks.filter((place) => place.pos < offer.to && place.end > offer.from);
    if (held.length) {
        lines.splice(line(held[0].from), line(held.at(-1)!.to) - line(held[0].from) + 1, ...offer.theirs);
        return lines.join("\n");
    }
    const before = blocks.filter((place) => place.end <= offer.from).at(-1);
    const at = before ? line(before.to) + 1 : 0;
    const added = [...offer.theirs];
    if (apart(lines[at - 1], added[0])) added.unshift("");
    if (apart(added.at(-1), lines[at])) added.push("");
    lines.splice(at, 0, ...added);
    return lines.join("\n");
}

/** What the lines say, without their Markdown signs. */
const said = (theirs: string[], parse: Parse) => {
    const { doc } = open(theirs.join("\n"), schema, parse);
    return doc.textBetween(0, doc.content.size, "\n", " ").trim();
};

export function offers(parse: Parse, choose: (offer: Offer, theirs: boolean) => void): Plugin<Offer[]> {
    const draw = (offer: Offer) => () => {
        const box = document.createElement("div");
        box.className = "mn_DocBoth";
        box.contentEditable = "false";
        box.dataset.unquoted = "";
        box.setAttribute("role", "group");
        const gone = !offer.theirs.join("").trim();
        const { who } = offer;
        const what =
            who === "You"
                ? `You ${gone ? "removed" : "changed"} this line elsewhere`
                : `${who || "Someone"} ${gone ? "removed this line" : "changed this line too"}`;
        box.setAttribute("aria-label", what);
        const text = box.appendChild(document.createElement("p"));
        text.appendChild(document.createElement("span")).textContent = what;
        text.append(said(offer.theirs, parse));
        const row = box.appendChild(document.createElement("div"));
        // A person's name takes the ending; "Priya's agent" or nobody in particular does not.
        const other = who && who !== "You" && !/\s/.test(who) ? `Use ${who}’s` : "Use the other";
        for (const [label, theirs] of [
            ["Keep mine", false],
            [other, true],
        ] as const) {
            const button = row.appendChild(document.createElement("button"));
            button.type = "button";
            button.className = "mn_DocTool";
            button.dataset.text = "";
            button.textContent = label;
            button.addEventListener("mousedown", (event) => event.preventDefault());
            button.addEventListener("click", () => choose(offer, theirs));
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
                          const from = tr.mapping.map(offer.from, -1);
                          return { ...offer, from, to: Math.max(from, tr.mapping.map(offer.to, 1)) };
                      })
                    : now;
                return what ? [...moved.filter(({ id }) => id !== what.done), ...(what.add ?? [])] : moved;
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
                            key: `offer-${offer.id}`,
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
