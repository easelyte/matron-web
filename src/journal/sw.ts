/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { installPushHandlers, type ServiceWorkerScopeLike } from "./push-sw";
import { installShellHandlers, type ShellWorkerScope } from "./shell-sw";

declare const self: { __MATRON_SHELL__?: { files: string[]; build: string } };

installPushHandlers(self as unknown as ServiceWorkerScopeLike);
// The build writes the shell list into the worker (ShellListPlugin in webpack.config.mjs).
const shell = self.__MATRON_SHELL__;
if (shell) installShellHandlers(self as unknown as ShellWorkerScope, shell.files, shell.build);
