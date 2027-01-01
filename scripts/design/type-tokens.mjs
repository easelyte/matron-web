/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// Only new-look typography is in scope. Parse declarations (including shorthands and
// media/container queries), not lines of text, so comments and formatting cannot hide a size.
import fs from "node:fs";
import path from "node:path";
import postcss from "postcss";

const root = "src/journal/new";
const generated = postcss.parse(fs.readFileSync("src/design/matron-tokens.css", "utf8"));
const typeTokens = new Set();
const generatedWeights = new Set();
const generatedLines = new Set();
generated.walkDecls((d) => {
    if (d.prop.startsWith("--matron-type-")) typeTokens.add(d.prop);
    if (d.prop.startsWith("--matron-weight-")) generatedWeights.add(d.prop);
    if (d.prop.startsWith("--matron-line-") && !d.prop.endsWith("-default")) generatedLines.add(d.prop);
});
const files = fs
    .readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((d) => d.isFile() && /\.(?:p?css)$/.test(d.name))
    .map((d) => {
        const filename = path.join(d.parentPath, d.name);
        return {
            file: path.relative(root, filename),
            css: postcss.parse(fs.readFileSync(filename, "utf8"), { from: filename }),
        };
    });
// Row metadata uses the shared 18px box as its line height.
const lineTokens = new Set([...generatedLines, "--matron-height-meta"]);

const normalize = (s) => s.replace(/\s+/g, " ").trim();
const token = (value, names) => /^var\((--[\w-]+)\)$/.test(value) && names.has(value.slice(4, -1));
const lineInputs = new Set([...typeTokens, ...lineTokens, "--matron-border-hair"]);
const lineExpression = (value) => {
    if (token(value, lineTokens)) return true;
    if (!value.startsWith("calc(") || !value.endsWith(")")) return false;
    const refs = [...value.matchAll(/var\((--[\w-]+)\)/g)];
    // A derived leading may contain scale factors and arithmetic, never another raw length.
    return (
        refs.some((m) => typeTokens.has(m[1]) || lineTokens.has(m[1])) &&
        refs.every((m) => lineInputs.has(m[1])) &&
        /^[\d.\s+*/()-]+$/.test(value.slice(5, -1).replace(/var\(--[\w-]+\)/g, "1"))
    );
};

// The only responsive/contextual line aliases are shared with layout calculations.
// Their definitions must themselves use central tokens, including every override.
const aliases = new Set([
    "--mn-sheet-title-line",
    "--mn-pending-field-line-phone",
    "--mn-field-line-phone",
    "--mn-pending-head-meta-lh",
    "--mn-message-line",
]);
// Message text runs at 1.6, above every shared ratio (the chat ratio is 1.42, relaxed 1.5). Its one
// definition is a literal until the shared tokens carry a message ratio.
// The chat frame also has a local cap until the shared layout tokens catch up.
const localTokens = [
    ["rich-text.pcss", '[data-look="new"]', "--mn-message-line", "1.6"],
    ["chats/chat-screen.pcss", '[data-look="new"].mj_ChatView_body', "--mn-frame-max", "1400px"],
];
let localFound = 0;
const lineValue = (v) =>
    lineExpression(v) || token(v, aliases) || v === "var(--mn-pending-head-meta-lh, var(--matron-line-meta))";

