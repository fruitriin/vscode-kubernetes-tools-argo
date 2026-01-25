/**
 * Argo Workflows Support Extension - Workflow Features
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
    WorkflowVariableReference,
    WorkflowParameterDefinition,
    WorkflowLabelDefinition,
    WorkflowAnnotationDefinition,
    ParameterDefinition,
    ArtifactDefinition,
    ScriptResultDefinition
} from '../argo-types';
import {
    debugLog,
    getIndent,
    extractParameterDescription,
    extractValueComments,
    extractTemplateComments,
    unquoteValue,
    splitInlineComment,
    findContainingTemplateRange
} from './utils';
import { findTemplateRangeByName, } from './template-features';
import { findOutputParameterInRange, findOutputArtifactInRange } from './parameter-features';

// ============================================================================
// Workflow変数参照検出
// ============================================================================

/**
 * カーソル位置が workflow.* 変数参照内にあるか検出
 */
export function findWorkflowVariableReferenceAtPosition(
    document: vscode.TextDocument,
    position: vscode.Position
): WorkflowVariableReference | undefined {
    const line = document.lineAt(position.line).text;
    const offset = position.character;

    // パターン1: {{workflow.parameters.xxx}}
    const paramsRegex = /\{\{workflow\.parameters\.([\w-]+)\}\}/g;
    let match;
    while ((match = paramsRegex.exec(line)) !== null) {
        const paramName = match[1];
        const start = match.index;
        const end = start + match[0].length - 2; // }} を除く

        if (offset >= start && offset <= end) {
            return {
                type: 'workflow.parameters',
                subKey: paramName,
                range: new vscode.Range(
                    position.line, start + 2,  // {{ を除く
                    position.line, end
                )
            };
        }
    }

    // パターン2: {{workflow.outputs.parameters.xxx}}
    const outputParamsRegex = /\{\{workflow\.outputs\.parameters\.([\w-]+)\}\}/g;
    while ((match = outputParamsRegex.exec(line)) !== null) {
        const paramName = match[1];
        const start = match.index;
        const end = start + match[0].length - 2;

        if (offset >= start && offset <= end) {
            return {
                type: 'workflow.outputs.parameters',
                subKey: paramName,
                range: new vscode.Range(
                    position.line, start + 2,
                    position.line, end
                )
            };
        }
    }

    // パターン3: {{workflow.outputs.artifacts.xxx}}
    const outputArtifactsRegex = /\{\{workflow\.outputs\.artifacts\.([\w-]+)\}\}/g;
    while ((match = outputArtifactsRegex.exec(line)) !== null) {
        const artifactName = match[1];
        const start = match.index;
        const end = start + match[0].length - 2;

        if (offset >= start && offset <= end) {
            return {
                type: 'workflow.outputs.artifacts',
                subKey: artifactName,
                range: new vscode.Range(
                    position.line, start + 2,
                    position.line, end
                )
            };
        }
    }

    // パターン4: {{workflow.annotations.xxx}} / {{workflow.annotations.json}}
    const annotationsRegex = /\{\{workflow\.annotations\.([\w.-]+)\}\}/g;
    while ((match = annotationsRegex.exec(line)) !== null) {
        const key = match[1];
        const start = match.index;
        const end = start + match[0].length - 2;

        if (offset >= start && offset <= end) {
            return {
                type: 'workflow.annotations',
                subKey: key,
                range: new vscode.Range(
                    position.line, start + 2,
                    position.line, end
                )
            };
        }
    }

    // パターン5: {{workflow.labels.xxx}} / {{workflow.labels.json}}
    const labelsRegex = /\{\{workflow\.labels\.([\w.-]+)\}\}/g;
    while ((match = labelsRegex.exec(line)) !== null) {
        const key = match[1];
        const start = match.index;
        const end = start + match[0].length - 2;

        if (offset >= start && offset <= end) {
            return {
                type: 'workflow.labels',
                subKey: key,
                range: new vscode.Range(
                    position.line, start + 2,
                    position.line, end
                )
            };
        }
    }

    // パターン6: {{workflow.creationTimestamp.xxx}} (strftime format)
    const timestampFormatRegex = /\{\{workflow\.creationTimestamp\.([A-Za-z0-9]+)\}\}/g;
    while ((match = timestampFormatRegex.exec(line)) !== null) {
        const format = match[1];
        const start = match.index;
        const end = start + match[0].length - 2;

        if (offset >= start && offset <= end) {
            return {
                type: 'workflow.creationTimestamp',
                format: format,
                range: new vscode.Range(
                    position.line, start + 2,
                    position.line, end
                )
            };
        }
    }

    // パターン7: 単純な workflow.* 変数
    const simpleVars = [
        'workflow.name',
        'workflow.namespace',
        'workflow.uid',
        'workflow.serviceAccountName',
        'workflow.creationTimestamp',
        'workflow.duration',
        'workflow.priority',
        'workflow.status',
        'workflow.mainEntrypoint',
        'workflow.scheduledTime'
    ] as const;

    for (const varName of simpleVars) {
        const regex = new RegExp(`\\{\\{${varName.replace(/\./g, '\\.')}\\}\\}`, 'g');
        while ((match = regex.exec(line)) !== null) {
            const start = match.index;
            const end = start + match[0].length - 2;

            if (offset >= start && offset <= end) {
                return {
                    type: varName as WorkflowVariableReference['type'],
                    range: new vscode.Range(
                        position.line, start + 2,
                        position.line, end
                    )
                };
            }
        }
    }

    return undefined;
}

