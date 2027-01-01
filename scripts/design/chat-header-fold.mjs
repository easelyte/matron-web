/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The header's action fold, including the live overflow menu.
 *
 * Desktop follows the approved header ladder (header-fit.ts): the meter columns leave at fixed
 * pane widths, then the items leave by priority until the title keeps 16ch and the subtitle fits.
 * The edge tables below are this harness's measurements of that rule on the fixtures (the long
 * title, the ladder usage), at one-pixel steps in a pane narrowed in a fixed 2000px window (wide enough that no pane overflows it).
 * Invariants hold at every width: Find, Session status and (on the Coordinator) Your requests stay
 * in the row; CPU and RAM never show there; the title never runs into the actions; the More menu
 * lists exactly the actions that have left, in the row's order, and updates while it is open.
 *
 * Regular phone chats reserve their action cells for Find and ⋯. The Coordinator also reserves
 * a cell for Your requests and folds the remaining actions as its measured clearance changes.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import { openPage, serve } from "./lib.mjs";

const strict = process.argv.includes("--strict");
const shots = process.env.FOLD_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const { server, base } = await serve();
const browser = await chromium.launch();
const failures = [];
let checked = 0;
const NOW = Date.parse("2026-06-10T10:42:00Z");

function check(name, actual, expected) {
    checked++;
    if (JSON.stringify(actual) !== JSON.stringify(expected))
        failures.push(`${name}: ${JSON.stringify(actual)} != ${JSON.stringify(expected)}`);
}
const settle = (page) =>
    page.evaluate(async () => {
        for (let i = 0; i < 5; i++) await new Promise(requestAnimationFrame);
    });

// The More menu's entry for each item that can leave the row, in the menu's order.
const MENU_ORDER = ["requests", "routines", "media", "gauge", "tasks", "mission", "rooms", "compact"];
const MENU_LABEL = {
    tasks: (text) => /^Tasks and decisions(?:\d+\+?)?$/.test(text),
    media: (text) => text === "Media, files & links",
    compact: (text) => text === "Compact context",
    rooms: (text) => text === "Rooms · 2",
    mission: (text) => text.startsWith("Mission #"),
    gauge: (text) => text === "Session status",
    requests: (text) => text === "Your requests",
    routines: (text) => text === "Routines",
};
const menuKey = (text) => Object.keys(MENU_LABEL).find((key) => MENU_LABEL[key](text)) ?? null;

// The narrowest header width that still shows each item. Rooms stay in the ⋯ menu, and the
// working folder is available in Developer mode.
const EDGES = {
    chat: {
        col2: 1000,
        col1: 860,
        compact: 414,
        media: 378,
        model: 342,
        box: 342,
        tasks: 342,
    },
    chatDev: {
        col2: 1000,
        col1: 860,
        compact: 475,
        media: 439,
        folder: 403,
        model: 342,
        box: 342,
        tasks: 342,
    },
    coordinator: {
        quiet: 508,
        media: 466,
        routines: 424,
        box: 382,
        tasks: 382,
    },
};
const FIXTURES = {
    // Developer mode adds the folder to the box and model on the subtitle.
    chatDev:
        "screen=chats&look.chats=new&look.shell=new&status=1&usage=1&taskBadge=1&ladder=1&title=long&mode=developer",
    chat: "screen=chats&look.chats=new&look.shell=new&status=1&usage=1&taskBadge=1&ladder=1&title=long",
    coordinator:
        "screen=chats&chat=c-coord&look.chats=new&look.shell=new&status=1&usage=1&taskBadge=1&mode=quiet&ladder=1",
};