// Icon/emoji/avatar drawing sizes, not text roles. Exact file, selector and value,
// so a new unrelated declaration cannot silently opt out of the type scale.
const geometrySizes = [
    [
        "chats/chat-screen.pcss",
        '[data-look="new"].mj_ChatView_body .mn_ChatAvatar_room',
        "var(--matron-height-tab-icon)",
    ],
    ["composer.pcss", '[data-look="new"].mj_Composer_wrapper .mj_ComposerControl', "var(--matron-size-glyph)"],
    [
        "chats/media-parts.pcss",
        '[data-look="new"] .mj_MediaExpired .mj_FileIcon, [data-look="new"] .mj_File_expired .mj_FileIcon, [data-look="new"] button.mj_File[aria-label^="Play "] .mj_FileIcon, [data-look="new"] .mj_Audio .mj_FileIcon',
        "var(--matron-size-glyph)",
    ],
    [
        "coordinator/coordinator-sheets.pcss",
        '[data-look="new"] .mn_Cs_chooserIcon',
        "var(--matron-size-avatar-chooser)",
    ],
    [
        "for-you/item-detail.pcss",
        '[data-look="new"] .mn_FyDetail .mj_TrackerItemHead_glyph',
        "var(--matron-size-glyph-medium)",
    ],
    // A project's emoji is its picture: it fills the tile.
    ["projects/projects.pcss", '[data-look="new"] .mn_PxArt_emoji', "calc(var(--matron-type-page) * 2)"],
    ["projects/projects.pcss", '[data-look="new"] .mn_PxRow .mn_PxArt_emoji', "calc(var(--matron-type-bar) * 2)"],
    ["shell/shell.pcss", '[data-shell="new"] .mn_RailPin_avatar.em', "var(--matron-size-pin-emoji)"],
];
// Fixed control/badge boxes, plus the browser placeholder, the quiet link chip and list marker
// (1lh inherits the parent list item's line box, rather than introducing a size).
const geometryLines = [
    [
        "settings/settings.pcss",
        '[data-look="new"] .mn_Settings :is(.mj_SettingsSheet_rowButton, .mn_SetButton, .mn_People_button, .mn_PillButton)',
        "var(--matron-height-button)",
    ],
    ["channels/channels.pcss", '[data-look="new"] .mn_ChUnread', "var(--matron-height-badge)"],
    ["chats/chat-list.pcss", '[data-look="new"] .mj_ConversationListTitle', "var(--matron-height-glass)"],
    ["chats/chat-list.pcss", '[data-look="new"] .mn_ChatRow_unreadCount', "16px"],
    [
        "chats/chat-screen.pcss",
        [
            '[data-look="new"] .mj_ChatHeader .mn_RoomsBadge',
            '[data-look="new"] .mj_ChatHeader :is(.mj_ChatTasksToggle, .mj_HeaderOverflowTrigger) .mj_TrackerNeedsYouBadge',
            '[data-look="new"].mj_HeaderMenu .mn_HeaderTasksItem .mj_TrackerNeedsYouBadge',
        ].join(", "),
        "var(--matron-height-badge)",
    ],
    ["chats/chat-screen.pcss", '[data-look="new"] .mj_FindInChat_input', "var(--matron-height-button)"],
    ["chats/chat-screen.pcss", '[data-look="new"] .mj_FindInChat_input::placeholder', "normal"],
    // The quiet link chip is an inline block as tall as the font's content area, the inline pills' height.
    [
        "rich-text.pcss",
        '[data-look="new"] :is(.mj_Markdown, .mj_TrackerProse, .mn_MemView_body, .markdown-body) .mj_TrackerLinkTarget',
        "normal",
    ],
    [
        "chats/chat-screen.pcss",
        '[data-look="new"] .mj_EventTile[data-self="false"] .mj_Markdown ol > li:not(.task-list-item)::before',
        "1lh",
    ],
    [
        "chats/reply-cards.pcss",
        '[data-look="new"] .mj_ReplyCard_head .mj_TrackerStatusPill',
        "var(--matron-height-pill)",
    ],
    ["for-you/for-you.pcss", '[data-look="new"] .mn_FyHeader_title', "var(--matron-height-glass)"],
    ["for-you/for-you.pcss", '[data-look="new"] .mn_FyRow_time', "var(--matron-height-meta)"],
    ["projects/projects.pcss", '[data-look="new"] .mn_PxArt_emoji', "1"],
    ["sharing/sharing.pcss", '[data-look="new"] .mn_SharingNeed', "var(--matron-height-badge)"],
    [
        "shell/shell-phone.pcss",
        '[data-look="new"] :is(.mn_FyHeader_title, .mj_ConversationListTitle, .mn_MemHeader_title, .mn_Search_title, .mn_ShellMore_title)',
        "var(--matron-height-glass)",
    ],
    [
        "shell/shell.pcss",
        '[data-shell="new"] .mj_NavRail_badge, [data-shell="new"] .mn_ShellBadge',
        "var(--matron-height-badge)",
    ],
];
const allowed = (list, file, d, value) =>
    list.some(([f, selector, v]) => f === file && selector === normalize(d.parent.selector ?? "") && v === value);

