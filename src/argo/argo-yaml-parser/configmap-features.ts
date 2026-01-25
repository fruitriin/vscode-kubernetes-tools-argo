/**
 * Argo Workflows Support Extension - ConfigMap/Secret Features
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
import {
    ConfigMapReference,
    ConfigMapDefinition,
    KeyDefinition
} from '../argo-types';
import {
    debugLog,
    getIndent,
    extractLineComments,
    unquoteValue,
    splitInlineComment
} from './utils';

// ============================================================================
// ヘルパー関数
// ============================================================================

/**
 * 値からクオートとインラインコメントを除去
 */
function cleanValue(value: string): string {
    const { value: cleanedValue } = splitInlineComment(value);
    return unquoteValue(cleanedValue);
}

// ============================================================================
// ConfigMap/Secret 参照検出
// ============================================================================

/**
 * カーソル位置が ConfigMap/Secret 参照内にあるか検出
 */
export function findConfigMapReferenceAtPosition(
    document: vscode.TextDocument,
    position: vscode.Position
): ConfigMapReference | undefined {
    const line = document.lineAt(position.line).text;
    const offset = position.character;

    // パターン1: configMapKeyRef.name または configMapKeyRef.key
    const configMapKeyRefMatch = findConfigMapKeyRefAtPosition(document, position, line, offset);
    if (configMapKeyRefMatch) {
        return configMapKeyRefMatch;
    }

    // パターン2: secretKeyRef.name または secretKeyRef.key
    const secretKeyRefMatch = findSecretKeyRefAtPosition(document, position, line, offset);
    if (secretKeyRefMatch) {
        return secretKeyRefMatch;
    }

    // パターン3: configMapRef.name
    const configMapRefMatch = findConfigMapRefAtPosition(document, position, line, offset);
    if (configMapRefMatch) {
        return configMapRefMatch;
    }

    // パターン4: secretRef.name
    const secretRefMatch = findSecretRefAtPosition(document, position, line, offset);
    if (secretRefMatch) {
        return secretRefMatch;
    }

    // パターン5: volumes[].configMap.name または volumes[].configMap.items[].key
    const volumeConfigMapMatch = findVolumeConfigMapAtPosition(document, position, line, offset);
    if (volumeConfigMapMatch) {
        return volumeConfigMapMatch;
    }

    // パターン6: volumes[].secret.secretName または volumes[].secret.items[].key
    const volumeSecretMatch = findVolumeSecretAtPosition(document, position, line, offset);
    if (volumeSecretMatch) {
        return volumeSecretMatch;
    }

    return undefined;
}

/**
 * configMapKeyRef.name または configMapKeyRef.key の参照を検出
 */
function findConfigMapKeyRefAtPosition(
    document: vscode.TextDocument,
    position: vscode.Position,
    line: string,
    offset: number
): ConfigMapReference | undefined {
    // name: の行をチェック
    const nameMatch = /^\s*name:\s*(.+)/.exec(line);
    if (nameMatch) {
        const value = cleanValue(nameMatch[1]);
        const valueStart = line.indexOf(nameMatch[1]);
        const valueEnd = valueStart + nameMatch[1].length;

        if (offset >= valueStart && offset <= valueEnd) {
            // この name: が configMapKeyRef の中にあるかチェック
            if (isInConfigMapKeyRefBlock(document, position.line)) {
                return {
                    type: 'configMapKeyRef',
                    referenceType: 'name',
                    resourceName: value,
                    kind: 'ConfigMap',
                    range: new vscode.Range(position.line, valueStart, position.line, valueEnd)
                };
            }
        }
    }

    // key: の行をチェック
    const keyMatch = /^\s*key:\s*(.+)/.exec(line);
    if (keyMatch) {
        const value = cleanValue(keyMatch[1]);
        const valueStart = line.indexOf(keyMatch[1]);
        const valueEnd = valueStart + keyMatch[1].length;

        if (offset >= valueStart && offset <= valueEnd) {
            // この key: が configMapKeyRef の中にあるかチェック
            if (isInConfigMapKeyRefBlock(document, position.line)) {
                // 同じブロック内の name を探す
                const resourceName = findResourceNameInBlock(document, position.line, 'name');
                return {
                    type: 'configMapKeyRef',
                    referenceType: 'key',
                    resourceName: resourceName,
                    keyName: value,
                    kind: 'ConfigMap',
                    range: new vscode.Range(position.line, valueStart, position.line, valueEnd)
                };
            }
        }
    }

    return undefined;
}

