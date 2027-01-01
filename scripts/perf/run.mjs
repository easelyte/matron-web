/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Performance harness: seeds a local journal with a synthetic heavy account, serves the built
 * app in front of it and drives headless Chromium through the paths that get slow with real
 * use. Prints a table and writes JSON; with --budget, fails when a number is over budget.
 *
 *   pnpm build
 *   MATRON_JOURNAL_DIR=../matron-journal node scripts/perf/run.mjs [options]
 *
 * Options:
 *   --scale=full|ci       dataset size (default full)
 *   --data=DIR            keep the seeded journal in DIR and reuse it on the next run
 *   --only=a,b            run only these scenarios (bundle, cold, warm, switch, long, tracker,
 *                         stream, soak)
 *   --runs=N              repeat each timed scenario N times and report the median (default 3)
 *   --warm-runs=N         warm reloads to take the median of (default the larger of --runs and 9)
 *   --cpu=N               CPU throttling factor, as in DevTools (default 1)
 *   --latency=MS          add this much round-trip latency to every HTTP request, as a remote
 *                         journal would (default 0)
 *   --out=FILE            write the JSON result here (default perf-results.json)
 *   --budget=FILE         compare against a budget file and exit 1 on a breach
 *   --profile=DIR         save a CPU profile (.cpuprofile, opens in DevTools) per browser page
 *   --diagnostics=DIR     resource waterfall and Chrome layout/style counters per page
 *   --headed              show the browser
 *
 * See docs/perf.md for what each scenario measures.
 */

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { chromium } from "@playwright/test";

import { startJournal, login } from "./lib/journal.mjs";
import { seed, openSocket } from "./lib/seed.mjs";
import { serveApp } from "./lib/serve.mjs";
import { agentText, rng, DATASET_VERSION } from "./lib/dataset.mjs";

const args = Object.fromEntries(
    process.argv.slice(2).map((a) => {
        const [k, v] = a.replace(/^--/, "").split("=");
        return [k, v ?? true];
    }),
);
const ROOT = process.cwd();
const WEBAPP = path.join(ROOT, "webapp");
const SCALE = args.scale ?? "full";
const RUNS = Number(args.runs ?? 3);
// A warm reload takes well under a second, so it can afford more runs: one CI runner's noise
// swings a single reload by 100ms or more, and a median of three still trips the budget.
const WARM_RUNS = Number(args["warm-runs"] ?? Math.max(RUNS, 9));
const CPU = Number(args.cpu ?? 1);
const LATENCY = Number(args.latency ?? 0);
const PROFILE = args.profile ? path.resolve(String(args.profile)) : null;
const DIAGNOSTICS = args.diagnostics ? path.resolve(String(args.diagnostics)) : PROFILE;
let diagnosticsCount = 0;
let currentScenario = "";
let profileCount = 0;
const ONLY = args.only ? new Set(String(args.only).split(",")) : null;
const want = (name) => !ONLY || ONLY.has(name);
const log = (...a) => console.error("[perf]", ...a);

const median = (xs) => {
    const s = [...xs].sort((a, b) => a - b);
    return s.length ? s[Math.floor((s.length - 1) / 2)] : NaN;
};
const p95 = (xs) => {
    const s = [...xs].sort((a, b) => a - b);
    return s.length ? s[Math.min(s.length - 1, Math.ceil(s.length * 0.95) - 1)] : NaN;
};
const round = (x, d = 0) => (Number.isFinite(x) ? Number(x.toFixed(d)) : x);
const MB = (bytes) => round(bytes / 1048576, 1);
const KB = (bytes) => round(bytes / 1024, 1);

// ---------------------------------------------------------------- bundle

