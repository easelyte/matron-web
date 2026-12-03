/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Hard-coded value ratchet. New styling must use design tokens (CSS custom properties), so the
 * number of literal colours and spacing lengths in each file may only go down. The baseline in
 * ratchet-baseline.json records today's counts; a file not listed there starts at zero.
 *
 * What counts:
 * - colour: a #hex, rgb()/rgba() or hsl()/hsla() literal in a style sheet declaration, or a
 *   #hex / rgb() / hsl() string in a .ts/.tsx file. Custom property declarations
 *   (`--name: value`) are the token layer and are not counted.
 * - spacing: a non-zero px, rem or em length in a margin, padding, gap or inset property.
 */

import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

export const SCAN_DIRS = ["src"];
/** Generated or vendored files that the ratchet does not own. */
export const SKIP_FILES = new Set(["src/design/matron-tokens.css"]);

const STYLE_EXT = /\.(?:css|pcss)$/;
const SCRIPT_EXT = /\.(?:ts|tsx)$/;
const COLOUR = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\(/g;
const SPACING_PROP = /^(?:margin|padding|gap|row-gap|column-gap|inset)(?:-[a-z-]+)?$/;
const LENGTH = /(?<![\w.-])-?(?:\d*\.)?\d+(?:px|rem|em)\b/g;
const ZERO = /^-?0*\.?0+(?:px|rem|em)$/;

function stripComments(css) {
    return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

/** Declarations (property, value) in a style sheet, nested blocks included. */
function declarations(css) {
    const out = [];
    for (const match of stripComments(css).matchAll(/([-\w]+)\s*:\s*([^;{}]+)(?=;|})/g)) {
        out.push([match[1].trim(), match[2].trim()]);
    }
    return out;
}

export function countStyle(css) {
    let colour = 0;
    let spacing = 0;
    for (const [prop, value] of declarations(css)) {
        if (prop.startsWith("--")) continue;
        colour += (value.match(COLOUR) ?? []).length;
        if (SPACING_PROP.test(prop)) {
            spacing += (value.match(LENGTH) ?? []).filter((len) => !ZERO.test(len)).length;
        }
    }
    return { colour, spacing };
}

export function countScript(source) {
    const strings = source.match(/(["'`])(?:\\.|(?!\1)[^\\\n])*\1/g) ?? [];
    let colour = 0;
    for (const text of strings) colour += (text.match(COLOUR) ?? []).length;
    return { colour, spacing: 0 };
}

function walk(root, dir, files) {
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
        const path = `${dir}/${entry.name}`;
        if (entry.isDirectory()) {
            if (entry.name === "__tests__" || entry.name === "node_modules") continue;
            walk(root, path, files);
        } else if (STYLE_EXT.test(entry.name) || (SCRIPT_EXT.test(entry.name) && !entry.name.endsWith(".d.ts"))) {
            files.push(path);
        }
    }
}

/** Current counts per file, only for files with something to count. Paths use forward slashes. */
export function scan(root = process.cwd()) {
    const files = [];
    for (const dir of SCAN_DIRS) walk(root, dir, files);
    const counts = {};
    for (const file of files.sort()) {
        const key = relative(root, join(root, file)).split(sep).join("/");
        if (SKIP_FILES.has(key)) continue;
        const source = readFileSync(join(root, file), "utf8");
        const result = STYLE_EXT.test(file) ? countStyle(source) : countScript(source);
        if (result.colour || result.spacing) counts[key] = result;
    }
    return counts;
}

/** Problems comparing current counts with the baseline: rises fail, and so do falls, so the baseline keeps up. */
export function compare(current, baseline) {
    const problems = [];
    const files = new Set([...Object.keys(current), ...Object.keys(baseline)]);
    for (const file of [...files].sort()) {
        for (const kind of ["colour", "spacing"]) {
            const now = current[file]?.[kind] ?? 0;
            const was = baseline[file]?.[kind] ?? 0;
            if (now > was) {
                problems.push(`${file}: ${now - was} new hard-coded ${kind} value(s); use a design token instead`);
            } else if (now < was) {
                problems.push(
                    `${file}: ${kind} count fell from ${was} to ${now}; run \`pnpm ratchet:update\` to lock it in`,
                );
            }
        }
    }
    return problems;
}
