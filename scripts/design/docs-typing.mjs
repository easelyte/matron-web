/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Typing in a document's own page: saving, the other person's changes, comments, menus, links, the Markdown window,
 * and the sizes of its controls. On a phone and a Mac. `node scripts/design/docs-typing.mjs [part of a check's name]`
 */

import assert from "node:assert/strict";
import { chromium, devices, expect, webkit } from "@playwright/test";
import { choose } from "./docs-caret.mjs";
import { openPage, serve } from "./lib.mjs";

const only = process.argv[2] ?? "";
const { server, base } = await serve();
const PAGE = ".mn_DocPage .ProseMirror";
const title = "Launch plan";
const button = (within, name) => within.getByRole("button", { name, exact: true });
const tell = (page, name, detail) =>
    page.evaluate(([name, detail]) => window.dispatchEvent(new CustomEvent(name, { detail })), [name, detail]);
const change = (page, from, to) => tell(page, "fixture-doc-change", { who: "owner", from, to });
const requests = (page, method, part = "") =>
    page.evaluate(
        ([method, part]) => window.requests.filter((one) => one.method === method && one.path.includes(part)),
        [method, part],
    );
const saves = async (page) => (await requests(page, "PUT")).map(({ body }) => body);
const at = (page, from, to) => page.evaluate(choose, [PAGE, from, to]);
const end = (page) => page.keyboard.press("End");
/** Away from the words: this is when the page saves. */
const leave = (page) => page.keyboard.press("Escape");
const saved = (page, count) => expect.poll(async () => (await saves(page)).length).toBe(count);

/** The words a comment's highlight covers, by where it stands on the screen. */
const highlighted = (page) =>
    page.evaluate(() => {
        const marks = [...document.querySelectorAll(".mn_DocShare_highlight")].map((mark) =>
            mark.getBoundingClientRect(),
        );
        const walk = document.createTreeWalker(document.querySelector(".mn_DocPage"), NodeFilter.SHOW_TEXT);
        const range = document.createRange();
        let words = "";
        for (let node = walk.nextNode(); node; node = walk.nextNode())
            for (let index = 0; index < node.data.length; index++) {
                range.setStart(node, index);
                range.setEnd(node, index + 1);
                const { left, right, top, bottom } = range.getBoundingClientRect();
                const [x, y] = [(left + right) / 2, (top + bottom) / 2];
                if (marks.some((mark) => x > mark.left && x < mark.right && y > mark.top && y < mark.bottom))
                    words += node.data[index];
            }
        return words;
    });

const received = async (page) => {
    await page.getByRole("button", { name: /^Sam commented on/ }).click();
    const reader = page.getByRole("dialog", { name: title });
    await button(reader, "Close comments").click();
    await page.locator(PAGE).waitFor();
    return reader;
};

/** Each control is as high as the others of its place, and every icon is one size and one line. */
async function sizes(page, phone, where, height = 28) {
    const wrong = await page.evaluate(
        ([height, where]) =>
            [...document.querySelectorAll(where)].flatMap((control) => {
                const box = control.getBoundingClientRect();
                if (!box.width) return [];
                const name = control.getAttribute("aria-label") || control.textContent;
                const icon = control.querySelector("svg");
                const said = [];
                if (Math.abs(box.height - height) > 0.1) said.push(`${name} is ${box.height} high`);
                if (icon) {
                    const { width } = icon.getBoundingClientRect();
                    const line = getComputedStyle(icon).strokeWidth;
                    if (Math.abs(width - 18) > 0.1 || parseFloat(line) !== 1.5)
                        said.push(`${name} has an icon of ${width} with a line of ${line}`);
                }
                return said;
            }),
        [phone ? 44 : height, where],
    );
    assert.deepEqual(wrong, []);
}