function bundleSizes() {
    const assets = path.join(WEBAPP, "assets");
    const html = fs.readFileSync(path.join(WEBAPP, "index.html"), "utf8");
    const assetFiles = fs.readdirSync(assets).filter((f) => /\.(m?js|css)$/.test(f));
    // pdf.js loads only when a PDF is opened, and neither of its two files is ours to trim: the
    // worker ships prebuilt and minified and the build only copies it, and the viewer chunk
    // ("pdf-viewer") is the pdf.js library plus the small module that drives it. Each has a budget
    // of its own, so pdf.js can neither hide growth in our code nor hand out its size as room for
    // it, and an upgrade that grows either file shows up by itself.
    const isPdfWorker = (f) => /^pdf\.worker\b.*\.mjs$/.test(f);
    const isPdfViewer = (f) => /^pdf-viewer\.[0-9a-f]+\.js$/.test(f);
    // The document editor loads when a document opens for typing: its page and controls ("docs-editor-page"),
    // then ProseMirror and the Markdown bridge ("docs-editor"). A budget of its own holds both.
    const isDocEditor = (f) => /^docs-editor(?:-page)?\.[0-9a-f]+\.(?:js|css)$/.test(f);
    const files = assetFiles.filter((f) => !isPdfWorker(f) && !isPdfViewer(f) && !isDocEditor(f));
    const pdfWorkerFiles = assetFiles.filter(isPdfWorker);
    const pdfViewerFiles = assetFiles.filter(isPdfViewer);
    const docEditorFiles = assetFiles.filter(isDocEditor);
    const entry = files.filter((f) => html.includes(f));
    // These interaction-only modules must not move back into the entry or the signed-in skins.
    // Check the production source maps, not minified symbol names or the chunk IDs (which change).
    const deferredModules = [
        "/src/journal/find-in-chat.tsx",
        "/src/journal/number-lookup.tsx",
        "/src/journal/PinDialogs.tsx",
        "/src/journal/files/preview/FilePreview.tsx",
        "/src/journal/SettingsSheet.tsx",
        "/src/journal/new/chats/YourRequests.tsx",
        "/src/journal/new/newsession/NewSessionSheetNew.tsx",
        "/src/journal/new/settings/SettingsLayout.tsx",
        "/src/journal/new/file-preview/ItemPreviewPanel.tsx",
        "/src/journal/new/file-preview/FilePreviewRoot.tsx",
        "/src/journal/new/docs/version-body.tsx",
    ];
    const jsSources = files
        .filter((f) => f.endsWith(".js"))
        .map((file) => ({
            file,
            sources: JSON.parse(fs.readFileSync(path.join(assets, `${file}.map`), "utf8")).sources,
        }));
    const startup = jsSources.filter(({ file }) => entry.includes(file) || /^(chats-skin|tasks-skin)\./.test(file));
    const eager = startup.flatMap(({ sources }) =>
        deferredModules.filter((module) => sources.some((source) => source.endsWith(module))),
    );
    if (eager.length) throw new Error(`Interaction-only modules in startup chunks: ${eager.join(", ")}`);
    // The PDF preview only paints pages to a canvas. pdf.js's annotation editor (its UI strings are
    // the `pdfjs-editor-` ids) is cut loose by the pdfjs-dist patch and must stay out of the build.
    const editorChunks = files.filter(
        (file) => file.endsWith(".js") && fs.readFileSync(path.join(assets, file), "utf8").includes("pdfjs-editor-"),
    );
    if (editorChunks.length) throw new Error(`pdf.js's annotation editor is in the bundle: ${editorChunks.join(", ")}`);
    // The app parses Markdown but never writes it: the serializer remark-gfm would bring has no use.
    const serializer = "/node_modules/mdast-util-to-markdown/lib/index.js";
    if (jsSources.some(({ sources }) => sources.some((source) => source.endsWith(serializer)))) {
        throw new Error(`The Markdown serializer is in the bundle: ${serializer}`);
    }
    // The editor's library stays out of every chunk that loads before a document opens for typing.
    const typing = jsSources.filter(({ sources }) => sources.some((source) => source.includes("/prosemirror-")));
    if (typing.length)
        throw new Error(`ProseMirror outside its own chunk: ${typing.map(({ file }) => file).join(", ")}`);
    // The async cache group keeps these modules in a single download, not a copy per sheet.
    const sharedModules = [
        "/src/journal/PinDialogs.tsx",
        "/src/journal/GoToNumberDialog.tsx",
        "/src/journal/fitting-placeholder.ts",
        "/src/journal/routine-draft.ts",
        "/src/journal/routines.ts",
        "/src/journal/ops/format.ts",
        "/src/journal/tracker/SearchPage.tsx",
        "/src/journal/tracker/ItemRow.tsx",
    ];
    for (const module of sharedModules) {
        const chunks = jsSources.filter(({ sources }) => sources.some((source) => source.endsWith(module)));
        if (chunks.length !== 1 || !/^shared-ui\./.test(chunks[0].file) || entry.includes(chunks[0].file)) {
            throw new Error(
                `Expected ${module} only in shared-ui, found: ${chunks.map(({ file }) => file).join(", ")}`,
            );
        }
    }
    // The new look's drawings and primitives are shared by its lazy screens: one copy, never in startup.
    for (const module of [
        "/src/journal/new/chats/titles.ts",
        "/src/journal/new/prototype-drawings.tsx",
        "/src/journal/new/prototype-icon.tsx",
        "/src/journal/new/primitives/primitives.tsx",
        "/src/journal/new/primitives/EmptyState.tsx",
        "/src/journal/new/primitives/ScreenEmpty.tsx",
        "/src/journal/new/shell/ListSplit.tsx",
        "/src/journal/tracker/detail-variant.ts",
    ]) {
        const chunks = jsSources.filter(({ sources }) => sources.some((source) => source.endsWith(module)));
        if (chunks.length !== 1 || !/^new-look-shared\./.test(chunks[0].file) || entry.includes(chunks[0].file)) {
            throw new Error(
                `Expected ${module} only in new-look-shared, found: ${chunks.map(({ file }) => file).join(", ")}`,
            );
        }
    }
    // Lazy tracker, preview, People and dialog screens must reuse the helpers already shipped.
    // Numeric chunk IDs are intentional; check source membership rather than a particular filename.
    for (const module of [
        "/src/journal/PasskeyPrompt.tsx",
        "/src/journal/PasskeySettings.tsx",
        "/src/journal/tracker/ItemDetail.tsx",
        "/src/journal/tracker/ItemAttachments.tsx",
        "/src/journal/new/chats/FileCard.tsx",
        "/src/journal/tracker/ApprovalKeySheet.tsx",
        "/src/journal/tracker/ItemSkin.tsx",
        "/src/journal/new/file-preview/place.ts",
        "/src/journal/new/shell/rail-icons.tsx",
        "/src/journal/new/composer-glyphs.tsx",
        "/src/journal/new/chats/NewVoiceRecordingBar.tsx",
        "/src/journal/files/preview/CodePreview.tsx",
        "/src/journal/files/preview/GenericPreview.tsx",
        "/src/journal/files/preview/ImagePreview.tsx",
        "/src/journal/files/preview/MarkdownPreview.tsx",
        "/src/journal/files/preview/MediaPreview.tsx",
        "/src/journal/files/preview/TooLargePreview.tsx",
        "/src/journal/files/preview/useAsyncResource.ts",
        "/src/journal/files/highlight.ts",
        "/src/journal/files/icons.ts",
        "/src/journal/files/previewKind.ts",
        "/src/journal/PeopleSettings.tsx",
        "/src/journal/contacts.ts",
        "/src/journal/handover-card.tsx",
        "/src/journal/people-card.tsx",
        "/src/journal/queued-release.ts",
        "/src/journal/QueuedReplyControls.tsx",
        "/src/journal/use-focus-trap.ts",
        "/src/journal/box-wake.ts",
        "/src/journal/new-session-ui.tsx",
    ]) {
        const chunks = jsSources.filter(({ sources }) => sources.some((source) => source.endsWith(module)));
        if (chunks.length !== 1 || entry.includes(chunks[0].file)) {
            throw new Error(
                `Expected one async copy of ${module}, found: ${chunks.map(({ file }) => file).join(", ")}`,
            );
        }
    }
    // Shared lazy styles must not be copied into every consuming screen or skin.
    const cssSources = files
        .filter((file) => file.endsWith(".css"))
        .map((file) => ({
            file,
            sources: JSON.parse(fs.readFileSync(path.join(assets, `${file}.map`), "utf8")).sources,
        }));
    for (const module of [
        "/src/journal/new/for-you/item-detail.pcss",
        "/src/journal/tracker/approval-key.pcss",
        "/src/journal/new/rich-text.pcss",
        "/src/journal/new/composer-drop.pcss",
        "/src/journal/new/composer.pcss",
        "/src/journal/new/people/people.pcss",
        "/src/journal/new/file-preview/preview-chrome.pcss",
        "/src/journal/new/file-preview/file-card.pcss",
        "/src/journal/new/chats/file-card.pcss",
        "/src/journal/new/chats/boxes.pcss",
        "/src/journal/new/primitives/empty-state.pcss",
        "/src/journal/new/primitives/screen-empty.pcss",
        "/src/journal/new/shell/list-split.pcss",
    ]) {
        const chunks = cssSources.filter(({ sources }) => sources.some((source) => source.endsWith(module)));
        if (chunks.length !== 1 || entry.includes(chunks[0].file)) {
            throw new Error(
                `Expected one async copy of ${module}, found: ${chunks.map(({ file }) => file).join(", ")}`,
            );
        }
    }
    // Device sheets are shared by the Settings and People flows.
    for (const module of ["/src/journal/devices-settings.pcss", "/src/journal/new/settings/sheets.pcss"]) {
        const chunks = cssSources.filter(({ sources }) => sources.some((source) => source.endsWith(module)));
        if (chunks.length !== 1 || !/^shared-ui\./.test(chunks[0].file) || entry.includes(chunks[0].file)) {
            throw new Error(
                `Expected ${module} only in shared-ui, found: ${chunks.map(({ file }) => file).join(", ")}`,
            );
        }
    }
    // The palette is imported at each lazy look boundary, but must be emitted only once.
    const paletteChunks = files
        .filter((file) => file.endsWith(".css"))
        .filter((file) =>
            JSON.parse(fs.readFileSync(path.join(assets, `${file}.map`), "utf8")).sources.some((source) =>
                source.endsWith("/src/journal/new/legacy-palette.pcss"),
            ),
        );
    if (
        paletteChunks.length !== 1 ||
        !/^new-look-shared\./.test(paletteChunks[0]) ||
        entry.includes(paletteChunks[0])
    ) {
        throw new Error(`Expected legacy-palette.pcss only in new-look-shared, found: ${paletteChunks.join(", ")}`);
    }
    const sizeOf = (list) =>
        list.reduce(
            (acc, f) => {
                const buf = fs.readFileSync(path.join(assets, f));
                acc.raw += buf.length;
                acc.gzip += zlib.gzipSync(buf, { level: 9 }).length;
                acc.brotli += zlib.brotliCompressSync(buf).length;
                return acc;
            },
            { raw: 0, gzip: 0, brotli: 0 },
        );
    const all = sizeOf(files);
    const initial = sizeOf(entry);
    const pdfWorker = sizeOf(pdfWorkerFiles);
    const pdfViewer = sizeOf(pdfViewerFiles);
    const docEditor = sizeOf(docEditorFiles);
    return {
        initialJsCssKB: KB(initial.raw),
        initialGzipKB: KB(initial.gzip),
        initialBrotliKB: KB(initial.brotli),
        totalJsCssKB: KB(all.raw),
        totalGzipKB: KB(all.gzip),
        pdfViewerGzipKB: pdfViewerFiles.length ? KB(pdfViewer.gzip) : undefined,
        docEditorGzipKB: docEditorFiles.length ? KB(docEditor.gzip) : undefined,
        pdfWorkerJsKB: KB(pdfWorker.raw),
        pdfWorkerGzipKB: pdfWorkerFiles.length ? KB(pdfWorker.gzip) : undefined,
        chunks: files.length,
        largest: files
            .map((f) => ({ file: f, KB: KB(fs.statSync(path.join(assets, f)).size), initial: entry.includes(f) }))
            .sort((a, b) => b.KB - a.KB)
            .slice(0, 6),
    };
}

