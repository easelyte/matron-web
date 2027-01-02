/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import dotenv from "dotenv";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import CopyWebpackPlugin from "copy-webpack-plugin";
import HtmlWebpackPlugin from "html-webpack-plugin";
import MiniCssExtractPlugin from "mini-css-extract-plugin";
import MinimizerPlugin from "minimizer-webpack-plugin";
import postcssPresetEnv from "postcss-preset-env";
import webpack from "webpack";
import "webpack-dev-server";

import packageJson from "./package.json" with { type: "json" };
import { shellFiles } from "./scripts/pwa/shell-list.mjs";

dotenv.config();

const root = path.dirname(fileURLToPath(import.meta.url));

class VersionAssetPlugin {
    constructor(version) {
        this.version = version;
    }

    apply(compiler) {
        compiler.hooks.thisCompilation.tap("VersionAssetPlugin", (compilation) => {
            compilation.hooks.processAssets.tap(
                {
                    name: "VersionAssetPlugin",
                    stage: webpack.Compilation.PROCESS_ASSETS_STAGE_ADDITIONAL,
                },
                () => compilation.emitAsset("version", new webpack.sources.RawSource(this.version)),
            );
        });
    }
}

// Lazy chunks fetched on first use rather than at idle, by webpackChunkName. They go in the shell
// so an installed app can still open them offline.
const SHELL_ON_FIRST_USE = ["media-viewer", "keyboard", "event-row-menu"];

// Writes the offline shell list into sw.js: the page ("./"), the main entry's bundles, the
// chunks named in SHELL_ON_FIRST_USE and the woff2 fonts, all with content hashes (shell-list.mjs).
// The list changes with every build that changes the app, so the browser sees a new worker and
// refreshes the cache (shell-sw.ts).
class ShellListPlugin {
    apply(compiler) {
        compiler.hooks.thisCompilation.tap("ShellListPlugin", (compilation) => {
            compilation.hooks.processAssets.tap(
                { name: "ShellListPlugin", stage: webpack.Compilation.PROCESS_ASSETS_STAGE_PRE_PROCESS },
                () => {
                    const list = shellFiles(compilation, SHELL_ON_FIRST_USE);
                    const build = createHash("sha256").update(list.join("\n")).digest("hex").slice(0, 12);
                    const marker = "self.__MATRON_SHELL__";
                    compilation.updateAsset("sw.js", (source) => {
                        const text = source.source().toString();
                        const at = text.indexOf(marker);
                        if (at < 0) throw new Error("ShellListPlugin: sw.js has no " + marker);
                        const replaced = new webpack.sources.ReplaceSource(source);
                        replaced.replace(at, at + marker.length - 1, `(${JSON.stringify({ files: list, build })})`);
                        return replaced;
                    });
                },
            );
        });
    }
}

class ComposerFontPreloadPlugin {
    apply(compiler) {
        compiler.hooks.compilation.tap("ComposerFontPreloadPlugin", (compilation) => {
            HtmlWebpackPlugin.getHooks(compilation).alterAssetTagGroups.tap("ComposerFontPreloadPlugin", (data) => {
                const font = compilation
                    .getAssets()
                    .find(({ name }) => /^assets\/inter-latin-400-normal\.[a-f0-9]{8}\.woff2$/.test(name));
                if (!font) throw new Error("Missing the regular Latin Inter font used by the composer");
                data.headTags.push(
                    HtmlWebpackPlugin.createHtmlTagObject("link", {
                        rel: "preload",
                        as: "font",
                        type: "font/woff2",
                        href: data.publicPath + font.name,
                        crossorigin: "anonymous",
                        fetchpriority: "low",
                    }),
                );
                return data;
            });
        });
    }
}

