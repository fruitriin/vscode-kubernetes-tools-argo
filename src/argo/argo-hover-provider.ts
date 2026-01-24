import * as vscode from 'vscode';
import {
    isArgoWorkflowDocument,
    isHelmTemplate,
    findTemplateDefinitions,
    findTemplateReferenceAtPosition
} from './argo-yaml-parser';
import { ArgoTemplateIndex } from './argo-template-index';
import { TemplateReference } from './argo-types';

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

        // カーソル位置のテンプレート参照を取得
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
        md.appendMarkdown(`\`${reference.templateName}\`\n\n`);

        if (target) {
            const lineNumber = target.range.start.line + 1;
            md.appendMarkdown(`Defined at line ${lineNumber} in this file`);
        } else {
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

        // Template 名
        md.appendMarkdown(`**Template**: \`${reference.templateName}\`\n\n`);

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
            const relativePath = vscode.workspace.asRelativePath(template.uri);
            const lineNumber = template.range.start.line + 1;
            md.appendMarkdown(`[${relativePath}:${lineNumber}](${template.uri.toString()}#L${lineNumber})`);
        } else {
            md.appendMarkdown(`Template not found in workspace`);
        }

        return new vscode.Hover(md, reference.range);
    }
}
