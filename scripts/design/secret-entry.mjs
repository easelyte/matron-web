/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import https from "node:https";
import path from "node:path";
import { chromium, webkit } from "@playwright/test";
import { DESIGN, OUT, openPage, readJson, serve } from "./lib.mjs";

const { server, base } = await serve({ productionWorker: true });
const shots = path.join(OUT, "secret-entry");
fs.mkdirSync(shots, { recursive: true });

const now = Date.parse(readJson(path.join(DESIGN, "fixtures/for-you/state-detail-question.json")).clock.now);
const fixture = `${base}/?screen=for-you&state=detail-question&look.shell=new&look.for-you=new`;
const cases = {
    opening: "Opening the request…",
    masked: "Webhook signing secret",
    multiline: "TLS configuration",
    "no-metadata": "Paste or type the secret",
    sending: "Sending…",
    sent: "Sent securely to box-a.example.com.",
    "open-retry": "Couldn't reach the box that asked. Check your connection and try again.",
    "send-retry": "Couldn't reach the box that asked. Check your connection and try again.",
    "too-large": "That value is too big to send. Give the agent a file path instead.",
    answered: "This secret has already been sent, on this or another device.",
    expired: "This request has expired. Ask the agent to request it again.",
    "old-box": "This box can't take secrets from the app yet. Open the request in the browser instead.",
    redirect: "The box answered with a redirect, so nothing was sent. Open the request in the browser instead.",
    "http-error": "The box answered with an error (HTTP 400).",
};
const sheet = (page) => page.locator(".mn_Sheet_scrim").filter({ has: page.locator(".mn_Sheet_title") });
const value = "  fixture-webhook-value  ";
const longLabel = "Webhook signing secret for the example shop invoice events and production payment integration";

async function capture(browser) {
    for (const [platform, width, height] of [
        ["desktop", 1440, 900],
        ["phone", 390, 844],
    ]) {
        for (const theme of ["light", "dark"]) {
            for (const [state, copy] of Object.entries(cases)) {
                const longTitle = platform === "phone" && state === "masked";
                const { page, context, errors, blocked } = await openPage(browser, {
                    viewport: { width, height },
                    theme,
                    now,
                    url:
                        `${fixture}&secret-sheet=${state}&theme=${theme}` +
                        (longTitle ? `&secret-label=${encodeURIComponent(longLabel)}` : ""),
                });
                try {
                    const dialog = sheet(page);
                    await dialog.getByRole("heading", { name: "Enter secret", exact: true }).waitFor();
                    if (state === "no-metadata") {
                        await dialog.getByPlaceholder(copy).waitFor();
                        assert.equal(
                            await dialog.getByText("Agent’s explanation (not checked by the bridge)").count(),
                            0,
                        );
                        assert.equal(
                            await dialog.getByText("Only the first answer counts.", { exact: false }).count(),
                            0,
                        );
                    } else {
                        await dialog.getByText(longTitle ? longLabel : copy, { exact: true }).waitFor();
                    }
                    if (longTitle) {
                        const cancel = await dialog.getByRole("button", { name: "Cancel" }).boundingBox();
                        const heading = await dialog.getByRole("heading", { name: "Enter secret" }).boundingBox();
                        assert.ok(cancel.x + cancel.width <= heading.x, "Cancel has its own header column");
                        const title = dialog.locator(".mn_Sheet_body").getByText(longLabel, { exact: true });
                        assert.ok(
                            await title.evaluate((node) => {
                                const range = document.createRange();
                                range.selectNodeContents(node);
                                const lines = [...range.getClientRects()];
                                const body = node.parentElement.getBoundingClientRect();
                                return (
                                    getComputedStyle(node).userSelect === "text" &&
                                    lines.length > 1 &&
                                    lines.every(
                                        (line) =>
                                            line.top >= body.top &&
                                            line.bottom <= body.bottom &&
                                            line.left >= body.left &&
                                            line.right <= body.right,
                                    )
                                );
                            }),
                            "The full title wraps within the sheet body and can be selected",
                        );
                    }
                    if (state === "opening") await dialog.getByRole("button", { name: "Cancel" }).waitFor();
                    if (state === "masked") {
                        assert.equal(await dialog.locator("input").getAttribute("type"), "password");
                        assert.equal(
                            await dialog.locator("input").evaluate((node) => node === document.activeElement),
                            true,
                        );
                    }
                    if (state === "multiline") {
                        assert.equal(
                            await dialog
                                .locator("textarea")
                                .evaluate((node) => getComputedStyle(node).getPropertyValue("-webkit-text-security")),
                            "disc",
                        );
                    }
                    if (state === "sending") {
                        assert.equal(await dialog.getByRole("button", { name: "Cancel" }).isDisabled(), true);
                        await page.keyboard.press("Escape");
                        assert.equal(await dialog.isVisible(), true);
                    }
                    await page.screenshot({ path: path.join(shots, `${platform}--${theme}--${state}.png`) });
                    assert.deepEqual(errors, []);
                    assert.deepEqual(blocked, []);
                } finally {
                    await context.close();
                }
            }
        }
    }
}

