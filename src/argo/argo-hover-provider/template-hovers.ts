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
import { findTemplateDefinitions } from '../argo-yaml-parser';
import { ArgoTemplateIndex } from '../argo-template-index';
import { TemplateReference } from '../argo-types';
import { buildTemplateYaml } from './hover-utils';

/**
 * 直接参照 (template: xxx) のホバー内容を生成
 */
export function createDirectReferenceHover(
    document: vscode.TextDocument,
    reference: TemplateReference
): vscode.Hover {
    const definitions = findTemplateDefinitions(document);
    const target = definitions.find(d => d.name === reference.templateName);

    const md = new vscode.MarkdownString();
    md.appendMarkdown(`**Argo Template**\n\n`);

    if (target) {
        // テンプレート定義をYAML風に表示（コメント位置を保持）
        const yaml = buildTemplateYaml(
            reference.templateName,
            target.aboveComment,
            target.inlineComment
        );
        md.appendCodeblock(yaml, 'yaml');

        const lineNumber = target.range.start.line + 1;
        md.appendMarkdown(`\nDefined at line ${lineNumber} in this file`);
    } else {
        md.appendMarkdown(`\`${reference.templateName}\`\n\n`);
        md.appendMarkdown(`Template not found in this file`);
    }

    return new vscode.Hover(md, reference.range);
}

/**
 * templateRef 参照のホバー内容を生成
 */
export async function createTemplateRefHover(
    reference: TemplateReference,
    templateIndex: ArgoTemplateIndex
): Promise<vscode.Hover> {
    const clusterScope = reference.clusterScope ?? false;
    const kindLabel = clusterScope ? 'ClusterWorkflowTemplate' : 'WorkflowTemplate';

    const md = new vscode.MarkdownString();
    md.appendMarkdown(`**Argo Template Reference**\n\n`);

    // WorkflowTemplate 名
    if (reference.workflowTemplateName) {
        md.appendMarkdown(`**${kindLabel}**: \`${reference.workflowTemplateName}\`\n\n`);
    } else {
        md.appendMarkdown(`**${kindLabel}**: *(Helm template)*\n\n`);
    }

    // 定義元を検索
    let template;
    if (reference.workflowTemplateName) {
        template = await templateIndex.findTemplate(
            reference.workflowTemplateName,
            reference.templateName,
            clusterScope
        );
    } else {
        template = await templateIndex.findTemplateByName(
            reference.templateName,
            clusterScope
        );
    }

    if (template) {
        // テンプレート定義をYAML風に表示（コメント位置を保持）
        const yaml = buildTemplateYaml(
            reference.templateName,
            template.aboveComment,
            template.inlineComment
        );
        md.appendCodeblock(yaml, 'yaml');

        const relativePath = vscode.workspace.asRelativePath(template.uri);
        const lineNumber = template.range.start.line + 1;
        md.appendMarkdown(`\n[${relativePath}:${lineNumber}](${template.uri.toString()}#L${lineNumber})`);
    } else {
        md.appendMarkdown(`**Template**: \`${reference.templateName}\`\n\n`);
        md.appendMarkdown(`Template not found in workspace`);
    }

    return new vscode.Hover(md, reference.range);
}
