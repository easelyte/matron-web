/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";

import { parseMatronHref, type HighlightNode } from "../../markdown";

// Keep immediately adjacent closing punctuation outside the anchor, but on the
// same line as an atomic item chip. Own web links may resolve to other record kinds;
// CSS only applies nowrap when the rendered link actually contains an item chip.
export function keepItemRefPunctuation() {
    return (tree: HighlightNode): void => {
        const pending = [tree];
        while (pending.length > 0) {
            const node = pending.pop()!;
            if (!node.children) continue;
            const children = node.children;
            for (let i = 0; i < children.length; i++) {
                const child = children[i];
                pending.push(child);
                const next = children[i + 1];
                if (child.tagName !== "a" || next?.type !== "text") continue;
                const href = child.properties?.href;
                if (typeof href !== "string") continue;
                const tracker = parseMatronHref(href);
                if (tracker?.kind !== "item" && tracker?.kind !== "link") continue;
                const punctuation = next.value?.match(/^[,.;:!?)\]”’"']+/u)?.[0];
                if (!punctuation) continue;
                const rest = next.value!.slice(punctuation.length);
                children[i] = {
                    type: "element",
                    tagName: "span",
                    properties: { className: ["mn_ItemRef_run"] },
                    children: [child, { type: "text", value: punctuation }],
                };
                if (rest) next.value = rest;
                else children.splice(i + 1, 1);
            }
        }
    };
}

/** The inline item chip, in place of the link's original text. */
export function ItemRef({ num, title }: { num: number; title?: string }): React.ReactElement {
    return (
        <span className="mn_ItemRef" title={title}>
            <span className="mn_ItemRef_number">#{num}</span>
            {title && <span className="mn_ItemRef_title"> {title}</span>}
        </span>
    );
}
