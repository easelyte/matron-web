/*
Copyright 2026 Matron Contributors.
SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import assert from "node:assert/strict";

export async function assertHeaderMenu(menu) {
    await menu.waitFor();
    const geometry = await menu.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const css = getComputedStyle(el);
        return {
            portal: el.parentElement === document.body,
            position: css.position,
            transform: css.transform,
            z: Number(css.zIndex),
            fits: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight + 1,
        };
    });
    assert.equal(geometry.portal, true, "menu is not a direct body child");
    assert.equal(geometry.position, "fixed");
    assert.notEqual(geometry.transform, "none");
    assert.ok(geometry.z >= 1000 && geometry.z < 1100 && geometry.fits, JSON.stringify(geometry));
    for (const item of await menu.locator('[role="menuitem"],[role="menuitemradio"]').all()) {
        await item.scrollIntoViewIfNeeded();
        const hit = await item.evaluate((el) => {
            const r = el.getBoundingClientRect();
            const target = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
            return { ok: el.contains(target), hit: target?.className, name: el.textContent };
        });
        assert.ok(hit.ok, JSON.stringify(hit));
    }
}