// ---------------------------------------------------------------- browser helpers

const INIT_SCRIPT = () => {
    window.__perf = { longTasks: [], frames: 0 };
    try {
        new PerformanceObserver((list) => {
            for (const e of list.getEntries()) {
                window.__perf.longTasks.push(e.duration);
                window.__perf.lastLongTaskEnd = e.startTime + e.duration;
            }
        }).observe({ type: "longtask", buffered: true });
    } catch {}
    const tick = () => {
        window.__perf.frames++;
        requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
};

async function newPage(browser) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await page.addInitScript(INIT_SCRIPT);
    const cdp = await context.newCDPSession(page);
    await cdp.send("Performance.enable", { timeDomain: "threadTicks" });
    if (CPU > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU });
    if (LATENCY > 0) {
        await cdp.send("Network.enable");
        await cdp.send("Network.emulateNetworkConditions", {
            offline: false,
            latency: LATENCY,
            downloadThroughput: -1,
            uploadThroughput: -1,
        });
    }
    if (PROFILE) {
        fs.mkdirSync(PROFILE, { recursive: true });
        await cdp.send("Profiler.enable");
        await cdp.send("Profiler.setSamplingInterval", { interval: 200 });
        await cdp.send("Profiler.start");
        const close = context.close.bind(context);
        context.close = async () => {
            const { profile } = await cdp.send("Profiler.stop");
            const file = path.join(PROFILE, `${currentScenario}-${++profileCount}.cpuprofile`);
            fs.writeFileSync(file, JSON.stringify(profile));
            return close();
        };
    }
    if (DIAGNOSTICS) {
        fs.mkdirSync(DIAGNOSTICS, { recursive: true });
        const close = context.close.bind(context);
        context.close = async () => {
            const resources = await page.evaluate(() => ({
                timeOrigin: performance.timeOrigin,
                resources: performance.getEntriesByType("resource").map((entry) => entry.toJSON()),
                marks: performance.getEntriesByType("mark").map((entry) => entry.toJSON()),
            }));
            const counters = await metrics(cdp);
            fs.writeFileSync(
                path.join(DIAGNOSTICS, `${currentScenario}-${++diagnosticsCount}.json`),
                JSON.stringify({ ...resources, counters }, null, 2),
            );
            return close();
        };
    }
    return { context, page, cdp };
}

