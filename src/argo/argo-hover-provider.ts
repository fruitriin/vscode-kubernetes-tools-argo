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
import {
    isArgoWorkflowDocument,
    isHelmTemplate,
    findTemplateDefinitions,
    findTemplateReferenceAtPosition,
    findParameterReferenceAtPosition,
    findParameterDefinitionInTemplate,
    findArtifactDefinitionInTemplate,
    findStepOutputParameterDefinition,
    findStepOutputArtifactDefinition,
    findScriptResultDefinition,
    resolveStepOrTaskTemplate,
    findWorkflowVariableReferenceAtPosition,
    findWorkflowParameterDefinition,
    findOutputArtifactDefinitionInTemplate,
    findItemVariableReferenceAtPosition,
    findItemSourceDefinition,
    findOutputParameterDefinitionInTemplate
} from './argo-yaml-parser';
import {
    findHelmValuesReferenceAtPosition,
    findValuesYamlForTemplate,
    findValuesDefinition
} from './helm-values-parser';
import {
    findHelmIncludeReferenceAtPosition,
    findHelpersFilesForTemplate,
    findDefineDefinition
} from './helm-include-parser';
import {
    findHelmReleaseReferenceAtPosition,
    getReleasePropertyDescription
} from './helm-release-parser';
import { ArgoTemplateIndex } from './argo-template-index';
import { TemplateReference, ParameterReference, HelmValuesReference, HelmIncludeReference, HelmReleaseReference, ItemVariableReference, WorkflowVariableReference } from './argo-types';

/**
 * Argo Workflow の template/templateRef に対するホバー情報を提供
 */
export class ArgoHoverProvider implements vscode.HoverProvider {
    constructor(private templateIndex: ArgoTemplateIndex) {}

    async provideHover(
        document: vscode.TextDocument,
        position: vscode.Position,
        _token: vscode.CancellationToken
    ): Promise<vscode.Hover | undefined> {
        // Helm テンプレートファイルの場合（Argo 以外のリソースでも Helm 機能をサポート）
        if (isHelmTemplate(document)) {
            // チャートをインデックス
            await this.templateIndex.indexHelmChartForFile(document.uri.fsPath);

            // 0. Helm Values 参照をチェック ({{ .Values.xxx }})
            const valuesRef = findHelmValuesReferenceAtPosition(document, position);
            if (valuesRef) {
                return await this.createValuesHover(document, valuesRef);
            }

            // 0.5. Helm Release 参照をチェック ({{ .Release.xxx }})
            const releaseRef = findHelmReleaseReferenceAtPosition(document, position);
            if (releaseRef) {
                return this.createReleaseHover(releaseRef);
            }

            // 1. Helm include/template 参照をチェック ({{ include "xxx" . }})
            const includeRef = findHelmIncludeReferenceAtPosition(document, position);
            if (includeRef) {
                return await this.createIncludeHover(document, includeRef);
            }
        }

        // Argo Workflow YAML でなければ以降の Argo 固有機能をスキップ
        if (!isArgoWorkflowDocument(document)) {
            return undefined;
        }

        // 0. Workflow 変数参照をチェック ({{workflow.*}})
        const workflowRef = findWorkflowVariableReferenceAtPosition(document, position);
        if (workflowRef) {
            return this.createWorkflowVariableHover(document, workflowRef);
        }

        // 1. item 変数参照をチェック ({{item}} または {{item.xxx}})
        const itemRef = findItemVariableReferenceAtPosition(document, position);
        if (itemRef) {
            return this.createItemVariableHover(document, position, itemRef);
        }

        // 2. パラメータ参照をチェック
        const paramRef = findParameterReferenceAtPosition(document, position);
        if (paramRef) {
            if (paramRef.type === 'inputs.parameters') {
                return this.createInputParameterHover(document, position, paramRef);
            } else if (paramRef.type === 'inputs.artifacts') {
                return this.createInputArtifactHover(document, position, paramRef);
            } else if (paramRef.type === 'outputs.parameters') {
                return this.createOutputParameterHover(document, position, paramRef);
            } else if (paramRef.type === 'outputs.artifacts') {
                return this.createOutputArtifactHover(document, position, paramRef);
            } else if (paramRef.type === 'steps.outputs.parameters' && paramRef.stepOrTaskName) {
                return this.createStepOutputParameterHover(document, position, paramRef);
            } else if (paramRef.type === 'steps.outputs.artifacts' && paramRef.stepOrTaskName) {
                return this.createStepOutputArtifactHover(document, position, paramRef);
            } else if (paramRef.type === 'steps.outputs.result' && paramRef.stepOrTaskName) {
                return this.createScriptResultHover(document, position, paramRef);
            } else if (paramRef.type === 'tasks.outputs.parameters' && paramRef.stepOrTaskName) {
                return this.createStepOutputParameterHover(document, position, paramRef);
            } else if (paramRef.type === 'tasks.outputs.artifacts' && paramRef.stepOrTaskName) {
                return this.createStepOutputArtifactHover(document, position, paramRef);
            } else if (paramRef.type === 'tasks.outputs.result' && paramRef.stepOrTaskName) {
                return this.createScriptResultHover(document, position, paramRef);
            }
        }

        // 3. テンプレート参照をチェック
        const reference = findTemplateReferenceAtPosition(document, position);
        if (!reference) {
            return undefined;
        }

        // 参照タイプに応じたホバー内容を生成
        if (reference.type === 'direct') {
            return this.createDirectReferenceHover(document, reference);
        }

        if (reference.type === 'templateRef') {
            return await this.createTemplateRefHover(reference);
        }

        return undefined;
    }