const errors = [];
const counts = Object.fromEntries(
    ["font-size", "font-weight", "line-height"].map((p) => [
        p,
        { tokens: 0, exceptions: 0, inherit: 0, violations: 0 },
    ]),
);
function check(prop, value, ok, exception, d, file) {
    const kind = value === "inherit" ? "inherit" : ok ? "tokens" : exception ? "exceptions" : "violations";
    counts[prop][kind]++;
    if (kind === "violations")
        errors.push(`${file}:${d.source.start.line}: ${prop}: ${value} — use the shared type tokens`);
}
for (const { file, css } of files) {
    css.walkDecls((d) => {
        const value = normalize(d.value);
        const local = localTokens.some(
            ([f, selector, prop, v]) =>
                f === file && selector === normalize(d.parent.selector ?? "") && prop === d.prop && v === value,
        );
        const topLevel = local && d.parent.parent?.type === "root";
        if (topLevel) localFound++;
        else if (localTokens.some(([, , prop]) => prop === d.prop)) {
            errors.push(
                `${file}:${d.source.start.line}: ${d.prop} — expected a single top-level definition in the designated file`,
            );
        }
        if (aliases.has(d.prop) && !lineExpression(value) && !local) {
            errors.push(
                `${file}:${d.source.start.line}: ${d.prop}: ${value} — line alias must derive from shared tokens`,
            );
        }
        if (
            typeTokens.has(d.prop) ||
            generatedWeights.has(d.prop) ||
            generatedLines.has(d.prop) ||
            d.prop.startsWith("--mn-line-")
        ) {
            errors.push(`${file}:${d.source.start.line}: ${d.prop} — do not shadow a shared typography token`);
        }
        if (d.prop === "font-size") {
            check(d.prop, value, token(value, typeTokens), allowed(geometrySizes, file, d, value), d, file);
        } else if (d.prop === "font-weight") {
            check(d.prop, value, token(value, generatedWeights), false, d, file);
        } else if (d.prop === "line-height") {
            check(d.prop, value, lineValue(value), allowed(geometryLines, file, d, value), d, file);
        } else if (d.prop === "font" && value !== "inherit") {
            // Explicit shorthands also set size, weight and leading. Require all
            // three tokens; family stays the shared UI/mono font, not a type size.
            const match =
                /^(var\(--[\w-]+\)|\S+)\s+(var\(--[\w-]+\)|[^/\s]+)\s*\/\s*(var\(--[\w-]+\)|[^\s]+)\s+.+$/.exec(value);
            if (!match) {
                errors.push(
                    `${file}:${d.source.start.line}: font: ${value} — use an explicit token shorthand or font: inherit`,
                );
            } else {
                const [, weight, size, line] = match;
                check("font-weight", weight, token(weight, generatedWeights), false, d, file);
                check("font-size", size, token(size, typeTokens), false, d, file);
                check("line-height", line, lineValue(line), allowed(geometryLines, file, d, line), d, file);
            }
        }
    });
}
console.table(counts);
if (localFound !== localTokens.length) {
    errors.push(`${localTokens.length} local token definition(s) expected at the top level, found ${localFound}`);
}
if (errors.length) {
    console.error(errors.join("\n"));
    process.exitCode = 1;
} else {
    console.log(
        "type-tokens: every explicit new-look text size, weight and leading uses shared tokens (except documented geometry/native resets)",
    );
}
