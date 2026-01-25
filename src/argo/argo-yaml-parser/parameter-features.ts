/**
 * Argo Workflows Support Extension - Parameter Features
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
    ParameterReference,
    ParameterDefinition,
    ArtifactDefinition,
    ItemVariableReference,
    ItemSourceDefinition,
    ItemValue
} from '../argo-types';
import {
    debugLog,
    getIndent,
    extractParameterDescription,
    extractValueComments,
    extractLineComments,
    extractObjectProperties
} from './utils';
import { findContainingTemplateRange } from './template-features';

// ============================================================================
// パラメータ参照検出
// ============================================================================

/**
 * カーソル位置がパラメータ参照 ({{inputs.parameters.xxx}} または {{outputs.parameters.xxx}}) 内にあるか検出
 */
export function findParameterReferenceAtPosition(
    document: vscode.TextDocument,
    position: vscode.Position
): ParameterReference | undefined {
    const line = document.lineAt(position.line).text;
    const offset = position.character;

    debugLog('[findParameterReferenceAtPosition] line:', position.line, 'char:', offset);
    debugLog('[findParameterReferenceAtPosition] text:', line);

    // パターン1: {{inputs.parameters.パラメータ名}}
    const inputsRegex = /\{\{inputs\.parameters\.([\w-]+)\}\}/g;
    let match;
    while ((match = inputsRegex.exec(line)) !== null) {
        const paramName = match[1];
        const paramStart = match.index + '{{inputs.parameters.'.length;
        const paramEnd = paramStart + paramName.length;

        debugLog('[findParameterReferenceAtPosition] inputs match:', paramName, 'range:', paramStart, '-', paramEnd, 'cursor:', offset);

        if (offset >= paramStart && offset <= paramEnd) {
            return {
                type: 'inputs.parameters',
                parameterName: paramName,
                range: new vscode.Range(
                    position.line, paramStart,
                    position.line, paramEnd
                )
            };
        }
    }

    // パターン2: {{inputs.artifacts.アーティファクト名}}
    const inputArtifactsRegex = /\{\{inputs\.artifacts\.([\w-]+)\}\}/g;
    while ((match = inputArtifactsRegex.exec(line)) !== null) {
        const artifactName = match[1];
        const artifactStart = match.index + '{{inputs.artifacts.'.length;
        const artifactEnd = artifactStart + artifactName.length;

        debugLog('[findParameterReferenceAtPosition] inputs.artifacts match:', artifactName, 'range:', artifactStart, '-', artifactEnd, 'cursor:', offset);

        if (offset >= artifactStart && offset <= artifactEnd) {
            return {
                type: 'inputs.artifacts',
                parameterName: artifactName,
                range: new vscode.Range(
                    position.line, artifactStart,
                    position.line, artifactEnd
                )
            };
        }
    }

    // パターン3: {{outputs.parameters.パラメータ名}}
    const outputsRegex = /\{\{outputs\.parameters\.([\w-]+)\}\}/g;
    while ((match = outputsRegex.exec(line)) !== null) {
        const paramName = match[1];
        const paramStart = match.index + '{{outputs.parameters.'.length;
        const paramEnd = paramStart + paramName.length;

        debugLog('[findParameterReferenceAtPosition] outputs match:', paramName, 'range:', paramStart, '-', paramEnd, 'cursor:', offset);

        if (offset >= paramStart && offset <= paramEnd) {
            return {
                type: 'outputs.parameters',
                parameterName: paramName,
                range: new vscode.Range(
                    position.line, paramStart,
                    position.line, paramEnd
                )
            };
        }
    }

    // パターン4: {{steps.ステップ名.outputs.parameters.パラメータ名}}
    const stepsRegex = /\{\{steps\.([\w-]+)\.outputs\.parameters\.([\w-]+)\}\}/g;
    while ((match = stepsRegex.exec(line)) !== null) {
        const stepName = match[1];
        const paramName = match[2];
        const paramStart = match.index + '{{steps.'.length + stepName.length + '.outputs.parameters.'.length;
        const paramEnd = paramStart + paramName.length;

        debugLog('[findParameterReferenceAtPosition] steps.outputs match:', stepName, paramName, 'range:', paramStart, '-', paramEnd, 'cursor:', offset);

        if (offset >= paramStart && offset <= paramEnd) {
            return {
                type: 'steps.outputs.parameters',
                parameterName: paramName,
                stepOrTaskName: stepName,
                range: new vscode.Range(
                    position.line, paramStart,
                    position.line, paramEnd
                )
            };
        }
    }

    // パターン5: {{tasks.タスク名.outputs.parameters.パラメータ名}}
    const tasksRegex = /\{\{tasks\.([\w-]+)\.outputs\.parameters\.([\w-]+)\}\}/g;
    while ((match = tasksRegex.exec(line)) !== null) {
        const taskName = match[1];
        const paramName = match[2];
        const paramStart = match.index + '{{tasks.'.length + taskName.length + '.outputs.parameters.'.length;
        const paramEnd = paramStart + paramName.length;

        debugLog('[findParameterReferenceAtPosition] tasks.outputs match:', taskName, paramName, 'range:', paramStart, '-', paramEnd, 'cursor:', offset);

        if (offset >= paramStart && offset <= paramEnd) {
            return {
                type: 'tasks.outputs.parameters',
                parameterName: paramName,
                stepOrTaskName: taskName,
                range: new vscode.Range(
                    position.line, paramStart,
                    position.line, paramEnd
                )
            };
        }
    }

    // パターン6: {{outputs.artifacts.アーティファクト名}}
    const outputArtifactsRegex = /\{\{outputs\.artifacts\.([\w-]+)\}\}/g;
    while ((match = outputArtifactsRegex.exec(line)) !== null) {
        const artifactName = match[1];
        const artifactStart = match.index + '{{outputs.artifacts.'.length;
        const artifactEnd = artifactStart + artifactName.length;

        debugLog('[findParameterReferenceAtPosition] outputs.artifacts match:', artifactName, 'range:', artifactStart, '-', artifactEnd, 'cursor:', offset);

        if (offset >= artifactStart && offset <= artifactEnd) {
            return {
                type: 'outputs.artifacts',
                parameterName: artifactName,
                range: new vscode.Range(
                    position.line, artifactStart,
                    position.line, artifactEnd
                )
            };
        }
    }

    // パターン7: {{steps.ステップ名.outputs.artifacts.アーティファクト名}}
    const stepsArtifactsRegex = /\{\{steps\.([\w-]+)\.outputs\.artifacts\.([\w-]+)\}\}/g;
    while ((match = stepsArtifactsRegex.exec(line)) !== null) {
        const stepName = match[1];
        const artifactName = match[2];
        const artifactStart = match.index + '{{steps.'.length + stepName.length + '.outputs.artifacts.'.length;
        const artifactEnd = artifactStart + artifactName.length;

        debugLog('[findParameterReferenceAtPosition] steps.outputs.artifacts match:', stepName, artifactName, 'range:', artifactStart, '-', artifactEnd, 'cursor:', offset);

        if (offset >= artifactStart && offset <= artifactEnd) {
            return {
                type: 'steps.outputs.artifacts',
                parameterName: artifactName,
                stepOrTaskName: stepName,
                range: new vscode.Range(
                    position.line, artifactStart,
                    position.line, artifactEnd
                )
            };
        }
    }

    // パターン8: {{steps.ステップ名.outputs.result}}
    const stepsResultRegex = /\{\{steps\.([\w-]+)\.outputs\.result\}\}/g;
    while ((match = stepsResultRegex.exec(line)) !== null) {
        const stepName = match[1];
        const resultStart = match.index + '{{steps.'.length + stepName.length + '.outputs.'.length;
        const resultEnd = resultStart + 'result'.length;

        debugLog('[findParameterReferenceAtPosition] steps.outputs.result match:', stepName, 'range:', resultStart, '-', resultEnd, 'cursor:', offset);

        if (offset >= resultStart && offset <= resultEnd) {
            return {
                type: 'steps.outputs.result',
                parameterName: 'result',
                stepOrTaskName: stepName,
                range: new vscode.Range(
                    position.line, resultStart,
                    position.line, resultEnd
                )
            };
        }
    }

    // パターン9: {{tasks.タスク名.outputs.artifacts.アーティファクト名}}
    const tasksArtifactsRegex = /\{\{tasks\.([\w-]+)\.outputs\.artifacts\.([\w-]+)\}\}/g;
    while ((match = tasksArtifactsRegex.exec(line)) !== null) {
        const taskName = match[1];
        const artifactName = match[2];
        const artifactStart = match.index + '{{tasks.'.length + taskName.length + '.outputs.artifacts.'.length;
        const artifactEnd = artifactStart + artifactName.length;

        debugLog('[findParameterReferenceAtPosition] tasks.outputs.artifacts match:', taskName, artifactName, 'range:', artifactStart, '-', artifactEnd, 'cursor:', offset);

        if (offset >= artifactStart && offset <= artifactEnd) {
            return {
                type: 'tasks.outputs.artifacts',
                parameterName: artifactName,
                stepOrTaskName: taskName,
                range: new vscode.Range(
                    position.line, artifactStart,
                    position.line, artifactEnd
                )
            };
        }
    }

    // パターン10: {{tasks.タスク名.outputs.result}}
    const tasksResultRegex = /\{\{tasks\.([\w-]+)\.outputs\.result\}\}/g;
    while ((match = tasksResultRegex.exec(line)) !== null) {
        const taskName = match[1];
        const resultStart = match.index + '{{tasks.'.length + taskName.length + '.outputs.'.length;
        const resultEnd = resultStart + 'result'.length;

        debugLog('[findParameterReferenceAtPosition] tasks.outputs.result match:', taskName, 'range:', resultStart, '-', resultEnd, 'cursor:', offset);

        if (offset >= resultStart && offset <= resultEnd) {
            return {
                type: 'tasks.outputs.result',
                parameterName: 'result',
                stepOrTaskName: taskName,
                range: new vscode.Range(
                    position.line, resultStart,
                    position.line, resultEnd
                )
            };
        }
    }

    return undefined;
}

