/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import postcss from "postcss";
import ts from "typescript";

const root = fileURLToPath(new URL("../../", import.meta.url));
const inventory = process.argv.includes("--inventory");
const allowlist = Object.entries(
    JSON.parse(fs.readFileSync(new URL("./raw-colours-allowlist.json", import.meta.url), "utf8")),
).flatMap(([file, entries]) => entries.map(([context, value, reason]) => ({ file, context, value, reason })));
const names = new Set(
    `aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood
    cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod
    darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon
    darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray
    dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green
    greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon
    lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon
    lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta
    maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen
    mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab
    orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink
    plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell
    sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise
    violet wheat white whitesmoke yellow yellowgreen`.split(/\s+/),
);
const paintProperty =
    /^(?:--|.*color$|background|border(?:-?(?:top|right|bottom|left|block|inline|start|end))*|outline|fill|stroke|(?:(?:box|text)-?)?shadow|filter|mask|(?:webkit)?text-?decoration)/i;
const hits = [];

// Root definitions of rebound properties supply the current look. Keep scanning
// them in --inventory, and require both the token binding and the current-look
// restoration before treating a root literal as legacy-only.
const palette = postcss.parse(fs.readFileSync(path.join(root, "src/journal/new/legacy-palette.pcss"), "utf8"));
const bindings = new Map(
    palette.nodes
        .filter((node) => node.type === "rule")
        .map((rule) => [
            rule.selectors.join(", "),
            new Map(rule.nodes.filter((node) => node.type === "decl").map(({ prop, value }) => [prop, value])),
        ]),
);
const rebound = bindings.get('[data-look="new"], [data-shell="new"]');
const snapshot = bindings.get(":root");
const restored = bindings.get('[data-look="current"], [data-palette="current"]');

function isCurrentPaletteLiteral({ file, context }) {
    if (file !== "src/journal/shell.pcss" && file !== "src/journal/tracker.pcss") return false;
    const match = /^(?::root|\[data-theme="dark"\]) \/ (--mj-[\w-]+)$/.exec(context);
    if (!match) return false;
    const prop = match[1];
    const legacy = `--mn-current-${prop.slice(5)}`;
    return (
        rebound?.get(prop)?.includes("var(--matron-") &&
        snapshot?.get(legacy) === `var(${prop})` &&
        restored?.get(prop) === `var(${legacy})`
    );
}