// Everything the row shows and the More menu lists, read in the page.
async function readHeader(page) {
    return page.evaluate(() => {
        const header = document.querySelector(".mj_ChatHeader");
        const shown = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
        const hidden = [...header.querySelectorAll("[data-header-item]")]
            .filter((el) => el.hidden)
            .map((el) => el.dataset.headerItem);
        const controls = header.querySelector(".mj_HeaderControls");
        // The row's own buttons; the desktop menu is anchored inside the controls.
        const inRow = (el) => shown(el) && !el.closest(".mj_ConversationMenu, [role='menu']");
        const buttons = [...controls.querySelectorAll("button")].filter(inRow);
        const title = header.querySelector(".mj_ChatHeader_heading").getBoundingClientRect();
        const meta = header.querySelector(".mj_HeaderMeta").getBoundingClientRect();
        const first = [...controls.querySelectorAll("button, .mn_UsageGridSlot")]
            .filter(inRow)
            .map((el) => el.getBoundingClientRect().left);
        const menu = document.querySelector(".mj_ConversationMenu");
        return {
            width: Math.round(header.getBoundingClientRect().width),
            hidden: [...new Set(hidden)].sort(),
            fitted: header.matches("[data-fitted]") === !!header.querySelector("[data-header-item]"),
            labels: buttons.map((b) => b.getAttribute("aria-label")),
            usage: [...header.querySelectorAll(".mj_UsageLabel")].filter(shown).map((el) => el.textContent.trim()),
            overlap: Math.max(title.right, meta.right) - Math.min(...first),
            viewChoices: menu
                ? [...menu.querySelectorAll('[aria-label="Show"] [role="menuitemradio"]')]
                      .filter(shown)
                      .map((el) => el.textContent.trim())
                : [],
            menu:
                menu && shown(menu)
                    ? [...menu.querySelectorAll('[role="menuitem"]')].filter(shown).map((el) => el.textContent.trim())
                    : null,
        };
    });
}

function invariants(name, state, coordinator) {
    check(name + " Find in the row", state.labels.includes("Search in chat"), true);
    check(name + " Session status in the row", state.labels.includes("Session status"), true);
    if (coordinator) check(name + " Your requests in the row", state.labels.includes("Your requests"), true);
    check(
        name + " no CPU or RAM in the row",
        state.usage.filter((label) => /CPU|RAM/.test(label)),
        [],
    );
    check(name + " title clear of the actions", state.overlap <= 0.5, true);
    check(name + " data-fitted says whether the row holds fit items", state.fitted, true);
    if (state.menu) {
        check(
            name + " Quiet and Everything available exactly when the toggle folds",
            state.viewChoices,
            coordinator && !state.labels.includes("Quiet view") ? ["Quiet", "Everything"] : [],
        );
        const listed = state.menu.map(menuKey).filter(Boolean);
        // The Coordinator's Compact always lives in More, and so do a chat's Rooms.
        const moved = MENU_ORDER.filter(
            (key) =>
                state.hidden.includes(key) || (coordinator && key === "compact") || (!coordinator && key === "rooms"),
        );
        check(name + " menu lists exactly the moved actions", listed, moved);
    }
}