async function checkGatesAndSend(browser) {
    for (const gate of [
        "closed",
        "task",
        "human",
        "shared",
        "no-origin",
        "wrong-label",
        "wrong-title",
        "body-only",
        "http",
        "no-host",
        "untrusted",
        "short",
        "no-token",
        "credentials",
        "first-link",
    ]) {
        const { page, context, errors, blocked } = await openPage(browser, {
            viewport: { width: 390, height: 844 },
            theme: "light",
            now,
            url: `${fixture}&secret-gate=${gate}`,
        });
        try {
            await page
                .getByRole("heading", { name: "Send the example shop webhook signing secret", exact: true })
                .waitFor();
            assert.equal(await page.getByRole("button", { name: "Enter secret", exact: true }).count(), 0, gate);
            assert.equal(await page.getByRole("dialog").count(), 0, gate);
            assert.deepEqual(errors, []);
            assert.deepEqual(blocked, []);
        } finally {
            await context.close();
        }
    }

    for (const outcome of ["send-retry", "answered", "expired"]) {
        const { page, context, errors, blocked } = await openPage(browser, {
            viewport: { width: 390, height: 844 },
            theme: "light",
            now,
            url: `${fixture}&secret-sheet=masked&secret-send=${outcome}`,
        });
        try {
            const dialog = sheet(page);
            const field = dialog.getByLabel("Paste or type the secret");
            await field.fill(value);
            await dialog.getByRole("button", { name: "Send", exact: true }).click();
            await dialog.getByText(cases[outcome], { exact: true }).waitFor();
            if (outcome === "send-retry") {
                assert.ok((await field.inputValue()) === value, "The field should retain the value for a retry");
                await dialog.getByRole("button", { name: "Send", exact: true }).click();
                await dialog.getByText(cases.sent, { exact: true }).waitFor();
            }
            assert.equal(await field.count(), 0);
            assert.deepEqual(errors, []);
            assert.deepEqual(blocked, []);
        } finally {
            await context.close();
        }
    }
}

