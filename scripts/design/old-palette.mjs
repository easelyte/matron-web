/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// Legacy neutral roles from src/journal/shell.pcss (both :root and dark).
// Amber status, ANSI terminal colours and box identity colours are not neutrals.
export const legacyRoles = {
    "--mj-color-bg-canvas-default": "--matron-surface-card",
    "--mj-color-bg-sidebar": "--matron-surface-sunken",
    "--mj-color-bg-canvas-raised": "--matron-surface-page",
    "--mj-color-bg-chat-canvas": "--matron-surface-page",
    "--mj-color-bg-scrim-drag": "--matron-surface-scrim",
    "--mj-color-bg-subtle-primary": "--matron-surface-sunken",
    "--mj-color-bg-subtle-secondary": "--matron-surface-sunken",
    "--mj-color-bg-usage-track": "--matron-usage-track",
    "--mj-color-border-disabled": "--matron-line-default",
    "--mj-color-border-interactive-primary": "--matron-line-default",
    "--mj-color-border-interactive-secondary": "--matron-line-default",
    "--mj-color-border-subtle": "--matron-line-default",
    "--mj-color-border-strong": "--matron-line-default",
    "--mj-color-icon-secondary": "--matron-text-secondary",
    "--mj-color-icon-tertiary": "--matron-text-tertiary",
    "--mj-color-text-placeholder": "--matron-text-tertiary",
    "--mj-color-text-primary": "--matron-text-primary",
    "--mj-color-text-secondary": "--matron-text-secondary",
    "--mj-color-text-tertiary": "--matron-text-tertiary",
    "--mj-scrollbar": "--matron-line-default",
    "--mj-scrollbar-hover": "--matron-text-tertiary",
    "--mj-scrim-modal": "--matron-surface-scrim",
    "--mj-shadow-bubble": "--matron-shadow-glass",
    "--mj-shadow-sm": "--matron-shadow-glass",
    "--mj-shadow-lg": "--matron-shadow-popover",
    "--mj-seg-on": "--matron-surface-card",
    "--mj-upload-confirm-border": "--matron-line-default",
};

// Extract colour channels regardless of hex, CSS rgb/rgba syntax, alpha or HSL.
// Alpha is deliberately ignored: a tinted legacy neutral is still a legacy neutral.
export const COLOUR_LITERAL = /(?:#|%23)[\da-f]{3,8}\b|\b(?:rgba?|hsla?|color)\([^()]+\)/gi;

export function colours(value) {
    const out = [];
    for (const match of value.matchAll(COLOUR_LITERAL)) {
        const literal = match[0].toLowerCase().replace(/^%23/, "#");
        let rgb;
        if (literal.startsWith("#")) {
            let hex = literal.slice(1);
            if (hex.length === 3 || hex.length === 4) hex = [...hex].map((c) => c + c).join("");
            if (hex.length === 6 || hex.length === 8) rgb = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
        } else {
            const parts = literal
                .slice(literal.indexOf("(") + 1, -1)
                .trim()
                .split(/[\s,/]+/);
            if (literal.startsWith("rgb"))
                rgb = parts.slice(0, 3).map((p) => parseFloat(p) * (p.endsWith("%") ? 2.55 : 1));
            else if (literal.startsWith("color(srgb "))
                rgb = parts.slice(1, 4).map((p) => parseFloat(p) * (p.endsWith("%") ? 2.55 : 255));
            else if (literal.startsWith("hsl")) {
                const h =
                    (((parseFloat(parts[0]) *
                        (parts[0].endsWith("turn")
                            ? 360
                            : parts[0].endsWith("grad")
                              ? 0.9
                              : parts[0].endsWith("rad")
                                ? 180 / Math.PI
                                : 1)) %
                        360) +
                        360) %
                    360;
                const s = parseFloat(parts[1]) / 100;
                const l = parseFloat(parts[2]) / 100;
                const a = s * Math.min(l, 1 - l);
                rgb = [0, 8, 4].map((n) => {
                    const k = (n + h / 30) % 12;
                    return 255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
                });
            }
        }
        if (rgb?.every(Number.isFinite)) out.push(rgb.map(Math.round).join(","));
    }
    return out;
}

// Snapshot of the warm channels extracted from shell.pcss at the time of the
// migration. Keep these even if the old look is retired, and also scan the
// live legacy definitions for any newly introduced warm channels.
const historicalWarm = [
    "#e6e4de",
    "#f7f5f0",
    "#f2f0ea",
    "#e8e5dc",
    "#eae8e3",
    "#1c1814",
    "#ded8ce",
    "#b3aa9c",
    "#d8d1c5",
    "#e7e2d9",
    "#6b655c",
    "#9a938a",
    "#1b1815",
    "#12100e",
    "#262421",
    "#2a2926",
    "#2c2a26",
    "#1d1b18",
    "#171512",
    "#33302b",
    "#5c574f",
    "#433e37",
    "#9a948b",
    "#857e74",
    "#e7e4df",
];

export function legacyPalette(css) {
    const result = new Set(historicalWarm.flatMap(colours));
    for (const [, role, value] of css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/(--[\w-]+):\s*([^;]+);/g)) {
        if (!(role in legacyRoles)) continue;
        for (const rgb of colours(value)) {
            const [r, g, b] = rgb.split(",").map(Number);
            // Neutral white/black/grey and the non-warm selected segment are not brown.
            if (r > g && g >= b) result.add(rgb);
        }
    }
    return result;
}