/** A document of the Docs page, whose sample server keeps versions as the journal does. */
const fromList = async (page, name) => {
    await page
        .locator(".mn_DocsList .mn_ChatRow")
        .filter({ hasText: name })
        .getByRole("button")
        .or(page.locator("button.mn_ChatRow").filter({ hasText: name }))
        .first()
        .click();
    await page.locator(PAGE).waitFor();
};
const titleField = (page) => page.getByRole("textbox", { name: "Title", exact: true });
const elsewhere = (page, detail) => tell(page, "fixture-doc-save", detail);
const kept = (page) => page.evaluate(() => window.kept);

const checks = [
    ...[
        ["opening-day", "Opening day", "another device of the same person"],
        ["launch-plan", "Launch plan", "the other person"],
    ].map(([id, name, who]) => ({
        name: `both change one line, and the reader chooses: ${who}`,
        screen: "docs",
        async run(page) {
            await fromList(page, name);
            const line = id === "launch-plan" ? "Doors open at 8" : "The tables move inside";
            await at(page, `${line}|`);
            await page.keyboard.type(" on time");
            await saved(page, 1);
            await page.keyboard.type(" and dry");
            const theirs = `${line}, whatever the weather`;
            await elsewhere(page, { id, from: `${line} on time`, to: theirs, sitting: "another-screen" });
            await page.keyboard.type(" at last");
            await expect(page.locator(PAGE)).toContainText(`${line} on time and dry at last`);
            await expect(page.locator(".mn_DocBoth")).toContainText("whatever the weather");
            // Until then the other one's stays, whatever else is typed.
            await page.waitForTimeout(4_000);
            expect((await kept(page)).at(-1)).toContain(theirs);
            await button(page, "Keep mine").click();
            await expect(page.locator(".mn_DocBoth")).toHaveCount(0);
            await expect
                .poll(async () => (await kept(page)).at(-1), { timeout: 20_000 })
                .toContain(`${line} on time and dry at last`);
            const texts = await kept(page);
            assert.ok(
                texts.slice(0, -1).some((text) => text.includes(theirs)),
                "their line is in a version one can go back to",
            );
            assert.ok(
                texts.some((text) => text.includes(`${line} on time`) && !text.includes("and dry")),
                "so is what was saved before it",
            );
            // More words of this sitting join its own version, never theirs.
            await page.keyboard.type(", surely");
            await expect.poll(async () => (await kept(page)).at(-1), { timeout: 20_000 }).toContain("surely");
            assert.equal((await kept(page)).length, texts.length);
        },
    })),
    {
        name: "a new document is named at its top",
        screen: "docs",
        async run(page) {
            await page.getByRole("button", { name: /^New/ }).first().click();
            const field = titleField(page);
            await expect(field).toBeFocused();
            await expect(field).toHaveValue("");
            await expect(field).toHaveAttribute("placeholder", "Title");
            await page.keyboard.type("Guest list");
            await page.keyboard.press("Enter");
            await expect(page.locator(PAGE)).toBeFocused();
            await page.keyboard.type("Sam and Priya");
            await expect.poll(async () => (await saves(page)).at(-1)?.markdown).toBe("Sam and Priya");
            assert.equal((await saves(page)).at(-1).title, "Guest list");
            // Back up from the first line.
            await page.keyboard.press("Home");
            await page.keyboard.press("ArrowUp");
            await expect(field).toBeFocused();
        },
    },
    {
        name: "a long title breaks and the heading follows",
        screen: "docs",
        async run(page, phone) {
            await fromList(page, "Opening day");
            const field = titleField(page);
            const height = async () => (await field.boundingBox()).height;
            const one = await height();
            await field.fill("Opening day of the summer menu, with the photo wall and all of the posters");
            if (phone) assert.ok((await height()) > one * 1.8, "the field grows with its text");
            assert.equal(await field.evaluate((node) => node.scrollHeight - node.clientHeight), 0);
            await expect.poll(async () => (await saves(page)).length).toBe(1);
            const [save] = await saves(page);
            assert.equal(save.title, "Opening day of the summer menu, with the photo wall and all of the posters");
            assert.ok(save.markdown.startsWith(`# ${save.title}\n\nMonday 22 June.`));
            assert.match(save.sitting, /^[\w-]{8,64}$/);
        },
    },
    {
        name: "a received document's title is fixed",
        screen: "docs",
        async run(page) {
            await fromList(page, "Launch plan");
            await expect(titleField(page)).toHaveCount(0);
            await expect(page.locator("h1.mn_DocTitle")).toHaveText("Launch plan");
        },
    },
    {
        name: "the other person types and it is saved",
        async run(page, phone) {
            const reader = await received(page);
            await expect(button(reader, "Edit")).toHaveCount(0);
            await at(page, "Doors open at 8.|");
            await page.keyboard.type(" Music starts at 9.");
            await expect(page.locator(PAGE)).toContainText("Doors open at 8. Music starts at 9. Sam welcomes");
            assert.equal((await saves(page)).length, 0, "nothing is sent between two words");
            await expect(reader.getByRole("status").filter({ hasText: "Saving" })).toBeVisible();
            await sizes(page, phone, ".mn_DocBar button");
            // The caret stays where it is: a pause is enough.
            await saved(page, 1);
            await expect(reader.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
            await page.keyboard.type(" Really.");
            await expect(page.locator(PAGE)).toContainText("Music starts at 9. Really. Sam welcomes");
            await saved(page, 2);
            assert.equal((await saves(page))[1].base, "shown-7");
            const reads = (await requests(page, "GET", "shared-with-me")).length;
            await page.keyboard.type(" Yes.");
            await saved(page, 3);
            await page.waitForTimeout(300);
            assert.equal((await requests(page, "GET", "shared-with-me")).length, reads + 1, "one read for a save");
            await leave(page);
            const [save] = await saves(page);
            assert.equal(save.base, "shown-6");
            assert.ok(save.mutation_key);
            assert.ok(save.markdown.includes("Doors open at 8. Music starts at 9. Sam welcomes people"));
            assert.ok(save.markdown.includes("| Invitations | Sam | Monday 15 June |"), "the rest stays as written");
            await leave(page);
            await expect(reader).toHaveCount(0);
        },
    },
    {
        name: "opening and leaving saves nothing",
        async run(page) {
            await received(page);
            await at(page, "Doors open at 8.|");
            await leave(page);
            await page.waitForTimeout(1600);
            assert.deepEqual(await saves(page), []);
        },
    },
    {
        name: "a server that makes every save a version",
        query: "&joins=0",
        async run(page) {
            await received(page);
            await at(page, "Doors open at 8.|");
            await page.keyboard.type(" Music.");
            await page.waitForTimeout(3500);
            await page.keyboard.type(" Cake.");
            await page.waitForTimeout(3500);
            assert.deepEqual(await saves(page), [], "nothing is saved while the caret is in the page");
            await leave(page);
            await saved(page, 1);
            assert.ok((await saves(page))[0].markdown.includes("Doors open at 8. Music. Cake. Sam welcomes"));
        },
    },
    {
        name: "a newer version arrives while one types",
        async run(page) {
            await received(page);
            await at(page, "Doors open at 8.|");
            await page.keyboard.type(" Music");
            await change(page, "Book the photographer", "Book two photographers");
            await expect(page.locator(PAGE)).toContainText("Book two photographers");
            await page.keyboard.type(" starts at 9.");
            await expect(page.locator(PAGE)).toContainText("Doors open at 8. Music starts at 9. Sam welcomes");
            await leave(page);
            await saved(page, 1);
            const [save] = await saves(page);
            assert.equal(save.base, "shown-7");
            assert.ok(save.markdown.includes("Book two photographers") && save.markdown.includes("Music starts at 9."));
        },
    },
    ...[
        ["Keep mine", "Doors open at 9."],
        ["Use Sam’s", "Doors open at 7."],
    ].map(([choice, kept]) => ({
        name: `both change one line: ${choice}`,
        async run(page, phone) {
            const reader = await received(page);
            await at(page, "Doors open at 8|");
            await page.keyboard.press("Backspace");
            await page.keyboard.type("9");
            await change(page, "Doors open at 8.", "Doors open at 7.");
            const both = reader.getByRole("group", { name: "Sam changed this line too" });
            await expect(both).toContainText("Doors open at 7.");
            await expect(page.locator(PAGE)).toContainText("Doors open at 9.");
            await sizes(page, phone, ".mn_DocBoth button");
            await button(both, choice).click();
            await expect(both).toHaveCount(0);
            await leave(page);
            // Sam's own words are there already: nothing is left to save.
            if (choice === "Keep mine") await saved(page, 1);
            await expect(page.locator(PAGE)).toContainText(kept);
            for (const save of (await saves(page)).slice(-1)) assert.ok(save.markdown.includes(kept));
        },
    })),
    {
        name: "a comment keeps its place",
        async run(page, phone) {
            const reader = await received(page);
            await at(page, "|the photo wall.", "the photo wall|.");
            await button(page.getByRole("toolbar", { name: "Format" }), "Comment").click();
            const field = reader.getByRole("textbox", { name: "Comment", exact: true });
            await field.fill("Which wall?");
            await button(reader, "Send comment").click();
            await expect.poll(async () => (await requests(page, "POST", "/threads")).length).toBe(1);
            const [{ body }] = await requests(page, "POST", "/threads");
            assert.equal(body.anchor.quote, "the photo wall");
            assert.equal((await saves(page)).length, 0, "a comment alone saves no version");
            if (phone) await button(reader, "Close comments").click();
            await expect.poll(() => highlighted(page)).toBe("the photo wall");
            await at(page, "|Doors open");
            await page.keyboard.type("Good morning! ");
            await page.keyboard.press("Enter");
            await expect.poll(() => highlighted(page)).toBe("the photo wall");
            await change(page, "We open the summer menu", "In June we open the summer menu for all our guests");
            await expect(page.locator(PAGE)).toContainText("for all our guests");
            await expect.poll(() => highlighted(page)).toBe("the photo wall");
            await leave(page);
            await saved(page, 1);
            await expect.poll(() => highlighted(page)).toBe("the photo wall");
        },
    },
    {
        name: "a comment on words just typed",
        async run(page) {
            const reader = await received(page);
            await at(page, "Doors open at 8.|");
            await page.keyboard.type(" Bring umbrellas.");
            await at(page, "|umbrellas", "umbrellas|");
            await button(page.getByRole("toolbar", { name: "Format" }), "Comment").click();
            await reader.getByRole("textbox", { name: "Comment", exact: true }).fill("How many?");
            await button(reader, "Send comment").click();
            await expect.poll(async () => (await requests(page, "POST", "/threads")).length).toBe(1);
            const all = (await page.evaluate(() => window.requests)).filter(({ method }) => method !== "GET");
            assert.deepEqual(
                all
                    .filter(({ method, path }) => method === "PUT" || path.includes("/threads"))
                    .map(({ method }) => method),
                ["PUT", "POST"],
                "the words are saved before the comment on them",
            );
            const { body } = all.at(-1);
            assert.equal(body.anchor.quote, "umbrellas");
            assert.equal(body.base_version, 7);
        },
    },
    {
        name: "blocks from the menu",
        async run(page, phone) {
            await received(page);
            await at(page, "one photo wall.|");
            await page.keyboard.press("Enter");
            await page.keyboard.press("Enter");
            if (phone) {
                const bar = page.getByRole("toolbar", { name: "Format" });
                await button(bar, "Add").click();
                await sizes(page, phone, ".mn_DocBlocks button");
                await page
                    .getByRole("option", { name: "Checklist" })
                    .or(page.getByRole("menuitem", { name: "Checklist" }))
                    .click();
            } else {
                await page.keyboard.type("/");
                await expect(page.locator(".mn_DocBlocks")).toBeVisible();
                // As high as in the app's other menus.
                await sizes(page, phone, ".mn_DocBlocks button", 32.2);
                await page.keyboard.type("che");
                await page.keyboard.press("Enter");
            }
            await page.keyboard.type("Water the plants");
            await leave(page);
            await saved(page, 1);
            const [save] = await saves(page);
            assert.ok(
                save.markdown.endsWith("> Keep it small: one menu, one photo wall.\n\n- [ ] Water the plants"),
                save.markdown.slice(-120),
            );
        },
    },
    {
        name: "bold and a link",
        async run(page) {
            await received(page);
            await at(page, "|Monday 22 June", "Monday 22 June|");
            const bar = page.getByRole("toolbar", { name: "Format" });
            await button(bar, "Bold").click();
            await expect(button(bar, "Bold")).toHaveAttribute("aria-pressed", "true");
            await button(bar, "Link").click();
            await page.getByLabel("Web address").fill("example.com/menu");
            await page.keyboard.press("Enter");
            await leave(page);
            await saved(page, 1);
            const [save] = await saves(page);
            assert.ok(
                /on (\*\*\[Monday 22 June\]\(https:\/\/example\.com\/menu\)\*\*|\[\*\*Monday 22 June\*\*\]\(https:\/\/example\.com\/menu\))\./.test(
                    save.markdown,
                ),
                save.markdown.slice(0, 160),
            );
        },
    },
    {
        name: "Edit as Markdown and back",
        async run(page, phone) {
            const reader = await received(page);
            await at(page, "one photo wall.|");
            await page.keyboard.type(" Cake!");
            await page.keyboard.press("Enter");
            await page.keyboard.press("Enter");
            if (phone) {
                await button(page.getByRole("toolbar", { name: "Format" }), "Add").click();
                await page.locator(".mn_DocBlocks").getByText("Edit as Markdown").click();
            } else {
                await page.keyboard.type("/edit");
                await page.keyboard.press("Enter");
            }
            const window = page.getByRole("dialog", { name: `Edit ${title}` });
            const field = window.getByRole("textbox", { name: "Markdown source", exact: true });
            await expect(field).toHaveValue(/one photo wall\. Cake!/);
            assert.ok(!(await field.inputValue()).includes("/edit"));
            await field.fill((await field.inputValue()).trimEnd() + "\n\n## After\n\nRest.\n");
            await button(window, "Save").click();
            await expect(window).toHaveCount(0);
            await expect(page.locator(PAGE).getByRole("heading", { name: "After" })).toBeVisible();
            await at(page, "Rest.|");
            await page.keyboard.type(" Well.");
            await leave(page);
            await expect.poll(async () => (await saves(page)).at(-1).markdown).toMatch(/Rest\. Well\.\n$/);
            await expect(button(reader, "View unsent text")).toHaveCount(0);
        },
    },
    {
        name: "a save that fails",
        async run(page) {
            const reader = await received(page);
            await tell(page, "fixture-doc-share", "edit-error-peer_unreachable");
            await at(page, "Doors open at 8.|");
            await page.keyboard.type(" Rain or shine.");
            await leave(page);
            await expect(reader.getByRole("alert").filter({ hasText: "Not saved" })).toBeVisible();
            await expect(page.locator(PAGE)).toContainText("Rain or shine.");
            await button(reader, "retry").click();
            await expect(reader.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
            assert.ok((await saves(page)).at(-1).markdown.includes("Rain or shine."));
        },
    },
    {
        name: "words left unsaved come back",
        async run(page, _phone, url) {
            await received(page);
            await tell(page, "fixture-doc-share", "edit-error-peer_unreachable");
            await at(page, "Doors open at 8.|");
            await page.keyboard.type(" Rain or shine.");
            await expect.poll(() => page.evaluate(() => localStorage.getItem("matron.doc-edits"))).toContain("shine.");
            await page.evaluate((url) => history.replaceState(null, "", url), url);
            await page.reload();
            await page.waitForFunction(() => document.documentElement.dataset.ready);
            await received(page);
            await expect(page.locator(PAGE)).toContainText("Rain or shine.");
            await expect.poll(async () => (await saves(page)).at(-1)?.markdown ?? "").toContain("Rain or shine.");
        },
    },
    {
        name: "who may only comment",
        async run(page) {
            const reader = await received(page);
            await tell(page, "fixture-doc-share", "comment-only");
            await expect(page.locator(PAGE)).toHaveCount(0);
            await page.evaluate(choose, [".mn_DocPage", "|the photo wall.", "the photo wall|."]);
            const bar = page.getByRole("toolbar", { name: "Selected text" });
            await button(bar, "Comment").click();
            await reader.getByRole("textbox", { name: "Comment", exact: true }).fill("Which wall?");
            await button(reader, "Send comment").click();
            await expect.poll(async () => (await requests(page, "POST", "/threads")).length).toBe(1);
            assert.deepEqual(await saves(page), []);
        },
    },
    {
        name: "the owner types in the panel",
        mode: "edit-shared",
        async run(page, phone) {
            await page.locator(".mn_DocCard").click();
            await page.locator(PAGE).waitFor();
            await expect(button(page, "Edit")).toHaveCount(0);
            await expect(page.locator(PAGE)).toContainText("Working notes");
            await at(page, "Doors open at 8.|");
            await page.keyboard.type(" Sharp.");
            await sizes(page, phone, ".mn_DocBar button");
            await leave(page);
            await saved(page, 1);
            const [save] = await saves(page);
            assert.equal(typeof save.base_version, "number");
            assert.ok(save.markdown.includes("Doors open at 8. Sharp."));
            assert.ok(save.markdown.includes("[Working notes](file:///example/notes)"), "a private link stays");
            await expect(page.locator(".mn_DocsVersion")).toContainText(/Saved|You/);
        },
    },
];

let total = 0;
let broken = 0;
try {
    for (const [name, engine, phone, theme] of [
        ["iPhone, WebKit", webkit, true, "light"],
        ["phone, Chromium", chromium, true, "dark"],
        ["Mac, Chromium", chromium, false, "light"],
    ]) {
        const browser = await engine.launch();
        for (const check of checks.filter((check) => check.name.includes(only))) {
            total++;
            const url = `${base}/?screen=${check.screen ?? "chats"}&look.shell=new&look.chats=new&look.for-you=new&look.settings=new&theme=${theme}${check.screen ? "" : `&docs-share=${check.mode ?? "edit-received-card"}&edit-page=${check.query ?? ""}`}${phone && check.screen ? "&platform=iphone" : ""}`;
            const { page, context, errors, blocked } = await openPage(browser, {
                viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 },
                device: phone ? { ...devices["iPhone 13"], defaultBrowserType: undefined } : undefined,
                theme,
                url,
                prepare: (page) =>
                    page.addInitScript(() => {
                        window.requests = [];
                        window.addEventListener("fixture-doc-request", ({ detail }) => window.requests.push(detail));
                        window.addEventListener("fixture-doc-kept", ({ detail }) => (window.kept = detail.texts));
                    }),
            });
            try {
                await check.run(page, phone, url);
                assert.deepEqual([...errors, ...blocked], []);
            } catch (error) {
                broken++;
                console.error(`\n${check.name} (${name}):\n${error.message.split("\n").slice(0, 12).join("\n")}`);
                console.error(error.stack.split("\n").filter((line) => line.includes("docs-typing.mjs"))[0]);
            } finally {
                await context.close();
            }
        }
        await browser.close();
    }
} finally {
    server.close();
}
console.log(`docs-typing: ${total - broken} of ${total} as expected`);
if (broken) process.exitCode = 1;
