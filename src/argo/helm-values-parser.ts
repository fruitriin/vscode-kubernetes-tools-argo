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
import * as fs from 'fs';
import { HelmValuesReference, HelmValuesDefinition } from './argo-types';
import { findChartDirectory } from './helm-utils';

/**
 * カーソル位置が {{ .Values.xxx }} 内にあるか検出
 */
export function findHelmValuesReferenceAtPosition(
    document: vscode.TextDocument,
    position: vscode.Position
): HelmValuesReference | undefined {
    const line = document.lineAt(position.line).text;
    const offset = position.character;

    // 正規表現: {{ .Values.path.to.key }}
    // パイプやその他のヘルパーも考慮: {{ .Values.xxx | default "yyy" }}
    // ハイフン付きも対応: {{- .Values.xxx }}
    // 配列インデックスも対応: {{ .Values.items[0].name }}
    const regex = /\{\{[-\s]*\.Values\.([\w.\[\]0-9-]+)/g;
    let match;
    while ((match = regex.exec(line)) !== null) {
        const fullPath = match[1];
        const pathStart = match.index + match[0].indexOf(fullPath);
        const pathEnd = pathStart + fullPath.length;

        if (offset >= pathStart && offset <= pathEnd) {
            return {
                path: fullPath,
                pathParts: fullPath.split('.'),
                range: new vscode.Range(
                    position.line, pathStart,
                    position.line, pathEnd
                )
            };
        }
    }
    return undefined;
}

/**
 * Helm テンプレートファイルから対応する values.yaml を見つける
 * 優先順位: values.yaml > values-*.yaml
 */
export async function findValuesYamlForTemplate(
    templatePath: string
): Promise<vscode.Uri | undefined> {
    const chartDir = findChartDirectory(templatePath);
    if (!chartDir) {
        return undefined;
    }

    // 1. values.yaml を優先
    const valuesPath = path.join(chartDir, 'values.yaml');
    if (fs.existsSync(valuesPath)) {
        return vscode.Uri.file(valuesPath);
    }

    // 2. values-*.yaml パターンを検索
    try {
        const files = fs.readdirSync(chartDir);
        const valuesFiles = files.filter(f => /^values-.*\.yaml$/.test(f));
        if (valuesFiles.length > 0) {
            // アルファベット順で最初のものを返す
            valuesFiles.sort();
            return vscode.Uri.file(path.join(chartDir, valuesFiles[0]));
        }
    } catch {
        // ディレクトリ読み込み失敗時は無視
    }

    return undefined;
}

/**
 * Helm テンプレートファイルから対応するすべての values ファイルを見つける
 */
export async function findAllValuesYamlForTemplate(
    templatePath: string
): Promise<vscode.Uri[]> {
    const chartDir = findChartDirectory(templatePath);
    if (!chartDir) {
        return [];
    }

    const result: vscode.Uri[] = [];

    // values.yaml
    const valuesPath = path.join(chartDir, 'values.yaml');
    if (fs.existsSync(valuesPath)) {
        result.push(vscode.Uri.file(valuesPath));
    }

    // values-*.yaml パターン
    try {
        const files = fs.readdirSync(chartDir);
        const valuesFiles = files.filter(f => /^values-.*\.yaml$/.test(f));
        valuesFiles.sort();
        for (const file of valuesFiles) {
            result.push(vscode.Uri.file(path.join(chartDir, file)));
        }
    } catch {
        // ディレクトリ読み込み失敗時は無視
    }

    return result;
}

/**
 * values.yaml 内からキー定義を検索
 */
export function findValuesDefinition(
    valuesDocument: vscode.TextDocument,
    pathParts: string[]
): HelmValuesDefinition | undefined {
    const text = valuesDocument.getText();
    const lines = text.split('\n');

    // インデントスタックを使ってYAMLパスを追跡
    // { indent: number, key: string }[]
    const pathStack: { indent: number; key: string }[] = [];

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const trimmed = line.trim();

        // 空行やコメント行はスキップ
        if (!trimmed || trimmed.startsWith('#')) {
            continue;
        }

        // キー: 値 のパターンを検出
        const keyMatch = line.match(/^(\s*)([\w-]+):\s*(.*)/);
        if (!keyMatch) {
            continue;
        }

        const indent = keyMatch[1].length;
        const key = keyMatch[2];
        const rawValue = keyMatch[3].trim();

        // インデントレベルに基づいてスタックを更新
        // 現在のインデント以上のものを全てポップ
        while (pathStack.length > 0 && pathStack[pathStack.length - 1].indent >= indent) {
            pathStack.pop();
        }

        // 現在のキーをスタックに追加
        pathStack.push({ indent, key });

        // 現在のパスを構築
        const currentPath = pathStack.map(p => p.key);

        // パスが一致するか確認
        if (arraysEqual(currentPath, pathParts)) {
            return createDefinition(valuesDocument, lines, i, key, currentPath, rawValue);
        }
    }

    return undefined;
}

/**
 * 配列の等価性をチェック
 */
function arraysEqual(a: string[], b: string[]): boolean {
    if (a.length !== b.length) {
        return false;
    }
    for (let i = 0; i < a.length; i++) {
        if (a[i] !== b[i]) {
            return false;
        }
    }
    return true;
}

/**
 * 定義情報を作成
 */
function createDefinition(
    document: vscode.TextDocument,
    lines: string[],
    lineNum: number,
    key: string,
    fullPathParts: string[],
    rawValue: string
): HelmValuesDefinition {
    const line = lines[lineNum];
    const keyStart = line.indexOf(key);

    // コメントを抽出
    const comments = extractKeyComments(lines, lineNum);

    // 値と行末コメントを分離
    let value = rawValue;
    let inlineComment = comments.inlineComment;

    // 行末コメントが rawValue 内にある場合
    const inlineCommentMatch = rawValue.match(/^(.+?)\s*#\s*(.+)$/);
    if (inlineCommentMatch) {
        value = inlineCommentMatch[1].trim();
        inlineComment = inlineCommentMatch[2].trim();
    }

    // 値の型を判定
    const { parsedValue, valueType } = parseYamlValue(document, lines, lineNum, value);

    return {
        key,
        fullPath: fullPathParts.join('.'),
        value: parsedValue,
        valueType,
        aboveComment: comments.aboveComment,
        inlineComment,
        range: new vscode.Range(
            lineNum, keyStart,
            lineNum, keyStart + key.length
        ),
        uri: document.uri
    };
}

/**
 * キーのコメントを抽出
 */
function extractKeyComments(
    lines: string[],
    keyLineNum: number
): { aboveComment?: string; inlineComment?: string } {
    const aboveComments: string[] = [];

    // 上の行のコメントを収集 (連続するコメント行のみ)
    for (let i = keyLineNum - 1; i >= 0; i--) {
        const line = lines[i].trim();

        // 空行はスキップして続行
        if (!line) {
            continue;
        }

        // コメント行の場合
        if (line.startsWith('#')) {
            const commentText = line.substring(1).trim();
            if (commentText) {
                aboveComments.unshift(commentText);
            }
        } else {
            // コメント以外の行に到達したら終了
            break;
        }
    }

    // 行末コメントを取得
    const keyLine = lines[keyLineNum];
    const inlineCommentMatch = keyLine.match(/#\s*(.+)$/);
    let inlineComment: string | undefined;
    if (inlineCommentMatch) {
        inlineComment = inlineCommentMatch[1].trim();
    }

    return {
        aboveComment: aboveComments.length > 0 ? aboveComments.join('\n') : undefined,
        inlineComment
    };
}

/**
 * YAML値をパースして型と値を返す
 */
function parseYamlValue(
    _document: vscode.TextDocument,
    lines: string[],
    lineNum: number,
    value: string
): { parsedValue: string; valueType: HelmValuesDefinition['valueType'] } {
    // 空の場合はオブジェクトの可能性
    if (!value) {
        // 次の行を確認してオブジェクトか配列かを判定
        const childContent = extractChildContent(lines, lineNum);
        if (childContent) {
            // 配列かオブジェクトか判定
            const firstLine = childContent.split('\n').find(l => l.trim());
            if (firstLine && firstLine.trim().startsWith('-')) {
                return { parsedValue: childContent, valueType: 'array' };
            }
            return { parsedValue: childContent, valueType: 'object' };
        }
        return { parsedValue: '', valueType: 'null' };
    }

    // null
    if (value === 'null' || value === '~') {
        return { parsedValue: 'null', valueType: 'null' };
    }

    // boolean
    if (value === 'true' || value === 'false') {
        return { parsedValue: value, valueType: 'boolean' };
    }

    // number
    if (/^-?\d+(\.\d+)?$/.test(value)) {
        return { parsedValue: value, valueType: 'number' };
    }

    // 引用符で囲まれた文字列
    if ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))) {
        return { parsedValue: value.slice(1, -1), valueType: 'string' };
    }

    // その他は文字列として扱う
    return { parsedValue: value, valueType: 'string' };
}

