/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Settings → People. The reference was measured from the prototype's People page
 * at its web window widths and iPhone width, light and dark. Compare the rows
 * themselves rather than the enclosing Settings screen. Copy can wrap differently, so
 * text-dependent heights are not compared where the supported actions or server wording differ.
 *
 *   pnpm design:people --strict
 */
import { chromium } from "@playwright/test";
import { openPage, readJson, serve } from "./lib.mjs";

const reference = readJson("design/people-reference.json");
const NOW = Date.parse("2026-06-10T10:42:00Z");
const selectors = {
    contact: ".mn_People_contact",
    pending: '.mn_People_contact[data-tone="pending"]',
    avatar: ".mn_People_avatar",
    name: ".mn_People_name",
    address: ".mn_People_address",
    note: ".mn_People_note",
    connected: '[data-tone="connected"] .mn_People_status',
    pendingStatus: '[data-tone="pending"] .mn_People_status',
    blockedStatus: '[data-tone="blocked"] .mn_People_status',
    statusLine: ".mn_People_statusLine",
    more: ".mn_People_more",
    invite: ".mn_People_invite",
    linkIcon: ".mn_People_linkIcon",
    withdraw: ".mn_People_invite button",
    add: ".mn_People_way",
    addNote: ".mn_People_way small",
    makeLink: ".mn_People_way button",
    heading: ".mn_People_heading",
    group: ".mn_People_group",
    empty: ".mn_People_empty",
    emptyTitle: ".mn_People_empty strong",
    error: ".mn_People_error",
    retry: ".mn_People_error button",
    sheet: ".mn_PeopleSheet",
    sheetHead: ".mn_PeopleSheet .mj_NewSessionSheet_head",
    sheetFooter: ".mn_PeopleSheet .mj_UploadConfirm_actions",
    sheetButton: ".mn_PeopleSheet .mj_UploadConfirm_actions button",
    qr: ".mn_PeopleSheet .mj_QrCode",
    linkText: ".mn_PeopleSheet .mj_InviteLink_url",
    acceptDetails: ".mn_PeopleSheet .mj_AcceptInvite_details",
    acceptAvatar: ".mn_PeopleSheet .mn_People_who",
    removeScrim: ".mj_DeviceSheet_scrim:has(> .mn_PeopleRemove)",
    removeSheet: ".mn_PeopleRemove",
    removeTitle: ".mn_PeopleRemove .mj_UploadConfirm_title",
    removeBody: "#mn-contact-remove-body",
    removeFooter: ".mn_PeopleRemove .mj_UploadConfirm_actions",
    removeCancel: ".mn_PeopleRemove [data-autofocus]",
    removeButton: ".mn_PeopleRemove .mj_DeviceSheet_destructive",
};

let count = 0;
const failures = [];
function check(label, actual, expected) {
    count += 1;
    // Intrinsic button widths differ by a pixel with font rasterisation on the phone.
    const tolerance = / (withdraw|makeLink) w$/.test(label) ? 1 : 0.5;
    const matches = typeof expected === "number" ? Math.abs(actual - expected) <= tolerance : actual === expected;
    if (!matches) failures.push(`${label}: expected ${expected}, got ${actual}`);
}
// Type roles (docs/design-tokens.md): on a phone People is a secondary screen, so its names,
// invite ways and buttons are the 13px body and the lines under them 12px captions, smaller than
// the prototype by decision. Widths and heights that follow from the smaller text change with it.
const PHONE_ROLES = {
    contact: { font: "13px", line: "16.25px" },
    name: { font: "13px", line: "16.25px" },
    address: { font: "12px", line: "15px" },
    more: { font: "13px" },
    invite: { h: 51.046875, font: "13px" },
    linkIcon: { font: "13px" },
    withdraw: { w: 79, font: "13px" },
    add: { font: "13px", line: "16.25px" },
    addNote: { font: "12px", line: "15px" },
    makeLink: { w: 78, font: "13px" },
    removeTitle: { font: "15px", line: "19.5px" },
};
// One size per kind of thing across Settings (design:settings-sizes), over the prototype here too:
// buttons are 28px with the button radius, a row pads like every other Settings row and takes
// the body line height, and the notes under a name are 12px.
const SETTINGS_SIZES = {
    phone: {
        contact: { h: 67.78125, pad: "6px 12px", line: "18.2px" },
        pending: { h: 67.78125 },
        name: { line: "18.2px" },
        address: { line: "16.8px" },
        avatar: { line: "19.6px" },
        note: { font: "12px" },
        statusLine: { h: 16.8, line: "16.8px" },
        more: { w: 28, h: 28, rad: "8px" },
        invite: { h: 48.984375, pad: "6px 12px" },
        withdraw: { h: 28 },
        add: { pad: "6px 12px", line: "18.2px" },
        addNote: { line: "16.8px" },
        makeLink: { h: 28 },
        heading: { h: 40.390625, font: "11px" },
        empty: { pad: "16px 12px" },
        retry: { h: 28 },
    },
    wide: {
        contact: { h: 47.59375, line: "16.8px" },
        pending: { h: 66.390625 },
        name: { line: "16.8px" },
        avatar: { line: "16.8px" },
        note: { font: "12px" },
        more: { w: 28, h: 28, rad: "8px" },
        invite: { h: 47.59375 },
        withdraw: { rad: "8px" },
        add: { h: 47.59375, line: "16.8px" },
        addNote: { font: "12px", line: "16.8px" },
        makeLink: { rad: "8px" },
        heading: { h: 33.796875 },
        retry: { h: 28, font: "13px", pad: "0px 12px" },
    },
};
async function compare(page, key, names) {
    const expected = reference[key];
    const phone = key.startsWith("390-");
    for (const name of names) {
        if (!expected[name]) continue;
        const measured = await page
            .locator(selectors[name])
            .first()
            .evaluate((el) => {
                const c = getComputedStyle(el),
                    r = el.getBoundingClientRect();
                return {
                    w: r.width,
                    h: r.height,
                    font: c.fontSize,
                    weight: c.fontWeight,
                    line: c.lineHeight,
                    color: c.color,
                    bg: c.backgroundColor,
                    pad: c.padding,
                    gap: c.gap,
                    display: c.display,
                    rad: c.borderRadius,
                    align: c.alignItems === "flow-end" ? "flex-end" : c.alignItems,
                };
            });
        for (const [field, value] of Object.entries(expected[name]))
            check(
                `${key} ${name} ${field}`,
                measured[field],
                SETTINGS_SIZES[phone ? "phone" : "wide"][name]?.[field] !== undefined
                    ? SETTINGS_SIZES[phone ? "phone" : "wide"][name][field]
                    : phone && PHONE_ROLES[name]?.[field] !== undefined
                      ? PHONE_ROLES[name][field]
                      : name === "removeTitle" && field === "font"
                        ? "16px"
                        : name === "removeTitle" && field === "line"
                          ? "22px"
                          : value,
            );
    }
}

