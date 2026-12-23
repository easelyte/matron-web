/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Design-harness build: the fixtures build (same loaders, same CSS pipeline) with the
 * fixtures/design entry, into .design-dist/. NOT part of any deploy.
 */

import path from "node:path";
import { fileURLToPath } from "node:url";
import HtmlWebpackPlugin from "html-webpack-plugin";
import webpack from "webpack";
import fixtures from "./webpack.fixtures.mjs";

const root = path.dirname(fileURLToPath(import.meta.url));

export default (env, argv) => {
    const config = fixtures({ ...env, docsStudy: true }, argv);
    return {
        ...config,
        entry: "./fixtures/design/index.tsx",
        output: { ...config.output, path: path.join(root, ".design-dist") },
        plugins: [
            ...config.plugins.filter((p) => !(p instanceof HtmlWebpackPlugin)),
            // The app reads its public path at runtime; the harness serves it from /.
            new webpack.DefinePlugin({
                "process.env.PUBLIC_PATH": JSON.stringify("/"),
                "process.env.OFFLINE_SHELL_OFF": JSON.stringify(""),
            }),
            new HtmlWebpackPlugin({ template: "./fixtures/design/index.html", filename: "index.html" }),
        ],
    };
};
