/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Lists in the document editor, as a person sees them: each case by key, and by the browser's own edit with the key
 * events hidden, as from a phone's keyboard. After each one, undo has to bring the first text back.
 * `node scripts/design/docs-lists.mjs [part of a case's name]`
 */

import { chromium, devices, webkit } from "@playwright/test";
import { choose } from "./docs-caret.mjs";
import { cases } from "./docs-list-cases.mjs";
import { openPage, serve } from "./lib.mjs";

const only = process.argv[2] ?? "";
const { server, base } = await serve();
const url = `${base}/?screen=chats&look.shell=new&look.chats=new&look.for-you=new&look.settings=new&theme=light&docs-share=edit-received-card&edit-page=`;
const PAGE = ".mn_DocPage .ProseMirror";

/** The page as lines of text with their list signs, and "|" at the caret. */
function outline(selector) {
    const root = document.querySelector(selector);
    const selection = getSelection();
    const lines = [];
    let line = { text: "" };
    const caret = (node, offset) => {
        if (selection.anchorNode === node && selection.anchorOffset === offset) line.text += "|";
        if (!selection.isCollapsed && selection.focusNode === node && selection.focusOffset === offset)
            line.text += "^";
    };
    const sign = (block) => {
        const item = block.closest("li");
        let depth = 0;
        for (let node = block.parentElement; node !== root; node = node.parentElement)
            if (node.matches("ul, ol")) depth++;
        const indent = "  ".repeat(Math.max(0, depth - 1));
        if (!item) return indent;
        if (item.querySelector("p") !== block) return indent + "  ";
        const list = item.parentElement;
        const box = item.querySelector("input");
        if (list.localName === "ol") return `${indent}${list.start + [...list.children].indexOf(item)}. `;
        if (box?.closest("li") === item) return indent + (box.checked ? "[x] " : "[ ] ");
        return indent + "- ";
    };
    const walk = (node) => {
        if (node.nodeType === Node.TEXT_NODE) {
            for (let index = 0; index <= node.data.length; index++) {
                caret(node, index);
                line.text += node.data[index] ?? "";
            }
            return;
        }
        if (node.matches("input, br, .mj_CodeBlock_header")) return;
        if (node.matches("p, h1, h2, h3, td, th, pre")) lines.push((line = { text: sign(node) }));
        node.childNodes.forEach((child, index) => {
            caret(node, index);
            walk(child);
        });
        caret(node, node.childNodes.length);
    };
    walk(root);
    return lines.map(({ text }) => text).join("\n");
}
async function run(browser, phone, hidden, check) {
    // No frozen clock: the editor tells one Enter from the next by the time between them.
    const { page, context, errors } = await openPage(browser, {
        viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 },
        device: phone ? { ...devices["iPhone 13"], defaultBrowserType: undefined } : undefined,
        theme: "light",
        url: url + encodeURIComponent(check.md),
        prepare: (page) =>
            page.addInitScript((hidden) => {
                window.saves = [];
                window.addEventListener("fixture-doc-request", ({ detail }) => {
                    if (detail.method === "PUT") window.saves.push(detail.body.markdown);
                });
                if (!hidden) return;
                for (const type of ["keydown", "keypress", "keyup"])
                    window.addEventListener(
                        type,
                        (event) => {
                            const typing = event.target.closest?.(".ProseMirror") && !event.metaKey && !event.ctrlKey;
                            if (typing) event.stopImmediatePropagation();
                        },
                        true,
                    );
            }, hidden),
    });
    const wrong = [];
    const saved = async () => {
        await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
        await page.waitForTimeout(80);
        return page.evaluate((first) => window.saves.at(-1) ?? first, check.md);
    };
    try {
        await page.getByRole("button", { name: /Sam commented on/ }).click();
        await page.getByRole("button", { name: "Close comments" }).click();
        await page.locator(PAGE).waitFor();
        for (const step of check.do) {
            if (step.at || step.select) {
                await page.evaluate(choose, [PAGE, ...(step.select ?? [step.at])]);
                await page.waitForTimeout(60);
            } else if (step.type) await page.keyboard.type(step.type);
            else if (phone && step.tap) await page.locator(".mn_DocBar").getByRole("button", { name: step.tap }).tap();
            else if (step.see !== undefined) {
                await page.waitForTimeout(150);
                const seen = await page.evaluate(outline, PAGE);
                if (seen !== step.see) wrong.push(`the page is\n${seen}\n  and should be\n${step.see}`);
            } else await page.keyboard.press(step.key);
        }
        await page.waitForTimeout(150);
        const file = await saved();
        if (check.file !== undefined && file !== check.file)
            wrong.push(`the file is\n${file}\n  and should be\n${check.file}`);
        if ((await page.locator(".mn_DocShare_bar").innerText()).includes("Not saved")) wrong.push("it is not saved");
        await page.locator(PAGE).focus();
        for (let index = 0; index < 12; index++) await page.keyboard.press("ControlOrMeta+z");
        await page.waitForTimeout(100);
        const back = await saved();
        if (back !== check.md) wrong.push(`undo leaves\n${back}`);
    } catch (error) {
        wrong.push(error.message.split("\n")[0]);
    }
    await context.close();
    return [...wrong, ...errors];
}

let total = 0;
let broken = 0;
for (const [name, engine, phone, hidden] of [
    ["WebKit phone, keys", webkit, true, false],
    ["WebKit phone, edits", webkit, true, true],
    ["Chromium, keys", chromium, false, false],
    ["Chromium, edits", chromium, false, true],
]) {
    const browser = await engine.launch();
    const waiting = cases.filter(
        (check) =>
            check.name.includes(only) && (phone || !check.phone) && !(check.needsKey && engine === webkit && hidden),
    );
    total += waiting.length;
    const work = async () => {
        for (let check = waiting.shift(); check; check = waiting.shift()) {
            const wrong = await run(browser, phone, hidden, check);
            if (!wrong.length) continue;
            broken++;
            console.error(`\n${check.name} (${name}):\n${wrong.join("\n")}`);
        }
    };
    await Promise.all([work(), work(), work()]);
    await browser.close();
}
server.close();
console.log(`docs-lists: ${total - broken} of ${total} as expected`);
if (broken) process.exitCode = 1;