/**
 * secretKeyRef.name または secretKeyRef.key の参照を検出
 */
function findSecretKeyRefAtPosition(
    document: vscode.TextDocument,
    position: vscode.Position,
    line: string,
    offset: number
): ConfigMapReference | undefined {
    // name: の行をチェック
    const nameMatch = /^\s*name:\s*(.+)/.exec(line);
    if (nameMatch) {
        const value = cleanValue(nameMatch[1]);
        const valueStart = line.indexOf(nameMatch[1]);
        const valueEnd = valueStart + nameMatch[1].length;

        if (offset >= valueStart && offset <= valueEnd) {
            // この name: が secretKeyRef の中にあるかチェック
            if (isInSecretKeyRefBlock(document, position.line)) {
                return {
                    type: 'secretKeyRef',
                    referenceType: 'name',
                    resourceName: value,
                    kind: 'Secret',
                    range: new vscode.Range(position.line, valueStart, position.line, valueEnd)
                };
            }
        }
    }

    // key: の行をチェック
    const keyMatch = /^\s*key:\s*(.+)/.exec(line);
    if (keyMatch) {
        const value = cleanValue(keyMatch[1]);
        const valueStart = line.indexOf(keyMatch[1]);
        const valueEnd = valueStart + keyMatch[1].length;

        if (offset >= valueStart && offset <= valueEnd) {
            // この key: が secretKeyRef の中にあるかチェック
            if (isInSecretKeyRefBlock(document, position.line)) {
                // 同じブロック内の name を探す
                const resourceName = findResourceNameInBlock(document, position.line, 'name');
                return {
                    type: 'secretKeyRef',
                    referenceType: 'key',
                    resourceName: resourceName,
                    keyName: value,
                    kind: 'Secret',
                    range: new vscode.Range(position.line, valueStart, position.line, valueEnd)
                };
            }
        }
    }

    return undefined;
}

/**
 * configMapRef.name の参照を検出
 */
function findConfigMapRefAtPosition(
    document: vscode.TextDocument,
    position: vscode.Position,
    line: string,
    offset: number
): ConfigMapReference | undefined {
    // name: の行をチェック
    const nameMatch = /^\s*name:\s*(.+)/.exec(line);
    if (nameMatch) {
        const value = cleanValue(nameMatch[1]);
        const valueStart = line.indexOf(nameMatch[1]);
        const valueEnd = valueStart + nameMatch[1].length;

        if (offset >= valueStart && offset <= valueEnd) {
            // この name: が configMapRef の中にあるかチェック
            if (isInConfigMapRefBlock(document, position.line)) {
                return {
                    type: 'configMapRef',
                    referenceType: 'name',
                    resourceName: value,
                    kind: 'ConfigMap',
                    range: new vscode.Range(position.line, valueStart, position.line, valueEnd)
                };
            }
        }
    }

    return undefined;
}

/**
 * secretRef.name の参照を検出
 */