function scanValue(file, context, value, line, checkNames = false) {
    // Strings and url() may hold identifiers or fragment references. Inspect SVG paint
    // attributes inside data URLs separately, since those colours live in the image.
    const lex = /url\(\s*(?:"[^"]*"|'[^']*'|[^)]*)\s*\)|"[^"]*"|'[^']*'|#[\da-f]{3,8}(?![\w-])|[\w-]+(?:\()?/gi;
    let match;
    while ((match = lex.exec(value))) {
        const word = match[0].toLowerCase();
        const at = line + value.slice(0, match.index).split("\n").length - 1;
        if (/^url\(\s*["']?data:image\/svg\+xml/i.test(word)) {
            const svg = match[0].replace(/%([a-f\d]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
            for (const [, attr, paint] of svg.matchAll(/\b(fill|stroke|stop-color)\s*=\s*["']([^"']+)["']/gi))
                scanValue(file, `${context} / SVG ${attr}`, paint, at, true);
            continue;
        }
        let kind;
        let literal = match[0];
        if (/^#(?:[\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/i.test(word)) kind = "hex";
        if (checkNames && names.has(word)) kind = "named";
        if (/^(?:rgba?|hsla?)\($/.test(word)) {
            kind = word.startsWith("rgb") ? "rgb" : "hsl";
            let end = match.index + word.length;
            let depth = 1;
            while (end < value.length && depth > 0) {
                if (value[end] === "(") depth++;
                if (value[end] === ")") depth--;
                end++;
            }
            literal = value.slice(match.index, end);
            lex.lastIndex = end;
        }
        if (kind) hits.push({ file, line: at, context, kind, value: literal.replace(/\s+/g, " ").trim() });
    }
}

function scanCss(file, source, firstLine = 1) {
    postcss.parse(source, { from: file }).walkDecls((decl) => {
        const selector = [];
        for (let parent = decl.parent; parent.type !== "root"; parent = parent.parent) {
            selector.unshift(parent.selector ?? `@${parent.name} ${parent.params}`);
        }
        const context = `${selector.join(" ").replace(/\s+/g, " ")} / ${decl.prop}`;
        scanValue(file, context, decl.value, decl.source.start.line + firstLine - 1, paintProperty.test(decl.prop));
    });
}

function scanScript(file, source, firstLine = 1) {
    const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
    const lineOf = (offset) => ast.getLineAndCharacterOfPosition(offset).line + firstLine;
    function visit(node) {
        if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateExpression(node)) {
            const start = node.getStart(ast);
            // Replace interpolations with a placeholder so CSS function arguments can be read across them.
            const value = ts.isTemplateExpression(node)
                ? node.head.text + node.templateSpans.map(({ literal }) => "${…}" + literal.text).join("")
                : node.text;
            let context = "string";
            let checkNames = false;
            for (let part = node; part.parent; part = part.parent) {
                const parent = part.parent;
                const name =
                    (ts.isPropertyAssignment(parent) ||
                        ts.isJsxAttribute(parent) ||
                        ts.isVariableDeclaration(parent)) &&
                    parent.name.getText(ast).replace(/^["']|["']$/g, "");
                if (name) {
                    if (context === "string") context = name;
                    if (paintProperty.test(name) || name === "style" || name === "cssText") checkNames = true;
                }
                if (ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
                    const target = parent.left.getText(ast);
                    if (paintProperty.test(target.split(".").at(-1))) checkNames = true;
                    if (context === "string") context = target;
                }
                if (ts.isStatement(part) || ts.isJsxElement(part)) break;
            }
            const cssExpression =
                /^(?:color-mix|light-dark|(?:repeating-)?(?:linear|radial|conic)-gradient|url)\(/i.test(value);
            // A bare hex literal is often passed to a style indirectly. User-facing prose
            // and selector strings may contain a hash followed by a number or a short ID.
            const bareColour =
                !ts.isLiteralTypeNode(node.parent) && !ts.isCaseClause(node.parent) && names.has(value.toLowerCase());
            if (
                checkNames ||
                cssExpression ||
                bareColour ||
                /(?:^|[\s,(])#[\da-f]{3,8}(?:$|[\s,)])|\b(?:rgb|hsl)a?\(/i.test(value)
            )
                scanValue(file, context, value, lineOf(start), checkNames || cssExpression || bareColour);
        }
        ts.forEachChild(node, visit);
    }
    visit(ast);
}

function scanHtml(file, source) {
    const lineOf = (offset) => source.slice(0, offset).split("\n").length;
    for (const match of source.matchAll(/<(style|script)>([\s\S]*?)<\/\1>/gi)) {
        const scan = match[1] === "style" ? scanCss : scanScript;
        scan(file, match[2], lineOf(match.index));
    }
    for (const match of source.matchAll(/<meta name="theme-color" content="([^"]+)"/g))
        scanValue(file, "theme-color", match[1], lineOf(match.index), true);
}

function walk(dir) {
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
        const file = path.posix.join(dir, entry.name);
        if (entry.isDirectory()) {
            if (entry.name !== "__tests__") walk(file);
        } else if (file !== "src/design/matron-tokens.css" && !/\.(?:test|spec)\.[^.]+$/.test(file)) {
            const scan = /\.p?css$/.test(file)
                ? scanCss
                : /\.tsx?$/.test(file)
                  ? scanScript
                  : file.endsWith(".html")
                    ? scanHtml
                    : null;
            if (scan) scan(file, fs.readFileSync(path.join(root, file), "utf8"));
        }
    }
}

walk("src");

if (inventory) {
    console.log(JSON.stringify(hits, null, 2));
} else {
    // Check shared source conservatively. Every exception identifies one declaration or
    // expression, with its exact colour, so copying an exception still fails.
    const key = ({ file, context, value }) => JSON.stringify([file, context, value]);
    const remaining = new Set(allowlist.map(key));
    if (remaining.size !== allowlist.length || allowlist.some(({ reason }) => !reason?.trim() || /\n/.test(reason))) {
        console.error("raw-colours: invalid or duplicate allowlist entry");
        process.exitCode = 1;
    }
    for (const hit of hits) {
        if (isCurrentPaletteLiteral(hit)) continue;
        if (!remaining.delete(key(hit))) {
            console.error(`${hit.file}:${hit.line}: ${hit.value} in ${hit.context}. Use a --matron-* token.`);
            process.exitCode = 1;
        }
    }
    for (const id of remaining) {
        console.error(`raw-colours: remove stale allowance for ${id}`);
        process.exitCode = 1;
    }
    if (!process.exitCode) console.log("raw-colours: no unapproved raw colours in src");
}
