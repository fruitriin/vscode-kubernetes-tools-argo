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

import * as vscode from 'vscode';
import * as path from 'path';
import { HelmIncludeReference, HelmDefineDefinition } from './argo-types';
import { findChartDirectory } from './helm-utils';

/**
 * カーソル位置が {{ include "xxx" . }} または {{ template "xxx" . }} 内にあるか検出
 */
export function findHelmIncludeReferenceAtPosition(
    document: vscode.TextDocument,
    position: vscode.Position
): HelmIncludeReference | undefined {
    const line = document.lineAt(position.line).text;
    const offset = position.character;

    // 正規表現: {{ include "template-name" . }} または {{ template "template-name" . }}
    // ハイフン付きも対応: {{- include "xxx" . }}
    // シングルクォートも対応: {{ include 'xxx' . }}
    const regex = /\{\{[-\s]*(include|template)\s+["']([^"']+)["']/g;
    let match;
    while ((match = regex.exec(line)) !== null) {
        const functionName = match[1] as 'include' | 'template';
        const templateName = match[2];

        // テンプレート名の位置を計算 (引用符内)
        // クォート文字を検出（ダブルまたはシングル）
        const quoteChar = match[0].includes('"') ? '"' : "'";
        const nameStart = match.index + match[0].indexOf(quoteChar) + 1;
        const nameEnd = nameStart + templateName.length;

        if (offset >= nameStart && offset <= nameEnd) {
            return {
                functionName,
                templateName,
                range: new vscode.Range(
                    position.line, nameStart,
                    position.line, nameEnd
                )
            };
        }
    }
    return undefined;
}

/**
 * Helm テンプレートファイルから対応する _helpers.tpl 等を見つける
 */
export async function findHelpersFilesForTemplate(
    templatePath: string
): Promise<vscode.Uri[]> {
    const chartDir = findChartDirectory(templatePath);
    if (!chartDir) {
        return [];
    }

    const templatesDir = path.join(chartDir, 'templates');
    const helpers: vscode.Uri[] = [];

    // .tpl ファイルをすべて収集
    const tplFiles = await vscode.workspace.findFiles(
        new vscode.RelativePattern(templatesDir, '**/*.tpl')
    );

    helpers.push(...tplFiles);
    return helpers;
}

/**
 * .tpl ファイル内から define 定義を検索
 * @param document 検索対象のドキュメント
 * @param templateName テンプレート名
 * @returns 最初に見つかった定義（複数ある場合は最初のもの）、見つからない場合はundefined
 */
export function findDefineDefinition(
    document: vscode.TextDocument,
    templateName: string
): HelmDefineDefinition | undefined {
    const text = document.getText();
    const lines = text.split('\n');

    // {{- define "template-name" -}} パターンを検索
    const definePattern = new RegExp(
        `\\{\\{[-\\s]*define\\s+"${escapeRegex(templateName)}"`,
        'g'
    );

    let match;
    while ((match = definePattern.exec(text)) !== null) {
        const position = document.positionAt(match.index);
        const lineNum = position.line;

        // コメントを抽出 (define の直前の {{/* ... */}})
        const comment = extractDefineComment(lines, lineNum);

        // テンプレート本体を抽出 (define から end まで)
        const body = extractDefineBody(text, match.index);

        return {
            name: templateName,
            body,
            comment,
            range: new vscode.Range(
                lineNum, 0,
                lineNum, lines[lineNum].length
            ),
            uri: document.uri
        };
    }

    return undefined;
}

/**
 * define の直前のコメントを抽出
 */
function extractDefineComment(lines: string[], defineLineNum: number): string | undefined {
    const commentLines: string[] = [];
    let i = defineLineNum - 1;
    let inComment = false;

    // define の直前から上へさかのぼってコメントを探す
    while (i >= 0) {
        const line = lines[i].trim();

        // 1行コメントのケース: {{/* Comment */}}
        const oneLineCommentMatch = line.match(/^\{\{\/\*(.*)\*\/\}\}$/);
        if (oneLineCommentMatch) {
            const content = oneLineCommentMatch[1].trim();
            if (content) {
                commentLines.unshift(content);
            }
            i--;
            continue;
        }

        // コメント終了 */}} を見つけた
        if (line.endsWith('*/}}')) {
            inComment = true;
            commentLines.unshift(line.replace(/\*\/\}\}$/, '').trim());
            i--;
            continue;
        }

        // コメント内
        if (inComment) {
            if (line.startsWith('{{/*')) {
                // コメント開始を見つけた
                commentLines.unshift(line.replace(/^\{\{\/\*/, '').trim());
                break;
            } else {
                commentLines.unshift(line);
                i--;
                continue;
            }
        }

        // 空行はスキップ
        if (line === '') {
            i--;
            continue;
        }

        // コメント以外が見つかったら終了
        break;
    }

    if (commentLines.length > 0) {
        return commentLines.join('\n').trim();
    }

    return undefined;
}

/**
 * define から end までの本体を抽出
 */
function extractDefineBody(text: string, defineStartIndex: number): string {
    const lines = text.substring(defineStartIndex).split('\n');
    const bodyLines: string[] = [];
    let depth = 0;
    let foundDefine = false;

    for (const line of lines) {
        const trimmed = line.trim();

        // define 行を見つけた
        if (!foundDefine && /\{\{[-\s]*define\s+"[^"]+"/.test(trimmed)) {
            foundDefine = true;
            depth++;
            bodyLines.push(line);
            continue;
        }

        if (!foundDefine) {
            continue;
        }

        bodyLines.push(line);

        // ネストした define, if, range, with, block 等をカウント
        const defineMatches = trimmed.match(/\{\{[-\s]*(define|if|range|with|block)\s/g);
        if (defineMatches) {
            depth += defineMatches.length;
        }

        // end をカウント
        // {{ end }}, {{- end }}, {{- end -}}, {{ end -}} 等に対応
        const endMatches = trimmed.match(/\{\{[-\s]*end(?:\s+[-}]|[-\s]*\}\})/g);
        if (endMatches) {
            depth -= endMatches.length;
        }

        // 最外の end を見つけたら終了
        if (depth === 0) {
            break;
        }
    }

    return bodyLines.join('\n');
}

/**
 * 正規表現用のエスケープ
 */
function escapeRegex(str: string): string {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