function findSecretRefAtPosition(
    document: vscode.TextDocument,
    position: vscode.Position,
    line: string,
    offset: number
): ConfigMapReference | undefined {
    // name: の行をチェック
    const nameMatch = /^\s*name:\s*(.+)/.exec(line);
    if (nameMatch) {
        const value = cleanValue(nameMatch[1]);
        const valueStart = line.indexOf(nameMatch[1]);
        const valueEnd = valueStart + nameMatch[1].length;

        if (offset >= valueStart && offset <= valueEnd) {
            // この name: が secretRef の中にあるかチェック
            if (isInSecretRefBlock(document, position.line)) {
                return {
                    type: 'secretRef',
                    referenceType: 'name',
                    resourceName: value,
                    kind: 'Secret',
                    range: new vscode.Range(position.line, valueStart, position.line, valueEnd)
                };
            }
        }
    }

    return undefined;
}

/**
 * volumes[].configMap.name または volumes[].configMap.items[].key の参照を検出
 */
function findVolumeConfigMapAtPosition(
    document: vscode.TextDocument,
    position: vscode.Position,
    line: string,
    offset: number
): ConfigMapReference | undefined {
    // name: の行をチェック (volumes[].configMap.name)
    const nameMatch = /^\s*name:\s*(.+)/.exec(line);
    if (nameMatch) {
        const value = cleanValue(nameMatch[1]);
        const valueStart = line.indexOf(nameMatch[1]);
        const valueEnd = valueStart + nameMatch[1].length;

        if (offset >= valueStart && offset <= valueEnd) {
            // この name: が configMap: ブロックの直下にあるかチェック
            if (isInVolumeConfigMapBlock(document, position.line)) {
                return {
                    type: 'volumeConfigMap',
                    referenceType: 'name',
                    resourceName: value,
                    kind: 'ConfigMap',
                    range: new vscode.Range(position.line, valueStart, position.line, valueEnd)
                };
            }
        }
    }

    // key: の行をチェック (volumes[].configMap.items[].key)
    // 配列要素の - も考慮
    const keyMatch = /^\s*-?\s*key:\s*(.+)/.exec(line);
    if (keyMatch) {
        const value = cleanValue(keyMatch[1]);
        const valueStart = line.indexOf(keyMatch[1]);
        const valueEnd = valueStart + keyMatch[1].length;

        if (offset >= valueStart && offset <= valueEnd) {
            // この key: が configMap.items[] の中にあるかチェック
            if (isInVolumeConfigMapItemsBlock(document, position.line)) {
                // 同じ configMap ブロック内の name を探す
                const resourceName = findVolumeConfigMapName(document, position.line);
                return {
                    type: 'volumeConfigMap',
                    referenceType: 'key',
                    resourceName: resourceName,
                    keyName: value,
                    kind: 'ConfigMap',
                    range: new vscode.Range(position.line, valueStart, position.line, valueEnd)
                };
            }
        }
    }

    return undefined;
}

/**
 * volumes[].secret.secretName または volumes[].secret.items[].key の参照を検出
 */
function findVolumeSecretAtPosition(
    document: vscode.TextDocument,
    position: vscode.Position,
    line: string,
    offset: number
): ConfigMapReference | undefined {
    // secretName: の行をチェック (volumes[].secret.secretName)
    const secretNameMatch = /^\s*secretName:\s*(.+)/.exec(line);
    if (secretNameMatch) {
        const value = cleanValue(secretNameMatch[1]);
        const valueStart = line.indexOf(secretNameMatch[1]);
        const valueEnd = valueStart + secretNameMatch[1].length;

        if (offset >= valueStart && offset <= valueEnd) {
            // この secretName: が secret: ブロックの直下にあるかチェック
            if (isInVolumeSecretBlock(document, position.line)) {
                return {
                    type: 'volumeSecret',
                    referenceType: 'name',
                    resourceName: value,
                    kind: 'Secret',
                    range: new vscode.Range(position.line, valueStart, position.line, valueEnd)
                };
            }
        }
    }

    // key: の行をチェック (volumes[].secret.items[].key)
    // 配列要素の - も考慮
    const keyMatch = /^\s*-?\s*key:\s*(.+)/.exec(line);
    if (keyMatch) {
        const value = cleanValue(keyMatch[1]);
        const valueStart = line.indexOf(keyMatch[1]);
        const valueEnd = valueStart + keyMatch[1].length;

        if (offset >= valueStart && offset <= valueEnd) {
            // この key: が secret.items[] の中にあるかチェック
            if (isInVolumeSecretItemsBlock(document, position.line)) {
                // 同じ secret ブロック内の secretName を探す
                const resourceName = findVolumeSecretName(document, position.line);
                return {
                    type: 'volumeSecret',
                    referenceType: 'key',
                    resourceName: resourceName,
                    keyName: value,
                    kind: 'Secret',
                    range: new vscode.Range(position.line, valueStart, position.line, valueEnd)
                };
            }
        }
    }

    return undefined;
}