async function metrics(cdp) {
    const { metrics: list } = await cdp.send("Performance.getMetrics");
    return Object.fromEntries(list.map((m) => [m.name, m.value]));
}

async function heapAfterGc(cdp) {
    await cdp.send("HeapProfiler.collectGarbage");
    await cdp.send("HeapProfiler.collectGarbage");
    const m = await metrics(cdp);
    return { heap: m.JSHeapUsedSize, nodes: m.Nodes, listeners: m.JSEventListeners };
}

/** Wait for two animation frames after `predicate` holds, so the work it caused has painted. */
async function settled(page, predicate, arg, timeout = 60000) {
    try {
        await page.waitForFunction(predicate, arg, { timeout, polling: "raf" });
    } catch (error) {
        const shot = path.join(process.env.TMPDIR ?? "/tmp", `perf-timeout-${Date.now()}.png`);
        await page.screenshot({ path: shot }).catch(() => undefined);
        throw new Error(`${error.message}\nwaiting for: ${predicate}\nscreenshot: ${shot}`);
    }
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
}

/** Resolves after the main thread has been idle (no long task) for `quietMs`. */
async function quiet(page, quietMs = 500, timeout = 60000) {
    await page.evaluate(
        ({ quietMs, timeout }) =>
            new Promise((resolve) => {
                const start = performance.now();
                let seen = window.__perf.longTasks.length;
                let since = performance.now();
                const check = () => {
                    if (window.__perf.longTasks.length !== seen) {
                        seen = window.__perf.longTasks.length;
                        since = performance.now();
                    }
                    if (performance.now() - since >= quietMs || performance.now() - start > timeout) resolve();
                    else setTimeout(check, 50);
                };
                check();
            }),
        { quietMs, timeout },
    );
}

/**
 * Run `action`, then report when `predicate` first held (ready) and when the main thread went
 * quiet afterwards (idle: the end of the last long task the action caused), both in ms.
 */
async function timed(page, action, predicate, arg) {
    const t0 = await page.evaluate(() => performance.now());
    await action();
    await settled(page, predicate, arg);
    const ready = await page.evaluate(() => performance.now());
    await quiet(page, 500);
    const lastEnd = await page.evaluate(() => window.__perf.lastLongTaskEnd ?? 0);
    return { readyMs: round(ready - t0), idleMs: round(Math.max(ready, lastEnd) - t0) };
}

const ROWS = ".mj_ConversationList [role=listitem] button[aria-label^='Open ']";
const TILES = "ol.mj_ChatView_messageList > li.mj_EventTile";
const earlierMessages = (page) => page.getByRole("button", { name: "Load earlier messages", exact: true });

// Projects loads its own timeline independently of trackerLoading. Wait for the loaded
// timeline (including a genuinely empty week), not its loading/error placeholder.
const projectsReady = () =>
    !window.__perfClient.state.trackerLoading &&
    !!document.querySelector(".mn_PxMain .mn_PxGrid, .mn_PxMain .mn_PxList, .mn_PxMain .mn_PxEmpty");
const inboxReady = () =>
    !window.__perfClient.state.trackerLoading &&
    window.__perfClient.state.inboxItems !== undefined &&
    !!document.querySelector("[aria-label='For you'] .mn_FyRows, [aria-label='For you'] .mn_FyEmpty_body");

// The journal allows five sign-ins a minute per address; keep under it.
const signIns = [];
async function signInSlot() {
    for (;;) {
        const now = Date.now();
        while (signIns.length && now - signIns[0] > 61000) signIns.shift();
        if (signIns.length < 4) break;
        await new Promise((r) => setTimeout(r, 61000 - (now - signIns[0])));
    }
    signIns.push(Date.now());
}

/** Sign in through the form, as a first visit does. Returns when "Sign in" was clicked. */
async function signIn(page, appUrl, username, password) {
    await signInSlot();
    await page.goto(`${appUrl}/app/`);
    await page.fill("#mj_LoginForm_username", username);
    await page.fill("#mj_LoginForm_password", password);
    if (DIAGNOSTICS) await page.evaluate(() => performance.mark("sign-in-click"));
    const clickedAt = Date.now();
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    return clickedAt;
}

const SESSION_KEY = "matron_journal_session_v1";

/** Open the app already signed in (a stored session, empty local database). */
async function openApp(page, env) {
    await page.addInitScript(
        ({ key, value }) => {
            if (!localStorage.getItem(key)) localStorage.setItem(key, value);
        },
        { key: SESSION_KEY, value: env.session },
    );
    await page.goto(`${env.appUrl}/app/`);
    await settled(page, (sel) => document.querySelectorAll(sel).length > 0, ROWS);
}

async function longTaskStats(page, from = 0) {
    return page.evaluate((from) => {
        const tasks = window.__perf.longTasks.slice(from);
        return { count: tasks.length, totalMs: tasks.reduce((a, b) => a + b, 0), maxMs: Math.max(0, ...tasks) };
    }, from);
}

// ---------------------------------------------------------------- scenarios

async function coldLoad(browser, env) {
    const runs = [];
    for (let i = 0; i < RUNS; i++) {
        const { context, page, cdp } = await newPage(browser);
        const t0 = await signIn(page, env.appUrl, env.manifest.username, env.password);
        await settled(page, (sel) => document.querySelectorAll(sel).length > 0, ROWS);
        const toList = Date.now() - t0;
        if (DIAGNOSTICS) await page.evaluate(() => performance.mark("list-ready"));
        await quiet(page);
        const nav = await page.evaluate(() => {
            const fcp = performance.getEntriesByName("first-contentful-paint")[0];
            return { fcp: fcp?.startTime ?? NaN };
        });
        const m = await metrics(cdp);
        const lt = await longTaskStats(page);
        const mem = await heapAfterGc(cdp);
        runs.push({
            signInToListMs: toList,
            scriptMs: m.ScriptDuration * 1000,
            longTaskMs: lt.totalMs,
            maxLongTaskMs: lt.maxMs,
            heapMB: MB(mem.heap),
            domNodes: mem.nodes,
            rows: await page.locator(ROWS).count(),
        });
        await context.close();
    }
    return summarise(runs);
}