    /**
     * 直接参照 (template: xxx) のホバー内容を生成
     */
    private createDirectReferenceHover(
        document: vscode.TextDocument,
        reference: TemplateReference
    ): vscode.Hover {
        const definitions = findTemplateDefinitions(document);
        const target = definitions.find(d => d.name === reference.templateName);

        const md = new vscode.MarkdownString();
        md.appendMarkdown(`**Argo Template**\n\n`);

        if (target) {
            // テンプレート定義をYAML風に表示（コメント位置を保持）
            const yamlLines: string[] = [];

            // テンプレートの上のコメント
            if (target.aboveComment) {
                for (const line of target.aboveComment.split('\n')) {
                    yamlLines.push(`# ${line}`);
                }
            }

            // テンプレート名（行末コメント付き）
            if (target.inlineComment) {
                yamlLines.push(`- name: ${reference.templateName}  # ${target.inlineComment}`);
            } else {
                yamlLines.push(`- name: ${reference.templateName}`);
            }

            md.appendCodeblock(yamlLines.join('\n'), 'yaml');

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
    private async createTemplateRefHover(
        reference: TemplateReference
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
            template = await this.templateIndex.findTemplate(
                reference.workflowTemplateName,
                reference.templateName,
                clusterScope
            );
        } else {
            template = await this.templateIndex.findTemplateByName(
                reference.templateName,
                clusterScope
            );
        }

        if (template) {
            // テンプレート定義をYAML風に表示（コメント位置を保持）
            const yamlLines: string[] = [];

            // テンプレートの上のコメント
            if (template.aboveComment) {
                for (const line of template.aboveComment.split('\n')) {
                    yamlLines.push(`# ${line}`);
                }
            }

            // テンプレート名（行末コメント付き）
            if (template.inlineComment) {
                yamlLines.push(`- name: ${reference.templateName}  # ${template.inlineComment}`);
            } else {
                yamlLines.push(`- name: ${reference.templateName}`);
            }

            md.appendCodeblock(yamlLines.join('\n'), 'yaml');

            const relativePath = vscode.workspace.asRelativePath(template.uri);
            const lineNumber = template.range.start.line + 1;
            md.appendMarkdown(`\n[${relativePath}:${lineNumber}](${template.uri.toString()}#L${lineNumber})`);
        } else {
            md.appendMarkdown(`**Template**: \`${reference.templateName}\`\n\n`);
            md.appendMarkdown(`Template not found in workspace`);
        }

        return new vscode.Hover(md, reference.range);
    }

    /**
     * 入力パラメータ参照 ({{inputs.parameters.xxx}}) のホバー内容を生成
     */
    private createInputParameterHover(
        document: vscode.TextDocument,
        position: vscode.Position,
        paramRef: ParameterReference
    ): vscode.Hover {
        const definition = findParameterDefinitionInTemplate(
            document, position, paramRef.parameterName
        );

        const md = new vscode.MarkdownString();
        md.appendMarkdown(`**Argo Input Parameter**\n\n`);

        if (definition) {
            // パラメータ定義をYAML風に表示（コメント位置を保持）
            const yamlLines: string[] = [];

            // パラメータの上のコメント
            if (definition.aboveComment) {
                for (const line of definition.aboveComment.split('\n')) {
                    yamlLines.push(`# ${line}`);
                }
            }

            // パラメータ名（行末コメント付き）
            if (definition.inlineComment) {
                yamlLines.push(`- name: ${paramRef.parameterName}  # ${definition.inlineComment}`);
            } else {
                yamlLines.push(`- name: ${paramRef.parameterName}`);
            }

            // デフォルト値がある場合
            if (definition.value !== undefined) {
                // value の上のコメント
                if (definition.valueAboveComment) {
                    for (const line of definition.valueAboveComment.split('\n')) {
                        yamlLines.push(`  # ${line}`);
                    }
                }

                // value（行末コメント付き）
                const valueStr = definition.value.includes(' ') || definition.value === ''
                    ? `"${definition.value}"`
                    : definition.value;
                if (definition.valueInlineComment) {
                    yamlLines.push(`  value: ${valueStr}  # ${definition.valueInlineComment}`);
                } else {
                    yamlLines.push(`  value: ${valueStr}`);
                }
            }

            md.appendCodeblock(yamlLines.join('\n'), 'yaml');

            const lineNumber = definition.range.start.line + 1;
            md.appendMarkdown(`\nDefined at line ${lineNumber} in this template`);
        } else {
            md.appendMarkdown(`\`${paramRef.parameterName}\`\n\n`);
            md.appendMarkdown(`Parameter not found in this template`);
        }

        return new vscode.Hover(md, paramRef.range);
    }

    /**
     * 入力アーティファクト参照 ({{inputs.artifacts.xxx}}) のホバー内容を生成
     */
    private createInputArtifactHover(
        document: vscode.TextDocument,
        position: vscode.Position,
        paramRef: ParameterReference
    ): vscode.Hover {
        const definition = findArtifactDefinitionInTemplate(
            document, position, paramRef.parameterName
        );

        const md = new vscode.MarkdownString();
        md.appendMarkdown(`**Argo Input Artifact**\n\n`);

        if (definition) {
            const yamlLines: string[] = [];

            // アーティファクトの上のコメント
            if (definition.aboveComment) {
                for (const line of definition.aboveComment.split('\n')) {
                    yamlLines.push(`# ${line}`);
                }
            }

            // アーティファクト名（行末コメント付き）
            if (definition.inlineComment) {
                yamlLines.push(`- name: ${paramRef.parameterName}  # ${definition.inlineComment}`);
            } else {
                yamlLines.push(`- name: ${paramRef.parameterName}`);
            }

            // path がある場合
            if (definition.value !== undefined) {
                if (definition.valueAboveComment) {
                    for (const line of definition.valueAboveComment.split('\n')) {
                        yamlLines.push(`  # ${line}`);
                    }
                }

                const pathStr = definition.value.includes(' ')
                    ? `"${definition.value}"`
                    : definition.value;
                if (definition.valueInlineComment) {
                    yamlLines.push(`  path: ${pathStr}  # ${definition.valueInlineComment}`);
                } else {
                    yamlLines.push(`  path: ${pathStr}`);
                }
            }

            md.appendCodeblock(yamlLines.join('\n'), 'yaml');

            const lineNumber = definition.range.start.line + 1;
            md.appendMarkdown(`\nDefined at line ${lineNumber} in this template`);
        } else {
            md.appendMarkdown(`\`${paramRef.parameterName}\`\n\n`);
            md.appendMarkdown(`Artifact not found in this template`);
        }

        return new vscode.Hover(md, paramRef.range);
    }

    /**
     * 出力パラメータ参照 ({{outputs.parameters.xxx}}) のホバー内容を生成
     */
    private createOutputParameterHover(
        document: vscode.TextDocument,
        position: vscode.Position,
        paramRef: ParameterReference
    ): vscode.Hover {
        const definition = findOutputParameterDefinitionInTemplate(
            document, position, paramRef.parameterName
        );

        const md = new vscode.MarkdownString();
        md.appendMarkdown(`**Argo Output Parameter**\n\n`);

        if (definition) {
            // パラメータ定義をYAML風に表示（コメント位置を保持）
            const yamlLines: string[] = [];

            // パラメータの上のコメント
            if (definition.aboveComment) {
                for (const line of definition.aboveComment.split('\n')) {
                    yamlLines.push(`# ${line}`);
                }
            }

            // パラメータ名（行末コメント付き）
            if (definition.inlineComment) {
                yamlLines.push(`- name: ${paramRef.parameterName}  # ${definition.inlineComment}`);
            } else {
                yamlLines.push(`- name: ${paramRef.parameterName}`);
            }

            // valueFrom がある場合
            if (definition.value !== undefined) {
                // value の上のコメント
                if (definition.valueAboveComment) {
                    for (const line of definition.valueAboveComment.split('\n')) {
                        yamlLines.push(`  # ${line}`);
                    }
                }

                // valueFrom（行末コメント付き）
                if (definition.valueInlineComment) {
                    yamlLines.push(`  valueFrom:`);
                    yamlLines.push(`    ${definition.value}  # ${definition.valueInlineComment}`);
                } else {
                    yamlLines.push(`  valueFrom:`);
                    yamlLines.push(`    ${definition.value}`);
                }
            }

            md.appendCodeblock(yamlLines.join('\n'), 'yaml');

            const lineNumber = definition.range.start.line + 1;
            md.appendMarkdown(`\nDefined at line ${lineNumber} in this template`);
        } else {
            md.appendMarkdown(`\`${paramRef.parameterName}\`\n\n`);
            md.appendMarkdown(`Parameter not found in this template`);
        }

        return new vscode.Hover(md, paramRef.range);
    }

    /**
     * ステップ/タスク出力パラメータ参照のホバー内容を生成
     * {{steps.xxx.outputs.parameters.yyy}} または {{tasks.xxx.outputs.parameters.yyy}}
     */
    private createStepOutputParameterHover(
        document: vscode.TextDocument,
        position: vscode.Position,
        paramRef: ParameterReference
    ): vscode.Hover {
        const isTask = paramRef.type === 'tasks.outputs.parameters';
        const stepOrTaskName = paramRef.stepOrTaskName!;
        const stepOrTaskLabel = isTask ? 'Task' : 'Step';

        // テンプレート名を解決
        const templateName = resolveStepOrTaskTemplate(document, position, stepOrTaskName, isTask);

        // パラメータ定義を検索
        const definition = findStepOutputParameterDefinition(
            document, position, stepOrTaskName, paramRef.parameterName, isTask
        );

        const md = new vscode.MarkdownString();
        md.appendMarkdown(`**Argo ${stepOrTaskLabel} Output Parameter**\n\n`);
        md.appendMarkdown(`${stepOrTaskLabel}: \`${stepOrTaskName}\`\n\n`);

        if (templateName) {
            md.appendMarkdown(`Template: \`${templateName}\`\n\n`);
        }

        if (definition) {
            const yamlLines: string[] = [];

            if (definition.aboveComment) {
                for (const line of definition.aboveComment.split('\n')) {
                    yamlLines.push(`# ${line}`);
                }
            }

            if (definition.inlineComment) {
                yamlLines.push(`- name: ${paramRef.parameterName}  # ${definition.inlineComment}`);
            } else {
                yamlLines.push(`- name: ${paramRef.parameterName}`);
            }

            if (definition.value !== undefined) {
                if (definition.valueAboveComment) {
                    for (const line of definition.valueAboveComment.split('\n')) {
                        yamlLines.push(`  # ${line}`);
                    }
                }

                if (definition.valueInlineComment) {
                    yamlLines.push(`  valueFrom:`);
                    yamlLines.push(`    ${definition.value}  # ${definition.valueInlineComment}`);
                } else {
                    yamlLines.push(`  valueFrom:`);
                    yamlLines.push(`    ${definition.value}`);
                }
            }

            md.appendCodeblock(yamlLines.join('\n'), 'yaml');

            const lineNumber = definition.range.start.line + 1;
            md.appendMarkdown(`\nDefined at line ${lineNumber} in template \`${templateName}\``);
        } else {
            md.appendMarkdown(`\`${paramRef.parameterName}\`\n\n`);
            if (templateName) {
                md.appendMarkdown(`Parameter not found in template \`${templateName}\``);
            } else {
                md.appendMarkdown(`Could not resolve template for ${stepOrTaskLabel.toLowerCase()} \`${stepOrTaskName}\``);
            }
        }

        return new vscode.Hover(md, paramRef.range);
    }

    /**
     * Helm Values 参照 ({{ .Values.xxx }}) のホバー内容を生成
     */
    private async createValuesHover(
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
    private async createIncludeHover(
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
    private createReleaseHover(releaseRef: HelmReleaseReference): vscode.Hover {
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

    /**
     * item 変数参照のホバー内容を生成
     */
    private createItemVariableHover(
        document: vscode.TextDocument,
        position: vscode.Position,
        itemRef: ItemVariableReference
    ): vscode.Hover {
        const definition = findItemSourceDefinition(document, position);

        const md = new vscode.MarkdownString();
        md.appendMarkdown(`**Argo Loop Variable**\n\n`);

        if (itemRef.type === 'item') {
            md.appendMarkdown(`\`{{item}}\` - Current iteration value\n\n`);
        } else {
            md.appendMarkdown(`\`{{item.${itemRef.propertyName}}}\` - Property of current iteration value\n\n`);
        }

        if (definition) {
            if (definition.type === 'withItems') {
                md.appendMarkdown(`**Source**: \`withItems\`\n\n`);

                // 上コメント
                if (definition.aboveComment) {
                    md.appendMarkdown(`${definition.aboveComment}\n\n`);
                }

                // アイテム一覧
                if (definition.items && definition.items.length > 0) {
                    const yamlLines: string[] = ['withItems:'];
                    for (const item of definition.items.slice(0, 5)) {  // 最大5件
                        yamlLines.push(`  - ${item.value}`);
                    }
                    if (definition.items.length > 5) {
                        yamlLines.push(`  # ... and ${definition.items.length - 5} more`);
                    }
                    md.appendCodeblock(yamlLines.join('\n'), 'yaml');

                    // オブジェクト型の場合、利用可能なプロパティを表示
                    const firstObjectItem = definition.items.find(i => i.valueType === 'object');
                    if (firstObjectItem?.properties && firstObjectItem.properties.length > 0) {
                        md.appendMarkdown(`\n**Available properties**: `);
                        md.appendMarkdown(firstObjectItem.properties.map(p => `\`${p}\``).join(', '));
                        md.appendMarkdown(`\n`);
                    }
                }

                // 行末コメント
                if (definition.inlineComment) {
                    md.appendMarkdown(`\n*${definition.inlineComment}*\n`);
                }

            } else if (definition.type === 'withParam') {
                md.appendMarkdown(`**Source**: \`withParam\`\n\n`);

                // 上コメント
                if (definition.aboveComment) {
                    md.appendMarkdown(`${definition.aboveComment}\n\n`);
                }

                md.appendCodeblock(`withParam: "${definition.paramExpression}"`, 'yaml');

                // 行末コメント
                if (definition.inlineComment) {
                    md.appendMarkdown(`\n*${definition.inlineComment}*\n`);
                }
            }

            const lineNumber = definition.range.start.line + 1;
            md.appendMarkdown(`\nDefined at line ${lineNumber}`);
        } else {
            md.appendMarkdown(`*Source not found in this step/task*`);
        }

        return new vscode.Hover(md, itemRef.range);
    }

    /**
     * 出力アーティファクト参照 ({{outputs.artifacts.xxx}}) のホバー内容を生成
     */
    private createOutputArtifactHover(
        document: vscode.TextDocument,
        position: vscode.Position,
        paramRef: ParameterReference
    ): vscode.Hover {
        const definition = findOutputArtifactDefinitionInTemplate(
            document, position, paramRef.parameterName
        );

        const md = new vscode.MarkdownString();
        md.appendMarkdown(`**Argo Output Artifact**\n\n`);

        if (definition) {
            const yamlLines: string[] = [];

            if (definition.aboveComment) {
                for (const line of definition.aboveComment.split('\n')) {
                    yamlLines.push(`# ${line}`);
                }
            }

            if (definition.inlineComment) {
                yamlLines.push(`- name: ${paramRef.parameterName}  # ${definition.inlineComment}`);
            } else {
                yamlLines.push(`- name: ${paramRef.parameterName}`);
            }

            if (definition.path !== undefined) {
                if (definition.pathAboveComment) {
                    for (const line of definition.pathAboveComment.split('\n')) {
                        yamlLines.push(`  # ${line}`);
                    }
                }

                const pathStr = definition.path.includes(' ')
                    ? `"${definition.path}"`
                    : definition.path;
                if (definition.pathInlineComment) {
                    yamlLines.push(`  path: ${pathStr}  # ${definition.pathInlineComment}`);
                } else {
                    yamlLines.push(`  path: ${pathStr}`);
                }
            }

            md.appendCodeblock(yamlLines.join('\n'), 'yaml');

            const lineNumber = definition.range.start.line + 1;
            md.appendMarkdown(`\nDefined at line ${lineNumber} in this template`);
        } else {
            md.appendMarkdown(`\`${paramRef.parameterName}\`\n\n`);
            md.appendMarkdown(`Artifact not found in this template`);
        }

        return new vscode.Hover(md, paramRef.range);
    }

    /**
     * ステップ/タスク出力アーティファクト参照のホバー内容を生成
     */
    private createStepOutputArtifactHover(
        document: vscode.TextDocument,
        position: vscode.Position,
        paramRef: ParameterReference
    ): vscode.Hover {
        const isTask = paramRef.type === 'tasks.outputs.artifacts';
        const stepOrTaskName = paramRef.stepOrTaskName!;
        const stepOrTaskLabel = isTask ? 'Task' : 'Step';

        const templateName = resolveStepOrTaskTemplate(document, position, stepOrTaskName, isTask);
        const definition = findStepOutputArtifactDefinition(
            document, position, stepOrTaskName, paramRef.parameterName, isTask
        );

        const md = new vscode.MarkdownString();
        md.appendMarkdown(`**Argo ${stepOrTaskLabel} Output Artifact**\n\n`);
        md.appendMarkdown(`${stepOrTaskLabel}: \`${stepOrTaskName}\`\n\n`);

        if (templateName) {
            md.appendMarkdown(`Template: \`${templateName}\`\n\n`);
        }

        if (definition) {
            const yamlLines: string[] = [];

            if (definition.aboveComment) {
                for (const line of definition.aboveComment.split('\n')) {
                    yamlLines.push(`# ${line}`);
                }
            }

            if (definition.inlineComment) {
                yamlLines.push(`- name: ${paramRef.parameterName}  # ${definition.inlineComment}`);
            } else {
                yamlLines.push(`- name: ${paramRef.parameterName}`);
            }

            if (definition.path !== undefined) {
                if (definition.pathAboveComment) {
                    for (const line of definition.pathAboveComment.split('\n')) {
                        yamlLines.push(`  # ${line}`);
                    }
                }

                const pathStr = definition.path.includes(' ')
                    ? `"${definition.path}"`
                    : definition.path;
                if (definition.pathInlineComment) {
                    yamlLines.push(`  path: ${pathStr}  # ${definition.pathInlineComment}`);
                } else {
                    yamlLines.push(`  path: ${pathStr}`);
                }
            }

            md.appendCodeblock(yamlLines.join('\n'), 'yaml');

            const lineNumber = definition.range.start.line + 1;
            md.appendMarkdown(`\nDefined at line ${lineNumber} in template \`${templateName}\``);
        } else {
            md.appendMarkdown(`\`${paramRef.parameterName}\`\n\n`);
            if (templateName) {
                md.appendMarkdown(`Artifact not found in template \`${templateName}\``);
            } else {
                md.appendMarkdown(`Could not resolve template for ${stepOrTaskLabel.toLowerCase()} \`${stepOrTaskName}\``);
            }
        }

        return new vscode.Hover(md, paramRef.range);
    }

    /**
     * スクリプト結果参照 ({{steps.xxx.outputs.result}}) のホバー内容を生成
     */
    private createScriptResultHover(
        document: vscode.TextDocument,
        position: vscode.Position,
        paramRef: ParameterReference
    ): vscode.Hover {
        const isTask = paramRef.type === 'tasks.outputs.result';
        const stepOrTaskName = paramRef.stepOrTaskName!;
        const stepOrTaskLabel = isTask ? 'Task' : 'Step';

        const definition = findScriptResultDefinition(document, position, stepOrTaskName, isTask);

        const md = new vscode.MarkdownString();
        md.appendMarkdown(`**Argo ${stepOrTaskLabel} Script Result**\n\n`);
        md.appendMarkdown(`${stepOrTaskLabel}: \`${stepOrTaskName}\`\n\n`);

        if (definition) {
            md.appendMarkdown(`Template: \`${definition.templateName}\`\n\n`);

            if (definition.scriptLanguage) {
                md.appendMarkdown(`Script Language: \`${definition.scriptLanguage}\`\n\n`);
            }

            // script テンプレートの説明
            if (definition.aboveComment || definition.inlineComment) {
                if (definition.aboveComment) {
                    md.appendMarkdown(`${definition.aboveComment}\n\n`);
                }
                if (definition.inlineComment) {
                    md.appendMarkdown(`*${definition.inlineComment}*\n\n`);
                }
            }

            md.appendMarkdown(`\n*The \`result\` output captures the last line of stdout from the script.*\n`);

            const lineNumber = definition.range.start.line + 1;
            md.appendMarkdown(`\nScript defined at line ${lineNumber}`);
        } else {
            md.appendMarkdown(`Could not find script template for ${stepOrTaskLabel.toLowerCase()} \`${stepOrTaskName}\`\n\n`);
            md.appendMarkdown(`*Note: \`outputs.result\` is only available for script templates.*`);
        }

        return new vscode.Hover(md, paramRef.range);
    }

    /**
     * Workflow 変数参照のホバー内容を生成
     */
    private createWorkflowVariableHover(
        document: vscode.TextDocument,
        workflowRef: WorkflowVariableReference
    ): vscode.Hover {
        const md = new vscode.MarkdownString();

        switch (workflowRef.type) {
            case 'workflow.parameters': {
                md.appendMarkdown(`**Argo Workflow Parameter**\n\n`);
                if (workflowRef.subKey) {
                    const definition = findWorkflowParameterDefinition(
                        document, workflowRef.subKey
                    );
                    if (definition) {
                        const yamlLines: string[] = [];
                        if (definition.aboveComment) {
                            for (const line of definition.aboveComment.split('\n')) {
                                yamlLines.push(`# ${line}`);
                            }
                        }
                        if (definition.inlineComment) {
                            yamlLines.push(`- name: ${workflowRef.subKey}  # ${definition.inlineComment}`);
                        } else {
                            yamlLines.push(`- name: ${workflowRef.subKey}`);
                        }
                        if (definition.value !== undefined) {
                            if (definition.valueAboveComment) {
                                for (const line of definition.valueAboveComment.split('\n')) {
                                    yamlLines.push(`  # ${line}`);
                                }
                            }
                            const valueStr = definition.value.includes(' ')
                                ? `"${definition.value}"`
                                : definition.value;
                            if (definition.valueInlineComment) {
                                yamlLines.push(`  value: ${valueStr}  # ${definition.valueInlineComment}`);
                            } else {
                                yamlLines.push(`  value: ${valueStr}`);
                            }
                        }
                        md.appendCodeblock(yamlLines.join('\n'), 'yaml');
                        md.appendMarkdown(`\nDefined in \`spec.arguments.parameters\` at line ${definition.range.start.line + 1}`);
                    } else {
                        md.appendMarkdown(`\`${workflowRef.subKey}\`\n\n`);
                        md.appendMarkdown(`*Parameter not found in spec.arguments.parameters*`);
                    }
                }
                break;
            }

            case 'workflow.name':
                md.appendMarkdown(`**Argo Workflow Variable**\n\n`);
                md.appendMarkdown(`\`workflow.name\`\n\n`);
                md.appendMarkdown(`The name of the Workflow.\n\n`);
                md.appendMarkdown(`*Derived from \`metadata.name\` or \`metadata.generateName\`*`);
                break;

            case 'workflow.namespace':
                md.appendMarkdown(`**Argo Workflow Variable**\n\n`);
                md.appendMarkdown(`\`workflow.namespace\`\n\n`);
                md.appendMarkdown(`The namespace of the Workflow.`);
                break;

            case 'workflow.uid':
                md.appendMarkdown(`**Argo Workflow Variable**\n\n`);
                md.appendMarkdown(`\`workflow.uid\`\n\n`);
                md.appendMarkdown(`The unique ID of the Workflow (assigned by Kubernetes at runtime).\n\n`);
                md.appendMarkdown(`Useful for setting ownership references.`);
                break;

            case 'workflow.serviceAccountName':
                md.appendMarkdown(`**Argo Workflow Variable**\n\n`);
                md.appendMarkdown(`\`workflow.serviceAccountName\`\n\n`);
                md.appendMarkdown(`The service account name associated with the Workflow.`);
                break;

            case 'workflow.creationTimestamp':
                md.appendMarkdown(`**Argo Workflow Variable**\n\n`);
                if (workflowRef.format) {
                    md.appendMarkdown(`\`workflow.creationTimestamp.${workflowRef.format}\`\n\n`);
                    if (workflowRef.format === 'RFC3339') {
                        md.appendMarkdown(`Creation timestamp in RFC 3339 format.`);
                    } else {
                        md.appendMarkdown(`Creation timestamp formatted with strftime character \`${workflowRef.format}\`.\n\n`);
                        md.appendMarkdown(`Common strftime codes:\n`);
                        md.appendMarkdown(`- \`Y\`: 4-digit year\n`);
                        md.appendMarkdown(`- \`m\`: Month (01-12)\n`);
                        md.appendMarkdown(`- \`d\`: Day (01-31)\n`);
                        md.appendMarkdown(`- \`H\`: Hour (00-23)\n`);
                        md.appendMarkdown(`- \`M\`: Minute (00-59)\n`);
                        md.appendMarkdown(`- \`S\`: Second (00-59)`);
                    }
                } else {
                    md.appendMarkdown(`\`workflow.creationTimestamp\`\n\n`);
                    md.appendMarkdown(`Workflow creation timestamp (RFC 3339 format).`);
                }
                break;

            case 'workflow.duration':
                md.appendMarkdown(`**Argo Workflow Variable**\n\n`);
                md.appendMarkdown(`\`workflow.duration\`\n\n`);
                md.appendMarkdown(`Estimated duration of the Workflow in seconds.\n\n`);
                md.appendMarkdown(`*Available during Workflow execution.*`);
                break;

            case 'workflow.priority':
                md.appendMarkdown(`**Argo Workflow Variable**\n\n`);
                md.appendMarkdown(`\`workflow.priority\`\n\n`);
                md.appendMarkdown(`The priority of the Workflow.`);
                break;

            case 'workflow.status':
                md.appendMarkdown(`**Argo Workflow Variable**\n\n`);
                md.appendMarkdown(`\`workflow.status\`\n\n`);
                md.appendMarkdown(`The status of the Workflow: \`Succeeded\`, \`Failed\`, or \`Error\`.\n\n`);
                md.appendMarkdown(`*Only available in exit handlers.*`);
                break;

            case 'workflow.mainEntrypoint':
                md.appendMarkdown(`**Argo Workflow Variable**\n\n`);
                md.appendMarkdown(`\`workflow.mainEntrypoint\`\n\n`);
                md.appendMarkdown(`The name of the main entrypoint template.`);
                break;

            case 'workflow.scheduledTime':
                md.appendMarkdown(`**Argo Workflow Variable**\n\n`);
                md.appendMarkdown(`\`workflow.scheduledTime\`\n\n`);
                md.appendMarkdown(`The scheduled run time when started by CronWorkflow.\n\n`);
                md.appendMarkdown(`*Only available in CronWorkflow.*`);
                break;

            case 'workflow.annotations':
                md.appendMarkdown(`**Argo Workflow Variable**\n\n`);
                if (workflowRef.subKey === 'json') {
                    md.appendMarkdown(`\`workflow.annotations.json\`\n\n`);
                    md.appendMarkdown(`All Workflow annotations as a JSON string.`);
                } else {
                    md.appendMarkdown(`\`workflow.annotations.${workflowRef.subKey}\`\n\n`);
                    md.appendMarkdown(`Value of the annotation \`${workflowRef.subKey}\` on the Workflow.`);
                }
                break;

            case 'workflow.labels':
                md.appendMarkdown(`**Argo Workflow Variable**\n\n`);
                if (workflowRef.subKey === 'json') {
                    md.appendMarkdown(`\`workflow.labels.json\`\n\n`);
                    md.appendMarkdown(`All Workflow labels as a JSON string.`);
                } else {
                    md.appendMarkdown(`\`workflow.labels.${workflowRef.subKey}\`\n\n`);
                    md.appendMarkdown(`Value of the label \`${workflowRef.subKey}\` on the Workflow.`);
                }
                break;

            case 'workflow.outputs.parameters':
                md.appendMarkdown(`**Argo Workflow Global Output Parameter**\n\n`);
                md.appendMarkdown(`\`workflow.outputs.parameters.${workflowRef.subKey}\`\n\n`);
                md.appendMarkdown(`A global output parameter exposed by the Workflow.\n\n`);
                md.appendMarkdown(`*Defined via exit handler or exported from templates.*`);
                break;

            case 'workflow.outputs.artifacts':
                md.appendMarkdown(`**Argo Workflow Global Output Artifact**\n\n`);
                md.appendMarkdown(`\`workflow.outputs.artifacts.${workflowRef.subKey}\`\n\n`);
                md.appendMarkdown(`A global output artifact exposed by the Workflow.\n\n`);
                md.appendMarkdown(`*Defined via exit handler or exported from templates.*`);
                break;

            default:
                md.appendMarkdown(`**Argo Workflow Variable**\n\n`);
                md.appendMarkdown(`\`${workflowRef.type}\``);
        }

        return new vscode.Hover(md, workflowRef.range);
    }
}