// ============================================================================
// Workflowパラメータ定義検索
// ============================================================================

/**
 * ドキュメント内から workflow.parameters の定義を検索
 * (spec.arguments.parameters セクション)
 */
export function findWorkflowParameterDefinition(
    document: vscode.TextDocument,
    parameterName: string
): WorkflowParameterDefinition | undefined {
    const text = document.getText();
    const lines = text.split('\n');

    let inSpec = false;
    let inArguments = false;
    let inParameters = false;
    let specIndent = 0;
    let argumentsIndent = 0;
    let parametersIndent = 0;

    for (let lineNum = 0; lineNum < lines.length; lineNum++) {
        const line = lines[lineNum];
        const currentIndent = getIndent(line);

        // ドキュメント区切り
        if (line.trim() === '---') {
            inSpec = false;
            inArguments = false;
            inParameters = false;
            continue;
        }

        // spec: セクションの検出
        if (line.match(/^spec:/)) {
            inSpec = true;
            specIndent = 0;
            inArguments = false;
            inParameters = false;
            continue;
        }

        // spec セクション外に出た
        if (inSpec && line.trim() && currentIndent <= specIndent && !line.match(/^spec:/)) {
            inSpec = false;
            inArguments = false;
            inParameters = false;
        }

        // arguments: セクションの検出
        if (inSpec && line.match(/^\s*arguments:/)) {
            inArguments = true;
            argumentsIndent = currentIndent;
            inParameters = false;
            continue;
        }

        // arguments セクション外に出た
        if (inArguments && line.trim() && currentIndent <= argumentsIndent && !line.match(/^\s*arguments:/)) {
            inArguments = false;
            inParameters = false;
        }

        // parameters: セクションの検出
        if (inArguments && line.match(/^\s*parameters:/)) {
            inParameters = true;
            parametersIndent = currentIndent;
            continue;
        }

        // parameters セクション外に出た
        if (inParameters && line.trim() && currentIndent <= parametersIndent && !line.match(/^\s*parameters:/)) {
            inParameters = false;
        }

        // パラメータ定義の検出
        if (inParameters) {
            const paramMatch = line.match(/^\s*-\s*name:\s*([\w-]+)/);
            if (paramMatch && paramMatch[1] === parameterName) {
                const nameStart = line.indexOf(parameterName);

                // コメントを抽出
                const comments = extractParameterDescription(lines, lineNum, 0);

                // value を探す
                let value: string | undefined;
                let valueAboveComment: string | undefined;
                let valueInlineComment: string | undefined;
                const paramIndent = getIndent(line);

                for (let j = lineNum + 1; j < lines.length; j++) {
                    const nextLine = lines[j];
                    const nextIndent = getIndent(nextLine);

                    if (!nextLine.trim()) continue;
                    if (nextIndent <= paramIndent) break;

                    const valueMatch = nextLine.match(/^\s*value:\s*(.+)/);
                    if (valueMatch) {
                        // 行末コメントを分離し、引用符を除去
                        const split = splitInlineComment(valueMatch[1]);
                        value = unquoteValue(split.value);
                        valueInlineComment = split.inlineComment;
                        // value の上のコメント
                        const valueComments = extractValueComments(lines, j, lineNum + 1, valueInlineComment);
                        valueAboveComment = valueComments.aboveComment;
                        valueInlineComment = valueComments.inlineComment;
                        break;
                    }
                }

                return {
                    name: parameterName,
                    value,
                    aboveComment: comments.aboveComment,
                    inlineComment: comments.inlineComment,
                    valueAboveComment,
                    valueInlineComment,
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
// ステップ/タスク解決とステップ範囲検索
// ============================================================================

/**
 * ステップ/タスク参照からテンプレート名を解決
 * steps.xxx または tasks.xxx の xxx からそのステップ/タスクが参照するテンプレート名を返す
 */
export function resolveStepOrTaskTemplate(
    document: vscode.TextDocument,
    position: vscode.Position,
    stepOrTaskName: string,
    isTask: boolean
): string | undefined {
    const text = document.getText();
    const lines = text.split('\n');

    debugLog('[resolveStepOrTaskTemplate] stepOrTaskName:', stepOrTaskName, 'isTask:', isTask, 'cursorLine:', position.line);

    // カーソル位置を含むテンプレートの範囲を特定
    const templateRange = findContainingTemplateRange(lines, position.line);
    if (!templateRange) {
        debugLog('[resolveStepOrTaskTemplate] template range not found');
        return undefined;
    }

    debugLog('[resolveStepOrTaskTemplate] templateRange:', templateRange);

    // ステップ/タスク定義を検索
    const sectionKeyword = isTask ? 'tasks:' : 'steps:';
    let inSection = false;
    let sectionIndent = 0;
    let foundStepOrTask = false;
    let stepIndent = 0;

    for (let lineNum = templateRange.start; lineNum <= templateRange.end; lineNum++) {
        const line = lines[lineNum];
        const currentIndent = getIndent(line);

        // steps:/tasks: セクションの検出
        if (line.match(new RegExp(`^\\s*${sectionKeyword.replace(':', '\\s*:')}`))) {
            inSection = true;
            sectionIndent = currentIndent;
            debugLog('[resolveStepOrTaskTemplate] found section:', sectionKeyword, 'at line', lineNum);
            continue;
        }

        // セクション外に出た
        if (inSection && line.trim() && currentIndent <= sectionIndent && !line.match(new RegExp(`^\\s*${sectionKeyword}`))) {
            inSection = false;
            foundStepOrTask = false;
        }

        if (!inSection) continue;

        // ステップ/タスク名の検出 (- name: xxx または - - name: xxx)
        const nameMatch = line.match(/^\s*-\s*(?:-\s*)?name:\s*([\w-]+)/);
        if (nameMatch) {
            if (nameMatch[1] === stepOrTaskName) {
                foundStepOrTask = true;
                stepIndent = currentIndent;
                debugLog('[resolveStepOrTaskTemplate] found step/task:', stepOrTaskName, 'at line', lineNum);
            } else if (foundStepOrTask) {
                // 別のステップ/タスクに入った
                foundStepOrTask = false;
            }
            continue;
        }

        // template: の検出
        if (foundStepOrTask) {
            // インデントが浅くなったらステップ/タスク定義の終わり
            if (line.trim() && currentIndent <= stepIndent) {
                foundStepOrTask = false;
                continue;
            }

            const templateMatch = line.match(/^\s*template:\s*([\w-]+)/);
            if (templateMatch) {
                debugLog('[resolveStepOrTaskTemplate] found template:', templateMatch[1]);
                return templateMatch[1];
            }
        }
    }

    debugLog('[resolveStepOrTaskTemplate] template not found for', stepOrTaskName);
    return undefined;
}


/**
 * ステップ/タスク参照の出力パラメータ定義を検索
 * {{steps.xxx.outputs.parameters.yyy}} または {{tasks.xxx.outputs.parameters.yyy}} の定義を検索
 */
export function findStepOutputParameterDefinition(
    document: vscode.TextDocument,
    position: vscode.Position,
    stepOrTaskName: string,
    parameterName: string,
    isTask: boolean
): ParameterDefinition | undefined {
    debugLog('[findStepOutputParameterDefinition] step:', stepOrTaskName, 'param:', parameterName, 'isTask:', isTask);

    // 1. ステップ/タスクが参照するテンプレート名を解決
    const templateName = resolveStepOrTaskTemplate(document, position, stepOrTaskName, isTask);
    if (!templateName) {
        debugLog('[findStepOutputParameterDefinition] could not resolve template for step/task:', stepOrTaskName);
        return undefined;
    }

    debugLog('[findStepOutputParameterDefinition] resolved template:', templateName);

    // 2. そのテンプレートの outputs.parameters を検索
    const text = document.getText();
    const lines = text.split('\n');

    // テンプレート定義を検索
    const templateRange = findTemplateRangeByName(lines, templateName, position.line);
    if (!templateRange) {
        debugLog('[findStepOutputParameterDefinition] template range not found for:', templateName);
        return undefined;
    }

    debugLog('[findStepOutputParameterDefinition] template range:', templateRange);

    // そのテンプレート内の outputs.parameters を検索
    return findOutputParameterInRange(document, lines, templateRange, parameterName);
}

/**
 * ステップ/タスク参照の出力アーティファクト定義を検索
 */
export function findStepOutputArtifactDefinition(
    document: vscode.TextDocument,
    position: vscode.Position,
    stepOrTaskName: string,
    artifactName: string,
    isTask: boolean
): ArtifactDefinition | undefined {
    debugLog('[findStepOutputArtifactDefinition] stepOrTaskName:', stepOrTaskName, 'artifactName:', artifactName, 'isTask:', isTask);

    // 1. ステップ/タスクが参照するテンプレート名を解決 (既存関数を再利用)
    const templateName = resolveStepOrTaskTemplate(document, position, stepOrTaskName, isTask);
    debugLog('[findStepOutputArtifactDefinition] resolved templateName:', templateName);
    if (!templateName) {
        return undefined;
    }

    // 2. そのテンプレートの outputs.artifacts を検索
    const text = document.getText();
    const lines = text.split('\n');

    const templateRange = findTemplateRangeByName(lines, templateName, position.line);
    debugLog('[findStepOutputArtifactDefinition] templateRange:', templateRange);
    if (!templateRange) {
        return undefined;
    }

    const result = findOutputArtifactInRange(document, lines, templateRange, artifactName);
    debugLog('[findStepOutputArtifactDefinition] result:', result);
    return result;
}


// ============================================================================
// スクリプト結果検索
// ============================================================================

/**
 * ステップ/タスクのスクリプト結果 (outputs.result) 定義を検索
 * 注: outputs.result はスクリプトテンプレートで暗黙的に存在する
 */
export function findScriptResultDefinition(
    document: vscode.TextDocument,
    position: vscode.Position,
    stepOrTaskName: string,
    isTask: boolean
): ScriptResultDefinition | undefined {
    debugLog('[findScriptResultDefinition] stepOrTaskName:', stepOrTaskName, 'isTask:', isTask);

    // 1. ステップ/タスクが参照するテンプレート名を解決
    const templateName = resolveStepOrTaskTemplate(document, position, stepOrTaskName, isTask);
    debugLog('[findScriptResultDefinition] resolved templateName:', templateName);
    if (!templateName) {
        return undefined;
    }

    // 2. そのテンプレートの script: セクションを検索
    const text = document.getText();
    const lines = text.split('\n');

    const templateRange = findTemplateRangeByName(lines, templateName, position.line);
    debugLog('[findScriptResultDefinition] templateRange:', templateRange);
    if (!templateRange) {
        return undefined;
    }

    const result = findScriptInRange(document, lines, templateRange, templateName);
    debugLog('[findScriptResultDefinition] result:', result);
    return result;
}

/**
 * テンプレート範囲内から script: セクションを検索
 */
function findScriptInRange(
    document: vscode.TextDocument,
    lines: string[],
    range: { start: number; end: number },
    templateName: string
): ScriptResultDefinition | undefined {
    debugLog('[findScriptInRange] searching in range:', range, 'templateName:', templateName);

    // テンプレート定義行 (- name: xxx) を見つける
    let nameLineNum = range.start;
    for (let i = range.start; i <= range.end; i++) {
        if (lines[i].match(/^\s*-\s*name:/)) {
            nameLineNum = i;
            break;
        }
    }

    // テンプレートのコメントを取得
    const templateComments = extractTemplateComments(lines, nameLineNum);

    for (let lineNum = range.start; lineNum <= range.end; lineNum++) {
        const line = lines[lineNum];

        // script: セクションの検出
        if (line.match(/^\s*script:/)) {
            debugLog('[findScriptInRange] found script: at line', lineNum);

            // command を探して言語を推測
            let scriptLanguage: string | undefined;
            const scriptIndent = getIndent(line);

            for (let j = lineNum + 1; j <= range.end; j++) {
                const nextLine = lines[j];
                const nextIndent = getIndent(nextLine);

                if (!nextLine.trim()) {
                    continue;
                }
                if (nextIndent <= scriptIndent) {
                    break;
                }

                const commandMatch = nextLine.match(/^\s*command:\s*\[(.+)\]/);
                if (commandMatch) {
                    const commands = commandMatch[1].split(',').map(c => c.trim().replace(/['"]/g, ''));
                    // 最初のコマンドから言語を推測
                    scriptLanguage = commands[0];
                    debugLog('[findScriptInRange] found command, language:', scriptLanguage);
                    break;
                }
            }

            return {
                templateName,
                scriptLanguage,
                aboveComment: templateComments.aboveComment,
                inlineComment: templateComments.inlineComment,
                range: new vscode.Range(
                    lineNum, getIndent(line),
                    lineNum, line.trimEnd().length
                ),
                uri: document.uri
            };
        }
    }

    debugLog('[findScriptInRange] script: not found');
    return undefined;
}

// ============================================================================
// Workflowラベル/アノテーション定義検索
// ============================================================================

/**
 * ドキュメント内から workflow.labels の定義を検索
 * (metadata.labels セクション)
 */
export function findWorkflowLabelDefinition(
    document: vscode.TextDocument,
    labelKey: string
): WorkflowLabelDefinition | undefined {
    const text = document.getText();
    const lines = text.split('\n');

    let inMetadata = false;
    let inLabels = false;
    let metadataIndent = 0;
    let labelsIndent = 0;

    for (let lineNum = 0; lineNum < lines.length; lineNum++) {
        const line = lines[lineNum];
        const currentIndent = getIndent(line);

        // ドキュメント区切り
        if (line.trim() === '---') {
            inMetadata = false;
            inLabels = false;
            continue;
        }

        // metadata: セクションの検出
        if (line.match(/^metadata:/)) {
            inMetadata = true;
            metadataIndent = 0;
            inLabels = false;
            continue;
        }

        // metadata セクション外に出た
        if (inMetadata && line.trim() && currentIndent <= metadataIndent && !line.match(/^metadata:/)) {
            inMetadata = false;
            inLabels = false;
        }

        // labels: セクションの検出
        if (inMetadata && line.match(/^\s*labels:/)) {
            inLabels = true;
            labelsIndent = currentIndent;
            continue;
        }

        // labels セクション外に出た
        if (inLabels && line.trim() && currentIndent <= labelsIndent && !line.match(/^\s*labels:/)) {
            inLabels = false;
        }

        // ラベル定義の検出
        if (inLabels) {
            const labelMatch = line.match(/^\s*([\w.-]+):\s*(.+)?/);
            if (labelMatch && labelMatch[1] === labelKey) {
                const keyStart = line.indexOf(labelKey);
                const valueStr = labelMatch[2];

                // 行末コメントを分離し、引用符を除去
                let value: string | undefined;
                let inlineComment: string | undefined;
                if (valueStr) {
                    const split = splitInlineComment(valueStr);
                    value = unquoteValue(split.value);
                    inlineComment = split.inlineComment;
                }

                // 上のコメントを抽出
                let aboveComment: string | undefined;
                for (let j = lineNum - 1; j >= 0; j--) {
                    const prevLine = lines[j];
                    if (!prevLine.trim()) continue;
                    if (prevLine.trim().startsWith('#')) {
                        const commentText = prevLine.trim().substring(1).trim();
                        aboveComment = aboveComment ? `${commentText}\n${aboveComment}` : commentText;
                    } else {
                        break;
                    }
                }

                return {
                    key: labelKey,
                    value,
                    aboveComment,
                    inlineComment,
                    range: new vscode.Range(
                        lineNum, keyStart,
                        lineNum, keyStart + labelKey.length
                    ),
                    uri: document.uri
                };
            }
        }
    }

    return undefined;
}

/**
 * ドキュメント内から workflow.annotations の定義を検索
 * (metadata.annotations セクション)
 */
export function findWorkflowAnnotationDefinition(
    document: vscode.TextDocument,
    annotationKey: string
): WorkflowAnnotationDefinition | undefined {
    const text = document.getText();
    const lines = text.split('\n');

    let inMetadata = false;
    let inAnnotations = false;
    let metadataIndent = 0;
    let annotationsIndent = 0;

    for (let lineNum = 0; lineNum < lines.length; lineNum++) {
        const line = lines[lineNum];
        const currentIndent = getIndent(line);

        // ドキュメント区切り
        if (line.trim() === '---') {
            inMetadata = false;
            inAnnotations = false;
            continue;
        }

        // metadata: セクションの検出
        if (line.match(/^metadata:/)) {
            inMetadata = true;
            metadataIndent = 0;
            inAnnotations = false;
            continue;
        }

        // metadata セクション外に出た
        if (inMetadata && line.trim() && currentIndent <= metadataIndent && !line.match(/^metadata:/)) {
            inMetadata = false;
            inAnnotations = false;
        }

        // annotations: セクションの検出
        if (inMetadata && line.match(/^\s*annotations:/)) {
            inAnnotations = true;
            annotationsIndent = currentIndent;
            continue;
        }

        // annotations セクション外に出た
        if (inAnnotations && line.trim() && currentIndent <= annotationsIndent && !line.match(/^\s*annotations:/)) {
            inAnnotations = false;
        }

        // アノテーション定義の検出
        if (inAnnotations) {
            const annotationMatch = line.match(/^\s*([\w.-]+):\s*(.+)?/);
            if (annotationMatch && annotationMatch[1] === annotationKey) {
                const keyStart = line.indexOf(annotationKey);
                const valueStr = annotationMatch[2];

                // 行末コメントを分離し、引用符を除去
                let value: string | undefined;
                let inlineComment: string | undefined;
                if (valueStr) {
                    const split = splitInlineComment(valueStr);
                    value = unquoteValue(split.value);
                    inlineComment = split.inlineComment;
                }

                // 上のコメントを抽出
                let aboveComment: string | undefined;
                for (let j = lineNum - 1; j >= 0; j--) {
                    const prevLine = lines[j];
                    if (!prevLine.trim()) continue;
                    if (prevLine.trim().startsWith('#')) {
                        const commentText = prevLine.trim().substring(1).trim();
                        aboveComment = aboveComment ? `${commentText}\n${aboveComment}` : commentText;
                    } else {
                        break;
                    }
                }

                return {
                    key: annotationKey,
                    value,
                    aboveComment,
                    inlineComment,
                    range: new vscode.Range(
                        lineNum, keyStart,
                        lineNum, keyStart + annotationKey.length
                    ),
                    uri: document.uri
                };
            }
        }
    }

    return undefined;
}