// A Content-Security-Policy for index.html, as a <meta> so it ships with the app wherever it is
// served (the browser build and the desktop shell alike). It limits script to the app's own
// bundles plus the one inline theme script, which is allowed by its hash, worked out from the
// emitted page so the two cannot drift apart. The journal can be on any https origin the user
// signs in to, so connect-src stays open to https:/wss: (and plain http/ws on loopback only, as
// normalizeServerUrl allows). Media and SVG previews load from blob: and data: URLs. A meta
// policy cannot carry frame-ancestors; that has to come from the server's response headers.
class ContentSecurityPolicyPlugin {
    constructor(scriptOrigins) {
        this.scriptOrigins = scriptOrigins;
    }

    apply(compiler) {
        compiler.hooks.compilation.tap("ContentSecurityPolicyPlugin", (compilation) => {
            HtmlWebpackPlugin.getHooks(compilation).beforeEmit.tap("ContentSecurityPolicyPlugin", (data) => {
                const hashes = [...data.html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(
                    ([, body]) => `'sha256-${createHash("sha256").update(body).digest("base64")}'`,
                );
                const loopback = "http://localhost:* http://127.0.0.1:* ws://localhost:* ws://127.0.0.1:*";
                const policy = [
                    "default-src 'self'",
                    `script-src 'self' ${[...this.scriptOrigins, ...hashes].join(" ")} 'wasm-unsafe-eval'`.replace(
                        / +/g,
                        " ",
                    ),
                    "style-src 'self' 'unsafe-inline'",
                    "img-src 'self' blob: data:",
                    "media-src 'self' blob:",
                    "font-src 'self' data:",
                    `connect-src 'self' blob: https: wss: ${loopback}`,
                    "worker-src 'self' blob:",
                    "object-src 'none'",
                    "base-uri 'self'",
                    "form-action 'self'",
                ].join("; ");
                const meta = `<meta http-equiv="Content-Security-Policy" content="${policy}">`;
                data.html = data.html.replace(/<meta charset="utf-8"\s*\/?>/i, (charset) => `${charset}${meta}`);
                if (!data.html.includes(meta))
                    throw new Error("ContentSecurityPolicyPlugin: no <meta charset> to follow");
                return data;
            });
        });
    }
}

export default (_environment, arguments_) => {
    const development = arguments_.mode !== "production";
    const version = process.env.VERSION ?? `${packageJson.version}${development ? "-dev" : ""}`;
    // Where webapp/ is served from. Every URL the build emits starts with it, so index.html also
    // works at the client-side routes the journal serves it for (/u/*, /app/*).
    const publicPath = (process.env.PUBLIC_PATH || "/").replace(/\/*$/, "/");

    return {
        mode: development ? "development" : "production",
        bail: true,
        // Keep production maps for diagnostics and the bundle checks without adding a map URL
        // to each asset the browser downloads.
        devtool: development ? "inline-source-map" : "hidden-source-map",
        entry: {
            main: "./src/journal/index.tsx",
            sw: { import: "./src/journal/sw.ts", filename: "sw.js" },
        },
        output: {
            path: path.join(root, "webapp"),
            publicPath,
            filename: "assets/[name].[contenthash:8].js",
            chunkFilename: "assets/[name].[contenthash:8].js",
            assetModuleFilename: "assets/[name].[contenthash:8][ext]",
            clean: true,
        },
        resolve: {
            extensions: [".js", ".json", ".ts", ".tsx"],
            // Every supported browser has structuredClone; the Markdown packages bring a copy of it.
            alias: { "@ungap/structured-clone": path.join(root, "src/journal/native-structured-clone.ts") },
        },
        optimization: {
            // Prefer shorter export names in production to trim the initial bundle.
            mangleExports: development ? false : "size",
            splitChunks: {
                cacheGroups: {
                    // The project's consent card and sharing sheet use the same warning and controls.
                    projectSharing: {
                        name: "people-shared",
                        chunks: "async",
                        test: /[\/]src[\/]journal[\/]new[\/]sharing[\/](?:(?:ProjectShareWarning|ShareSurface|SharingCard)\.tsx|address\.ts)$/,
                        minChunks: 1,
                        minSize: 0,
                        priority: 20,
                    },
                    // Owner sharing and the recipient's leave confirmation use the same dialog.
                    sharedProjectDialog: {
                        chunks: "async",
                        test: /[\/]src[\/]journal[\/]new[\/]sharing[\/]ShareModal\.tsx$/,
                        minChunks: 2,
                        minSize: 0,
                        priority: 20,
                    },
                    // pdf.js and the one module that drives it load together, only when a PDF
                    // opens. One named chunk lets the perf budget count it apart from our code.
                    pdfViewer: {
                        test: /[\\/](?:journal[\\/]pdf-render\.ts$|node_modules[\\/]pdfjs-dist[\\/])/,
                        chunks: "async",
                        name: "pdf-viewer",
                        enforce: true,
                    },
                    // The document editor: ProseMirror and what turns its page into Markdown and back. It loads
                    // when a document opens for typing, in one named chunk with a budget of its own.
                    docsEditor: {
                        test: /[\\/](?:journal[\\/]new[\\/]docs[\\/]editor[\\/](?:bridge|commands|engine|lists|live|merge|offers|paste|schema|sitting|sync|versions|views)\.ts$|node_modules[\\/](?:prosemirror-[a-z-]+|orderedmap|rope-sequence|w3c-keyname)[\\/])/,
                        chunks: "async",
                        name: "docs-editor",
                        enforce: true,
                        priority: 30,
                    },
                    // Mission documents and chat entrances share rows without loading the chat panel.
                    docsRows: {
                        chunks: "async",
                        test: /[\/]src[\/]journal[\/]new[\/]docs[\/](?:DocRow\.tsx|docs-entrances\.pcss)$/,
                        minChunks: 2,
                        minSize: 0,
                        priority: 25,
                    },
                    // The document panel, received reader and alert cards share their data
                    // readers. Keep their common modules and styles out of the entry.
                    docsShareCommon: {
                        name: "docs-share",
                        chunks: "async",
                        test: /[\/]src[\/]journal[\/]new[\/]docs[\/](?:(?:SharedDocument|version-body)\.tsx|title\.ts|(?:docs-(?:panel|share)|doc-page)\.pcss)$/,
                        minChunks: 2,
                        minSize: 0,
                        priority: 25,
                    },
                    // The pin dialog, a chat's name and icon and a project's look pick from the same
                    // emoji. One chunk, as its parts are too small to be worth one each.
                    coordinatorSheets: {
                        chunks: "async",
                        test: /[\/]src[\/]journal[\/]new[\/](?:coordinator[\/][^/\\]+|chats[\/]NameIconSheet)\.(?:tsx?|pcss)$/,
                        minChunks: 1,
                        minSize: 0,
                        priority: 25,
                    },
                    // Keep the editor and its reader controls shared by both document entry points.
                    docsEdit: {
                        name: "docs-edit",
                        chunks: "async",
                        test: /[\/]src[\/]journal[\/]new[\/]docs[\/](?:(?:Deletion|DocumentEditor|OwnerVersion|own-page|editor[\/]SaveLine)\.tsx|(?:document-viewport|edit-failure|editor[\/]save-state)\.ts|document-edit\.pcss)$/,
                        minChunks: 2,
                        minSize: 0,
                        priority: 26,
                    },
                    docsEditDrafts: {
                        name: "docs-edit-drafts",
                        chunks: "async",
                        test: /[\/]src[\/]journal[\/]new[\/]docs[\/]edit-drafts\.ts$/,
                        minChunks: 2,
                        minSize: 0,
                        priority: 26,
                    },
                    docsMessage: {
                        name: "docs-message",
                        chunks: "async",
                        test: /[\/]src[\/]journal[\/]new[\/]docs[\/](?:DocumentMessage|CommentChatPicker)\.tsx$/,
                        minChunks: 2,
                        minSize: 0,
                        priority: 26,
                    },
                    // Share the document-sharing data helpers and picker entry across their deferred consumers.
                    docsShareData: {
                        name: "docs-share",
                        chunks: "async",
                        test: /[\/]src[\/]journal[\/]new[\/]docs[\/](?:share-(?:api|list|read|view|write)|doc-asks|deferred-picker)\.ts$/,
                        minChunks: 2,
                        minSize: 0,
                        priority: 25,
                    },
                    // The few lines that every document chunk uses. One small copy.
                    docsRequest: {
                        chunks: "async",
                        test: /[\/]src[\/]journal[\/](?:clean-text|new[\/]docs[\/](?:composer|doc-request|save-file))\.ts$/,
                        name: "docs-request",
                        minChunks: 2,
                        minSize: 0,
                        priority: 25,
                    },
                    // The Google cards in For you, with the names a Google document shares with them. It
                    // loads at sign-in, and only where Google sharing is on.
                    docsGoogleCommon: {
                        name: "google",
                        chunks: "async",
                        test: /[\/]src[\/]journal[\/]new[\/]docs[\/]google-(?:cards|names|return)\.ts$/,
                        minChunks: 1,
                        minSize: 0,
                        priority: 25,
                    },
                    documentReaderParts: {
                        name: "docs-share",
                        chunks: "async",
                        test: /[\/]src[\/]journal[\/]new[\/](?:docs[\/](?:Ask|Drawing)\.tsx|docs[\/]document\.ts|sharing[\/]share-sheet\.pcss)$/,
                        minChunks: 2,
                        minSize: 0,
                        priority: 25,
                    },
                    // Both document readers and chat quote controls use these.
                    quoteCommon: {
                        chunks: "async",
                        test: /[\/]src[\/]journal[\/](?:quote-lists\.ts|SelectionChip\.tsx|quote-reply\.pcss)$/,
                        minChunks: 2,
                        minSize: 0,
                        priority: 25,
                    },
                    numberLookup: {
                        name: "shared-ui",
                        chunks: "async",
                        test: /[\/]src[\/]journal[\/]number-lookup\.tsx$/,
                        minChunks: 2,
                        minSize: 0,
                        priority: 25,
                    },
                    // The row menu and new chat skin both copy messages. Load one serializer
                    // with either UI so a clipboard write can start immediately on click. Share
                    // the Reply glyph between the row menu, reply card and chat skin too.
                    messageClipboard: {
                        chunks: "async",
                        test: /[\\/]src[\\/]journal[\\/](?:(?:copy-message|message-clipboard-formats)\.ts|reply-icon\.tsx)$/,
                        minChunks: 2,
                        minSize: 0,
                        priority: 10,
                    },
                    // These modules are shared by deferred sheets, search and task views.
                    // They are too small for webpack's default split threshold.
                    // Keep the group narrow and off the entry's critical path. The consuming
                    // sheet imports use numeric chunk IDs to avoid extra startup name metadata.
                    sharedAsyncUi: {
                        name: "shared-ui",
                        chunks: "async",
                        test: /[\\/]src[\\/]journal[\\/](?:PinDialogs\.tsx|GoToNumberDialog\.tsx|snippet\.tsx|routine-draft\.ts|routines\.ts|new-session\.ts|fitting-placeholder\.ts|ops[\\/]format\.ts|devices-settings\.pcss|new[\\/]settings[\\/]sheets\.pcss|tracker[\\/](?:SearchPage|ItemRow)\.tsx)$/,
                        // The production shell drops the legacy chooser, leaving one
                        // consumer of the routine draft. Keep its shared chunk stable.
                        minChunks: 1,
                        minSize: 0,
                        priority: 10,
                    },
                    // Share the small data and form helpers without pulling tracker screens or
                    // dialog styles into sign-in, project and settings chunks. The two People chat
                    // entrances share their draft model, and the browser menu and sheet share their state.
                    sharedModels: {
                        name: "models",
                        chunks: "async",
                        test: /[\\/]src[\\/]journal[\\/](?:(?:password-rules|use-passkey|people-chat-model|browser-tools)\.ts|ops[\\/]model\.ts|new[\\/](?:projects[\\/]model\.ts|sharing[\\/]share-model\.ts|signin[\\/]step-context\.tsx))$/,
                        minChunks: 2,
                        minSize: 0,
                        priority: 10,
                    },
                    // The sheet heading and focus trap are shared across deferred dialogs. The two session sheets
                    // also share the box wake and usage helpers that used to live in main.
                    deferredDialogHelpers: {
                        name: "dialog-helpers",
                        chunks: "async",
                        test: /[\\/]src[\\/]journal[\\/](?:sheet-parts\.tsx|use-focus-trap\.ts|box-wake\.ts|new-session-ui\.tsx|new[\\/]boxes[\\/]wake-copy\.ts)$/,
                        minChunks: 2,
                        minSize: 0,
                        priority: 10,
                    },
                    // Item previews and picture pickers add paths to shared UI and media helpers.
                    // Extract even small shared modules rather than duplicating them in each
                    // lazy screen. Keep numeric IDs and separate chunks for different consumers.
                    previewShared: {
                        chunks: "async",
                        test: /[\\/]src[\\/]journal[\\/](?:Avatar\.(?:tsx|pcss)|avatar-image\.ts|tracker[\\/](?:ApprovalKeySheet\.tsx|ItemAttachments\.tsx|approval-key\.pcss)|new[\\/](?:ImageCardInfo\.tsx|image-card-info\.pcss|shell[\\/]rail-icons\.tsx|composer-glyphs\.tsx|chats[\\/](?:NewVoiceRecordingBar\.tsx|voice-wave\.(?:tsx|pcss))))$/,
                        minChunks: 2,
                        minSize: 0,
                        priority: 20,
                    },
                    // A shared item and every attachment preview must use the same scope registry.
                    sharedAttachmentScope: {
                        chunks: "async",
                        test: /[\/]src[\/]journal[\/]new[\/]file-preview[\/]shared-scope\.ts$/,
                        minChunks: 2,
                        minSize: 0,
                        priority: 20,
                    },
                    // Both the full file viewer and the side panel use these renderers. Their
                    // adapter now lives in the lazy preview root rather than in the entry.
                    filePreviewShared: {
                        chunks: "async",
                        test: /[\\/]src[\\/]journal[\\/]files[\\/](?:preview[\\/](?:CodePreview|GenericPreview|ImagePreview|MarkdownPreview|MediaPreview|TooLargePreview|useAsyncResource)\.tsx?|(?:highlight|icons|previewKind)\.ts)$/,
                        minChunks: 2,
                        minSize: 0,
                        priority: 20,
                    },
                    // Rich text and drop feedback are shared by the chat and tracker skins.
                    // Keep the small item skin component with them; its consumers are a
                    // subset of their consumers, so this doesn't widen the stylesheet's reach.
                    newLookStylesShared: {
                        name: "content",
                        chunks: "async",
                        test: /[\\/]src[\\/]journal[\\/](?:tracker[\\/]ItemSkin\.tsx|new[\\/](?:rich-text|composer|composer-drop)\.pcss)$/,
                        minChunks: 2,
                        minSize: 0,
                        priority: 20,
                    },
                    // For you and the chat task panel use the same row and mapping.
                    itemListRows: {
                        chunks: "async",
                        test: /[\\/]src[\\/]journal[\\/]new[\\/]for-you[\\/](?:ForYouRow\.tsx|model\.ts|for-you-row\.pcss)$/,
                        minChunks: 2,
                        minSize: 0,
                        priority: 20,
                    },
                    // Chat and Sharing both render People cards, including the handover card.
                    peopleShared: {
                        name: "people-shared",
                        chunks: "async",
                        test: /[\\/]src[\\/]journal[\\/](?:PeopleSettings\.tsx|contacts\.ts|people-chat\.pcss|people-portrait\.tsx|handover-card\.tsx|people-card\.tsx|people-chat-quotes\.tsx|new[\\/]people[\\/]people\.pcss)$/,
                        minChunks: 2,
                        minSize: 0,
                        priority: 20,
                    },
                    // Projects and missions share their detail components and filing controls.
                    projectScreens: {
                        name: "project-screens",
                        chunks: "async",
                        test: /[\/]src[\/]journal[\/](?:new[\/](?:projects|project|mission|page)[\/](?!ProjectSections|segment\.pcss)[^/\\]+\.(?:tsx?|pcss)|new[\/]sharing[\/](?:filing\.ts|FilingWarning\.tsx)|tracker[\/](?:ProjectFiling\.tsx|project-filing\.pcss|project-summary\.ts|projectActivity\.ts|projectsFilter\.ts|projects\.pcss))$/,
                        minChunks: 1,
                        minSize: 0,
                        priority: 12,
                    },
                    // The queued reply composer and timeline cards share the same state and buttons.
                    queuedReplyShared: {
                        chunks: "async",
                        test: /[\\/]src[\\/]journal[\\/](?:queued-release\.ts|QueuedReplyControls\.tsx)$/,
                        minChunks: 2,
                        minSize: 0,
                        priority: 20,
                    },
                    // Every side panel (Tasks, subagent, file and item previews) loads the memory,
                    // the panel hooks and the shared X; keep one copy rather than one per panel.
                    sidePanelShared: {
                        chunks: "async",
                        test: /[\\/]src[\\/]journal[\\/]new[\\/]side-panel[\\/](?:side-panel\.ts|use-side-panel\.ts|side-panel\.pcss)$/,
                        minChunks: 2,
                        minSize: 0,
                        priority: 20,
                    },
                    // The preview placement helper already serves all these consumers.
                    // Keep the scoped preview styles with it instead of adding another
                    // independent runtime chunk mapping.
                    previewStylesShared: {
                        name: "preview",
                        chunks: "async",
                        test: /[\\/]src[\\/]journal[\\/]new[\\/]file-preview[\\/](?:place\.ts|(?:preview-chrome|file-card)\.pcss)$/,
                        minChunks: 2,
                        minSize: 0,
                        priority: 20,
                    },
                    // Keep the shared file-viewing context in one chunk across preview entry points.
                    sharedFileScope: {
                        chunks: "async",
                        test: /[\/]src[\/]journal[\/]new[\/]file-preview[\/]shared-scope\.ts$/,
                        minChunks: 2,
                        minSize: 0,
                        priority: 20,
                    },
                    // Share playback code and media styles across the viewers and the chat.
                    chatMediaShared: {
                        chunks: "async",
                        test: /[\\/]src[\\/]journal[\\/](?:media-playback\.tsx|new[\\/](?:media-actions|chats[\\/](?:audio-card|file-card))\.pcss)$/,
                        minChunks: 2,
                        minSize: 0,
                        priority: 20,
                    },
                    // Share the new look's drawings, chat titles, primitive styles, variant context and
                    // colour variables across lazy screens. Keep the imports at the look
                    // boundaries; putting the small modules here avoids extra chunk metadata.
                    newLookShared: {
                        name: "new-look-shared",
                        chunks: "async",
                        test: /[\\/]src[\\/]journal[\\/](?:tracker[\\/]detail-variant\.ts|new[\\/](?:prototype-icon\.tsx|prototype-drawings\.tsx|primitives[\\/](?:primitives\.tsx|layout-styles\.ts|empty-state\.pcss|screen-empty\.pcss|EmptyState\.tsx|ScreenEmpty\.tsx)|shell[\\/](?:ListSplit\.tsx|list-split\.pcss)|chats[\\/](?:boxes\.pcss|titles\.ts|ListTabs\.tsx)|page[\\/]segment\.pcss|legacy-palette\.pcss))$/,
                        minChunks: 2,
                        minSize: 0,
                        priority: 10,
                    },
                },
            },
            // pdf.js ships pdf.worker.min.mjs already minified; re-running Terser over it breaks
            // its private fields ("Private field '#T' must be declared in an enclosing class"),
            // so exclude it. Same plugin + options as webpack's default minimizer.
            minimizer: [
                new MinimizerPlugin({
                    exclude: /pdf\.worker\.min\..*\.mjs$/,
                    // The output is an ES module bundle for modern browsers (see browserslist), so
                    // Terser may use ES2020 syntax and module scope when it shortens code.
                    terserOptions: { ecma: 2020, module: true, compress: { passes: 2 } },
                }),
                // Webpack minifies only JS by default. Without this the stylesheet ships with its
                // comments and indentation. Merge duplicate rules without restructuring selectors.
                new MinimizerPlugin({
                    test: /\.css$/i,
                    minify: MinimizerPlugin.cleanCssMinify,
                    minimizerOptions: { level: { 1: {}, 2: { restructureRules: false } } },
                }),
            ],
        },
        module: {
            rules: [
                {
                    test: /\.[jt]sx?$/,
                    include: path.join(root, "src"),
                    use: {
                        loader: "babel-loader",
                        options: { cacheDirectory: true },
                    },
                },
                {
                    test: /\.(?:css|pcss)$/,
                    use: [
                        MiniCssExtractPlugin.loader,
                        { loader: "css-loader", options: { importLoaders: 1, sourceMap: true } },
                        {
                            loader: "postcss-loader",
                            options: {
                                sourceMap: true,
                                postcssOptions: {
                                    plugins: [postcssPresetEnv({ stage: 3 })],
                                },
                            },
                        },
                    ],
                },
                {
                    test: /\.(?:gif|ico|jpe?g|png|svg|ttf|woff2?)$/,
                    type: "asset/resource",
                },
            ],
        },
        plugins: [
            new MiniCssExtractPlugin({ filename: "assets/[name].[contenthash:8].css" }),
            new HtmlWebpackPlugin({
                template: "./src/index.html",
                minify: development
                    ? false
                    : {
                          collapseWhitespace: true,
                          keepClosingSlash: true,
                          removeComments: true,
                          removeRedundantAttributes: true,
                          removeScriptTypeAttributes: true,
                          removeStyleLinkTypeAttributes: true,
                          useShortDoctype: true,
                          minifyCSS: true,
                          minifyJS: true,
                      },
                chunks: ["main"],
            }),
            new ComposerFontPreloadPlugin(),
            // Bundles served from another origin (an absolute PUBLIC_PATH) must be allowed too.
            new ContentSecurityPolicyPlugin(/^https?:\/\//.test(publicPath) ? [new URL(publicPath).origin] : []),
            new CopyWebpackPlugin({
                patterns: [
                    { from: "res/manifest.json", noErrorOnMissing: true },
                    { from: "res/icons", to: "icons", noErrorOnMissing: true },
                    { from: "res/opengraph.png", noErrorOnMissing: true },
                    { from: "config.json", noErrorOnMissing: true },
                ],
            }),
            new webpack.DefinePlugin({
                "process.env.MATRON_FIXTURES": JSON.stringify("false"),
                "process.env.VERSION": JSON.stringify(version),
                "process.env.PUBLIC_PATH": JSON.stringify(publicPath),
                // The off switch for the offline shell: sw.js clears its caches and unregisters,
                // and pages stop registering it (shell-sw.ts, app-worker.ts).
                "process.env.OFFLINE_SHELL_OFF": JSON.stringify(process.env.OFFLINE_SHELL_OFF === "1" ? "1" : ""),
            }),
            // Markdown never renders raw HTML, so no SVG element reaches its attribute table.
            new webpack.NormalModuleReplacementPlugin(/^\.\/lib\/svg\.js$/, (resource) => {
                if (/[\\/]property-information$/.test(resource.context))
                    resource.request = path.join(root, "src/journal/no-svg-attributes.ts");
            }),
            new VersionAssetPlugin(version),
            new ShellListPlugin(),
        ],
        devServer: {
            host: "127.0.0.1",
            port: Number(process.env.MATRON_WEB_PORT ?? 8080),
            historyApiFallback: true,
            static: { directory: path.join(root, "webapp") },
            devMiddleware: { stats: "minimal" },
            client: { overlay: { errors: true, warnings: false, runtimeErrors: false } },
            proxy: [
                {
                    context: ["/journal"],
                    target: process.env.MATRON_JOURNAL_URL ?? "http://127.0.0.1:9810",
                    pathRewrite: { "^/journal": "" },
                    changeOrigin: true,
                    ws: true,
                },
            ],
        },
    };
};