// ============================================================================
// ブロック検出ヘルパー関数
// ============================================================================

/**
 * 指定行が configMapKeyRef ブロック内にあるか
 */
function isInConfigMapKeyRefBlock(document: vscode.TextDocument, lineNumber: number): boolean {
    return isInBlock(document, lineNumber, 'configMapKeyRef:');
}

/**
 * 指定行が secretKeyRef ブロック内にあるか
 */
function isInSecretKeyRefBlock(document: vscode.TextDocument, lineNumber: number): boolean {
    return isInBlock(document, lineNumber, 'secretKeyRef:');
}

/**
 * 指定行が configMapRef ブロック内にあるか
 */
function isInConfigMapRefBlock(document: vscode.TextDocument, lineNumber: number): boolean {
    return isInBlock(document, lineNumber, 'configMapRef:');
}

/**
 * 指定行が secretRef ブロック内にあるか
 */
function isInSecretRefBlock(document: vscode.TextDocument, lineNumber: number): boolean {
    return isInBlock(document, lineNumber, 'secretRef:');
}

/**
 * 指定行が volumes[].configMap ブロック内にあるか (items の外)
 */
function isInVolumeConfigMapBlock(document: vscode.TextDocument, lineNumber: number): boolean {
    // まず最も近いvolume要素（- name:）を探す
    const volumeLine = findVolumeElementStart(document, lineNumber);
    if (volumeLine === -1) {
        return false;
    }

    // そのvolume要素内にconfigMap:があるかチェック
    const configMapLine = findBlockStart(document, lineNumber, 'configMap:', volumeLine);
    if (configMapLine === -1) {
        return false;
    }

    // items: の行より上にあることを確認
    const configMapIndent = getIndent(document.lineAt(configMapLine).text);
    const currentIndent = getIndent(document.lineAt(lineNumber).text);

    // configMap: の直下（items:より上）にある name: であることを確認
    for (let i = configMapLine + 1; i < lineNumber; i++) {
        const l = document.lineAt(i).text;
        if (/^\s*items:/.test(l)) {
            const itemsIndent = getIndent(l);
            if (itemsIndent === currentIndent) {
                return false; // items: の中にいる
            }
        }
    }

    return currentIndent > configMapIndent;
}

/**
 * 指定行が volumes[].configMap.items[] ブロック内にあるか
 */
function isInVolumeConfigMapItemsBlock(document: vscode.TextDocument, lineNumber: number): boolean {
    // まず最も近いvolume要素（- name:）を探す
    const volumeLine = findVolumeElementStart(document, lineNumber);
    if (volumeLine === -1) {
        return false;
    }

    // そのvolume要素内にconfigMap:があるかチェック
    const configMapLine = findBlockStart(document, lineNumber, 'configMap:', volumeLine);
    if (configMapLine === -1) {
        return false;
    }

    // items:があるかチェック
    const itemsLine = findBlockStart(document, lineNumber, 'items:', configMapLine);
    if (itemsLine === -1) {
        return false;
    }

    const itemsIndent = getIndent(document.lineAt(itemsLine).text);
    const currentIndent = getIndent(document.lineAt(lineNumber).text);

    return currentIndent > itemsIndent;
}