async function warmLoad(browser, env) {
    const { context, page } = await newPage(browser);
    await openApp(page, env);
    await quiet(page, 1500);
    // One discarded reload first: the first one after the cold open still warms the caches.
    await page.reload();
    await settled(page, (sel) => document.querySelectorAll(sel).length > 0, ROWS);
    await quiet(page);
    const runs = [];
    for (let i = 0; i < WARM_RUNS; i++) {
        const cdp = await context.newCDPSession(page);
        await cdp.send("Performance.enable", { timeDomain: "threadTicks" });
        const t0 = Date.now();
        await page.reload();
        await settled(page, (sel) => document.querySelectorAll(sel).length > 0, ROWS);
        const toList = Date.now() - t0;
        if (DIAGNOSTICS) await page.evaluate(() => performance.mark("list-ready"));
        await quiet(page);
        const fcp = await page.evaluate(() => performance.getEntriesByName("first-contentful-paint")[0]?.startTime);
        const lt = await longTaskStats(page);
        const m = await metrics(cdp);
        runs.push({ reloadToListMs: toList, fcpMs: fcp, scriptMs: m.ScriptDuration * 1000, longTaskMs: lt.totalMs });
        await cdp.detach();
    }
    await context.close();
    return summarise(runs);
}

async function selectById(page, id) {
    const t0 = Date.now();
    await page.evaluate((id) => window.__perfClient.selectConversation(id), id);
    await settled(
        page,
        ({ id, sel }) =>
            window.__perfClient.state.selectedConversationId === id &&
            !window.__perfClient.state.loadingHistory &&
            document.querySelectorAll(sel).length > 0,
        { id, sel: TILES },
    );
    return Date.now() - t0;
}

async function switching(browser, env) {
    const { context, page, cdp } = await newPage(browser);
    await openApp(page, env);
    await quiet(page, 1500);
    const r = rng(7);
    const ids = Array.from({ length: 20 }, () => r.pick(env.manifest.ordinaryConversations));
    // First visits fetch history from the journal; revisits read it from IndexedDB/memory.
    const first = [];
    for (const id of ids) first.push(await selectById(page, id));
    const again = [];
    for (const id of ids) again.push(await selectById(page, id));
    // Clicking the sidebar row (the real input path) for a handful, measured from the click.
    const clicks = [];
    const rows = page.locator(ROWS);
    for (let i = 0; i < 10; i++) {
        const t0 = Date.now();
        await rows.nth(i * 3 + 1).click();
        await settled(page, () => !window.__perfClient.state.loadingHistory);
        await settled(page, (sel) => document.querySelectorAll(sel).length > 0, TILES);
        clicks.push(Date.now() - t0);
    }
    const lt = await longTaskStats(page);
    const m = await metrics(cdp);
    await context.close();
    return {
        firstOpenMedianMs: median(first),
        firstOpenP95Ms: p95(first),
        revisitMedianMs: median(again),
        revisitP95Ms: p95(again),
        rowClickMedianMs: median(clicks),
        longTaskMs: round(lt.totalMs),
        scriptMs: round(m.ScriptDuration * 1000),
    };
}

async function longTranscript(browser, env) {
    const { context, page, cdp } = await newPage(browser);
    await openApp(page, env);
    await quiet(page, 1500);
    const id = env.manifest.largest;
    const openMs = await selectById(page, id);
    // Page back through history with the "Load earlier messages" control, as a reader would.
    const pages = [];
    const target = SCALE === "ci" ? 12 : 25;
    for (let i = 0; i < target; i++) {
        const more = await earlierMessages(page).count();
        if (!more) break;
        // Count loaded events rather than rows in the DOM: a windowed transcript mounts only the
        // rows near the viewport, so the DOM doesn't grow with each page.
        const before = await page.evaluate(() => window.__perfClient.state.events.length);
        const t0 = Date.now();
        await earlierMessages(page).click();
        await settled(
            page,
            (before) => !window.__perfClient.state.loadingHistory && window.__perfClient.state.events.length > before,
            before,
        );
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
        pages.push(Date.now() - t0);
    }
    const tiles = await page.locator(TILES).count();
    const eventsLoaded = await page.evaluate(() => window.__perfClient.state.events.length);
    const mem = await heapAfterGc(cdp);
    // Scroll from the top to the bottom in fixed steps and count frames against wall time.
    const scroll = await page.evaluate(async () => {
        const el = document.querySelector(".mj_ChatView_messagePanel");
        el.scrollTop = 0;
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const startFrames = window.__perf.frames;
        const startTasks = window.__perf.longTasks.length;
        const t0 = performance.now();
        const step = 400;
        // Bounded, so a scroller that never reaches the bottom fails the run instead of hanging it.
        let stuck = 0;
        while (el.scrollTop + el.clientHeight < el.scrollHeight - 2) {
            const from = el.scrollTop;
            el.scrollTop += step;
            await new Promise((r) => requestAnimationFrame(r));
            stuck = el.scrollTop > from ? 0 : stuck + 1;
            if (stuck > 20 || performance.now() - t0 > 60_000) {
                throw new Error(`scrolling stopped at ${el.scrollTop} of ${el.scrollHeight}`);
            }
        }
        const ms = performance.now() - t0;
        const frames = window.__perf.frames - startFrames;
        const tasks = window.__perf.longTasks.slice(startTasks);
        return { ms, frames, fps: (frames / ms) * 1000, longTasks: tasks.length, scrollHeight: el.scrollHeight };
    });
    // One more page with everything above already loaded: this is the cost per page late in a long read.
    const lastPageMs = pages.at(-1);
    // A new event arriving while all of that is on screen.
    const appendMs = await measureAppend(page, env, id);
    await context.close();
    return {
        openMs,
        pagesLoaded: pages.length,
        firstPageMs: pages[0],
        lastPageMs,
        eventsLoaded,
        tiles,
        heapMB: MB(mem.heap),
        domNodes: mem.nodes,
        scrollFps: round(scroll.fps, 1),
        scrollLongTasks: scroll.longTasks,
        appendWithLongHistoryMs: appendMs,
    };
}