async function checkOtherEntrypoints(browser) {
    for (const surface of ["tasks", "preview"]) {
        const { page, context, errors, blocked } = await openPage(browser, {
            viewport: { width: 1440, height: 900 },
            theme: "light",
            now: Date.parse("2026-06-10T10:42:00Z"),
            url:
                `${base}/?screen=chats&look.shell=new&look.chats=new&look.tasks=new&secret-sheet=masked&secret-manual=1&` +
                (surface === "tasks" ? "taskList=1" : "itemPanel=1"),
        });
        try {
            if (surface === "tasks") {
                await page.locator(".mj_ChatTasksToggle").click();
                const tasks = page.locator(".mj_ChatTasks");
                await tasks
                    .locator(".mj_TrackerItemRow")
                    .filter({ hasText: "Send the example shop webhook signing secret" })
                    .click();
            } else {
                await page.locator('a[href="matron://item/21"]').first().click();
            }
            await page.getByRole("button", { name: "Enter secret", exact: true }).click();
            await sheet(page).getByRole("heading", { name: "Enter secret", exact: true }).waitFor();
            await sheet(page).locator(".mn_Sheet_body").getByText(cases.masked, { exact: true }).waitFor();
            assert.deepEqual(errors, []);
            assert.deepEqual(blocked, []);
        } finally {
            await context.close();
        }
    }
}