/**
 * 指定行が volumes[].secret ブロック内にあるか (items の外)
 */
function isInVolumeSecretBlock(document: vscode.TextDocument, lineNumber: number): boolean {
    // まず最も近いvolume要素（- name:）を探す
    const volumeLine = findVolumeElementStart(document, lineNumber);
    if (volumeLine === -1) {
        return false;
    }

    // そのvolume要素内にsecret:があるかチェック
    const secretLine = findBlockStart(document, lineNumber, 'secret:', volumeLine);
    if (secretLine === -1) {
        return false;
    }

    // items: の行より上にあることを確認
    const secretIndent = getIndent(document.lineAt(secretLine).text);
    const currentIndent = getIndent(document.lineAt(lineNumber).text);

    // secret: の直下（items:より上）にある secretName: であることを確認
    for (let i = secretLine + 1; i < lineNumber; i++) {
        const l = document.lineAt(i).text;
        if (/^\s*items:/.test(l)) {
            const itemsIndent = getIndent(l);
            if (itemsIndent === currentIndent) {
                return false; // items: の中にいる
            }
        }
    }

    return currentIndent > secretIndent;
}

/**
 * 指定行が volumes[].secret.items[] ブロック内にあるか
 */
function isInVolumeSecretItemsBlock(document: vscode.TextDocument, lineNumber: number): boolean {
    // まず最も近いvolume要素（- name:）を探す
    const volumeLine = findVolumeElementStart(document, lineNumber);
    if (volumeLine === -1) {
        return false;
    }

    // そのvolume要素内にsecret:があるかチェック
    const secretLine = findBlockStart(document, lineNumber, 'secret:', volumeLine);
    if (secretLine === -1) {
        return false;
    }

    // items:があるかチェック
    const itemsLine = findBlockStart(document, lineNumber, 'items:', secretLine);
    if (itemsLine === -1) {
        return false;
    }

    const itemsIndent = getIndent(document.lineAt(itemsLine).text);
    const currentIndent = getIndent(document.lineAt(lineNumber).text);

    return currentIndent > itemsIndent;
}

/**
 * 指定行より上で指定パターンのブロック開始行を探す
 */
function findBlockStart(document: vscode.TextDocument, fromLine: number, pattern: string, minLine: number = 0): number {
    for (let i = fromLine; i >= minLine && i >= 0; i--) {
        const line = document.lineAt(i).text;
        if (new RegExp(`^\\s*${pattern.replace(':', '\\s*:')}`).test(line)) {
            return i;
        }
    }
    return -1;
}

/**
 * 指定行より上で最も近いvolume要素（- name:）を探す
 */
function findVolumeElementStart(document: vscode.TextDocument, fromLine: number): number {
    // volumes: を探す
    const volumesLine = findBlockStart(document, fromLine, 'volumes:');
    if (volumesLine === -1) {
        return -1;
    }

    const volumesIndent = getIndent(document.lineAt(volumesLine).text);

    // volumes: の直下の - name: を探す（fromLineより上で最も近いもの）
    for (let i = fromLine - 1; i > volumesLine; i--) {
        const line = document.lineAt(i).text;
        const indent = getIndent(line);

        // volumes直下の配列要素（インデントがvolumes + 2）
        if (indent === volumesIndent + 2 && /^\s*-\s*name:/.test(line)) {
            return i;
        }
    }

    return -1;
}

/**
 * 汎用的なブロック内判定（より厳密なバージョン）
 * 現在行の直前のブロックのみをチェックし、インデントが浅くなったらブロックを抜けたと判断する
 */