/** The journal answers a refused frame with an error frame and nothing else; fail loudly on one. */
function assertAccepted(agent, what) {
    if (agent.errors.length) throw new Error(`journal refused ${what}: ${JSON.stringify(agent.errors)}`);
}

async function measureAppend(page, env, convoId) {
    const agent = await env.agentFor(convoId);
    const key = `append:${Date.now()}`;
    const body = `One more line (${key}).`;
    const t0 = Date.now();
    agent.send({ op: "publish", convo_id: convoId, type: "text", payload: { body }, idem_key: key });
    // Done when the newest row on screen shows it.
    await settled(page, ({ sel, body }) => [...document.querySelectorAll(sel)].at(-1)?.textContent.includes(body), {
        sel: TILES,
        body,
    });
    assertAccepted(agent, "the appended message");
    return Date.now() - t0;
}

async function tracker(browser, env) {
    const runs = [];
    for (let i = 0; i < RUNS; i++) {
        const { context, page, cdp } = await newPage(browser);
        await openApp(page, env);
        await quiet(page, 1500);
        const lt0 = (await page.evaluate(() => window.__perf.longTasks.length)) || 0;
        const projects = await timed(page, () => page.click("[data-nav=projects]"), projectsReady);
        const projectNum = await page.evaluate(() => window.__perfClient.state.projects?.[0]?.num);
        if (!projectNum) throw new Error("Tracker dataset has no project");
        const project = await timed(
            page,
            () => page.evaluate((num) => window.__perfClient.openTrackerProject(num), projectNum),
            () => !!document.querySelector('.mn_ProjectHost[data-layout="brief"] .mn_PjStatus'),
        );
        const inbox = await timed(page, () => page.click("[data-nav=decisions]"), inboxReady);
        // The mission with the most items: open it from the client, as a tracker link would.
        const mission = await timed(
            page,
            () => page.evaluate((num) => window.__perfClient.openTrackerLink("mission", num), env.biggestMissionNum),
            () => {
                if (window.__perfClient.state.trackerLoading) return false;
                const mission = document.querySelector(".mn_MissionHost");
                return (
                    !!mission?.querySelector(".mn_DoneRow, .mn_WaitAsk") ||
                    mission?.querySelector(".mn_DoneSection .mn_BriefEmpty")?.textContent === "Nothing done yet."
                );
            },
        );
        // Back to chats and in again: the second open should be served from what is loaded.
        await page.click("[data-nav=conversations]");
        await quiet(page, 300);
        const reopen = await timed(page, () => page.click("[data-nav=projects]"), projectsReady);
        const lt = await longTaskStats(page, lt0);
        const mem = await heapAfterGc(cdp);
        runs.push({
            projectsReadyMs: projects.readyMs,
            projectsIdleMs: projects.idleMs,
            projectReadyMs: project.readyMs,
            inboxReadyMs: inbox.readyMs,
            inboxIdleMs: inbox.idleMs,
            missionReadyMs: mission.readyMs,
            missionIdleMs: mission.idleMs,
            reopenReadyMs: reopen.readyMs,
            longTaskMs: lt.totalMs,
            heapMB: MB(mem.heap),
            domNodes: mem.nodes,
        });
        await context.close();
    }
    return summarise(runs);
}

async function streaming(browser, env) {
    const { context, page, cdp } = await newPage(browser);
    await openApp(page, env);
    await quiet(page, 1500);
    const results = {};
    // Same stream into a short conversation and into one with ~1000 events loaded.
    for (const [label, id, pagesToLoad] of [
        ["short", env.manifest.ordinaryConversations[3], 0],
        ["long", env.manifest.largest, SCALE === "ci" ? 6 : 12],
    ]) {
        await selectById(page, id);
        for (let i = 0; i < pagesToLoad; i++) {
            if (!(await earlierMessages(page).count())) break;
            const before = await page.evaluate(() => window.__perfClient.state.events.length);
            await earlierMessages(page).click();
            await settled(
                page,
                (before) =>
                    !window.__perfClient.state.loadingHistory && window.__perfClient.state.events.length > before,
                before,
            );
        }
        await quiet(page, 1000);
        const tiles = await page.locator(TILES).count();
        const agent = await env.agentFor(id);
        const before = await metrics(cdp);
        const lt0 = await page.evaluate(() => window.__perf.longTasks.length);
        const frames0 = await page.evaluate(() => window.__perf.frames);
        const seconds = 15;
        const r = rng(11);
        const t0 = Date.now();
        const ref0 = `perf-${t0}`;
        let ref = ref0;
        let streamed = "";
        const target = agentText(r) + "\n\n" + agentText(r) + "\n\n" + agentText(r);
        let tick = 0;
        let toolBytes = 0;
        agent.send({ op: "activity", convo_id: id, state: "thinking" });
        // ~25 token frames a second (a fast model), a tool-output stream beside it, and a
        // finished message every few seconds.
        await new Promise((resolve) => {
            const timer = setInterval(() => {
                tick++;
                const chunk = target.slice(streamed.length, streamed.length + 24);
                streamed += chunk;
                agent.send({ op: "stream", convo_id: id, message_ref: ref, text: chunk });
                if (tick % 3 === 0) {
                    const line = `ok ${tick} - ${"output ".repeat(6)}\n`;
                    agent.send({
                        op: "stream_append",
                        convo_id: id,
                        message_ref: `${ref0}-tool`,
                        offset: toolBytes,
                        chunk: line,
                        ...(toolBytes === 0 ? { meta: { tool: "Bash", command: "pnpm test" } } : {}),
                    });
                    toolBytes += Buffer.byteLength(line);
                }
                if (streamed.length >= target.length || tick % 100 === 0) {
                    agent.send({
                        op: "finalize",
                        convo_id: id,
                        message_ref: ref,
                        type: "text",
                        payload: { body: streamed },
                    });
                    ref = `perf-${Date.now()}-${tick}`;
                    streamed = "";
                }
                if (Date.now() - t0 >= seconds * 1000) {
                    clearInterval(timer);
                    resolve();
                }
            }, 40);
        });
        const wall = (Date.now() - t0) / 1000;
        assertAccepted(agent, "the streamed frames");
        const after = await metrics(cdp);
        const lt = await longTaskStats(page, lt0);
        const frames = (await page.evaluate(() => window.__perf.frames)) - frames0;
        agent.send({ op: "activity", convo_id: id, state: "idle" });
        results[label] = {
            tilesOnScreen: tiles,
            mainThreadBusyPct: round(((after.TaskDuration - before.TaskDuration) / wall) * 100, 1),
            scriptPct: round(((after.ScriptDuration - before.ScriptDuration) / wall) * 100, 1),
            layoutStylePct: round(
                ((after.LayoutDuration -
                    before.LayoutDuration +
                    after.RecalcStyleDuration -
                    before.RecalcStyleDuration) /
                    wall) *
                    100,
                1,
            ),
            fps: round(frames / wall, 1),
            longTasks: lt.count,
            maxLongTaskMs: round(lt.maxMs),
        };
    }
    await context.close();
    return results;
}

