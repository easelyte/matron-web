// Real update prompt and worker, two deployments on one origin and one live browser page.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import webpack from "webpack";
import { chromium, webkit } from "@playwright/test";

const dir = await mkdtemp(join(tmpdir(), "matron-sw-update-"));
const hashes = { A: "aaaa1111", B: "bbbb2222" };
let build = "A";
const requests = [];
let release;
const installing = new Promise((resolve) => (release = resolve));
let held = false;
let browser;
let server;
try {
    const compiler = webpack({
        mode: "production",
        entry: { main: "./scripts/design/fixtures/sw-update.tsx", sw: "./src/journal/sw.ts" },
        output: { path: dir, filename: "[name].js" },
        resolve: { extensions: [".tsx", ".ts", ".js"] },
        plugins: [
            new webpack.DefinePlugin({
                "process.env.OFFLINE_SHELL_OFF": JSON.stringify("0"),
                "process.env.PUBLIC_PATH": JSON.stringify("/"),
                "process.env.MATRON_FIXTURES": JSON.stringify("false"),
                "process.env.VERSION": JSON.stringify("test"),
            }),
        ],
        module: {
            rules: [
                { test: /\.[jt]sx?$/, exclude: /node_modules/, use: "babel-loader" },
                { test: /\.(?:css|pcss)$/, type: "asset/source" },
            ],
        },
    });
    await new Promise((resolve, reject) =>
        compiler.run((err, stats) => {
            compiler.close(() => {});
            if (err || stats.hasErrors()) reject(err || new Error(stats.toString({ errors: true })));
            else resolve();
        }),
    );
    const main = await readFile(join(dir, "main.js"), "utf8");
    const sw = await readFile(join(dir, "sw.js"), "utf8");
    const html = (id) => `<!doctype html><div id="root"></div><script src="/assets/main.${hashes[id]}.js"></script>`;
    server = createServer(async (req, res) => {
        const path = new URL(req.url, "http://localhost").pathname;
        requests.push({ url: req.url, dest: req.headers["sec-fetch-dest"] });
        res.setHeader("Cache-Control", "no-store");
        if (path === "/sw.js") {
            res.setHeader("Content-Type", "application/javascript");
            res.end(
                sw.replace(
                    "self.__MATRON_SHELL__",
                    JSON.stringify({
                        build,
                        files: ["./", `assets/main.${hashes[build]}.js`],
                    }),
                ),
            );
        } else if (path.startsWith("/assets/main.")) {
            const id = path.includes(hashes.A) ? "A" : "B";
            if (id === "B" && !held) {
                held = true;
                await installing;
            }
            res.setHeader("Content-Type", "application/javascript");
            res.end(`window.buildId=${JSON.stringify(id)};\n` + main);
        } else {
            res.setHeader("Content-Type", "text/html");
            res.end(html(build));
        }
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    browser = await (process.env.SW_UPDATE_BROWSER === "webkit" ? webkit : chromium).launch();
    const page = await browser.newPage();
    page.on("pageerror", (error) => console.error(error));
    page.on("console", (message) => {
        if (message.type() === "error") console.error(message.text());
    });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page
        .waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 10000 })
        .catch(async (error) => {
            console.error(
                await page.evaluate(async () => ({
                    build: window.buildId,
                    registration: (await navigator.serviceWorker.getRegistration())?.active?.state,
                    body: document.body.innerHTML,
                })),
            );
            throw error;
        });
    await page.waitForFunction(() => navigator.serviceWorker.controller && window.buildId === "A");
    // Advance the focus throttle without waiting five real minutes.
    await page.evaluate(() => {
        const now = Date.now;
        Date.now = () => now() + 6 * 60_000;
    });
    build = "B";
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.getByText("New version available").waitFor();
    // Delay B's precache until the user has clicked, exposing premature reloads.
    await page.evaluate(async () => {
        const registration = await navigator.serviceWorker.getRegistration();
        void registration.update();
    });
    const deadline = Date.now() + 10000;
    while (!held && Date.now() < deadline) await new Promise((r) => setTimeout(r, 25));
    assert(held, "B install reached its precache");
    const navigations = [];
    page.on("framenavigated", (frame) => {
        if (frame === page.mainFrame()) navigations.push(frame.url());
    });
    await page.getByRole("button", { name: "Reload" }).click();
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(navigations.length, 0, "Reload must wait for worker activation");
    release();
    await page.waitForFunction(() => window.buildId === "B");
    await page.waitForFunction(async () => {
        const names = await caches.keys();
        return (
            navigator.serviceWorker.controller?.state === "activated" &&
            names.includes("matron-shell-B") &&
            !names.includes("matron-shell-A")
        );
    });
    assert.equal(navigations.length, 1);
    console.log("PASS: one Reload activates B and runs build B in the same page");

    // Another installed app still running A, restored without any navigation or five-minute wait.
    build = "A";
    const resumed = await browser.newPage();
    await resumed.goto(`http://127.0.0.1:${server.address().port}/`);
    await resumed.waitForFunction(() => navigator.serviceWorker.controller && window.buildId === "A");
    // Model a suspended resident document, including the preceding pagehide.
    await resumed.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })));
    const before = requests.length;
    build = "B";
    const resumedNavigations = [];
    resumed.on("framenavigated", (frame) => {
        if (frame === resumed.mainFrame()) resumedNavigations.push(frame.url());
    });
    await resumed.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
    await resumed.getByText("New version available").waitFor({ timeout: 10000 });
    await resumed.waitForFunction(async () => !!(await navigator.serviceWorker.getRegistration())?.waiting);
    const resumeRequests = requests.slice(before);
    assert(
        resumeRequests.some((r) => r.url.startsWith("/index.html?") && r.dest !== "document"),
        "resume checks deployed HTML without navigation",
    );
    assert(
        resumeRequests.some((r) => r.url === "/sw.js"),
        "resume asks for an updated worker",
    );
    // More than the manual iOS fallback interval: detection must neither navigate nor delete A's shell.
    await new Promise((r) => setTimeout(r, 3200));
    assert.equal(await resumed.evaluate(() => window.buildId), "A");
    assert.equal(resumedNavigations.length, 0, "no navigation before Reload");
    assert(await resumed.evaluate(async () => (await caches.keys()).includes("matron-shell-A")));
    await resumed.getByRole("button", { name: "Reload" }).click();
    await resumed.waitForFunction(() => window.buildId === "B", null, { timeout: 10000 });
    assert.equal(resumedNavigations.length, 1, "one explicit Reload navigates once");
    console.log("PASS: persisted pageshow without navigation prompts; one Reload reaches B");
} finally {
    release?.();
    await browser?.close();
    server?.close();
    await rm(dir, { recursive: true, force: true });
}
