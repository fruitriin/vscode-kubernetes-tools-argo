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
import { findValuesYamlForTemplate, findValuesDefinition } from '../helm-values-parser';
import { findHelpersFilesForTemplate, findDefineDefinition } from '../helm-include-parser';
import { getReleasePropertyDescription } from '../helm-release-parser';
import { HelmValuesReference, HelmIncludeReference, HelmReleaseReference } from '../argo-types';

/**
 * Helm Values 参照 ({{ .Values.xxx }}) のホバー内容を生成
 */
export async function createValuesHover(
    document: vscode.TextDocument,
    valuesRef: HelmValuesReference
): Promise<vscode.Hover> {
    const valuesUri = await findValuesYamlForTemplate(document.uri.fsPath);

    const md = new vscode.MarkdownString();
    md.appendMarkdown(`**Helm Value**\n\n`);
    md.appendMarkdown(`\`.Values.${valuesRef.path}\`\n\n`);

    if (!valuesUri) {
        md.appendMarkdown(`*values.yaml not found*`);
        return new vscode.Hover(md, valuesRef.range);
    }

    let valuesDoc: vscode.TextDocument;
    try {
        valuesDoc = await vscode.workspace.openTextDocument(valuesUri);
    } catch {
        md.appendMarkdown(`*Failed to read values.yaml*`);
        return new vscode.Hover(md, valuesRef.range);
    }
    const definition = findValuesDefinition(valuesDoc, valuesRef.pathParts);

    if (definition) {
        // コメント説明
        if (definition.aboveComment) {
            md.appendMarkdown(`${definition.aboveComment}\n\n`);
        }
        if (definition.inlineComment) {
            md.appendMarkdown(`*${definition.inlineComment}*\n\n`);
        }

        // 値の表示
        md.appendMarkdown(`**Value** (\`${definition.valueType}\`):\n`);
        if (definition.valueType === 'object' || definition.valueType === 'array') {
            md.appendCodeblock(definition.value, 'yaml');
        } else {
            md.appendMarkdown(`\`${definition.value}\`\n\n`);
        }

        // 定義場所
        const relativePath = vscode.workspace.asRelativePath(definition.uri);
        const lineNumber = definition.range.start.line + 1;
        md.appendMarkdown(`\n[${relativePath}:${lineNumber}](${definition.uri.toString()}#L${lineNumber})`);
    } else {
        md.appendMarkdown(`*Key not found in values.yaml*`);
    }

    return new vscode.Hover(md, valuesRef.range);
}

/**
 * Helm include/template 参照 ({{ include "xxx" . }}) のホバー内容を生成
 */
export async function createIncludeHover(
    document: vscode.TextDocument,
    includeRef: HelmIncludeReference
): Promise<vscode.Hover> {
    const md = new vscode.MarkdownString();
    md.appendMarkdown(`**Helm Template**\n\n`);
    md.appendMarkdown(`\`${includeRef.templateName}\`\n\n`);

    // 定義を検索
    const helpersFiles = await findHelpersFilesForTemplate(document.uri.fsPath);
    let definition;

    for (const helperUri of helpersFiles) {
        try {
            const helperDoc = await vscode.workspace.openTextDocument(helperUri);
            definition = findDefineDefinition(helperDoc, includeRef.templateName);
            if (definition) break;
        } catch {
            // ファイル読み込み失敗時は次のファイルへ
            continue;
        }
    }

    if (!definition) {
        definition = findDefineDefinition(document, includeRef.templateName);
    }

    if (definition) {
        // コメント説明
        if (definition.comment) {
            md.appendMarkdown(`${definition.comment}\n\n`);
        }

        // テンプレート本体 (最初の10行のみ)
        md.appendMarkdown(`**Template:**\n`);
        const previewBody = definition.body.split('\n').slice(0, 10).join('\n');
        md.appendCodeblock(previewBody, 'gotpl');

        if (definition.body.split('\n').length > 10) {
            md.appendMarkdown(`\n*... (truncated)*\n`);
        }

        // 定義場所
        const relativePath = vscode.workspace.asRelativePath(definition.uri);
        const lineNumber = definition.range.start.line + 1;
        md.appendMarkdown(`\n[${relativePath}:${lineNumber}](${definition.uri.toString()}#L${lineNumber})`);
    } else {
        md.appendMarkdown(`*Template not found*`);
    }

    return new vscode.Hover(md, includeRef.range);
}

/**
 * Helm Release 参照 ({{ .Release.xxx }}) のホバー内容を生成
 */
export function createReleaseHover(releaseRef: HelmReleaseReference): vscode.Hover {
    const info = getReleasePropertyDescription(releaseRef.property);

    const md = new vscode.MarkdownString();
    md.appendMarkdown(`**Helm Release: ${info.title}**\n\n`);
    md.appendMarkdown(`\`.Release.${releaseRef.property}\`\n\n`);
    md.appendMarkdown(`${info.description}\n\n`);
    md.appendMarkdown(`**Type**: \`${info.valueType}\`\n\n`);

    if (info.example) {
        md.appendMarkdown(`**Example**: \`${info.example}\``);
    }

    return new vscode.Hover(md, releaseRef.range);
}