async function soak(browser, env) {
    const { context, page, cdp } = await newPage(browser);
    await openApp(page, env);
    await quiet(page, 1500);
    const r = rng(23);
    const samples = [];
    const cycles = SCALE === "ci" ? 6 : 12;
    for (let c = 0; c <= cycles; c++) {
        if (c > 0) {
            for (let i = 0; i < 10; i++) await selectById(page, r.pick(env.manifest.ordinaryConversations));
            await page.click("[data-nav=projects]");
            await settled(page, projectsReady);
            await page.click("[data-nav=decisions]");
            await settled(page, inboxReady);
            await page.click("[data-nav=conversations]");
            await quiet(page, 300);
        }
        const mem = await heapAfterGc(cdp);
        samples.push(mem);
    }
    await context.close();
    const first = samples[1] ?? samples[0];
    const last = samples.at(-1);
    return {
        cycles,
        heapStartMB: MB(samples[0].heap),
        heapAfterFirstCycleMB: MB(first.heap),
        heapEndMB: MB(last.heap),
        heapGrowthPerCycleMB: round((last.heap - first.heap) / 1048576 / Math.max(1, cycles - 1), 2),
        domNodesEnd: last.nodes,
        listenersStart: first.listeners,
        listenersEnd: last.listeners,
    };
}

function summarise(runs) {
    const out = {};
    for (const key of Object.keys(runs[0])) {
        const values = runs.map((r) => r[key]).filter((v) => typeof v === "number");
        out[key] = round(median(values), key.endsWith("MB") ? 1 : 0);
    }
    out.runs = runs.length;
    return out;
}

// ---------------------------------------------------------------- budget

function checkBudget(result, budget) {
    const breaches = [];
    for (const [scenario, limits] of Object.entries(budget)) {
        if (scenario.startsWith("_")) continue;
        for (const [metric, limit] of Object.entries(limits)) {
            if (!result.scenarios[scenario]) continue; // not run (--only)
            const value = metric.split(".").reduce((o, k) => o?.[k], result.scenarios[scenario]);
            if (typeof value !== "number" || !Number.isFinite(value)) {
                // A renamed or unmeasured metric must not pass silently.
                breaches.push(`${scenario}.${metric} was not measured`);
                continue;
            }
            const ok = limit.min !== undefined ? value >= limit.min : value <= limit.max;
            if (!ok && limit.reportOnly) {
                // Known over while a fix lands: printed, but does not fail the run.
                console.error(
                    `known over (report only): ${scenario}.${metric} = ${value} (budget ${limit.min !== undefined ? `>= ${limit.min}` : `<= ${limit.max}`})`,
                );
                continue;
            }
            if (!ok)
                breaches.push(
                    `${scenario}.${metric} = ${value} (budget ${limit.min !== undefined ? `>= ${limit.min}` : `<= ${limit.max}`})`,
                );
        }
    }
    return breaches;
}

// ---------------------------------------------------------------- main