function isInBlock(document: vscode.TextDocument, lineNumber: number, blockPattern: string): boolean {
    const currentIndent = getIndent(document.lineAt(lineNumber).text);

    // 上に向かって探し、インデントが現在より浅くなったら、その行が親ブロックかチェック
    for (let i = lineNumber - 1; i >= 0; i--) {
        const line = document.lineAt(i).text;
        // 空行をスキップ
        if (line.trim() === '') {
            continue;
        }

        const lineIndent = getIndent(line);

        // インデントが現在より浅くなったら、このブロックの外に出た
        if (lineIndent < currentIndent) {
            // このインデントレベルで指定パターンをチェック
            // 配列要素の場合、`- configMapRef:` のような形式もあるので `-` も考慮
            const matched = new RegExp(`^\\s*-?\\s*${blockPattern.replace(':', '\\s*:')}`).test(line);
            // 直近の親ブロックが指定パターンかどうかを返す（これより上は探さない）
            return matched;
        }
    }

    return false;
}

/**
 * 同じブロック内でリソース名を探す
 */
function findResourceNameInBlock(document: vscode.TextDocument, lineNumber: number, fieldName: string): string | undefined {
    // 現在のインデントを取得
    const currentIndent = getIndent(document.lineAt(lineNumber).text);

    // 上方向に同じインデントレベルで fieldName: を探す
    for (let i = lineNumber - 1; i >= 0; i--) {
        const line = document.lineAt(i).text;
        const indent = getIndent(line);

        // インデントが浅くなったらブロックを抜けた
        if (indent < currentIndent) {
            break;
        }

        // 同じインデントレベルで fieldName: を見つけた
        if (indent === currentIndent) {
            const match = new RegExp(`^\\s*${fieldName}:\\s*(.+)`).exec(line);
            if (match) {
                return cleanValue(match[1]);
            }
        }
    }

    // 下方向にも探す
    for (let i = lineNumber + 1; i < document.lineCount; i++) {
        const line = document.lineAt(i).text;
        const indent = getIndent(line);

        // インデントが浅くなったらブロックを抜けた
        if (indent < currentIndent) {
            break;
        }

        // 同じインデントレベルで fieldName: を見つけた
        if (indent === currentIndent) {
            const match = new RegExp(`^\\s*${fieldName}:\\s*(.+)`).exec(line);
            if (match) {
                return cleanValue(match[1]);
            }
        }
    }

    return undefined;
}

/**
 * volumes[].configMap ブロック内の name を探す
 */
function findVolumeConfigMapName(document: vscode.TextDocument, lineNumber: number): string | undefined {
    // まず最も近いvolume要素（- name:）を探す
    const volumeLine = findVolumeElementStart(document, lineNumber);
    if (volumeLine === -1) {
        return undefined;
    }

    // そのvolume要素内にconfigMap:があるかチェック
    const configMapLine = findBlockStart(document, lineNumber, 'configMap:', volumeLine);
    if (configMapLine === -1) {
        return undefined;
    }

    const configMapIndent = getIndent(document.lineAt(configMapLine).text);

    // configMap: の直下の name: を探す
    for (let i = configMapLine + 1; i < document.lineCount; i++) {
        const line = document.lineAt(i).text;
        const indent = getIndent(line);

        // インデントが configMap と同じか浅くなったらブロックを抜けた
        if (indent <= configMapIndent) {
            break;
        }

        // configMap の直下（items より上）の name: を探す
        if (/^\s*name:\s*(.+)/.test(line)) {
            const match = /^\s*name:\s*(.+)/.exec(line);
            if (match) {
                return cleanValue(match[1]);
            }
        }

        // items: に到達したら探索終了
        if (/^\s*items:/.test(line)) {
            break;
        }
    }

    return undefined;
}

/**
 * volumes[].secret ブロック内の secretName を探す
 */
