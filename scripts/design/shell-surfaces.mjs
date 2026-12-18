/* New-look live shell regressions: measure rendered surface colours and capture desktop shots. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { openPage, serve, OUT } from "./lib.mjs";

const { server, base } = await serve();
const browser = await chromium.launch();
const output = path.join(OUT, "shell-surfaces");
fs.mkdirSync(output, { recursive: true });
try {
    for (const theme of ["light", "dark"]) {
        for (const [screen, params, target, expected] of [
            ["projects", "screen=projects&trackerLoading=1", ".mj_TrackerPane", "page"],
            ["boxes", "screen=for-you&state=list&view=list&ops=fleet", ".mj_BoxesPage", "page"],
            ["helper", "screen=chats&helperCard=1", ".mj_SubagentCard_body", "card"],
        ]) {
            const { page, context } = await openPage(browser, {
                viewport: { width: 1440, height: 900 },
                now: Date.parse("2026-06-10T10:42:00Z"),
                theme,
                installed: true,
                url: `${base}/?${params}&theme=${theme}&look.shell=new&look.chats=new&look.projects=new&look.for-you=new`,
            });
            try {
                if (screen === "boxes") {
                    await page.locator('[data-nav="ops"]').click();
                    await page.locator(".mn_BoxesHost").waitFor();
                }
                if (screen === "projects") await page.locator(".mn_PxHead .mn_Seg:not(.mn_PxRoles)").waitFor();
                if (screen === "helper") await page.locator(".mj_SubagentCard .mj_TurnCard_toggle").click();
                const actual = await page
                    .locator(target)
                    .first()
                    .evaluate((e, expected) => {
                        const style = getComputedStyle(e);
                        const probe = document.createElement("span");
                        probe.style.backgroundColor = `var(--matron-surface-${expected})`;
                        e.append(probe);
                        const color = getComputedStyle(probe).backgroundColor;
                        probe.remove();
                        return { background: style.backgroundColor, image: style.backgroundImage, color };
                    }, expected);
                assert.equal(actual.background, actual.color, `${screen} ${theme} background`);
                assert.equal(actual.image, "none");
                if (screen === "projects") {
                    assert.equal(await page.locator(".mj_TrackerPane_top:visible").count(), 0);
                    const toggle = await page.locator(".mn_PxHead .mn_Seg:not(.mn_PxRoles)").boundingBox();
                    assert.ok(toggle.x + toggle.width <= 1440, "Projects toggle is clipped");
                }
                if (theme === "light") await page.screenshot({ path: path.join(output, `${screen}.png`) });
            } finally {
                await context.close();
            }
        }
    }
} finally {
    await browser.close();
    server.close();
}