async function main() {
    if (!fs.existsSync(path.join(WEBAPP, "index.html"))) throw new Error("Run `pnpm build` first");
    const scenarios = {};
    if (want("bundle")) scenarios.bundle = bundleSizes();
    const needsBrowser = ["cold", "warm", "switch", "long", "tracker", "stream", "soak"].some(want);
    if (needsBrowser) {
        const dataDir = args.data ? path.resolve(String(args.data)) : undefined;
        const manifestFile = dataDir && path.join(dataDir, "manifest.json");
        const reuse = manifestFile && fs.existsSync(manifestFile) && JSON.parse(fs.readFileSync(manifestFile, "utf8"));
        if (reuse && reuse.scale !== SCALE) throw new Error(`${dataDir} holds a ${reuse.scale} dataset`);
        if (reuse && reuse.version !== DATASET_VERSION) {
            throw new Error(`${dataDir} holds an older dataset; remove it to seed a fresh one`);
        }
        const journal = await startJournal({ dataDir });
        // An interrupted run must not leave its journal behind.
        for (const signal of ["SIGINT", "SIGTERM"]) {
            process.once(signal, () => {
                journal.stop().finally(() => process.exit(130));
            });
        }
        let manifest = reuse;
        if (!manifest) {
            const t0 = Date.now();
            log(`seeding a ${SCALE} dataset…`);
            signIns.push(Date.now()); // the seeder signs in once, as it starts
            manifest = await seed(journal, { scale: SCALE, log });
            log(`seeded in ${round((Date.now() - t0) / 1000)}s`);
            if (manifestFile) fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2));
        }
        const app = await serveApp({ webDir: WEBAPP, journalUrl: journal.url });
        const sockets = new Map();
        const ownerOf = new Map();
        // One signed-in device shared by every scenario that starts already signed in.
        await signInSlot();
        const device = await login(journal, manifest.username, "perf-harness");
        const env = {
            appUrl: app.url,
            session: JSON.stringify({
                serverUrl: `${app.url}/journal`,
                token: device.token,
                deviceId: device.device_id,
                userId: device.user_id,
                username: manifest.username,
            }),
            manifest,
            password: (await import("./lib/journal.mjs")).PASSWORD,
            biggestMissionNum: manifest.biggestMission.num,
            async agentFor(convoId) {
                if (!ownerOf.size) {
                    const snap = await (
                        await fetch(`${journal.url}/snapshot`, { headers: { authorization: `Bearer ${device.token}` } })
                    ).json();
                    const names = new Map((snap.agents ?? []).map((a) => [a.id ?? a.device_id, a.name]));
                    for (const c of snap.conversations) ownerOf.set(c.id, names.get(c.agent_device_id) ?? c.box);
                }
                const name = ownerOf.get(convoId);
                const agent = manifest.agents.find((a) => a.name === name) ?? manifest.agents[0];
                if (!sockets.has(agent.name)) sockets.set(agent.name, await openSocket(journal.wsUrl, agent.token));
                return sockets.get(agent.name);
            },
        };
        const browser = await chromium.launch({ headless: !args.headed, args: ["--enable-precise-memory-info"] });
        // The harness reaches the client object for a few precise waits; the app exposes nothing
        // itself, so grab it from React's root props.
        const hook = () => {
            const find = () => {
                const root = document.getElementById("matron");
                const key = root && Object.keys(root).find((k) => k.startsWith("__reactContainer$"));
                let fiber = key && root[key];
                const stack = fiber ? [fiber] : [];
                while (stack.length) {
                    const f = stack.pop();
                    const props = f.memoizedProps;
                    if (props?.client?.selectConversation) return props.client;
                    if (f.child) stack.push(f.child);
                    if (f.sibling) stack.push(f.sibling);
                }
                return undefined;
            };
            Object.defineProperty(window, "__perfClient", {
                configurable: true,
                get() {
                    return (window.__perfClientCache ??= find());
                },
            });
        };
        const origNewContext = browser.newContext.bind(browser);
        browser.newContext = async (opts) => {
            const ctx = await origNewContext(opts);
            await ctx.addInitScript(hook);
            return ctx;
        };
        const plan = [
            ["cold", coldLoad],
            ["warm", warmLoad],
            ["switch", switching],
            ["long", longTranscript],
            ["tracker", tracker],
            ["stream", streaming],
            ["soak", soak],
        ];
        try {
            for (const [name, fn] of plan) {
                if (!want(name)) continue;
                log(`${name}…`);
                currentScenario = name;
                const t0 = Date.now();
                scenarios[name] = await fn(browser, env);
                log(`${name} done in ${round((Date.now() - t0) / 1000)}s`, JSON.stringify(scenarios[name]));
            }
        } finally {
            await browser.close();
            for (const s of sockets.values()) s.close();
            await app.close();
            await journal.stop();
        }
        scenarios.dataset = {
            scale: manifest.scale,
            conversations: manifest.conversations,
            events: manifest.events,
            items: manifest.items,
            missions: manifest.missions,
            projects: manifest.projects,
        };
    }
    const result = {
        when: new Date().toISOString(),
        cpuThrottle: CPU,
        latencyMs: LATENCY,
        runs: RUNS,
        chromium: chromium.name(),
        scenarios,
    };
    const out = String(args.out ?? "perf-results.json");
    fs.writeFileSync(out, JSON.stringify(result, null, 2));
    printTable(scenarios);
    log(`wrote ${out}`);
    const budget = args.budget ? JSON.parse(fs.readFileSync(String(args.budget), "utf8")) : null;
    if (process.env.GITHUB_STEP_SUMMARY)
        fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown(scenarios, budget));
    if (budget) {
        const breaches = checkBudget(result, budget);
        if (breaches.length) {
            console.error(`\nOver budget:\n  ${breaches.join("\n  ")}`);
            process.exit(1);
        }
        console.error("\nWithin budget.");
    }
}

function flatten(values, prefix = "", out = []) {
    for (const [k, v] of Object.entries(values)) {
        const key = prefix ? `${prefix}.${k}` : k;
        if (v && typeof v === "object" && !Array.isArray(v)) flatten(v, key, out);
        else if (!Array.isArray(v)) out.push([key, v]);
    }
    return out;
}

function markdown(scenarios, budget) {
    const rows = ["| Scenario | Metric | Value | Budget |", "|---|---|---|---|"];
    for (const [name, values] of Object.entries(scenarios)) {
        for (const [metric, value] of flatten(values)) {
            const limit = budget?.[name]?.[metric];
            const text = limit ? (limit.min !== undefined ? `>= ${limit.min}` : `<= ${limit.max}`) : "";
            rows.push(`| ${name} | ${metric} | ${value} | ${text} |`);
        }
    }
    return `## Performance (${SCALE} dataset)\n\n${rows.join("\n")}\n`;
}

function printTable(scenarios) {
    const lines = [];
    for (const [name, values] of Object.entries(scenarios)) {
        const flat = [];
        const walk = (prefix, v) => {
            if (v && typeof v === "object" && !Array.isArray(v))
                for (const [k, x] of Object.entries(v)) walk(prefix ? `${prefix}.${k}` : k, x);
            else if (!Array.isArray(v)) flat.push(`${prefix}=${v}`);
        };
        walk("", values);
        lines.push(`${name.padEnd(8)} ${flat.join("  ")}`);
    }
    console.log(lines.join("\n"));
}

main().catch((error) => {
    console.error(error);
    process.exit(1);
});
