/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import assert from "node:assert/strict";

/** The modal must escape the header's containing blocks and clipping/stacking contexts. */
export async function assertStatusSheet(sheet) {
    await sheet.waitFor({ timeout: 5000 });
    const sample = await sheet.evaluate((el) => {
        const ancestors = [];
        for (let parent = el.parentElement; parent; parent = parent.parentElement) {
            const style = getComputedStyle(parent);
            for (const prop of ["transform", "filter", "backdrop-filter", "-webkit-backdrop-filter", "contain"]) {
                const value = style.getPropertyValue(prop);
                if (value && value !== "none") ancestors.push([parent.tagName, parent.className, prop, value]);
            }
            if (style.willChange !== "auto")
                ancestors.push([parent.tagName, parent.className, "will-change", style.willChange]);
            if (style.containerType !== "normal")
                ancestors.push([parent.tagName, parent.className, "container-type", style.containerType]);
        }
        const rect = el.getBoundingClientRect();
        const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
        return {
            portalled:
                el.parentElement?.matches(".mn_SessionStatusScrim") && el.parentElement.parentElement === document.body,
            ancestors,
            topmost: el.contains(hit),
            hit: hit?.outerHTML.slice(0, 160),
        };
    });
    assert.ok(sample.portalled, "Session status scrim is a direct child of body");
    assert.deepEqual(sample.ancestors, [], "sheet ancestors must not establish a containing block");
    assert.ok(sample.topmost, `sheet centre hits ${sample.hit}`);
}
