/* New Chats list: compact helper counts, merged unread, and direct sheet access. */
import fs from "node:fs";
import path from "node:path";
import { chromium, webkit } from "@playwright/test";
import { openPage, serve, OUT } from "./lib.mjs";

const { server, base } = await serve();
const browsers = [await chromium.launch(), await webkit.launch()];
const output = process.env.MATRON_SIDESUB_SHOTS ?? path.join(OUT, "sidebar-subagents");
fs.mkdirSync(output, { recursive: true });
let passed = 0;
const failures = [];
try {
    for (const width of [1440, 390]) {
        for (const theme of ["light", "dark"]) {
            const url =
                base + "/?screen=chats&list=1&look.shell=new&look.chats=new&theme=" + theme + "&sidebarSubagents=";
            const { page, context } = await openPage(width === 390 ? browsers[1] : browsers[0], {
                viewport: { width, height: 900 },
                device: width === 390 ? { hasTouch: true } : undefined,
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
                const previews = await page.locator(".mn_ChatRow").evaluateAll((rows) =>
                    rows.flatMap((el) => {
                        const preview = el.querySelector(".mn_ChatRow_preview");
                        if (!preview) return [];
                        const range = document.createRange();
                        range.selectNodeContents(preview);
                        const title = el.querySelector(".mn_ChatRow_titleLabel").getBoundingClientRect();
                        const glyph = el.querySelector(".mn_ChatRow_glyph");
                        return {
                            text: preview.textContent,
                            offset:
                                range.getBoundingClientRect().left -
                                (glyph ?? el.querySelector(".mn_ChatRow_title")).getBoundingClientRect().left,
                            titleShown: title.width > 0,
                            height: preview.getBoundingClientRect().height,
                        };
                    }),
                );
                check(
                    previews.length > 5 &&
                        previews.every((p) => p.titleShown && Math.abs(p.offset) <= 0.5) &&
                        previews.every((p) => !/^\p{Extended_Pictographic}/u.test(p.text)),
                    "previews start on the title's left edge, without a leading emoji",
                );
                check(
                    previews.some((p) => p.text.includes("🎉")) &&
                        previews.every((p) => Math.abs(p.height - previews[0].height) <= 0.1),
                    "an emoji inside a preview keeps the line height",
                );
                for (const name of ["Long metadata", "Long metadata with helpers"]) {
                    const longRow = row(name);
                    check(
                        Math.abs((await longRow.boundingBox()).height - next.height) <= 1,
                        name + ": equal row height",
                    );
                    const metrics = await longRow.evaluate((el) => {
                        const meta = el.querySelector(".mn_ChatRow_meta");
                        const bounds = meta.getBoundingClientRect();
                        const visible = (node, container) => {
                            const rect = node.getBoundingClientRect();
                            return (
                                rect.left >= container.left - 1 &&
                                rect.right <= container.right + 1 &&
                                rect.top >= container.top - 1 &&
                                rect.bottom <= container.bottom + 1
                            );
                        };
                        const box = meta.querySelector(".mn_ChatRow_box");
                        const label = box.querySelector("span") ?? box;
                        const badges = el.querySelector(".mn_ChatRow_badges");
                        const icon = el.parentElement.querySelector(".mn_ChatRow_subs_button");
                        return {
                            oneLine:
                                bounds.height <= parseFloat(getComputedStyle(meta).lineHeight) + 1 &&
                                [...meta.children]
                                    .filter((child) => child.getClientRects().length)
                                    .every((child) => visible(child, bounds)),
                            ellipsis:
                                getComputedStyle(label).textOverflow === "ellipsis" &&
                                label.scrollWidth > label.clientWidth,
                            statusVisible:
                                meta.firstElementChild.getAttribute("role") === "img" &&
                                visible(meta.querySelector(".mn_ChatRow_state"), bounds),
                            noModel: !meta.querySelector(".mn_ChatRow_agent"),
                            badgesVisible:
                                !!badges &&
                                [...badges.children].every((child) => visible(child, el.getBoundingClientRect())) &&
                                (!icon || visible(icon, el.getBoundingClientRect())),
                        };
                    });
                    check(metrics.oneLine, name + ": single meta line");
                    check(metrics.ellipsis && metrics.noModel, name + ": box ellipsis without a model label");
                    check(metrics.statusVisible && metrics.badgesVisible, name + ": status and badges visible");
                    check(
                        (await longRow.locator(".mn_ChatRow_unreadCount").count()) === 1 &&
                            (await longRow
                                .locator("..")
                                .getByRole("button", { name: "1 subagent, 0 running" })
                                .count()) === (name === "Long metadata with helpers" ? 1 : 0),
                        name + ": expected badges",
                    );
                }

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
                check(await tokenColor(grey, "--matron-text-tertiary"), "done token");
                check(
                    (await icon.evaluate((el) => getComputedStyle(el).color)) ===
                        (theme === "light" ? "rgb(10, 96, 109)" : "rgb(96, 222, 241)") &&
                        (await grey.evaluate((el) => getComputedStyle(el).color)) ===
                            (theme === "light" ? "rgb(92, 87, 79)" : "rgb(173, 182, 195)"),
                    "drawing running and idle colours",
                );
                if (await icon.count()) {
                    const b = await icon.boundingBox();
                    const metrics = await icon.evaluate((el) => {
                        const style = getComputedStyle(el);
                        const svg = el.querySelector("svg");
                        const rect = svg.getBoundingClientRect();
                        const range = document.createRange();
                        range.selectNode(el.lastChild);
                        const count = range.getBoundingClientRect();
                        return {
                            size: [rect.width, rect.height],
                            stroke: getComputedStyle(svg).strokeWidth,
                            font: [style.fontSize, style.fontWeight],
                            gap: count.left - rect.right,
                            inset: el.getBoundingClientRect().right - count.right,
                            glyph: [...svg.children].map((node) =>
                                node.tagName === "circle"
                                    ? ["circle", ...["cx", "cy", "r"].map((key) => node.getAttribute(key))]
                                    : ["path", node.getAttribute("d")],
                            ),
                        };
                    });
                    const near = (a, b) => Math.abs(a - b) <= 1;
                    check(metrics.size.every((n) => n === 12) && metrics.stroke === "1.5px", "12px branch glyph");
                    check(
                        JSON.stringify(metrics.glyph) ===
                            JSON.stringify([
                                ["circle", "7", "6", "2"],
                                ["circle", "7", "18", "2"],
                                ["circle", "17", "9", "2"],
                                ["path", "M7 8v8M17 11c0 4-4 3-8 5"],
                            ]),
                        "drawing branch shape",
                    );
                    check(metrics.font.join(" ") === "11px 400", "regular 11px count");
                    check(near(metrics.gap, 2), "2px icon/count gap");
                    check(near(metrics.inset, 6), "6px end inset");
                    const time = await parent.locator(".mn_ChatRow_time").boundingBox();
                    check(
                        Math.abs(b.x + b.width - metrics.inset - time.x - time.width) <= 0.5,
                        "count ends on the time's right edge",
                    );
                    check(
                        near((await parent.boundingBox()).height, width === 390 ? 73.89 : 71.28),
                        "drawing row height",
                    );
                    if (width === 390) check(near(b.width, 44), "44px reserved phone width");
                    const badges = await parent.locator(".mn_ChatRow_badges").boundingBox();
                    const preview = await parent.locator(".mn_ChatRow_preview").boundingBox();
                    check(
                        Math.abs(b.x + b.width - metrics.inset - badges.x - badges.width) <= 1 &&
                            Math.abs(b.y + b.height / 2 - preview.y - preview.height / 2) <= 1,
                        "right end of preview line",
                    );
                    if (width === 390)
                        check(
                            await icon.evaluate((el) => {
                                const s = getComputedStyle(el, "::after");
                                const r = el.getBoundingClientRect();
                                const hit = (x, y) => el.contains(document.elementFromPoint(x, y));
                                const bottom = r.bottom - parseFloat(s.bottom);
                                return (
                                    parseFloat(s.width) >= 44 &&
                                    parseFloat(s.height) >= 44 &&
                                    hit(r.right - 43, bottom - 43) &&
                                    hit(r.right - 1, bottom - 1)
                                );
                            }),
                            "44px hit target",
                        );
                    if (width === 390) await page.touchscreen.tap(b.x + 1, b.y + b.height / 2 - 20);
                    else await icon.click();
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
                    check(
                        openedByClick && (await opensRunning()),
                        "opens running helper sheet by click/tap and keyboard",
                    );
                } else {
                    check(false, "right end of preview line");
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
    await Promise.all(browsers.map((browser) => browser.close()));
    server.close();
}
console.log(passed + " passed, " + failures.length + " failed");
for (const failure of failures) console.log("FAIL " + failure);
if (failures.length && process.argv.includes("--strict")) process.exitCode = 1;
