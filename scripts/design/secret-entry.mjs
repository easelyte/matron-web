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
import { DESIGN, openPage, readJson, serve } from "./lib.mjs";

const { server, base } = await serve();
const shots = ".superpowers/secret-entry";
fs.mkdirSync(shots, { recursive: true });

const now = Date.parse(readJson(path.join(DESIGN, "fixtures/for-you/state-detail-question.json")).clock.now);
const fixture = `${base}/?screen=for-you&state=detail-question&look.shell=new&look.for-you=new`;
const cases = {
    opening: "Opening the request…",
    ready: "Webhook secret",
    multiline: "Signing configuration",
    sending: "Sending…",
    sent: "Sent securely to box-a.example.com.",
    retry: "Couldn't reach the box that asked. Check your connection and try again.",
    toolarge: "That value is too big to send. Give the agent a file path instead.",
    answered: "This secret has already been sent, on this or another device.",
    expired: "This request has expired. Ask the agent to request it again.",
};
const sheet = (page) => page.locator(".mn_Sheet_scrim").filter({ has: page.locator(".mn_Sheet_title") });
const value = "  fixture-webhook-value  ";

async function capture(browser) {
    for (const [platform, width, height] of [
        ["desktop", 1440, 900],
        ["phone", 390, 844],
    ]) {
        for (const theme of ["light", "dark"]) {
            for (const [state, copy] of Object.entries(cases)) {
                const { page, context, errors, blocked } = await openPage(browser, {
                    viewport: { width, height },
                    theme,
                    now,
                    url: `${fixture}&secret=${state}&theme=${theme}`,
                });
                try {
                    const dialog = sheet(page);
                    await dialog.getByText(copy, { exact: true }).waitFor();
                    if (state === "opening") await dialog.getByRole("button", { name: "Cancel" }).waitFor();
                    if (state === "ready") {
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

async function checkOtherEntrypoints(browser) {
    for (const surface of ["tasks", "preview"]) {
        const { page, context, errors, blocked } = await openPage(browser, {
            viewport: { width: 1440, height: 900 },
            theme: "light",
            now: Date.parse("2026-06-10T10:42:00Z"),
            url:
                `${base}/?screen=chats&look.shell=new&look.chats=new&look.tasks=new&secret=ready&secret-manual=1&` +
                (surface === "tasks" ? "taskList=1" : "itemPanel=1"),
        });
        try {
            if (surface === "tasks") {
                await page.locator(".mj_ChatTasksToggle").click();
                const tasks = page.locator(".mj_ChatTasks");
                await tasks.locator(".mj_TrackerItemRow").filter({ hasText: "Verify webhook events" }).click();
            } else {
                await page.locator('a[href="matron://item/21"]').first().click();
            }
            await page.getByRole("button", { name: "Enter secret", exact: true }).click();
            await sheet(page).getByRole("heading", { name: "Webhook secret" }).waitFor();
            assert.deepEqual(errors, []);
            assert.deepEqual(blocked, []);
        } finally {
            await context.close();
        }
    }
}

async function checkCors(browser) {
    const keys = fs.mkdtempSync(path.join(shots, "tls-"));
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
        if (mode !== "denied" && req.headers.origin === base) {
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
            res.end("<title>External secret form</title><form></form>");
        } else if (req.method === "GET") {
            if (answered) send(409, { code: "answered" });
            else send(200, { token: "fixture", label: "Webhook secret" });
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
    const url = `${fixture}&secret=ready&secret-manual=1&secret-viewer=${encodeURIComponent(origin)}`;
    const consoleMessages = [];
    const otherTraffic = [];
    async function open(context) {
        const page = await context.newPage();
        page.on("console", (message) => consoleMessages.push(message.text()));
        page.on("pageerror", (error) => consoleMessages.push(String(error)));
        page.on("request", (req) => {
            if (new URL(req.url()).origin !== origin) otherTraffic.push(req.url() + (req.postData() ?? ""));
        });
        await page.clock.setFixedTime(now);
        await page.goto(url);
        await page.getByRole("button", { name: "Enter secret", exact: true }).click();
        return page;
    }
    const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block" });
    try {
        await context.addCookies([
            { name: "fixtureCookie", value: "fixture", url: origin, secure: true, sameSite: "None" },
        ]);
        const first = await open(context);
        const second = await open(context);
        for (const page of [first, second]) {
            await sheet(page).locator('input[type="password"]').fill(value);
        }
        await first.bringToFront();
        // Filling just before Send also exercises visibility clearing in engines that background tabs.
        await sheet(first).locator('input[type="password"]').fill(value);
        await sheet(first).getByRole("button", { name: "Send", exact: true }).click();
        await sheet(first)
            .getByText(`Sent securely to ${new URL(origin).host}.`, { exact: true })
            .waitFor();
        await second.bringToFront();
        await sheet(second).locator('input[type="password"]').fill(value);
        await sheet(second).getByRole("button", { name: "Send", exact: true }).click();
        await sheet(second).getByText(cases.answered, { exact: true }).waitFor();
        const posts = received.filter((req) => req.method === "POST");
        assert.equal(posts.length, 2);
        for (const req of posts) assert.deepEqual(req.body, { token: "fixture", value });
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
        for (const page of [first, second]) {
            assert.equal(await sheet(page).locator("input").count(), 0);
            const stored = await page.evaluate(async () =>
                JSON.stringify({
                    local: { ...localStorage },
                    session: { ...sessionStorage },
                    caches: await caches.keys(),
                    body: document.body.innerHTML,
                    url: location.href,
                }),
            );
            assert.ok(!stored.includes(value.trim()));
        }

        mode = "ambiguous";
        answered = false;
        const retry = await open(context);
        await sheet(retry).locator('input[type="password"]').fill(value);
        await sheet(retry).getByRole("button", { name: "Send", exact: true }).click();
        await sheet(retry).getByText(cases.retry, { exact: true }).waitFor();
        await sheet(retry).getByRole("button", { name: "Send", exact: true }).click();
        await sheet(retry).getByText(cases.answered, { exact: true }).waitFor();
        assert.equal(received.filter((req) => req.method === "POST").length, 3);
        await retry.close();

        for (const scenario of ["denied", "html", "redirect"]) {
            mode = scenario;
            answered = false;
            const start = received.length;
            const page = await open(context);
            const link = sheet(page).getByRole("link", { name: "Open in browser", exact: true });
            await link.waitFor();
            assert.equal(await link.getAttribute("href"), href);
            assert.equal(await link.getAttribute("rel"), "noreferrer noopener");
            assert.equal(await sheet(page).locator("input").count(), 0);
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
            await page.close();
        }
        assert.ok(![...consoleMessages, ...otherTraffic].some((entry) => entry.includes(value.trim())));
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
        const browser = await engine.launch();
        try {
            if (engine === chromium) {
                await capture(browser);
                await checkOtherEntrypoints(browser);
            }
            await checkCors(browser);
            console.log(`Secret entry passed in ${engine.name()}.`);
        } finally {
            await browser.close();
        }
    }
} finally {
    server.close();
}
