/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import fs from "node:fs";
import path from "node:path";
import { COLOUR_LITERAL, colours, legacyPalette, legacyRoles } from "./old-palette.mjs";

const root = process.cwd();
const legacySheet = "src/journal/shell.pcss";
const bridge = "src/journal/new/legacy-palette.pcss";
const palette = legacyPalette(fs.readFileSync(legacySheet, "utf8"));
const inventory = process.argv.includes("--inventory");
const failures = [];
const refs = new RegExp(`var\\(\\s*(${Object.keys(legacyRoles).join("|")})(?![\\w-])`, "g");
const stripComments = (source) => source.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, " "));
const currentAliasRef = /var\(\s*--mn-current-[\w-]+/;
const newScope = /\[data-(?:look|shell|tasks|boxes-look|shell-look)\s*=\s*["']?new["']?\s*\]/;

function report(file, line, selector, reason, bad) {
    const message = `${file}:${line} [${selector}] ${reason}`;
    if (inventory) console.log(message);
    else if (bad) failures.push(message);
}

function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const file = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            if (entry.name !== "__tests__") walk(file);
            continue;
        }
        if (!/\.(?:pcss|css|tsx?|svg|html)$/.test(file)) continue;
        const rel = path.relative(root, file);
        const source = stripComments(fs.readFileSync(file, "utf8"));
        const newFile = rel.startsWith("src/journal/new/");
        const line = (offset) => source.slice(0, offset).split("\n").length;
        const raw = (value) => colours(value).filter((rgb) => palette.has(rgb));
        if (/\.p?css$/.test(file)) {
            for (const rule of source.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
                const selector = rule[1].trim().replace(/\s+/g, " ");
                const scoped = newFile || newScope.test(selector.replace(/:where\(:not\([^)]*\)\)/g, ""));
                const body = rule[2];
                for (const decl of body.matchAll(/([\w-]+)\s*:\s*([^;{}]+)(?:;|$)/g)) {
                    const [, property, value] = decl;
                    const at = line(rule.index + rule[1].length + 1 + decl.index);
                    const used = [...value.matchAll(refs)].map((m) => m[1]);
                    const literal = raw(value);
                    const definition = property in legacyRoles;
                    const usesCurrentAlias = currentAliasRef.test(value);
                    if (!used.length && !literal.length && !definition && !usesCurrentAlias) continue;
                    // A shared rule can keep a legacy reference for the old look. All such
                    // roles are rebound at the boundary below. New-look rules must use the
                    // new tokens directly (legacy property assignments to new tokens are OK).
                    const oldDefinition =
                        rel === legacySheet && definition && [":root", '[data-theme="dark"]'].includes(selector);
                    const generated = rel === "src/design/matron-tokens.css";
                    // Snapshot the current palette at :root only, for explicitly current
                    // screens nested in the new shell. These aliases are never new-look paint.
                    const currentSnapshot =
                        rel === bridge &&
                        selector === ":root" &&
                        used.length === 1 &&
                        property === used[0].replace("--mj-", "--mn-current-") &&
                        value.trim() === `var(${used[0]})`;
                    const currentRestore =
                        rel === bridge && selector === '[data-look="current"], [data-palette="current"]';
                    const bad =
                        !generated &&
                        !oldDefinition &&
                        (literal.length > 0 ||
                            (scoped && used.length > 0 && !currentSnapshot) ||
                            (usesCurrentAlias && !currentRestore));
                    report(rel, at, selector, `${property}: ${value.trim()}`, bad);
                }
            }
        } else {
            // Check inline styles, SVG attributes and TS/TSX string values, including colour
            // functions. The pre-paint HTML and native chrome's explicit old branch are
            // intentional legacy rendering, and are recorded in the inventory.
            for (const match of source.matchAll(COLOUR_LITERAL)) {
                if (!raw(match[0]).length) continue;
                const at = line(match.index);
                const chrome = rel === "src/journal/theme.ts" && source.split("\n")[at - 1].trim() === '? "#262421"';
                const boot = rel === "src/index.html"; // pre-token chrome: audited by design:boot
                report(rel, at, "inline/markup", match[0], !chrome && !boot);
            }
            for (const match of source.matchAll(/var\(\s*(--mn-current-[\w-]+)/g))
                report(rel, line(match.index), "inline/markup", match[1], true);
            for (const match of source.matchAll(refs)) {
                const at = line(match.index);
                // Only this old-only branch of the shared consent card uses a legacy
                // neutral in an inline style. New inline styles must use design tokens.
                const oldConsent =
                    rel === "src/journal/components.tsx" &&
                    source.split("\n")[at - 1].trim() ===
                        'color: settled.approved ? "var(--mj-color-usage-low)" : "var(--mj-color-text-secondary)",';
                report(rel, at, "inline/markup", match[1], !oldConsent);
            }
        }
    }
}

walk(path.join(root, "src"));
if (!inventory) {
    // Guard the shared reference path too: the source of truth is the boundary,
    // not a growing allowlist of individual shared selectors.
    const css = fs.existsSync(bridge) ? stripComments(fs.readFileSync(bridge, "utf8")) : "";
    const block = css.match(/\[data-look="new"\],\s*\[data-shell="new"\]\s*\{([^}]*)\}/)?.[1] ?? "";
    for (const [oldRole, newRole] of Object.entries(legacyRoles)) {
        if (!block.includes(`${oldRole}: var(${newRole});`))
            failures.push(`${bridge}: shared ${oldRole} must resolve to ${newRole} in the new look`);
        const alias = oldRole.replace("--mj-", "--mn-current-");
        if (!css.includes(`${alias}: var(${oldRole});`) || !css.includes(`${oldRole}: var(${alias});`))
            failures.push(`${bridge}: preserve ${oldRole} on explicitly current screens`);
    }
    for (const failure of failures) console.error(failure);
    if (failures.length) process.exitCode = 1;
    else console.log("no-old-palette: new-look sources and shared palette bindings are clean");
}