async function checkBusyEscape(browser) {
    const { page, context, errors, blocked } = await openPage(browser, {
        viewport: { width: 1440, height: 900 },
        theme: "light",
        now: Date.parse("2026-06-10T10:42:00Z"),
        url:
            `${base}/?screen=chats&look.shell=new&look.chats=new&look.tasks=new` +
            "&secret-sheet=sending&secret-manual=1&secret-child=1&itemPanel=1&tap=1",
    });
    try {
        const child = page.getByRole("button", { name: "Back to parent" });
        await child.waitFor();
        await page.locator('a[href="matron://item/21"]').first().click();
        await page.getByRole("button", { name: "Enter secret", exact: true }).click();
        const dialog = sheet(page);
        await dialog.locator('input[type="password"]').fill(value);
        await dialog.getByRole("button", { name: "Send", exact: true }).click();
        const item = page.locator(".mn_ItemPreview");
        await page.keyboard.press("Escape");
        assert.ok(await dialog.isVisible());
        assert.ok(await item.isVisible());
        assert.ok(await child.isVisible());
        // An Esc that reaches the document must not close what is behind the busy sheet either:
        // the side panel waits for an open dialog, and the way back to the parent chat waits for
        // the side panel (one layer per press).
        await page.evaluate(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
        await page.waitForTimeout(300);
        assert.ok(await dialog.isVisible());
        assert.ok(await item.isVisible());
        assert.ok(await child.isVisible());
        assert.deepEqual(errors, []);
        assert.deepEqual(blocked, []);
    } finally {
        await context.close();
    }
}

async function checkCors(browser, engine) {
    const checkWorker = engine === "chromium";
    fs.mkdirSync(".superpowers", { recursive: true });
    const keys = fs.mkdtempSync(".superpowers/secret-entry-");
    const key = path.join(keys, "key.pem");
    const cert = path.join(keys, "cert.pem");
    execFileSync(
        "openssl",
        [
            "req",
            "-x509",
            "-newkey",
            "rsa:2048",
            "-nodes",
            "-days",
            "1",
            "-subj",
            "/CN=localhost",
            "-keyout",
            key,
            "-out",
            cert,
        ],
        { stdio: "ignore" },
    );

    const received = [];
    let mode = "allowed";
    let answered = false;
    const viewer = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, async (req, res) => {
        const receivedRequest = { method: req.method, headers: req.headers, path: req.url };
        received.push(receivedRequest);
        const send = (status, data) => {
            res.writeHead(status, { "content-type": "application/json" });
            res.end(JSON.stringify(data));
        };
        const preflight = req.headers["access-control-request-method"];
        const denyPost = mode === "deny-post" && preflight === "POST";
        if (mode !== "denied" && !denyPost && req.headers.origin === base) {
            res.setHeader("Access-Control-Allow-Origin", base);
            res.setHeader("Vary", "Origin");
        }
        res.setHeader("Cache-Control", "no-store");
        res.setHeader("Referrer-Policy", "no-referrer");
        if (req.method === "OPTIONS") {
            res.writeHead(204, {
                "Access-Control-Allow-Methods": req.headers["access-control-request-method"],
                "Access-Control-Allow-Headers": "Content-Type",
                // Exercise each method's preflight in engines that cache the header grant.
                "Access-Control-Max-Age": "0",
            });
            res.end();
        } else if (req.url !== "/secret?token=fixture") {
            send(404, {});
        } else if (req.headers.accept === "application/json" && mode === "redirect") {
            res.writeHead(307, { location: "/redirect-target" });
            res.end();
        } else if (req.headers.accept !== "application/json" || mode === "html") {
            res.writeHead(200, { "content-type": "text/html" });
            res.end('<title>External secret form</title><form><input type="password" name="value"></form>');
        } else if (req.method === "GET") {
            if (answered) send(409, { code: "answered" });
            else if (mode === "unavailable") send(502, {});
            else send(200, { token: "fixture", label: "Webhook signing secret" });
        } else if (req.method === "POST") {
            const chunks = [];
            for await (const chunk of req) chunks.push(chunk);
            receivedRequest.body = JSON.parse(Buffer.concat(chunks).toString());
            if (answered) send(409, { code: "answered" });
            else {
                answered = true;
                send(mode === "ambiguous" ? 502 : 200, { ok: true });
            }
        }
    });
    await new Promise((resolve) => viewer.listen(0, "127.0.0.1", resolve));
    const origin = `https://127.0.0.1:${viewer.address().port}`;
    const href = `${origin}/secret?token=fixture`;
    const url = `${fixture}&secret-sheet=masked&secret-manual=1&secret-viewer=${encodeURIComponent(origin)}`;
    const consoleMessages = [];
    const otherTraffic = [];
    async function preparePage() {
        const page = await context.newPage();
        page.on("console", (message) => consoleMessages.push(message.text()));
        page.on("pageerror", (error) => consoleMessages.push(String(error)));
        await page.clock.setFixedTime(now);
        await page.goto(url);
        if (checkWorker) {
            await page.waitForFunction(() => navigator.serviceWorker.controller?.state === "activated");
        }
        return page;
    }
    const enter = (page) => page.getByRole("button", { name: "Enter secret", exact: true }).click();
    async function open() {
        const page = await preparePage();
        await enter(page);
        return page;
    }
    const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "allow" });
    context.on("request", (req) => {
        if (new URL(req.url()).origin !== origin) {
            otherTraffic.push(JSON.stringify([req.url(), req.headers(), req.postData()]));
        }
    });
    async function checkForm(page) {
        await page.waitForURL(href);
        assert.ok(!(await page.locator("form input").inputValue()), "The browser form should open with an empty field");
        assert.equal(await page.title(), "External secret form");
        assert.deepEqual(await page.evaluate(() => [window.opener === null, document.referrer]), [true, ""]);
        const navigation = received.findLast(
            ({ method, headers }) => method === "GET" && headers.accept?.includes("text/html"),
        );
        assert.ok(navigation);
        assert.equal(navigation.headers.referer ?? "", "");
        await page.close();
    }
    try {
        if (checkWorker) {
            const bootstrap = await context.newPage();
            await bootstrap.goto(base);
            await bootstrap.evaluate(() => {
                void navigator.serviceWorker.register("/sw.js");
            });
            await bootstrap.waitForFunction(
                async () => (await navigator.serviceWorker.getRegistration())?.active?.state === "activated",
            );
            await bootstrap.close();
        }
        await context.addInitScript(
            ({ origin, value }) => {
                if (location.origin !== origin) return;
                document.addEventListener("fixture-fill-secret", ({ target }) => {
                    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(target, value);
                    target.dispatchEvent(new Event("input", { bubbles: true }));
                });
            },
            { origin: base, value },
        );
        // Snapshots include field values and raw viewer POST bodies. Record actions and console
        // events here, and check network payloads independently below.
        await context.tracing.start({ snapshots: false, screenshots: false });
        const fill = (page) =>
            sheet(page).locator('input[type="password"]').dispatchEvent("fixture-fill-secret", { bubbles: true });
        await context.addCookies([
            { name: "fixtureCookie", value: "fixture", url: origin, secure: true, sameSite: "None" },
        ]);
        const first = await open();
        const second = await open();
        assert.equal(context.pages().length, 2);
        for (const page of [first, second]) {
            await fill(page);
        }
        await first.bringToFront();
        // Filling just before Send also exercises visibility clearing in engines that background tabs.
        await fill(first);
        await sheet(first).getByRole("button", { name: "Send", exact: true }).click();
        await sheet(first)
            .getByText(`Sent securely to ${new URL(origin).hostname}.`, { exact: true })
            .waitFor();
        await second.bringToFront();
        await fill(second);
        await sheet(second).getByRole("button", { name: "Send", exact: true }).click();
        await sheet(second).getByText(cases.answered, { exact: true }).waitFor();
        const posts = received.filter((req) => req.method === "POST");
        assert.equal(posts.length, 2);
        for (const req of posts) {
            assert.ok(
                req.body.token === "fixture" && req.body.value === value && Object.keys(req.body).length === 2,
                "The viewer should receive only the fixture token and unchanged value",
            );
        }
        for (const method of ["GET", "POST"]) {
            assert.ok(
                received.some(
                    ({ headers }) =>
                        headers["access-control-request-method"] === method &&
                        headers["access-control-request-headers"] === "content-type",
                ),
            );
        }
        for (const req of received) {
            assert.equal(req.headers.origin, base);
            assert.equal(req.headers.cookie, undefined);
            assert.equal(req.headers.authorization, undefined);
            assert.equal(req.headers.referer, undefined);
        }

        mode = "ambiguous";
        answered = false;
        const retry = await open();
        await fill(retry);
        await sheet(retry).getByRole("button", { name: "Send", exact: true }).click();
        await sheet(retry).getByText(cases["send-retry"], { exact: true }).waitFor();
        await sheet(retry).getByRole("button", { name: "Send", exact: true }).click();
        await sheet(retry).getByText(cases.answered, { exact: true }).waitFor();
        assert.equal(received.filter((req) => req.method === "POST").length, 3);
        await retry.close();

        mode = "unavailable";
        answered = false;
        const openingRetry = await open();
        const openingDialog = sheet(openingRetry);
        await openingDialog.getByText(cases["open-retry"], { exact: true }).waitFor();
        assert.equal(context.pages().length, 3);
        await openingDialog.getByRole("link", { name: "Open in browser instead", exact: true }).waitFor();
        assert.equal(await openingDialog.locator("input").count(), 0);
        mode = "allowed";
        await openingDialog.getByRole("button", { name: "Try again", exact: true }).click();
        await openingDialog.locator(".mn_Sheet_body").getByText(cases.masked, { exact: true }).waitFor();
        assert.equal(context.pages().length, 3);
        await openingRetry.close();

        mode = "deny-post";
        answered = false;
        const startPost = received.length;
        const deniedPost = await open();
        await fill(deniedPost);
        const postDialog = sheet(deniedPost);
        await postDialog.getByRole("button", { name: "Send", exact: true }).click();
        await postDialog
            .getByText("Couldn't complete the request in the app. You can continue in the browser.")
            .waitFor();
        assert.equal(context.pages().length, 3);
        assert.equal(await postDialog.locator("input").count(), 0);
        const [postFallback] = await Promise.all([
            context.waitForEvent("page"),
            postDialog.getByRole("link", { name: "Open in browser instead", exact: true }).click(),
        ]);
        await checkForm(postFallback);
        const deniedTraffic = received.slice(startPost);
        assert.equal(
            deniedTraffic.filter((req) => req.method === "GET" && req.headers.accept === "application/json").length,
            2,
        );
        assert.ok(deniedTraffic.some(({ headers }) => headers["access-control-request-method"] === "POST"));
        assert.ok(deniedTraffic.every((req) => req.method !== "POST"));
        assert.ok(!JSON.stringify(deniedTraffic).includes(value.trim()));
        await deniedPost.close();

        for (const scenario of ["denied", "html", "redirect"]) {
            mode = scenario;
            answered = false;
            const start = received.length;
            const page = await open();
            const dialog = sheet(page);
            const state = scenario === "html" ? "old-box" : scenario === "redirect" ? "redirect" : "open-retry";
            await dialog.getByText(cases[state], { exact: true }).waitFor();
            assert.equal(context.pages().length, 3);
            await dialog.getByRole("button", { name: "Try again", exact: true }).waitFor();
            const link = dialog.getByRole("link", { name: "Open in browser instead", exact: true });
            assert.equal(await link.getAttribute("href"), href);
            assert.equal(await link.getAttribute("rel"), "noreferrer noopener");
            assert.equal(await dialog.locator("input").count(), 0);
            if (scenario === "denied") {
                assert.ok(received.slice(start).some((req) => req.method === "OPTIONS"));
                assert.ok(
                    !received
                        .slice(start)
                        .some((req) => req.method === "GET" && req.headers.accept === "application/json"),
                );
            }
            if (scenario === "redirect") {
                assert.ok(!received.slice(start).some((req) => req.path === "/redirect-target"));
            }
            const [fallback] = await Promise.all([context.waitForEvent("page"), link.click()]);
            await checkForm(fallback);
            await dialog.waitFor({ state: "detached" });
            await page.close();
        }
        for (const page of [first, second]) {
            assert.equal(await sheet(page).locator("input").count(), 0);
            const stored = await page.evaluate(async (inspectCache) => {
                const names = inspectCache ? await caches.keys() : [];
                const entries = [];
                for (const name of names) {
                    const cache = await caches.open(name);
                    for (const request of await cache.keys()) {
                        const response = await cache.match(request);
                        entries.push([
                            request.url,
                            [...request.headers],
                            response.url,
                            [...response.headers],
                            await response.text(),
                        ]);
                    }
                }
                if (inspectCache && (!names.some((name) => name.startsWith("matron-shell-")) || entries.length === 0)) {
                    throw new Error("Expected the active production shell cache to contain entries");
                }
                return JSON.stringify({
                    local: { ...localStorage },
                    session: { ...sessionStorage },
                    names,
                    entries,
                    body: document.body.innerHTML,
                    url: location.href,
                });
            }, checkWorker);
            assert.ok(!stored.includes(value.trim()));
        }
        assert.ok(![...consoleMessages, ...otherTraffic].some((entry) => entry.includes(value.trim())));
        const trace = path.join(keys, "trace.zip");
        await context.tracing.stop({ path: trace });
        const contents = execFileSync("unzip", ["-p", trace], { maxBuffer: 16 * 1024 * 1024 });
        assert.ok(contents.includes("Enter secret"));
        assert.ok(!contents.includes(value.trim()), "The exported trace contains the secret");
    } finally {
        try {
            await context.close();
        } finally {
            viewer.closeAllConnections();
            await new Promise((resolve) => viewer.close(resolve));
            fs.rmSync(keys, { force: true, recursive: true });
        }
    }
}

try {
    for (const engine of [chromium, webkit]) {
        const browser = await engine.launch(
            // The headless shell allows popups even without the flag. Use full Chromium here.
            engine === chromium ? { channel: "chromium", ignoreDefaultArgs: ["--disable-popup-blocking"] } : {},
        );
        try {
            if (engine === chromium) {
                await capture(browser);
                await checkGatesAndSend(browser);
                await checkOtherEntrypoints(browser);
                await checkBusyEscape(browser);
            }
            await checkCors(browser, engine.name());
            console.log(`Secret entry passed in ${engine.name()}.`);
        } finally {
            await browser.close();
        }
    }
} finally {
    server.close();
}