// ============================================================================
// パラメータ定義検索（inputs.parameters）
// ============================================================================

/**
 * カーソル位置を含むテンプレート内から、指定名のパラメータ定義を検索
 */
export function findParameterDefinitionInTemplate(
    document: vscode.TextDocument,
    position: vscode.Position,
    parameterName: string
): ParameterDefinition | undefined {
    const text = document.getText();
    const lines = text.split('\n');

    debugLog('[findParameterDefinitionInTemplate] parameterName:', parameterName, 'cursorLine:', position.line);

    // 1. カーソル位置を含むテンプレートの範囲を特定
    const templateRange = findContainingTemplateRange(lines, position.line);
    debugLog('[findParameterDefinitionInTemplate] templateRange:', templateRange);
    if (!templateRange) {
        return undefined;
    }

    // 2. そのテンプレート内の inputs.parameters[] を検索
    const result = findParameterInRange(document, lines, templateRange, parameterName);
    debugLog('[findParameterDefinitionInTemplate] result:', result);
    return result;
}

/**
 * 指定範囲内からパラメータ定義を検索
 */
function findParameterInRange(
    document: vscode.TextDocument,
    lines: string[],
    range: { start: number; end: number },
    parameterName: string
): ParameterDefinition | undefined {
    let inInputsSection = false;
    let inParametersSection = false;
    let inputsIndent = 0;
    let parametersIndent = 0;

    for (let lineNum = range.start; lineNum <= range.end; lineNum++) {
        const line = lines[lineNum];
        const currentIndent = getIndent(line);

        // inputs: セクションの検出
        if (line.match(/^\s*inputs:/)) {
            inInputsSection = true;
            inputsIndent = currentIndent;
            inParametersSection = false;
            continue;
        }

        // inputs セクション外に出た
        if (inInputsSection && line.trim() && currentIndent <= inputsIndent && !line.match(/^\s*inputs:/)) {
            inInputsSection = false;
            inParametersSection = false;
        }

        // parameters: セクションの検出
        if (inInputsSection && line.match(/^\s*parameters:/)) {
            inParametersSection = true;
            parametersIndent = currentIndent;
            continue;
        }

        // parameters セクション外に出た
        if (inParametersSection && line.trim() && currentIndent <= parametersIndent && !line.match(/^\s*parameters:/)) {
            inParametersSection = false;
        }

        // パラメータ定義の検出 (- name: xxx)
        if (inParametersSection) {
            const paramMatch = line.match(/^\s*-\s*name:\s*([\w-]+)/);
            if (paramMatch && paramMatch[1] === parameterName) {
                const nameStart = line.indexOf(parameterName);

                // パラメータのコメントを抽出（上/行末を分離）
                const paramComments = extractParameterDescription(lines, lineNum, range.start);

                // value を探す (次の行以降)
                let value: string | undefined;
                let valueAboveComment: string | undefined;
                let valueInlineComment: string | undefined;
                const paramIndent = getIndent(line);
                for (let j = lineNum + 1; j <= range.end; j++) {
                    const nextLine = lines[j];
                    const nextIndent = getIndent(nextLine);

                    // 空行はスキップ
                    if (!nextLine.trim()) {
                        continue;
                    }

                    // インデントが浅くなったらパラメータ定義の終わり
                    if (nextIndent <= paramIndent) {
                        break;
                    }

                    // value: を検出
                    const valueMatch = nextLine.match(/^\s*value:\s*(.+)/);
                    if (valueMatch) {
                        value = valueMatch[1].trim();
                        // 行末コメントを分離
                        const valueCommentMatch = value.match(/^(.+?)\s*#\s*(.+)$/);
                        if (valueCommentMatch) {
                            value = valueCommentMatch[1].trim();
                            valueInlineComment = valueCommentMatch[2].trim();
                        }
                        // 引用符を除去
                        if ((value.startsWith('"') && value.endsWith('"')) ||
                            (value.startsWith("'") && value.endsWith("'"))) {
                            value = value.slice(1, -1);
                        }
                        // value の上の行のコメントも取得
                        const valueComments = extractValueComments(lines, j, lineNum + 1, valueInlineComment);
                        valueAboveComment = valueComments.aboveComment;
                        valueInlineComment = valueComments.inlineComment;
                        break;
                    }
                }

                return {
                    name: parameterName,
                    value,
                    valueAboveComment,
                    valueInlineComment,
                    aboveComment: paramComments.aboveComment,
                    inlineComment: paramComments.inlineComment,
                    range: new vscode.Range(
                        lineNum, nameStart,
                        lineNum, nameStart + parameterName.length
                    ),
                    uri: document.uri
                };
            }
        }
    }

    return undefined;
}

// ============================================================================
// 出力パラメータ検索（outputs.parameters）
// ============================================================================

/**
 * カーソル位置を含むテンプレート内から、指定名の出力パラメータ定義を検索
 */
export function findOutputParameterDefinitionInTemplate(
    document: vscode.TextDocument,
    position: vscode.Position,
    parameterName: string
): ParameterDefinition | undefined {
    const text = document.getText();
    const lines = text.split('\n');

    debugLog('[findOutputParameterDefinitionInTemplate] parameterName:', parameterName, 'cursorLine:', position.line);

    // 1. カーソル位置を含むテンプレートの範囲を特定
    const templateRange = findContainingTemplateRange(lines, position.line);
    debugLog('[findOutputParameterDefinitionInTemplate] templateRange:', templateRange);
    if (!templateRange) {
        return undefined;
    }

    // 2. そのテンプレート内の outputs.parameters[] を検索
    const result = findOutputParameterInRange(document, lines, templateRange, parameterName);
    debugLog('[findOutputParameterDefinitionInTemplate] result:', result);
    return result;
}

/**
 * 指定範囲内から出力パラメータ定義を検索 (outputs.parameters)
 */
export function findOutputParameterInRange(
    document: vscode.TextDocument,
    lines: string[],
    range: { start: number; end: number },
    parameterName: string
): ParameterDefinition | undefined {
    let inOutputsSection = false;
    let inParametersSection = false;
    let outputsIndent = 0;
    let parametersIndent = 0;

    debugLog('[findOutputParameterInRange] searching for:', parameterName, 'in range:', range);

    for (let lineNum = range.start; lineNum <= range.end; lineNum++) {
        const line = lines[lineNum];
        const currentIndent = getIndent(line);

        // outputs: セクションの検出
        if (line.match(/^\s*outputs:/)) {
            inOutputsSection = true;
            outputsIndent = currentIndent;
            inParametersSection = false;
            debugLog('[findOutputParameterInRange] found outputs: at line', lineNum, 'indent:', outputsIndent);
            continue;
        }

        // outputs セクション外に出た
        if (inOutputsSection && line.trim() && currentIndent <= outputsIndent && !line.match(/^\s*outputs:/)) {
            debugLog('[findOutputParameterInRange] left outputs section at line', lineNum, 'currentIndent:', currentIndent, 'outputsIndent:', outputsIndent);
            inOutputsSection = false;
            inParametersSection = false;
        }

        // parameters: セクションの検出
        if (inOutputsSection && line.match(/^\s*parameters:/)) {
            inParametersSection = true;
            parametersIndent = currentIndent;
            debugLog('[findOutputParameterInRange] found parameters: at line', lineNum, 'indent:', parametersIndent);
            continue;
        }

        // parameters セクション外に出た
        if (inParametersSection && line.trim() && currentIndent <= parametersIndent && !line.match(/^\s*parameters:/)) {
            debugLog('[findOutputParameterInRange] left parameters section at line', lineNum);
            inParametersSection = false;
        }

        // パラメータ定義の検出 (- name: xxx)
        if (inParametersSection) {
            debugLog('[findOutputParameterInRange] in parameters section, checking line', lineNum, ':', line.trim());
            const paramMatch = line.match(/^\s*-\s*name:\s*([\w-]+)/);
            debugLog('[findOutputParameterInRange] paramMatch:', paramMatch ? paramMatch[1] : 'null', 'target:', parameterName);
            if (paramMatch && paramMatch[1] === parameterName) {
                debugLog('[findOutputParameterInRange] FOUND parameter at line', lineNum);
                const nameStart = line.indexOf(parameterName);

                // パラメータのコメントを抽出（上/行末を分離）
                const paramComments = extractParameterDescription(lines, lineNum, range.start);

                // valueFrom を探す (次の行以降)
                let valueFrom: string | undefined;
                let valueAboveComment: string | undefined;
                let valueInlineComment: string | undefined;
                const paramIndent = getIndent(line);

                for (let j = lineNum + 1; j <= range.end; j++) {
                    const nextLine = lines[j];
                    const nextIndent = getIndent(nextLine);

                    // 空行はスキップ
                    if (!nextLine.trim()) {
                        continue;
                    }

                    // インデントが浅くなったらパラメータ定義の終わり
                    if (nextIndent <= paramIndent) {
                        break;
                    }

                    // valueFrom: セクションを検出
                    if (nextLine.match(/^\s*valueFrom:/)) {
                        // valueFrom の中身を探す
                        const valueFromIndent = nextIndent;
                        for (let k = j + 1; k <= range.end; k++) {
                            const valueFromLine = lines[k];
                            const valueFromLineIndent = getIndent(valueFromLine);

                            if (!valueFromLine.trim()) {
                                continue;
                            }

                            if (valueFromLineIndent <= valueFromIndent) {
                                break;
                            }

                            // path:, expression:, parameter:, default: を検出
                            const pathMatch = valueFromLine.match(/^\s*(path|expression|parameter|default):\s*(.+)/);
                            if (pathMatch) {
                                const valueType = pathMatch[1];
                                let valueContent = pathMatch[2].trim();

                                // 行末コメントを分離
                                const commentMatch = valueContent.match(/^(.+?)\s*#\s*(.+)$/);
                                if (commentMatch) {
                                    valueContent = commentMatch[1].trim();
                                    valueInlineComment = commentMatch[2].trim();
                                }

                                // 引用符を除去
                                if ((valueContent.startsWith('"') && valueContent.endsWith('"')) ||
                                    (valueContent.startsWith("'") && valueContent.endsWith("'"))) {
                                    valueContent = valueContent.slice(1, -1);
                                }

                                valueFrom = `${valueType}: ${valueContent}`;

                                // value の上の行のコメントも取得
                                const valueComments = extractValueComments(lines, k, j + 1, valueInlineComment);
                                valueAboveComment = valueComments.aboveComment;
                                valueInlineComment = valueComments.inlineComment;
                                break;
                            }
                        }
                        break;
                    }
                }

                return {
                    name: parameterName,
                    value: valueFrom,
                    valueAboveComment,
                    valueInlineComment,
                    aboveComment: paramComments.aboveComment,
                    inlineComment: paramComments.inlineComment,
                    range: new vscode.Range(
                        lineNum, nameStart,
                        lineNum, nameStart + parameterName.length
                    ),
                    uri: document.uri
                };
            }
        }
    }

    return undefined;
}

// ============================================================================
// アーティファクト検索（inputs.artifacts / outputs.artifacts）
// ============================================================================

/**
 * カーソル位置を含むテンプレート内から、指定名の入力アーティファクト定義を検索
 */
export function findArtifactDefinitionInTemplate(
    document: vscode.TextDocument,
    position: vscode.Position,
    artifactName: string
): ParameterDefinition | undefined {
    const text = document.getText();
    const lines = text.split('\n');

    debugLog('[findArtifactDefinitionInTemplate] artifactName:', artifactName, 'cursorLine:', position.line);

    // 1. カーソル位置を含むテンプレートの範囲を特定
    const templateRange = findContainingTemplateRange(lines, position.line);
    debugLog('[findArtifactDefinitionInTemplate] templateRange:', templateRange);
    if (!templateRange) {
        return undefined;
    }

    // 2. そのテンプレート内の inputs.artifacts[] を検索
    const result = findArtifactInRange(document, lines, templateRange, artifactName);
    debugLog('[findArtifactDefinitionInTemplate] result:', result);
    return result;
}

/**
 * 指定範囲内から入力アーティファクト定義を検索
 */
export function findArtifactInRange(
    document: vscode.TextDocument,
    lines: string[],
    range: { start: number; end: number },
    artifactName: string
): ParameterDefinition | undefined {
    let inInputsSection = false;
    let inArtifactsSection = false;
    let inputsIndent = 0;
    let artifactsIndent = 0;

    debugLog('[findArtifactInRange] searching for:', artifactName, 'in range:', range);

    for (let lineNum = range.start; lineNum <= range.end; lineNum++) {
        const line = lines[lineNum];
        const currentIndent = getIndent(line);

        // inputs: セクションの検出
        if (line.match(/^\s*inputs:/)) {
            inInputsSection = true;
            inputsIndent = currentIndent;
            inArtifactsSection = false;
            debugLog('[findArtifactInRange] found inputs: at line', lineNum, 'indent:', inputsIndent);
            continue;
        }

        // inputs セクション外に出た
        if (inInputsSection && line.trim() && currentIndent <= inputsIndent && !line.match(/^\s*inputs:/)) {
            debugLog('[findArtifactInRange] left inputs section at line', lineNum);
            inInputsSection = false;
            inArtifactsSection = false;
        }

        // artifacts: セクションの検出
        if (inInputsSection && line.match(/^\s*artifacts:/)) {
            inArtifactsSection = true;
            artifactsIndent = currentIndent;
            debugLog('[findArtifactInRange] found artifacts: at line', lineNum, 'indent:', artifactsIndent);
            continue;
        }

        // artifacts セクション外に出た
        if (inArtifactsSection && line.trim() && currentIndent <= artifactsIndent && !line.match(/^\s*artifacts:/)) {
            debugLog('[findArtifactInRange] left artifacts section at line', lineNum);
            inArtifactsSection = false;
        }

        // アーティファクト定義の検出 (- name: xxx)
        if (inArtifactsSection) {
            debugLog('[findArtifactInRange] in artifacts section, checking line', lineNum, ':', line.trim());
            const artifactMatch = line.match(/^\s*-\s*name:\s*([\w-]+)/);
            debugLog('[findArtifactInRange] artifactMatch:', artifactMatch ? artifactMatch[1] : 'null', 'target:', artifactName);
            if (artifactMatch && artifactMatch[1] === artifactName) {
                debugLog('[findArtifactInRange] FOUND artifact at line', lineNum);
                const nameStart = line.indexOf(artifactName);

                // コメントを抽出
                const comments = extractParameterDescription(lines, lineNum, range.start);

                // path プロパティを探す
                let path: string | undefined;
                let pathAboveComment: string | undefined;
                let pathInlineComment: string | undefined;
                const artifactIndent = getIndent(line);

                for (let j = lineNum + 1; j <= range.end; j++) {
                    const nextLine = lines[j];
                    const nextIndent = getIndent(nextLine);

                    if (!nextLine.trim()) continue;
                    if (nextIndent <= artifactIndent) break;

                    const pathMatch = nextLine.match(/^\s*path:\s*(.+)/);
                    if (pathMatch) {
                        path = pathMatch[1].trim();
                        // 行末コメントを分離
                        const commentMatch = path.match(/^(.+?)\s*#\s*(.+)$/);
                        if (commentMatch) {
                            path = commentMatch[1].trim();
                            pathInlineComment = commentMatch[2].trim();
                        }
                        // 引用符を除去
                        if ((path.startsWith('"') && path.endsWith('"')) ||
                            (path.startsWith("'") && path.endsWith("'"))) {
                            path = path.slice(1, -1);
                        }
                        // path の上のコメントを取得
                        const pathComments = extractValueComments(lines, j, lineNum + 1, pathInlineComment);
                        pathAboveComment = pathComments.aboveComment;
                        pathInlineComment = pathComments.inlineComment;
                        break;
                    }
                }

                return {
                    name: artifactName,
                    value: path,
                    valueAboveComment: pathAboveComment,
                    valueInlineComment: pathInlineComment,
                    aboveComment: comments.aboveComment,
                    inlineComment: comments.inlineComment,
                    range: new vscode.Range(
                        lineNum, nameStart,
                        lineNum, nameStart + artifactName.length
                    ),
                    uri: document.uri
                };
            }
        }
    }

    return undefined;
}

/**
 * カーソル位置を含むテンプレート内から、指定名の出力アーティファクト定義を検索
 */
export function findOutputArtifactDefinitionInTemplate(
    document: vscode.TextDocument,
    position: vscode.Position,
    artifactName: string
): ArtifactDefinition | undefined {
    const text = document.getText();
    const lines = text.split('\n');

    debugLog('[findOutputArtifactDefinitionInTemplate] artifactName:', artifactName, 'cursorLine:', position.line);

    const templateRange = findContainingTemplateRange(lines, position.line);
    debugLog('[findOutputArtifactDefinitionInTemplate] templateRange:', templateRange);
    if (!templateRange) {
        return undefined;
    }

    const result = findOutputArtifactInRange(document, lines, templateRange, artifactName);
    debugLog('[findOutputArtifactDefinitionInTemplate] result:', result);
    return result;
}

/**
 * 指定範囲内から出力アーティファクト定義を検索 (outputs.artifacts)
 */
export function findOutputArtifactInRange(
    document: vscode.TextDocument,
    lines: string[],
    range: { start: number; end: number },
    artifactName: string
): ArtifactDefinition | undefined {
    let inOutputsSection = false;
    let inArtifactsSection = false;
    let outputsIndent = 0;
    let artifactsIndent = 0;

    debugLog('[findOutputArtifactInRange] searching for:', artifactName, 'in range:', range);

    for (let lineNum = range.start; lineNum <= range.end; lineNum++) {
        const line = lines[lineNum];
        const currentIndent = getIndent(line);

        // outputs: セクションの検出
        if (line.match(/^\s*outputs:/)) {
            inOutputsSection = true;
            outputsIndent = currentIndent;
            inArtifactsSection = false;
            debugLog('[findOutputArtifactInRange] found outputs: at line', lineNum, 'indent:', outputsIndent);
            continue;
        }

        // outputs セクション外に出た
        if (inOutputsSection && line.trim() && currentIndent <= outputsIndent && !line.match(/^\s*outputs:/)) {
            debugLog('[findOutputArtifactInRange] left outputs section at line', lineNum);
            inOutputsSection = false;
            inArtifactsSection = false;
        }

        // artifacts: セクションの検出
        if (inOutputsSection && line.match(/^\s*artifacts:/)) {
            inArtifactsSection = true;
            artifactsIndent = currentIndent;
            debugLog('[findOutputArtifactInRange] found artifacts: at line', lineNum, 'indent:', artifactsIndent);
            continue;
        }

        // artifacts セクション外に出た
        if (inArtifactsSection && line.trim() && currentIndent <= artifactsIndent && !line.match(/^\s*artifacts:/)) {
            debugLog('[findOutputArtifactInRange] left artifacts section at line', lineNum);
            inArtifactsSection = false;
        }

        // アーティファクト定義の検出 (- name: xxx)
        if (inArtifactsSection) {
            debugLog('[findOutputArtifactInRange] in artifacts section, checking line', lineNum, ':', line.trim());
            const artifactMatch = line.match(/^\s*-\s*name:\s*([\w-]+)/);
            debugLog('[findOutputArtifactInRange] artifactMatch:', artifactMatch ? artifactMatch[1] : 'null', 'target:', artifactName);
            if (artifactMatch && artifactMatch[1] === artifactName) {
                debugLog('[findOutputArtifactInRange] FOUND artifact at line', lineNum);
                const nameStart = line.indexOf(artifactName);

                // コメントを抽出
                const comments = extractParameterDescription(lines, lineNum, range.start);

                // path を探す
                let path: string | undefined;
                let pathAboveComment: string | undefined;
                let pathInlineComment: string | undefined;
                const artifactIndent = getIndent(line);

                for (let j = lineNum + 1; j <= range.end; j++) {
                    const nextLine = lines[j];
                    const nextIndent = getIndent(nextLine);

                    if (!nextLine.trim()) {
                        continue;
                    }
                    if (nextIndent <= artifactIndent) {
                        break;
                    }

                    const pathMatch = nextLine.match(/^\s*path:\s*(.+)/);
                    if (pathMatch) {
                        path = pathMatch[1].trim();
                        // 行末コメントを分離
                        const commentMatch = path.match(/^(.+?)\s*#\s*(.+)$/);
                        if (commentMatch) {
                            path = commentMatch[1].trim();
                            pathInlineComment = commentMatch[2].trim();
                        }
                        // 引用符を除去
                        if ((path.startsWith('"') && path.endsWith('"')) ||
                            (path.startsWith("'") && path.endsWith("'"))) {
                            path = path.slice(1, -1);
                        }
                        // path の上のコメントを取得
                        const pathComments = extractValueComments(lines, j, lineNum + 1, pathInlineComment);
                        pathAboveComment = pathComments.aboveComment;
                        pathInlineComment = pathComments.inlineComment;
                        break;
                    }
                }

                return {
                    name: artifactName,
                    path,
                    pathAboveComment,
                    pathInlineComment,
                    aboveComment: comments.aboveComment,
                    inlineComment: comments.inlineComment,
                    range: new vscode.Range(
                        lineNum, nameStart,
                        lineNum, nameStart + artifactName.length
                    ),
                    uri: document.uri
                };
            }
        }
    }

    return undefined;
}

// ============================================================================
// item変数検索（withItems / withParam）
// ============================================================================

/**
 * カーソル位置が item 変数参照内にあるか検出
 */
export function findItemVariableReferenceAtPosition(
    document: vscode.TextDocument,
    position: vscode.Position
): ItemVariableReference | undefined {
    const line = document.lineAt(position.line).text;
    const offset = position.character;

    debugLog('[findItemVariableReferenceAtPosition] line:', position.line, 'char:', offset);
    debugLog('[findItemVariableReferenceAtPosition] text:', line);

    // パターン1: {{item.xxx}} (プロパティアクセス)
    // item.xxx の部分全体を range とする
    const itemPropertyRegex = /\{\{item\.([\w-]+)\}\}/g;
    let match;
    while ((match = itemPropertyRegex.exec(line)) !== null) {
        const propertyName = match[1];
        const itemStart = match.index + 2; // '{{' の後
        const itemEnd = match.index + match[0].length - 2; // '}}' の前

        debugLog('[findItemVariableReferenceAtPosition] item.property match:', propertyName, 'range:', itemStart, '-', itemEnd);

        if (offset >= itemStart && offset <= itemEnd) {
            return {
                type: 'item.property',
                propertyName,
                range: new vscode.Range(
                    position.line, itemStart,
                    position.line, itemEnd
                )
            };
        }
    }

    // パターン2: {{item}} (スカラー値)
    // ただし {{item.xxx}} にマッチしないようにする
    const itemRegex = /\{\{item\}\}/g;
    while ((match = itemRegex.exec(line)) !== null) {
        const itemStart = match.index + 2; // '{{' の後
        const itemEnd = match.index + match[0].length - 2; // '}}' の前

        debugLog('[findItemVariableReferenceAtPosition] item match, range:', itemStart, '-', itemEnd);

        if (offset >= itemStart && offset <= itemEnd) {
            return {
                type: 'item',
                range: new vscode.Range(
                    position.line, itemStart,
                    position.line, itemEnd
                )
            };
        }
    }

    return undefined;
}

/**
 * カーソル位置を含むステップ/タスクの withItems または withParam を検索
 */
export function findItemSourceDefinition(
    document: vscode.TextDocument,
    position: vscode.Position
): ItemSourceDefinition | undefined {
    const text = document.getText();
    const lines = text.split('\n');

    debugLog('[findItemSourceDefinition] cursorLine:', position.line);

    // 1. カーソル位置を含むステップ/タスクの範囲を特定
    const stepRange = findContainingStepOrTaskRange(lines, position.line);
    if (!stepRange) {
        debugLog('[findItemSourceDefinition] step/task range not found');
        return undefined;
    }

    debugLog('[findItemSourceDefinition] stepRange:', stepRange);

    // 2. そのステップ/タスク内で withItems または withParam を検索
    return findWithItemsOrParamInRange(document, lines, stepRange);
}

/**
 * 指定行を含むステップ/タスクの範囲を返す
 * （workflow-features.tsに移動すべきだが、ここでも必要なので一時的に定義）
 */
function findContainingStepOrTaskRange(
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

/**
 * 指定範囲内から withItems または withParam を検索
 */
export function findWithItemsOrParamInRange(
    document: vscode.TextDocument,
    lines: string[],
    range: { start: number; end: number }
): ItemSourceDefinition | undefined {
    debugLog('[findWithItemsOrParamInRange] range:', range);

    for (let lineNum = range.start; lineNum <= range.end; lineNum++) {
        const line = lines[lineNum];

        // withItems: の検出
        const withItemsMatch = line.match(/^(\s*)withItems:/);
        if (withItemsMatch) {
            debugLog('[findWithItemsOrParamInRange] found withItems at line:', lineNum);
            const items = parseWithItemsValues(lines, lineNum);
            const comments = extractLineComments(lines, lineNum);

            return {
                type: 'withItems',
                items,
                aboveComment: comments.aboveComment,
                inlineComment: comments.inlineComment,
                range: new vscode.Range(
                    lineNum, withItemsMatch[1].length,
                    lineNum, line.length
                ),
                uri: document.uri
            };
        }

        // withParam: の検出
        const withParamMatch = line.match(/^(\s*)withParam:\s*(.+)/);
        if (withParamMatch) {
            debugLog('[findWithItemsOrParamInRange] found withParam at line:', lineNum);
            let paramExpression = withParamMatch[2].trim();
            // クオートを除去
            if ((paramExpression.startsWith('"') && paramExpression.endsWith('"')) ||
                (paramExpression.startsWith("'") && paramExpression.endsWith("'"))) {
                paramExpression = paramExpression.slice(1, -1);
            }
            const comments = extractLineComments(lines, lineNum);

            return {
                type: 'withParam',
                paramExpression,
                aboveComment: comments.aboveComment,
                inlineComment: comments.inlineComment,
                range: new vscode.Range(
                    lineNum, withParamMatch[1].length,
                    lineNum, line.length
                ),
                uri: document.uri
            };
        }
    }

    debugLog('[findWithItemsOrParamInRange] withItems/withParam not found');
    return undefined;
}

/**
 * withItems の値配列を解析
 */
function parseWithItemsValues(
    lines: string[],
    withItemsLine: number
): ItemValue[] {
    const items: ItemValue[] = [];
    const withItemsIndent = getIndent(lines[withItemsLine]);
    const line = lines[withItemsLine];

    debugLog('[parseWithItemsValues] withItemsLine:', withItemsLine, 'indent:', withItemsIndent);

    // インライン配列の検出: withItems: [a, b, c]
    const inlineMatch = line.match(/withItems:\s*\[(.+)\]/);
    if (inlineMatch) {
        debugLog('[parseWithItemsValues] inline array detected');
        const inlineItems = inlineMatch[1].split(',').map(s => s.trim());
        for (const item of inlineItems) {
            items.push(parseItemValue(item));
        }
        return items;
    }

    // 複数行配列の解析
    for (let i = withItemsLine + 1; i < lines.length; i++) {
        const currentLine = lines[i];

        if (!currentLine.trim()) continue;

        const currentIndent = getIndent(currentLine);
        // インデントが浅くなったら終了
        if (currentIndent <= withItemsIndent) {
            break;
        }

        // 配列要素の検出: "- xxx" または "- { key: value }"
        const itemMatch = currentLine.match(/^\s*-\s*(.+)/);
        if (itemMatch) {
            const value = itemMatch[1].trim();
            items.push(parseItemValue(value));
        }
    }

    debugLog('[parseWithItemsValues] parsed items:', items.length);
    return items;
}

/**
 * 個別のアイテム値を解析
 */
function parseItemValue(value: string): ItemValue {
    // オブジェクト形式: { key: value, ... }
    if (value.startsWith('{') && value.endsWith('}')) {
        const properties = extractObjectProperties(value);
        return {
            value,
            valueType: 'object',
            properties
        };
    }

    // 数値
    if (/^-?\d+(\.\d+)?$/.test(value)) {
        return { value, valueType: 'number' };
    }

    // 真偽値
    if (value === 'true' || value === 'false') {
        return { value, valueType: 'boolean' };
    }

    // 文字列（クオート除去）
    let strValue = value;
    if ((strValue.startsWith('"') && strValue.endsWith('"')) ||
        (strValue.startsWith("'") && strValue.endsWith("'"))) {
        strValue = strValue.slice(1, -1);
    }

    return { value: strValue, valueType: 'string' };
}
