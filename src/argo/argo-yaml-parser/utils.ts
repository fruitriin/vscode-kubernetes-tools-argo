/**
 * Argo Workflows Support Extension - Common Utilities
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

import * as yl from '../../yaml-support/yaml-locator';

/** デバッグログを有効にするフラグ（開発時のみ true に設定） */
const DEBUG_ARGO_PARSER = false;

/** デバッグログ出力（DEBUG_ARGO_PARSER が true の場合のみ出力） */
export function debugLog(message: string, ...args: unknown[]): void {
    if (DEBUG_ARGO_PARSER) {
        console.log(message, ...args);
    }
}

/**
 * 行のインデントを取得
 */
export function getIndent(line: string): number {
    const match = line.match(/^(\s*)/);
    return match ? match[1].length : 0;
}

/**
 * パラメータ定義のコメントから説明を抽出
 * - aboveComment: パラメータ行の上にあるコメント行
 * - inlineComment: パラメータ行の行末コメント
 */
export function extractParameterDescription(
    lines: string[],
    paramLineNum: number,
    rangeStart: number
): { aboveComment?: string; inlineComment?: string } {
    const aboveComments: string[] = [];

    // 1. 上の行のコメントを収集 (連続するコメント行のみ)
    for (let i = paramLineNum - 1; i >= rangeStart; i--) {
        const line = lines[i].trim();

        // 空行はスキップして続行
        if (!line) {
            continue;
        }

        // コメント行の場合
        if (line.startsWith('#')) {
            // # を除去してコメント内容を取得
            const commentText = line.substring(1).trim();
            if (commentText) {
                aboveComments.unshift(commentText);  // 先頭に追加
            }
        } else {
            // コメント以外の行に到達したら終了
            break;
        }
    }

    // 2. パラメータ行の行末コメントを取得
    const paramLine = lines[paramLineNum];
    const inlineCommentMatch = paramLine.match(/#\s*(.+)$/);
    let inlineComment: string | undefined;
    if (inlineCommentMatch) {
        const comment = inlineCommentMatch[1].trim();
        if (comment) {
            inlineComment = comment;
        }
    }

    return {
        aboveComment: aboveComments.length > 0 ? aboveComments.join('\n') : undefined,
        inlineComment
    };
}

/**
 * value 行のコメントを抽出
 * - aboveComment: value 行の上にあるコメント行
 * - inlineComment: value 行の行末コメント
 */
export function extractValueComments(
    lines: string[],
    valueLineNum: number,
    rangeStart: number,
    valueInlineComment?: string
): { aboveComment?: string; inlineComment?: string } {
    const aboveComments: string[] = [];

    // 上の行のコメントを収集 (連続するコメント行のみ)
    for (let i = valueLineNum - 1; i >= rangeStart; i--) {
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

    return {
        aboveComment: aboveComments.length > 0 ? aboveComments.join('\n') : undefined,
        inlineComment: valueInlineComment
    };
}

/**
 * テンプレート定義のコメントを抽出
 * - aboveComment: テンプレート行の上にあるコメント行
 * - inlineComment: テンプレート行の行末コメント
 */
export function extractTemplateComments(
    lines: string[],
    templateLineNum: number
): { aboveComment?: string; inlineComment?: string } {
    const aboveComments: string[] = [];

    // 1. 上の行のコメントを収集 (連続するコメント行のみ)
    for (let i = templateLineNum - 1; i >= 0; i--) {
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

    // 2. テンプレート行の行末コメントを取得
    const templateLine = lines[templateLineNum];
    const inlineCommentMatch = templateLine.match(/#\s*(.+)$/);
    let inlineComment: string | undefined;
    if (inlineCommentMatch) {
        const comment = inlineCommentMatch[1].trim();
        if (comment) {
            inlineComment = comment;
        }
    }

    return {
        aboveComment: aboveComments.length > 0 ? aboveComments.join('\n') : undefined,
        inlineComment
    };
}

/**
 * 行のコメントを抽出（上のコメントと行末コメント）
 */
export function extractLineComments(
    lines: string[],
    lineNum: number
): { aboveComment?: string; inlineComment?: string } {
    const aboveComments: string[] = [];

    // 上の行のコメントを収集
    for (let i = lineNum - 1; i >= 0; i--) {
        const line = lines[i].trim();

        if (!line) continue;

        if (line.startsWith('#')) {
            const commentText = line.substring(1).trim();
            if (commentText) {
                aboveComments.unshift(commentText);
            }
        } else {
            break;
        }
    }

    // 行末コメントを取得
    const currentLine = lines[lineNum];
    const inlineCommentMatch = currentLine.match(/#\s*(.+)$/);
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
 * オブジェクト形式からプロパティ名を抽出
 */
export function extractObjectProperties(objStr: string): string[] {
    const properties: string[] = [];
    // { key1: value1, key2: value2 } から key1, key2 を抽出
    const propRegex = /(\w+)\s*:/g;
    let match;
    while ((match = propRegex.exec(objStr)) !== null) {
        properties.push(match[1]);
    }
    return properties;
}

/**
 * マッピングノードから指定キーの値を取得
 */
export function getFieldValue(node: yl.YamlMap, key: string): string | undefined {
    const mapping = node.mappings.find(m => m.key.raw === key);
    return mapping?.value?.raw;
}

/**
 * ネストしたフィールドの値を取得 (例: ['metadata', 'name'])
 */
export function getNestedFieldValue(node: yl.YamlMap, keys: string[]): string | undefined {
    let current: yl.YamlNode = node;
    for (const key of keys) {
        if (!yl.isMapping(current)) {
            return undefined;
        }
        const mapping = current.mappings.find(m => m.key.raw === key);
        if (!mapping || !mapping.value) {
            return undefined;
        }
        current = mapping.value;
    }
    return current.raw;
}

/**
 * spec.templates ノードを探す
 */
export function findTemplatesNode(root: yl.YamlMap): yl.YamlNode | undefined {
    // spec.templates を探す
    const specMapping = root.mappings.find(m => m.key.raw === 'spec');
    if (!specMapping || !specMapping.value || !yl.isMapping(specMapping.value)) {
        return undefined;
    }

    // workflowSpec.templates も確認 (CronWorkflow の場合)
    let templatesMapping = specMapping.value.mappings.find(m => m.key.raw === 'templates');
    if (!templatesMapping) {
        // CronWorkflow: spec.workflowSpec.templates
        const workflowSpecMapping = specMapping.value.mappings.find(m => m.key.raw === 'workflowSpec');
        if (workflowSpecMapping && workflowSpecMapping.value && yl.isMapping(workflowSpecMapping.value)) {
            templatesMapping = workflowSpecMapping.value.mappings.find(m => m.key.raw === 'templates');
        }
    }

    return templatesMapping?.value;
}

/**
 * ノードを含む MappingItem を検索
 */
export function findContainingMappingItem(node: yl.YamlNode): yl.YamlMappingItem | undefined {
    let current: yl.YamlNode | undefined = node;
    while (current) {
        if (yl.isMappingItem(current)) {
            return current;
        }
        // 親がMAPPINGの場合、mappings配列から現在のノードを含むPAIRを探す
        const parent: yl.YamlNode | undefined = current.parent;
        if (parent && yl.isMapping(parent)) {
            for (const mapping of (parent as yl.YamlMap).mappings) {
                if (mapping.value === current || mapping.key === current) {
                    return mapping;
                }
            }
        }
        current = current.parent;
    }
    return undefined;
}
