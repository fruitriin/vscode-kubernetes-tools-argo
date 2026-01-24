import * as vscode from 'vscode';
import {
    isArgoWorkflowDocument,
    isHelmTemplate,
    findTemplateDefinitions,
    findTemplateReferenceAtPosition,
    findParameterReferenceAtPosition,
    findParameterDefinitionInTemplate
} from './argo-yaml-parser';
import { ArgoTemplateIndex } from './argo-template-index';
import { TemplateReference, ParameterReference } from './argo-types';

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
        // Argo Workflow YAML でなければスキップ
        if (!isArgoWorkflowDocument(document)) {
            return undefined;
        }

        // Helm テンプレートファイルの場合、チャートをインデックス
        if (isHelmTemplate(document)) {
            await this.templateIndex.indexHelmChartForFile(document.uri.fsPath);
        }

        // 1. パラメータ参照をチェック ({{inputs.parameters.xxx}})
        const paramRef = findParameterReferenceAtPosition(document, position);
        if (paramRef) {
            return this.createParameterReferenceHover(document, position, paramRef);
        }

        // 2. テンプレート参照をチェック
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
     * パラメータ参照 ({{inputs.parameters.xxx}}) のホバー内容を生成
     */
    private createParameterReferenceHover(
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
}
