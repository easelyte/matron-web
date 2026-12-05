/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Builds the install icons from res/icons/1024.png: a plain 192px icon, and maskable 192px and
 * 512px icons whose artwork, scaled to 70%, sits well inside the central 80% safe zone on the
 * icon's own navy, so an operating system can crop them to any shape. Run once after the artwork changes; the output is
 * committed. Usage: node scripts/pwa/icons.mjs (needs the sharp package installed)
 */

import sharp from "sharp";

const source = "res/icons/1024.png";
const navy = { r: 22, g: 33, b: 62, alpha: 1 };

await sharp(source).resize(192, 192).png().toFile("res/icons/192.png");
for (const size of [192, 512]) {
    const art = Math.round(size * 0.7);
    const inner = await sharp(source).resize(art, art).png().toBuffer();
    await sharp({ create: { width: size, height: size, channels: 4, background: navy } })
        .composite([{ input: inner, gravity: "center" }])
        .png()
        .toFile(`res/icons/maskable-${size}.png`);
}