function findVolumeSecretName(document: vscode.TextDocument, lineNumber: number): string | undefined {
    // まず最も近いvolume要素（- name:）を探す
    const volumeLine = findVolumeElementStart(document, lineNumber);
    if (volumeLine === -1) {
        return undefined;
    }

    // そのvolume要素内にsecret:があるかチェック
    const secretLine = findBlockStart(document, lineNumber, 'secret:', volumeLine);
    if (secretLine === -1) {
        return undefined;
    }

    const secretIndent = getIndent(document.lineAt(secretLine).text);

    // secret: の直下の secretName: を探す
    for (let i = secretLine + 1; i < document.lineCount; i++) {
        const line = document.lineAt(i).text;
        const indent = getIndent(line);

        // インデントが secret と同じか浅くなったらブロックを抜けた
        if (indent <= secretIndent) {
            break;
        }

        // secret の直下（items より上）の secretName: を探す
        if (/^\s*secretName:\s*(.+)/.test(line)) {
            const match = /^\s*secretName:\s*(.+)/.exec(line);
            if (match) {
                return cleanValue(match[1]);
            }
        }

        // items: に到達したら探索終了
        if (/^\s*items:/.test(line)) {
            break;
        }
    }

    return undefined;
}

// ============================================================================
// ConfigMap/Secret 定義検索
// ============================================================================

/**
 * ワークスペース内の ConfigMap/Secret を検索
 */
export async function findConfigMapDefinition(
    resourceName: string,
    kind: 'ConfigMap' | 'Secret'
): Promise<ConfigMapDefinition | undefined> {
    // ワークスペース内の YAML ファイルを検索
    const files = await vscode.workspace.findFiles('**/*.{yaml,yml}', '**/node_modules/**');

    for (const file of files) {
        try {
            const document = await vscode.workspace.openTextDocument(file);
            const definition = findConfigMapInDocument(document, resourceName, kind);
            if (definition) {
                return definition;
            }
        } catch (error) {
            // ファイル読み込みエラーは無視
            debugLog('[findConfigMapDefinition] Error reading file:', file.fsPath, error);
        }
    }

    return undefined;
}

/**
 * ドキュメント内の ConfigMap/Secret 定義を検索
 */
function findConfigMapInDocument(
    document: vscode.TextDocument,
    resourceName: string,
    kind: 'ConfigMap' | 'Secret'
): ConfigMapDefinition | undefined {
    const text = document.getText();
    const lines = text.split('\n');

    let currentKind: string | undefined;
    let currentName: string | undefined;
    let nameRange: vscode.Range | undefined;
    let keys: string[] = [];
    let inDataSection = false;
    let dataSectionIndent = -1;

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const indent = getIndent(line);

        // --- でリセット
        if (/^---/.test(line)) {
            currentKind = undefined;
            currentName = undefined;
            nameRange = undefined;
            keys = [];
            inDataSection = false;
            dataSectionIndent = -1;
            continue;
        }

        // kind: をチェック
        const kindMatch = /^\s*kind:\s*(.+)/.exec(line);
        if (kindMatch) {
            currentKind = cleanValue(kindMatch[1]);
            continue;
        }

        // metadata.name をチェック
        if (currentKind === kind) {
            const nameMatch = /^\s*name:\s*(.+)/.exec(line);
            if (nameMatch && /^\s*name:/.test(lines[i - 1] ? '' : '') === false) {
                // metadata セクション内の name かチェック（簡易判定）
                if (i > 0 && /^\s*metadata:/.test(lines[i - 1])) {
                    currentName = cleanValue(nameMatch[1]);
                    const valueStart = line.indexOf(nameMatch[1]);
                    nameRange = new vscode.Range(i, valueStart, i, valueStart + nameMatch[1].length);
                } else {
                    // 上方向に metadata: を探す
                    let foundMetadata = false;
                    for (let j = i - 1; j >= 0 && j >= i - 10; j--) {
                        if (/^\s*metadata:/.test(lines[j])) {
                            const metadataIndent = getIndent(lines[j]);
                            if (indent > metadataIndent) {
                                foundMetadata = true;
                                break;
                            }
                        }
                    }
                    if (foundMetadata) {
                        currentName = cleanValue(nameMatch[1]);
                        const valueStart = line.indexOf(nameMatch[1]);
                        nameRange = new vscode.Range(i, valueStart, i, valueStart + nameMatch[1].length);
                    }
                }
            }
        }

        // data: セクションをチェック
        if (currentKind === kind && currentName === resourceName) {
            if (/^\s*data:/.test(line)) {
                inDataSection = true;
                dataSectionIndent = indent;
                continue;
            }

            // data セクション内のキーを収集
            if (inDataSection) {
                // インデントが data より浅くなったらセクション終了
                if (indent <= dataSectionIndent) {
                    inDataSection = false;
                    continue;
                }

                // キー名を抽出
                const keyMatch = /^\s*([\w.-]+):\s*/.exec(line);
                if (keyMatch && indent === dataSectionIndent + 2) { // data の直下のキー
                    keys.push(keyMatch[1]);
                }
            }
        }

        // マッチするリソースが見つかった場合
        if (currentKind === kind && currentName === resourceName && nameRange) {
            // すべて読み終わった後に返す（keys を完全に収集するため）
            if (i === lines.length - 1 || /^---/.test(lines[i + 1])) {
                return {
                    name: currentName,
                    kind: kind,
                    uri: document.uri,
                    nameRange: nameRange,
                    keys: keys
                };
            }
        }
    }

    // ファイル末尾に到達した場合
    if (currentKind === kind && currentName === resourceName && nameRange) {
        return {
            name: currentName,
            kind: kind,
            uri: document.uri,
            nameRange: nameRange,
            keys: keys
        };
    }

    return undefined;
}