try {
    // Desktop ladder: the pane narrows one pixel at a time inside a 2000px window, and back.
    for (const theme of ["light", "dark"])
        for (const kind of ["chat", "chatDev", "coordinator"]) {
            const coordinator = kind === "coordinator";
            const { page, context } = await openPage(browser, {
                viewport: { width: 2000, height: 860 },
                now: NOW,
                theme,
                url: `${base}/?${FIXTURES[kind]}&theme=${theme}`,
            });
            await page.waitForSelector(".mj_ChatHeader");
            await page.evaluate(() => document.fonts.ready);
            const setWidth = async (width) => {
                await page.evaluate((width) => {
                    const body = document.querySelector(".mj_ChatView_body");
                    body.style.flex = "none";
                    body.style.width = `${width}px`;
                }, width);
                await settle(page);
            };
            if (coordinator) {
                const header = page.locator(".mj_ChatHeader");
                await setWidth(900);
                const routines = header.getByRole("button", { name: "Routines", exact: true });
                check(theme + " Routines is icon-only", await routines.textContent(), "");
                await routines.click();
                await page.getByRole("dialog", { name: "Routines", exact: true }).waitFor();
                await page.keyboard.press("Escape");
                await settle(page);
                check(
                    theme + " Routines restores focus",
                    await routines.evaluate((el) => el === document.activeElement),
                    true,
                );
                await setWidth(640);
                check(theme + " narrow Routines icon", await routines.isVisible(), true);
                const usage = header.getByRole("button", { name: "Session status", exact: true });
                await usage.click();
                const labels = await header.locator(".mn_UsageDetail_head > b").allTextContents();
                check(theme + " Coordinator context and 5-hour limit in Usage", labels.slice(0, 2), [
                    "Context",
                    "Session",
                ]);
                await page.keyboard.press("Escape");
            }
            const edges = EDGES[kind];
            const widths = [
                ...new Set([
                    1400,
                    1100,
                    900,
                    700,
                    600,
                    480,
                    420,
                    360,
                    ...Object.values(edges).flatMap((e) => [e, e - 1]),
                ]),
            ].sort((a, b) => b - a);
            const trigger = page.locator(".mj_ChatHeader").getByRole("button", { name: "Conversation actions" });
            for (const direction of ["shrink", "grow"]) {
                await setWidth(direction === "shrink" ? widths[0] : widths[widths.length - 1]);
                await trigger.click();
                let previous = null;
                for (const width of direction === "shrink" ? widths : widths.slice().reverse()) {
                    await setWidth(width);
                    // The menu stays open as the pane resizes and its list follows the row.
                    const state = await readHeader(page);
                    const name = `${theme} ${kind} ${direction} ${width}`;
                    check(name + " menu still open", Boolean(state.menu), true);
                    check(name + " header width", state.width, width);
                    const gone = Object.keys(edges)
                        .filter((key) => width < edges[key])
                        .sort();
                    check(name + " hidden", state.hidden, gone);
                    const meters =
                        width >= 1000 ? ["Context", "5h", "Week", "Fable"] : width >= 860 ? ["Context", "5h"] : [];
                    check(name + " meters", state.usage, coordinator ? [] : meters);
                    invariants(name, state, coordinator);
                    // Items leave in order: a narrower pane never shows something a wider one hid.
                    if (previous && direction === "shrink")
                        check(
                            name + " monotonic",
                            previous.every((key) => state.hidden.includes(key)),
                            true,
                        );
                    previous = state.hidden;
                }
                await page.keyboard.press("Escape");
            }
            await context.close();
        }

    // Narrow windows in the real layout: a stacked 640px window (Back in the row), and the
    // chat beside the Tasks side pane. Same invariants; the menu is checked open.
    for (const [label, kind, width, tasks] of [
        ["stacked 640", "chat", 640, false],
        ["stacked 640", "coordinator", 640, false],
        ["Tasks pane 1400", "chat", 1400, true],
        ["Tasks pane 1300", "coordinator", 1300, true],
    ]) {
        const coordinator = kind === "coordinator";
        const { page, context } = await openPage(browser, {
            viewport: { width, height: 860 },
            now: NOW,
            theme: "light",
            url: `${base}/?${FIXTURES[kind]}`,
        });
        await page.waitForSelector(".mj_ChatHeader");
        if (width <= 700)
            await page
                .locator(".mj_ChatsList .mj_ChatsRow, .mn_ChatRow")
                .first()
                .waitFor()
                .catch(() => {});
        if (tasks)
            await page
                .locator(".mj_ChatHeader")
                .getByRole("button", { name: /Tasks and decisions/ })
                .click();
        await settle(page);
        await page.locator(".mj_ChatHeader").getByRole("button", { name: "Conversation actions" }).click();
        const state = await readHeader(page);
        const name = `${kind} ${label} (header ${state.width})`;
        check(name + " menu open", Boolean(state.menu), true);
        invariants(name, state, coordinator);
        if (tasks) check(name + " narrow pane", state.width < 860, true);
        await context.close();
    }

    // At 600px the wide chat header can fit a model. At 599px the phone header keeps box and mission.
    for (const [width, wide] of [
        [600, true],
        [599, false],
    ]) {
        const { page, context } = await openPage(browser, {
            viewport: { width, height: 860 },
            now: NOW,
            theme: "light",
            url: base + "/?screen=chats&look.chats=new&look.shell=new&status=1&usage=1&title=short&header=reference",
        });
        await page.waitForSelector(".mj_ChatHeader");
        await settle(page);
        const header = await page.evaluate(() => {
            const el = document.querySelector(".mj_ChatHeader");
            const drawn = (child) =>
                getComputedStyle(child).display !== "none" && child.getBoundingClientRect().width > 0;
            const model = el.querySelector(".mn_ChatMeta_box + .mn_ChatMeta_model");
            return {
                avatar: Boolean(el.querySelector(":scope > .mn_ChatAvatar")),
                model: Boolean(model && drawn(model)),
                tracks: getComputedStyle(el).gridTemplateColumns.split(" ").length,
                children: [...el.children].filter(drawn).length,
            };
        });
        // The row has one status entry across the breakpoint: the desktop gauge or the phone menu's Session status.
        await page.getByRole("button", { name: "Conversation actions", exact: true }).click();
        const gauge = await page
            .locator(".mj_ChatHeader .mj_HeaderControls")
            .getByRole("button", { name: "Session status", exact: true })
            .count();
        const menuStatus = await page
            .locator('.mj_ConversationMenu [role="menuitem"]')
            .evaluateAll(
                (items) => items.filter((el) => /^(Usage|Session status)$/.test(el.textContent.trim())).length,
            );
        check(`${width} Session status once (row ${gauge}, menu ${menuStatus})`, gauge + menuStatus, 1);
        check(`${width} no avatar without a picture`, header.avatar, false);
        check(`${width} model next to the box`, header.model, wide);
        check(`${width} a grid track for each drawn child`, header.tracks, header.children);
        await context.close();
    }

    const layouts = [
        {
            name: "chat",
            tasksCount: "1",
            fixture: "status=1&usage=1&title=short&header=reference&taskBadge=1",
            widths: [320, 390, 430, 599],
            edges: [],
            actions: [],
            alwaysInMenu: ["Media", "Session status", "Tasks and decisions", "Rooms · 2", "Compact context"],
        },
        {
            name: "Quiet Coordinator",
            tasksCount: "3",
            fixture: "chat=c-coord&quietreq=menu&mode=quiet&status=1&usage=1&taskBadge=1",
            // Find and Your requests stay inline down to 320px. Quiet keeps Compact in the menu.
            widths: [320, 359, 390, 430, 448, 486, 599],
            edges: [320, 430, 448, 486],
            actions: ["Your requests", "Media", "Session status", "Tasks and decisions"],
            alwaysInMenu: ["Compact context"],
        },
    ];
    const buttonLabels = {
        "Your requests": "Your requests",
        Media: "Media, files and links",
        "Session status": "Session status",
        "Tasks and decisions": "Tasks and decisions",
        "Compact context": "Compact conversation",
    };
    for (const theme of ["light", "dark"]) {
        for (const { name, tasksCount, fixture, widths, edges, actions, alwaysInMenu } of layouts) {
            const { page, context } = await openPage(browser, {
                viewport: { width: widths[0], height: 860 },
                now: NOW,
                theme,
                url: `${base}/?screen=chats&look.chats=new&look.shell=new&${fixture}&theme=${theme}`,
            });
            const header = page.locator(".mj_ChatHeader");
            const trigger = header.getByRole("button", { name: "Conversation actions" });
            const menu = page.locator("body > .mj_ConversationMenu.mj_HeaderMenu_portal");
            const menuOrder =
                name === "chat"
                    ? alwaysInMenu
                    : ["Your requests", "Media", "Session status", "Tasks and decisions", "Compact context"];
            const controls = ".mj_HeaderControls :is(.mj_IconButton, .mj_CompactButton):visible";
            const visible = () =>
                header
                    .locator(controls)
                    .evaluateAll((buttons) =>
                        buttons.map((button) => button.getAttribute("aria-label")?.replace(/, \d+ need you$/, "")),
                    );
            await settle(page);
            await trigger.click();
            for (const width of [...widths, ...widths.slice().reverse()]) {
                await page.setViewportSize({ width, height: 860 });
                await settle(page);
                const label = `${theme} phone ${name} ${width}`;
                const shown = actions.filter((_, i) => width >= edges[i]);
                const bar = ["Search in chat", ...shown.map((action) => buttonLabels[action]), "Conversation actions"];
                if (!(await menu.isVisible())) await trigger.click();
                check(label + " header width", Math.round((await header.boundingBox()).width), width);
                check(label + " bar", await visible(), bar);
                const items = (await menu.locator('[role="menuitem"]:visible').allTextContents()).map((text) =>
                    text.trim(),
                );
                const expected = menuOrder.filter(
                    (action) => alwaysInMenu.includes(action) || (actions.includes(action) && !shown.includes(action)),
                );
                check(
                    label + " menu",
                    items
                        .map((text) => (MENU_LABEL.tasks(text) ? "Tasks and decisions" : text))
                        .filter((text) => menuOrder.includes(text)),
                    expected,
                );
                const tasksFolded = !shown.includes("Tasks and decisions");
                const badge = ".mj_TrackerNeedsYouBadge";
                check(
                    label + " Tasks indicator on ⋯",
                    await trigger.locator(badge).allTextContents(),
                    tasksFolded ? [tasksCount] : [],
                );
                check(
                    label + " Tasks badge in the menu",
                    await menu.locator(".mn_HeaderTasksItem " + badge).allTextContents(),
                    tasksFolded ? [tasksCount] : [],
                );
                check(
                    label + " inline Tasks badge",
                    await header.locator(".mj_ChatTasksToggle:visible " + badge).allTextContents(),
                    tasksFolded ? [] : [tasksCount],
                );
                if (shots && name === "chat" && theme === "light") {
                    await menu.screenshot({ path: join(shots, `after-menu-${width}.png`) });
                    await trigger.click();
                    await page.mouse.move(0, 0);
                    await header.screenshot({ path: join(shots, `after-${width}.png`) });
                    await trigger.click();
                }
            }
            await context.close();
        }
    }
    const coordinator = await openPage(browser, {
        viewport: { width: 448, height: 860 },
        now: NOW,
        theme: "light",
        url: `${base}/?screen=chats&look.chats=new&look.shell=new&${layouts[1].fixture}`,
    });
    const usage = coordinator.page
        .locator(".mj_HeaderControls")
        .getByRole("button", { name: "Session status", exact: true });
    const focused = (locator) => locator.evaluate((el) => el === document.activeElement);
    const coordinatorOverflow = coordinator.page.getByRole("button", { name: "Conversation actions", exact: true });
    await usage.focus();
    await coordinator.page.setViewportSize({ width: 320, height: 860 });
    await settle(coordinator.page);
    check("Usage folds when the focused inline button no longer fits", await usage.isVisible(), false);
    check("focus moves to ⋯ when the inline button folds", await focused(coordinatorOverflow), true);
    await coordinator.page.setViewportSize({ width: 448, height: 860 });
    await settle(coordinator.page);
    await usage.press("Enter");
    const status = coordinator.page.getByRole("dialog", { name: "Session status" });
    await status.waitFor();
    await coordinator.page.setViewportSize({ width: 320, height: 860 });
    await settle(coordinator.page);
    check("Usage folds while the sheet is open", await usage.isVisible(), false);
    await status.getByRole("button", { name: "Close", exact: true }).click();
    check("Usage returns focus to ⋯ after folding", await focused(coordinatorOverflow), true);
    await coordinatorOverflow.press("Enter");
    const routinesEntry = coordinator.page.getByRole("menuitem", { name: "Routines", exact: true });
    await routinesEntry.press("Enter");
    const phoneRoutines = coordinator.page.getByRole("dialog", { name: "Routines", exact: true });
    await phoneRoutines.getByRole("button", { name: "Close", exact: true }).click();
    await phoneRoutines.waitFor({ state: "detached" });
    await settle(coordinator.page);
    check("folded Routines returns focus to ⋯ on phone", await focused(coordinatorOverflow), true);
    await coordinator.context.close();

    const { page, context } = await openPage(browser, {
        viewport: { width: 320, height: 860 },
        now: NOW,
        theme: "light",
        url: `${base}/?screen=chats&look.chats=new&look.shell=new&look.tasks=new&${layouts[0].fixture}`,
    });
    const overflow = page.getByRole("button", { name: "Conversation actions", exact: true });
    await overflow.press("Enter");
    await page.getByRole("menuitem", { name: "Media", exact: true }).press("Enter");
    const media = page.getByRole("dialog", { name: "Media, files and links" });
    await media.getByRole("tab", { name: "Media" }).waitFor();
    check("folded Media takes focus on keyboard open", await focused(media.getByRole("tab", { name: "Media" })), true);
    await page.keyboard.press("Escape");
    await media.waitFor({ state: "detached" });
    check("folded Media returns focus to ⋯", await focused(overflow), true);
    await overflow.press("Enter");
    await page.getByRole("menuitem", { name: "Session status", exact: true }).press("Enter");
    const phoneStatus = page.getByRole("dialog", { name: "Session status" });
    await phoneStatus.getByRole("button", { name: "Close", exact: true }).click();
    await phoneStatus.waitFor({ state: "detached" });
    check("folded Usage returns focus to ⋯", await focused(overflow), true);
    await overflow.press("Enter");
    await page.getByRole("menuitem", { name: /Tasks and decisions/ }).press("Enter");
    const tasks = page.locator(".mj_ChatTasks");
    await tasks.locator(".mj_ChatTasks_close").waitFor();
    await settle(page);
    check(
        "folded Tasks takes focus on keyboard open",
        await tasks.evaluate((el) => el.contains(document.activeElement)),
        true,
    );
    await page.keyboard.press("Escape");
    await tasks.waitFor({ state: "detached" });
    check("folded Tasks returns focus to ⋯", await focused(overflow), true);
    await context.close();
} finally {
    await browser.close();
    server.close();
}

for (const failure of failures) console.log(failure);
console.log(`chat-header-fold: ${checked - failures.length}/${checked} checks pass`);
if (strict && failures.length) process.exitCode = 1;