/**
 * 子要素のコンテンツを抽出 (オブジェクトや配列の場合)
 */
function extractChildContent(lines: string[], parentLineNum: number): string | undefined {
    const parentLine = lines[parentLineNum];
    const parentIndent = parentLine.match(/^(\s*)/)?.[1].length ?? 0;

    const childLines: string[] = [];
    let childIndent: number | undefined;

    for (let i = parentLineNum + 1; i < lines.length; i++) {
        const line = lines[i];
        const trimmed = line.trim();

        // 空行は含める
        if (!trimmed) {
            if (childLines.length > 0) {
                childLines.push('');
            }
            continue;
        }

        const currentIndent = line.match(/^(\s*)/)?.[1].length ?? 0;

        // 親と同じかそれより浅いインデントで終了
        if (currentIndent <= parentIndent) {
            break;
        }

        // 子のインデントを記録
        if (childIndent === undefined) {
            childIndent = currentIndent;
        }

        // 相対インデントで出力
        const relativeIndent = currentIndent - (childIndent ?? 0);
        childLines.push(' '.repeat(relativeIndent) + trimmed);
    }

    // 末尾の空行を除去
    while (childLines.length > 0 && childLines[childLines.length - 1] === '') {
        childLines.pop();
    }

    return childLines.length > 0 ? childLines.join('\n') : undefined;
}
