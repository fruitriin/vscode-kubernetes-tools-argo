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
 * 行のコメントを抽出（汎用版）
 * @param lines 全行配列
 * @param lineNum コメント抽出対象の行番号
 * @param options オプション設定
 * @returns { aboveComment?: string; inlineComment?: string }
 */
export function extractComments(
    lines: string[],
    lineNum: number,
    options?: {
        rangeStart?: number;           // 検索開始行（デフォルト: 0）
        externalInlineComment?: string; // 外部から渡された行末コメント
    }
): { aboveComment?: string; inlineComment?: string } {
    const aboveComments: string[] = [];
    const rangeStart = options?.rangeStart ?? 0;

    // 上の行のコメントを収集
    for (let i = lineNum - 1; i >= rangeStart; i--) {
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

    // 行末コメントを取得（外部指定があればそれを優先）
    let inlineComment = options?.externalInlineComment;
    if (!inlineComment && lineNum < lines.length) {
        const currentLine = lines[lineNum];
        const inlineMatch = currentLine.match(/#\s*(.+)$/);
        if (inlineMatch) {
            inlineComment = inlineMatch[1].trim();
        }
    }

    return {
        aboveComment: aboveComments.length > 0 ? aboveComments.join('\n') : undefined,
        inlineComment
    };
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
    return extractComments(lines, paramLineNum, { rangeStart });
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
    return extractComments(lines, valueLineNum, {
        rangeStart,
        externalInlineComment: valueInlineComment
    });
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
    return extractComments(lines, templateLineNum);
}

/**
 * 行のコメントを抽出（上のコメントと行末コメント）
 */
export function extractLineComments(
    lines: string[],
    lineNum: number
): { aboveComment?: string; inlineComment?: string } {
    return extractComments(lines, lineNum);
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

/**
 * YAML値からクオートを除去
 * @param value クオートを含む可能性のある値
 * @returns クオートが除去された値
 */
export function unquoteValue(value: string): string {
    const trimmed = value.trim();
    if ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
        (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
        return trimmed.slice(1, -1);
    }
    return trimmed;
}

/**
 * テキストから値と行末コメントを分離
 * @param text 分離対象のテキスト
 * @returns { value: string; inlineComment?: string }
 */
export function splitInlineComment(text: string): { value: string; inlineComment?: string } {
    const commentMatch = text.match(/^(.+?)\s*#\s*(.+)$/);
    if (commentMatch) {
        return {
            value: commentMatch[1].trim(),
            inlineComment: commentMatch[2].trim()
        };
    }
    return { value: text.trim() };
}

/**
 * 指定行を含むテンプレートの範囲 (開始行, 終了行) を返す
 * @param lines 全行配列
 * @param cursorLine カーソル位置の行番号
 * @returns テンプレートの範囲、または undefined
 */
export function findContainingTemplateRange(
    lines: string[],
    cursorLine: number
): { start: number; end: number } | undefined {
    // まず templates: セクションを見つけてそのインデントを取得
    let templatesLine = -1;
    let templatesIndent = 0;

    for (let i = cursorLine; i >= 0; i--) {
        const line = lines[i];

        // ドキュメント区切り
        if (line.trim() === '---') {
            break;
        }

        const templatesMatch = line.match(/^(\s*)templates:/);
        if (templatesMatch) {
            templatesLine = i;
            templatesIndent = templatesMatch[1].length;
            break;
        }
    }

    if (templatesLine === -1) {
        debugLog('[findContainingTemplateRange] templates: not found');
        return undefined;
    }

    // テンプレート定義のインデント: templates: のインデント + 2〜4
    // (例: templates: が 2 なら、- name: は 4〜6)
    const expectedTemplateIndent = templatesIndent + 4;

    debugLog('[findContainingTemplateRange] templatesLine:', templatesLine, 'templatesIndent:', templatesIndent, 'expectedTemplateIndent:', expectedTemplateIndent);

    // カーソル位置から上方向に走査してテンプレート定義を探す
    let templateStartLine = -1;

    for (let i = cursorLine; i > templatesLine; i--) {
        const line = lines[i];

        // ドキュメント区切り
        if (line.trim() === '---') {
            break;
        }

        // テンプレート定義の開始 (- name: xxx) を検出
        const templateNameMatch = line.match(/^(\s*)-\s*name:\s*[\w-]+/);
        if (templateNameMatch) {
            const indent = templateNameMatch[1].length;
            // templates: 直下のテンプレート定義のみマッチ (インデント許容範囲: ±2)
            if (Math.abs(indent - expectedTemplateIndent) <= 2) {
                templateStartLine = i;
                debugLog('[findContainingTemplateRange] found template at line:', i, 'indent:', indent);
                break;
            }
        }
    }

    if (templateStartLine === -1) {
        debugLog('[findContainingTemplateRange] template definition not found');
        return undefined;
    }

    // テンプレート終了行を探す (下方向に走査)
    const templateIndent = getIndent(lines[templateStartLine]);
    let templateEndLine = lines.length - 1;

    for (let i = templateStartLine + 1; i < lines.length; i++) {
        const line = lines[i];

        // 空行はスキップ
        if (!line.trim()) {
            continue;
        }

        // ドキュメント区切り
        if (line.trim() === '---') {
            templateEndLine = i - 1;
            break;
        }

        // 同じまたは浅いインデントで新しいテンプレート定義が始まったら終了
        const currentIndent = getIndent(line);
        if (currentIndent <= templateIndent && line.match(/^\s*-\s*name:/)) {
            templateEndLine = i - 1;
            break;
        }
    }

    debugLog('[findContainingTemplateRange] result:', { start: templateStartLine, end: templateEndLine });
    return { start: templateStartLine, end: templateEndLine };
}

/**
 * 行内の変数参照パターンとカーソル位置からマッチを検出
 * @param line テキスト行
 * @param offset カーソルのオフセット（文字位置）
 * @param pattern 変数参照の正規表現パターン（例: /\{\{inputs\.parameters\.([\w-]+)\}\}/g）
 * @param prefixLength "{{" から変数名までの長さ（例: "{{inputs.parameters."なら22）
 * @returns マッチした変数名と範囲、またはundefined
 */
export function findVariableAtOffset(
    line: string,
    offset: number,
    pattern: RegExp,
    prefixLength: number
): { name: string; nameStart: number; nameEnd: number } | undefined {
    let match;
    while ((match = pattern.exec(line)) !== null) {
        const name = match[1];
        const nameStart = match.index + prefixLength;
        const nameEnd = nameStart + name.length;

        if (offset >= nameStart && offset <= nameEnd) {
            return { name, nameStart, nameEnd };
        }
    }
    return undefined;
}

/**
 * 指定行を含むステップ/タスクの範囲を返す
 * @param lines 全行配列
 * @param cursorLine カーソル位置の行番号
 * @returns ステップ/タスクの範囲、または undefined
 */
export function findContainingStepOrTaskRange(
    lines: string[],
    cursorLine: number
): { start: number; end: number } | undefined {
    // steps/dag の中のステップ/タスクを探す
    // ステップは "- - name:" または "- name:" パターン
    // タスクは dag.tasks 内の "- name:" パターン

    let stepStartLine = -1;
    let stepIndent = 0;
    let stepsOrTasksIndent = -1;
    let stepCandidateLine = -1;
    let stepCandidateIndent = 0;

    debugLog('[findContainingStepOrTaskRange] cursorLine:', cursorLine);

    // カーソル位置から上方向に検索して、steps/tasksセクションとステップ/タスク定義を探す
    for (let i = cursorLine; i >= 0; i--) {
        const line = lines[i];

        // ドキュメント区切り
        if (line.trim() === '---') {
            break;
        }

        // steps: または tasks: セクションの検出
        const stepsMatch = line.match(/^(\s*)(steps|tasks):/);
        if (stepsMatch) {
            stepsOrTasksIndent = stepsMatch[1].length;
            debugLog('[findContainingStepOrTaskRange] found steps/tasks at line:', i, 'indent:', stepsOrTasksIndent);

            // 候補ステップが有効かチェック
            if (stepCandidateLine !== -1 && stepCandidateIndent > stepsOrTasksIndent) {
                stepStartLine = stepCandidateLine;
                stepIndent = stepCandidateIndent;
                debugLog('[findContainingStepOrTaskRange] validated candidate step at line:', stepStartLine, 'indent:', stepIndent);
                break;
            }
            // 候補が無効だった場合は検索続行
            continue;
        }

        // ステップ/タスク名の検出
        // steps の場合: "- - name:" または "- name:"
        // tasks の場合: "- name:"
        const stepMatch = line.match(/^(\s*)-\s*(?:-\s*)?name:\s*([\w-]+)/);
        if (stepMatch) {
            const indent = stepMatch[1].length;
            debugLog('[findContainingStepOrTaskRange] line', i, 'matched step pattern, indent:', indent, 'line:', line.trim());

            // まだ候補を見つけていない場合、または今見つけたものがより浅いインデントの場合、候補として保持
            // （ステップはparametersなどの内部要素より浅いインデントのはず）
            if (stepCandidateLine === -1 || indent < stepCandidateIndent) {
                stepCandidateLine = i;
                stepCandidateIndent = indent;
                debugLog('[findContainingStepOrTaskRange] set as candidate, indent:', indent);
            }
        }
    }

    if (stepStartLine === -1) {
        debugLog('[findContainingStepOrTaskRange] step/task not found');
        return undefined;
    }

    // ステップ終了行を探す（下方向に検索）
    let stepEndLine = lines.length - 1;
    for (let i = stepStartLine + 1; i < lines.length; i++) {
        const line = lines[i];

        if (!line.trim()) continue;

        if (line.trim() === '---') {
            stepEndLine = i - 1;
            break;
        }

        const currentIndent = getIndent(line);
        // 同じまたは浅いインデントで新しいステップが始まったら終了
        if (currentIndent <= stepIndent && line.match(/^\s*-/)) {
            stepEndLine = i - 1;
            break;
        }
    }

    debugLog('[findContainingStepOrTaskRange] result:', { start: stepStartLine, end: stepEndLine });
    return { start: stepStartLine, end: stepEndLine };
}
