/**
 * Argo Workflows Support Extension
 *
 * This file is part of vscode-kubernetes-tools-argo, a fork of:
 * https://github.com/vscode-kubernetes-tools/vscode-kubernetes-tools
 *
 * Original work Copyright (c) Microsoft Corporation and contributors
 * Modified work Copyright (c) 2026 果物リン(FruitRiin)
 *
 * Licensed under the Apache License, Version 2.0
 * See LICENSE file in the project root for full license information.
 */

import * as path from 'path';

/**
 * Chart ディレクトリを見つける (templates/ ディレクトリの親)
 * @param filePath Helmテンプレートファイルのパス
 * @returns Chartルートディレクトリのパス、見つからない場合はundefined
 */
export function findChartDirectory(filePath: string): string | undefined {
    let dir = path.dirname(filePath);

    // templates ディレクトリを見つけるまで親をたどる
    while (dir !== path.dirname(dir)) {
        if (path.basename(dir) === 'templates') {
            return path.dirname(dir);  // Chart ルートディレクトリ
        }
        dir = path.dirname(dir);
    }

    return undefined;
}