// ============================================================================
// ConfigMap/Secret キー定義検索
// ============================================================================

/**
 * ConfigMap/Secret 内のキー定義を検索
 */
export function findConfigMapKeyDefinition(
    document: vscode.TextDocument,
    keyName: string
): KeyDefinition | undefined {
    const text = document.getText();
    const lines = text.split('\n');

    let inDataSection = false;
    let dataSectionIndent = -1;
    let currentKind: string | undefined;

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const indent = getIndent(line);

        // 空行をスキップ
        if (line.trim() === '') {
            continue;
        }

        // --- でリセット
        if (/^---/.test(line)) {
            inDataSection = false;
            dataSectionIndent = -1;
            currentKind = undefined;
            continue;
        }

        // kind: をチェック
        const kindMatch = /^\s*kind:\s*(.+)/.exec(line);
        if (kindMatch) {
            currentKind = cleanValue(kindMatch[1]);
            continue;
        }

        // data: セクションをチェック
        if ((currentKind === 'ConfigMap' || currentKind === 'Secret') && /^\s*data:/.test(line)) {
            inDataSection = true;
            dataSectionIndent = indent;
            continue;
        }

        // data セクション内のキー定義を探す
        if (inDataSection) {
            // インデントが data より浅くなったらセクション終了
            if (indent <= dataSectionIndent) {
                inDataSection = false;
                continue;
            }

            // data の直下のキーのみチェック（マルチラインの値をスキップ）
            if (indent !== dataSectionIndent + 2) {
                continue;
            }

            // キー名を探す（すべてのキーをチェック）
            // Note: CRLF改行に対応するため \r? を追加
            const allKeysMatch = /^\s*([\w.-]+):\s*(.*?)\r?$/.exec(line);
            if (allKeysMatch) {
                const foundKey = allKeysMatch[1];

                if (foundKey === keyName) {
                    const keyStart = line.indexOf(foundKey);
                    const value = allKeysMatch[2] || '';

                    // コメントを抽出
                    const { aboveComment, inlineComment } = extractLineComments(lines, i);

                    // Secret の場合は値をマスク
                    const maskedValue = currentKind === 'Secret' ? '***' : value;

                    return {
                        keyName: foundKey,
                        value: maskedValue,
                        uri: document.uri,
                        range: new vscode.Range(i, keyStart, i, keyStart + foundKey.length),
                        aboveComment: aboveComment,
                        inlineComment: inlineComment
                    };
                }
            }
        }
    }

    return undefined;
}