// Retry only a browser-process crash, never a measured mismatch or a page error.
const browserCrashed = (error) => /(?:Target|Page) crashed/i.test(String(error));

const { base, server } = await serve();
try {
    const widthArg = process.argv.find((arg) => arg.startsWith("--width="));
    const themeArg = process.argv.find((arg) => arg.startsWith("--theme="));
    for (const width of widthArg ? [Number(widthArg.split("=")[1])] : [1440, 1000, 390]) {
        for (const theme of themeArg ? [themeArg.split("=")[1]] : ["light", "dark"]) {
            const key = `${width}-${theme}`;
            for (let attempt = 0; ; attempt++) {
                const previousCount = count;
                const previousFailures = failures.length;
                const browser = await chromium.launch();
                try {
                    for (const state of ["list", "empty", "error", "warning"]) {
                        const { context, page, errors, blocked } = await openPage(browser, {
                            viewport: { width, height: 900 },
                            theme,
                            now: NOW,
                            url: `${base}/?screen=chats&list=1&theme=${theme}&look.shell=new&look.settings=new&people-settings=${state}`,
                        });
                        try {
                            if (width === 390) {
                                await page
                                    .locator('[data-testid="shell-tab-bar"]')
                                    .getByRole("button", { name: /^More/ })
                                    .click();
                                await page.locator(".mn_ShellMore_row", { hasText: "Settings" }).click();
                            } else {
                                await page.locator(".mj_NavRail_settings").click();
                            }
                            await page.locator(".mn_SettingsScreen .mn_Settings").waitFor();
                            await page.locator('.mn_SetNav_item[data-group="people"]').click();
                            await page.locator(".mn_People").waitFor();
                            check(
                                `${key} pushed People header`,
                                (await page.locator(".mn_SetHead_title").textContent()) === "People" &&
                                    (await page.locator(".mn_SetScreenBack").isVisible()),
                                width === 390,
                            );
                            if (state === "list") {
                                await page.locator(selectors.contact).first().waitFor();
                                await compare(
                                    page,
                                    key,
                                    Object.keys(selectors).filter(
                                        (name) =>
                                            !name.startsWith("remove") &&
                                            ![
                                                "empty",
                                                "emptyTitle",
                                                "error",
                                                "retry",
                                                "sheet",
                                                "sheetHead",
                                                "sheetFooter",
                                                "sheetButton",
                                                "qr",
                                                "linkText",
                                                "acceptDetails",
                                                "acceptAvatar",
                                            ].includes(name),
                                    ),
                                );
                                check(
                                    `${key} phone status`,
                                    await page.locator(selectors.statusLine).first().isVisible(),
                                    width === 390,
                                );
                                check(
                                    `${key} status pill`,
                                    await page.locator(selectors.connected).isVisible(),
                                    width !== 390,
                                );
                                await page.locator(selectors.more).first().click();
                                check(
                                    `${key} row menu`,
                                    await page.getByRole("menuitem", { name: "Block" }).isVisible(),
                                    true,
                                );
                                await page.getByRole("menuitem", { name: "Remove", exact: true }).click();
                                const confirm = page.getByRole("alertdialog", { name: "Remove alice?" });
                                await confirm.waitFor();
                                // No prototype drawing yet: the reference uses the Settings Revoke
                                // sheet's typography, spacing and colours, with phone bottom placement.
                                if (width !== 1000) {
                                    await compare(
                                        page,
                                        key,
                                        Object.keys(selectors).filter((name) => name.startsWith("remove")),
                                    );
                                }
                                check(
                                    `${key} removal copy`,
                                    await page.locator(selectors.removeBody).textContent(),
                                    "You'll need a new invite to reconnect.",
                                );
                                check(
                                    `${key} cancel focused`,
                                    await page
                                        .locator(selectors.removeCancel)
                                        .evaluate((el) => el === document.activeElement),
                                    true,
                                );
                                check(
                                    `${key} confirmation placement`,
                                    await page.locator(selectors.removeSheet).evaluate((el) => {
                                        const r = el.getBoundingClientRect();
                                        return innerWidth < 600
                                            ? r.bottom === innerHeight
                                            : Math.abs((r.top + r.bottom) / 2 - innerHeight / 2) < 1;
                                    }),
                                    true,
                                );
                                await page.keyboard.press("Escape");
                                check(`${key} confirm closed`, await confirm.count(), 0);
                                check(`${key} contact retained`, await page.locator(selectors.contact).count(), 3);
                                await page.locator('[data-tone="pending"] .mn_People_more').click();
                                await page.getByRole("menuitem", { name: "Review invite…" }).click();
                                check(
                                    `${key} review`,
                                    await page.getByRole("button", { name: "Decline", exact: true }).isVisible(),
                                    true,
                                );
                                await page.keyboard.press("Escape");
                                await page.locator('[data-action="invite-remote"]').click();
                                await compare(page, key, ["sheet", "sheetHead", "sheetFooter", "sheetButton"]);
                                await page
                                    .locator(".mj_DeviceSheet")
                                    .getByRole("button", { name: "Make link" })
                                    .click();
                                await page.locator('svg[aria-label="Invite QR code"]').waitFor();
                                check(`${key} minted link`, await page.locator("[data-invite-link]").isVisible(), true);
                                await compare(page, key, ["qr", "linkText"]);
                                const link = await page.locator("[data-invite-link]").textContent();
                                await page.locator(".mj_DeviceSheet").getByRole("button", { name: "Done" }).click();
                                await page.locator('[data-action="paste-invite"]').click();
                                check(`${key} paste`, await page.locator(".mj_DeviceSheet input").isVisible(), true);
                                await page.locator(".mj_DeviceSheet input").fill(link);
                                await page
                                    .locator(".mj_DeviceSheet")
                                    .getByRole("button", { name: "Open", exact: true })
                                    .click();
                                await page.locator(".mj_AcceptInvite_details").waitFor();
                                await compare(page, key, ["acceptDetails", "acceptAvatar"]);
                                check(
                                    `${key} fingerprint`,
                                    await page.locator('[data-field="fingerprint"]').isVisible(),
                                    true,
                                );
                            } else if (state === "empty") {
                                await page.locator(selectors.empty).first().waitFor();
                                check(`${key} empty sections`, await page.locator(selectors.empty).count(), 2);
                                await compare(page, key, ["empty", "emptyTitle"]);
                            } else if (state === "error") {
                                await page.locator(selectors.error).waitFor();
                                await compare(page, key, ["error", "retry"]);
                                check(
                                    `${key} failed list does not claim an empty invite list`,
                                    await page.locator(".mn_People_invite").count(),
                                    0,
                                );
                                await page.locator(selectors.retry).click();
                                await page.locator(selectors.contact).first().waitFor();
                            } else {
                                const warning = page.locator(".mn_People_warning");
                                await warning.waitFor();
                                check(
                                    `${key} warning colour`,
                                    await warning.evaluate((el) => getComputedStyle(el).color),
                                    reference[key].pendingStatus.color,
                                );
                            }
                            check(`${key} ${state} page errors`, errors.length, 0);
                            // Signed-in startup asks for notify/coordinator; the fixture has no journal.
                            const unexpected = blocked.filter(
                                (url) =>
                                    ![
                                        "GET https://journal.example/notify",
                                        "GET https://journal.example/coordinator",
                                    ].includes(url),
                            );
                            check(
                                `${key} ${state} unexpected requests: ${unexpected.join(", ")}`,
                                unexpected.length,
                                0,
                            );
                        } catch (error) {
                            if (browserCrashed(error)) throw error;
                            failures.push(`${key} ${state}: ${error.message}`);
                        } finally {
                            await context.close();
                        }
                    }
                    console.log(`checked ${key}`);
                    break;
                } catch (error) {
                    if (!browserCrashed(error) || attempt >= 2) throw error;
                    count = previousCount;
                    failures.length = previousFailures;
                    console.warn(`${key}: browser crashed; restarting the measurements`);
                } finally {
                    await browser.close();
                }
            }
        }
    }
} finally {
    server.close();
}
if (failures.length) {
    console.error(failures.join("\n"));
    console.error(`people: ${failures.length} of ${count} checks differ`);
    if (process.argv.includes("--strict")) process.exitCode = 1;
} else console.log(`people: ${count} checks match the references`);
