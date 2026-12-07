/* New Chats list: compact helper counts, merged unread, and direct sheet access. */
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { openPage, serve, OUT } from "./lib.mjs";

const { server, base } = await serve();
const browser = await chromium.launch();
const output = process.env.MATRON_SIDESUB_SHOTS ?? path.join(OUT, "sidebar-subagents");
fs.mkdirSync(output, { recursive: true });
let passed = 0;
const failures = [];
try {
    for (const width of [1440, 390]) {
        for (const theme of ["light", "dark"]) {
            const url =
                base + "/?screen=chats&list=1&look.shell=new&look.chats=new&theme=" + theme + "&sidebarSubagents=";
            const { page, context } = await openPage(browser, {
                viewport: { width, height: 900 },
                theme,
                installed: true,
                now: Date.parse("2026-06-10T10:42:00Z"),
                url: url + "plain",
            });
            const check = (ok, label) => {
                if (ok) passed++;
                else failures.push(width + " " + theme + ": " + label);
            };
            try {
                const row = (name) => page.getByRole("button", { name: new RegExp("^Open chat " + name + ",") });
                await row("Next chat").waitFor();
                const plain = await row("Next chat").boundingBox();
                await page.goto(url + "1");
                await row("Parent chat").waitFor();
                const parent = row("Parent chat");
                const next = await row("Next chat").boundingBox();
                const done = row("Done helpers");
                const icon = page.getByRole("button", { name: "10 subagents, 1 running" });
                const grey = page.getByRole("button", { name: "2 subagents, 0 running" });
                if (theme === "light")
                    await page.screenshot({
                        path: path.join(output, (process.env.MATRON_SIDESUB_STAGE ?? "after") + "-" + width + ".png"),
                    });
                check(
                    (await page.locator(".mj_ConversationListItem_sub").count()) === 0 &&
                        (await page.getByRole("button", { name: /^Open chat Helper / }).count()) === 0,
                    "no child rows",
                );
                check((await page.locator(".mn_ChatRow_disclosure").count()) === 0, "no disclosure");
                check(
                    Math.abs((await parent.boundingBox()).height - next.height) <= 1 &&
                        Math.abs((await done.boundingBox()).height - (await row("Third chat").boundingBox()).height) <=
                            1,
                    "equal row height",
                );
                check(Math.abs(next.y - plain.y) <= 1, "next row position");
                check(
                    (await parent.locator(".mn_ChatRow_unreadCount").count()) === 1 &&
                        (await parent.locator(".mn_ChatRow_unreadCount").textContent()) === "3",
                    "merged unread",
                );
                check(
                    (await icon.count()) === 1 &&
                        (await icon.locator("svg").count()) === 1 &&
                        (await icon.textContent()) === "10",
                    "branch and count",
                );
                check((await grey.count()) === 1 && (await grey.textContent()) === "2", "done count");
                const tokenColor = async (button, token) =>
                    button.count().then(
                        (n) =>
                            n === 1 &&
                            button.evaluate((el, token) => {
                                const probe = document.createElement("span");
                                probe.style.color = "var(" + token + ")";
                                el.append(probe);
                                const matches = getComputedStyle(probe).color === getComputedStyle(el).color;
                                probe.remove();
                                return matches;
                            }, token),
                    );
                check(await tokenColor(icon, "--matron-status-working"), "running token");
                check(await tokenColor(grey, "--matron-text-secondary"), "done token");
                if (await icon.count()) {
                    const b = await icon.boundingBox();
                    const badges = await parent.locator(".mn_ChatRow_badges").boundingBox();
                    check(
                        Math.abs(b.x + b.width - badges.x - badges.width) <= 1 &&
                            Math.abs(b.y + b.height / 2 - badges.y - badges.height / 2) <= 1,
                        "right end of badge line",
                    );
                    if (width === 390)
                        check(
                            await icon.evaluate((el) => {
                                const s = getComputedStyle(el, "::after");
                                const r = el.getBoundingClientRect();
                                const hit = (x, y) => el.contains(document.elementFromPoint(x, y));
                                return (
                                    parseFloat(s.width) >= 44 &&
                                    parseFloat(s.height) >= 44 &&
                                    hit(r.right - 43, r.y + r.height / 2 - 21) &&
                                    hit(r.right - 1, r.y + r.height / 2 + 21)
                                );
                            }),
                            "44px hit target",
                        );
                    await icon.click();
                    const pane = page.locator(".mj_SubChatPane");
                    await pane.waitFor({ timeout: 3000 }).catch(() => {});
                    const opensRunning = async () =>
                        (await pane.isVisible()) &&
                        (await pane.locator(".mj_SubChatPane_titleText").textContent()) === "Helper 10";
                    const openedByClick = await opensRunning();
                    check(
                        (await pane.isVisible()) &&
                            (await pane.locator(".mn_HelperSwitch button").first().getAttribute("aria-label")).includes(
                                "Helper 10",
                            ),
                        "running first",
                    );
                    await page.goto(url + "1");
                    await icon.waitFor();
                    await icon.focus();
                    await icon.press(theme === "light" ? "Enter" : "Space");
                    await pane.waitFor({ timeout: 3000 }).catch(() => {});
                    check(openedByClick && (await opensRunning()), "opens running helper sheet by click and keyboard");
                } else {
                    check(false, "right end of badge line");
                    if (width === 390) check(false, "44px hit target");
                    check(false, "opens running helper sheet");
                    check(false, "running first");
                }
            } finally {
                await context.close();
            }
        }
    }
} finally {
    await browser.close();
    server.close();
}
console.log(passed + " passed, " + failures.length + " failed");
for (const failure of failures) console.log("FAIL " + failure);
if (failures.length && process.argv.includes("--strict")) process.exitCode = 1;
