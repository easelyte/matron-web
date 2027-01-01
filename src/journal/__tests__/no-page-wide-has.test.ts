/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * `.a:has(.b) > *` makes Chrome work out the style of everything under `.a` again each time any
 * element is added there: near the top of the page, that is the whole page for every chat row or
 * message. The cost comes from an end of the selector that names nothing (`*`, `:not(…)`) inside
 * the `:has()` element. Name the end (`> .c`), start from the sibling (`.b ~ *`), or set an
 * attribute in the markup.
 */

import fs from "node:fs";
import path from "node:path";
import postcss from "postcss";

const src = path.join(__dirname, "../..");

/** The selectors in a list that end, inside a `:has()` element, in a part with no name. */
function pageWide(list: string): string[] {
    let flat = list.replace(/"[^"]*"|'[^']*'/g, "");
    for (let last = ""; last !== flat;) {
        last = flat;
        flat = flat.replace(/\([^()]*\)/g, "");
    }
    return flat
        .replace(/\s*([>+~])\s*/g, "$1")
        .split(",")
        .map((selector) => selector.trim().replace(/\s+/g, " "))
        .filter((selector) => /:has\b.*[ >](?:\*|\*?(?:::?(?!(?:is|where)\b)[\w-]+)+)$/.test(selector));
}

it("tells a page-wide :has() from the harmless ones", () => {
    for (const selector of [
        '.app:has(.more[data-look="new"]) > :not(.sidebar)',
        ".header:has(> .arrows) > :not(.arrows):not(.back)",
        ".header:has([data-item]) .controls > *",
        '.body:has(> .switch[data-reading="true"]) > :not(.header, .strip)',
        ".a, .b:has(.c) *",
    ])
        expect(pageWide(selector)).toHaveLength(1);
    for (const selector of [
        ".app:has(.more)",
        ".app:has(.more) .panel",
        ".app:has(.more) > :is(.panel, .page)",
        ".app > .sidebar:has(.more) ~ *",
        ".row:has(+ .row) + :not(.row)",
        ".bar:not(:has(.switch)) > .arrows",
        ".list > :not(:has(.row))",
        ".list > *, .app:has(.more) .panel",
    ])
        expect(pageWide(selector)).toEqual([]);
});

it("has no page-wide :has() in the stylesheets", () => {
    const files = fs.readdirSync(src, { recursive: true, encoding: "utf8" }).filter((file) => /\.p?css$/.test(file));
    expect(files.length).toBeGreaterThan(20);
    const found: string[] = [];
    for (const file of files) {
        postcss.parse(fs.readFileSync(path.join(src, file), "utf8")).walkRules((rule) => {
            for (const selector of pageWide(rule.selector))
                found.push(`${file}:${rule.source?.start?.line} ${selector}`);
        });
    }
    expect(found).toEqual([]);
});
