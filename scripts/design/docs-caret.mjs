/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/** In the page: puts the caret at the "|" of `from`, or chooses the words up to that of `to`. */
export function choose([selector, from, to = from]) {
    const root = document.querySelector(selector);
    const spot = (words) => {
        const text = words.replace("|", "");
        const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        for (let node = walk.nextNode(); node; node = walk.nextNode())
            if (node.data.includes(text)) return [node, node.data.indexOf(text) + words.indexOf("|")];
        throw Error(`The page has no “${text}”`);
    };
    root.focus({ preventScroll: true });
    getSelection().setBaseAndExtent(...spot(from), ...spot(to));
}
