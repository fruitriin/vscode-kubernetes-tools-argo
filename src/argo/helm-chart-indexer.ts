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
import * as path from 'path';
import * as yaml from 'js-yaml';
import { TemplateDefinition, ArgoWorkflowKind, IndexedWorkflowTemplate } from './argo-types';
import { helmExecAsync, ensureHelm, EnsureMode, pickChartForFile } from '../helm.exec';
import { extractTemplateComments } from './argo-yaml-parser';
import * as fs from 'fs';

const ARGO_WORKFLOW_KINDS: ArgoWorkflowKind[] = [
    'Workflow', 'CronWorkflow', 'WorkflowTemplate', 'ClusterWorkflowTemplate'
];

/**
 * YAML ドキュメントとソースファイル情報
 */
export interface YamlDocumentWithSource {
    content: string;
    sourceFile?: string;
}

/**
 * YAML ドキュメントを分割し、Source コメントを抽出
 */
export function splitYamlDocuments(output: string): YamlDocumentWithSource[] {
    const documents: YamlDocumentWithSource[] = [];

    // 空の入力は空の配列を返す
    if (!output || output.trim() === '') {
        return documents;
    }

    const lines = output.split('\n');

    let currentContent: string[] = [];
    let currentSource: string | undefined;

    for (const line of lines) {
        // ドキュメント区切り
        if (line.trim() === '---') {
            if (currentContent.length > 0) {
                documents.push({
                    content: currentContent.join('\n'),
                    sourceFile: currentSource
                });
            }
            currentContent = [];
            currentSource = undefined;
            continue;
        }

        // Source コメントを抽出 (例: "# Source: my-chart/templates/workflow-template.yaml")
        const sourceMatch = line.match(/^#\s*Source:\s*(.+)$/);
        if (sourceMatch) {
            currentSource = sourceMatch[1].trim();
            continue;
        }

        currentContent.push(line);
    }

    // 最後のドキュメント
    if (currentContent.length > 0) {
        documents.push({
            content: currentContent.join('\n'),
            sourceFile: currentSource
        });
    }

    return documents;
}

// デバッグログ用
const DEBUG = false;
function debugLog(message: string, ...args: any[]): void {
    if (DEBUG) {
        console.log(`[HelmChartIndexer] ${message}`, ...args);
    }
}

/**
 * Helm チャートから helm template を使用してレンダリングされた
 * WorkflowTemplate/ClusterWorkflowTemplate をインデックスする
 */
export class HelmChartIndexer implements vscode.Disposable {
    private renderedIndex: Map<string, IndexedWorkflowTemplate> = new Map();
    private chartWatchers: Map<string, vscode.FileSystemWatcher> = new Map();
    private disposables: vscode.Disposable[] = [];
    private indexedCharts: Set<string> = new Set();
    // ファイルパスからチャートディレクトリへのマッピング（キャッシュ）
    // null は「チャートが見つからなかった」ことを示す
    private fileToChartMap: Map<string, string | null> = new Map();

    /**
     * Helm チャートをインデックス
     * @param chartDir チャートディレクトリのパス (Chart.yaml があるディレクトリ)
     */
    async indexChart(chartDir: string): Promise<void> {
        debugLog('indexChart called with:', chartDir);

        // 既にインデックス済みの場合はスキップ
        if (this.indexedCharts.has(chartDir)) {
            debugLog('Chart already indexed, skipping:', chartDir);
            return;
        }

        // helm が利用可能か確認
        if (!ensureHelm(EnsureMode.Silent)) {
            debugLog('Helm not available, skipping');
            return;
        }

        // helm template を実行
        debugLog('Running helm template...');
        const result = await helmExecAsync(`template release "${chartDir}"`);
        if (!result || result.code !== 0) {
            debugLog('helm template failed:', result?.stderr || 'no result');
            // フォールバック: テキストベースパーサーに任せる
            return;
        }
        debugLog('helm template succeeded, output length:', result.stdout.length);

        // レンダリング結果をパース
        await this.parseRenderedOutput(chartDir, result.stdout);

        // チャートをインデックス済みとしてマーク
        this.indexedCharts.add(chartDir);
        debugLog('Chart indexed successfully. Total entries:', this.renderedIndex.size);

        // ファイル変更を監視
        this.watchChart(chartDir);
    }

    /**
     * helm template の出力をパースしてインデックスを構築
     */
    private async parseRenderedOutput(chartDir: string, output: string): Promise<void> {
        // 複数のYAMLドキュメントを分割
        const documents = splitYamlDocuments(output);
        debugLog('Split into documents:', documents.length);

        for (const doc of documents) {
            try {
                const parsed = yaml.load(doc.content) as any;
                if (!parsed || typeof parsed !== 'object') {
                    continue;
                }

                debugLog('Parsed document kind:', parsed.kind, 'source:', doc.sourceFile);

                // Argo Workflow リソースかどうか確認
                if (!ARGO_WORKFLOW_KINDS.includes(parsed.kind)) {
                    continue;
                }

                // WorkflowTemplate/ClusterWorkflowTemplate のみインデックス
                if (parsed.kind !== 'WorkflowTemplate' && parsed.kind !== 'ClusterWorkflowTemplate') {
                    debugLog('Skipping non-template resource:', parsed.kind);
                    continue;
                }

                const workflowName = parsed.metadata?.name;
                if (!workflowName) {
                    debugLog('No metadata.name found, skipping');
                    continue;
                }

                debugLog('Indexing WorkflowTemplate:', workflowName);

                // ソースファイルのパスを取得
                // doc.sourceFile は "chart-name/templates/xxx.yaml" 形式
                // chartDir は Chart.yaml があるディレクトリなので、chart-name 部分を除く必要がある
                let sourceFile: string | undefined;
                if (doc.sourceFile) {
                    // "chart-name/templates/xxx.yaml" から "templates/xxx.yaml" を抽出
                    const parts = doc.sourceFile.split('/');
                    if (parts.length > 1) {
                        const relativePath = parts.slice(1).join('/');
                        sourceFile = path.join(chartDir, relativePath);
                    } else {
                        sourceFile = path.join(chartDir, doc.sourceFile);
                    }
                }

                debugLog('Source file resolution:', { docSourceFile: doc.sourceFile, chartDir, sourceFile });

                let sourceUri: vscode.Uri;
                if (sourceFile && fs.existsSync(sourceFile)) {
                    // ファイルかどうか確認
                    const stat = fs.statSync(sourceFile);
                    if (stat.isFile()) {
                        sourceUri = vscode.Uri.file(sourceFile);
                        debugLog('Using source file:', sourceFile);
                    } else {
                        debugLog('Source path is a directory, using chartDir:', chartDir);
                        sourceUri = vscode.Uri.file(chartDir);
                    }
                } else {
                    debugLog('Source file not found, using chartDir:', chartDir);
                    sourceUri = vscode.Uri.file(chartDir);
                }

                const key = `${parsed.kind}:${workflowName}`;
                const templates = new Map<string, TemplateDefinition>();

                // templates 配列をインデックス
                const templatesArray = parsed.spec?.templates ?? [];
                for (const template of templatesArray) {
                    if (!template.name) {
                        continue;
                    }

                    // ソースファイル内でテンプレート定義の行を検索（コメントも取得）
                    const searchResult = sourceFile
                        ? await this.findTemplateRangeInSource(sourceFile, template.name)
                        : { range: new vscode.Range(0, 0, 0, 0) };

                    templates.set(template.name, {
                        name: template.name,
                        kind: parsed.kind,
                        workflowName,
                        uri: sourceUri,
                        range: searchResult.range,
                        aboveComment: searchResult.aboveComment,
                        inlineComment: searchResult.inlineComment
                    });
                }

                this.renderedIndex.set(key, {
                    name: workflowName,
                    kind: parsed.kind,
                    uri: sourceUri,
                    templates
                });
            } catch (err) {
                vscode.window.showWarningMessage(
                    `Failed to parse Helm rendered output for chart: ${chartDir}`
                );
                console.error('Failed to parse rendered output:', chartDir, err);
            }
        }
    }

    /**
     * ソースファイル内でテンプレート名の定義行を検索
     */
    private async findTemplateRangeInSource(
        sourceFile: string,
        templateName: string
    ): Promise<{ range: vscode.Range; aboveComment?: string; inlineComment?: string }> {
        try {
            const content = fs.readFileSync(sourceFile, 'utf-8');
            const lines = content.split('\n');

            // templates: セクション内で "- name: xxx" パターンを検索
            let inTemplatesSection = false;
            let templatesIndent = 0;

            for (let i = 0; i < lines.length; i++) {
                const line = lines[i];

                // templates: の検出
                const templatesMatch = line.match(/^(\s*)templates:/);
                if (templatesMatch) {
                    inTemplatesSection = true;
                    templatesIndent = templatesMatch[1].length;
                    continue;
                }

                // templatesセクション外でインデントが戻ったら終了
                if (inTemplatesSection) {
                    const currentIndent = line.match(/^(\s*)/)?.[1].length ?? 0;
                    if (line.trim() && currentIndent <= templatesIndent && !line.trim().startsWith('-')) {
                        inTemplatesSection = false;
                    }
                }

                // テンプレート名を検索
                if (inTemplatesSection) {
                    // "- name: templateName" パターン
                    // Helm テンプレート構文も考慮: "- name: {{ .Values.xxx }}" の場合でも
                    // リテラル名が含まれていればマッチ
                    const nameMatch = line.match(/^\s*-\s*name:\s*['"]?([^'"{\s]+)['"]?/);
                    if (nameMatch && nameMatch[1] === templateName) {
                        const nameStart = line.indexOf(templateName);
                        const range = new vscode.Range(
                            i, nameStart,
                            i, nameStart + templateName.length
                        );

                        // コメントを抽出
                        const comments = extractTemplateComments(lines, i);

                        return {
                            range,
                            aboveComment: comments.aboveComment,
                            inlineComment: comments.inlineComment
                        };
                    }
                }
            }
        } catch (err) {
            vscode.window.showWarningMessage(
                `Failed to read Helm template source file: ${sourceFile}`
            );
            console.error('Failed to read source file:', sourceFile, err);
        }

        // 見つからない場合はファイル先頭
        return { range: new vscode.Range(0, 0, 0, 0) };
    }

    /**
     * チャートディレクトリの変更を監視
     */
    private watchChart(chartDir: string): void {
        if (this.chartWatchers.has(chartDir)) {
            return;
        }

        const templatesPattern = new vscode.RelativePattern(
            chartDir,
            '{templates/**/*.yaml,templates/**/*.yml,values.yaml}'
        );

        const watcher = vscode.workspace.createFileSystemWatcher(templatesPattern);

        const reindex = async () => {
            // インデックスをクリアして再構築
            this.clearChartIndex(chartDir);
            this.indexedCharts.delete(chartDir);
            await this.indexChart(chartDir);
        };

        this.disposables.push(
            watcher.onDidChange(reindex),
            watcher.onDidCreate(reindex),
            watcher.onDidDelete(reindex),
            watcher
        );

        this.chartWatchers.set(chartDir, watcher);
    }

    /**
     * チャートのインデックスをクリア
     */
    private clearChartIndex(chartDir: string): void {
        const keysToDelete: string[] = [];
        for (const [key, indexed] of this.renderedIndex.entries()) {
            if (indexed.uri.fsPath.startsWith(chartDir)) {
                keysToDelete.push(key);
            }
        }
        for (const key of keysToDelete) {
            this.renderedIndex.delete(key);
        }

        // ファイルパスキャッシュもクリア
        const filesToDelete: string[] = [];
        for (const [filePath, cachedChartDir] of this.fileToChartMap.entries()) {
            if (cachedChartDir === chartDir) {
                filesToDelete.push(filePath);
            }
        }
        for (const filePath of filesToDelete) {
            this.fileToChartMap.delete(filePath);
        }
    }

    /**
     * ファイルパスから親ディレクトリを遡ってChart.yamlを探す（同期）
     */
    private findChartDirSync(filePath: string): string | null {
        let currentDir = path.dirname(filePath);
        const rootDir = path.parse(currentDir).root;

        while (currentDir !== rootDir) {
            const chartYamlPath = path.join(currentDir, 'Chart.yaml');
            const chartYmlPath = path.join(currentDir, 'Chart.yml');

            if (fs.existsSync(chartYamlPath) || fs.existsSync(chartYmlPath)) {
                debugLog('Found Chart.yaml at:', currentDir);
                return currentDir;
            }

            const parentDir = path.dirname(currentDir);
            if (parentDir === currentDir) {
                break; // 無限ループ防止
            }
            currentDir = parentDir;
        }

        debugLog('No Chart.yaml found for:', filePath);
        return null;
    }

    /**
     * ファイルが属するチャートをインデックス
     */
    async indexChartForFile(filePath: string): Promise<void> {
        debugLog('indexChartForFile called with:', filePath);

        // キャッシュチェック
        if (this.fileToChartMap.has(filePath)) {
            const cachedChartDir = this.fileToChartMap.get(filePath);
            debugLog('Using cached chart dir:', cachedChartDir);
            if (cachedChartDir) {
                // チャートが見つかっている場合はインデックス（既にインデックス済みの場合はスキップされる）
                await this.indexChart(cachedChartDir);
            }
            // チャートが見つからない（null）場合は何もしない
            return;
        }

        // まず同期的にChart.yamlを探す（高速）
        const chartDirSync = this.findChartDirSync(filePath);
        if (chartDirSync) {
            debugLog('Found chart via sync search:', chartDirSync);
            this.fileToChartMap.set(filePath, chartDirSync);
            await this.indexChart(chartDirSync);
            return;
        }

        // 同期検索で見つからない場合のみpickChartForFileを使用（フォールバック）
        return new Promise((resolve) => {
            let resolved = false;

            pickChartForFile(filePath, { warnIfNoCharts: false }, async (chartDir) => {
                if (resolved) {
                    return;
                }
                resolved = true;
                debugLog('pickChartForFile found chart:', chartDir);
                this.fileToChartMap.set(filePath, chartDir);
                await this.indexChart(chartDir);
                resolve();
            });

            // pickChartForFile がチャートを見つけられない場合のタイムアウト
            setTimeout(() => {
                if (resolved) {
                    return;
                }
                resolved = true;
                debugLog('pickChartForFile timeout - no chart found');
                this.fileToChartMap.set(filePath, null);
                // 通知を表示しない（ユーザーリクエストにより削除）
                // vscode.window.showWarningMessage(
                //     `Helm chart not found for file: ${filePath}. Argo template navigation may be limited.`
                // );
                resolve();
            }, 3000);
        });
    }

    /**
     * テンプレートを検索
     */
    findTemplate(
        workflowTemplateName: string,
        templateName: string,
        clusterScope: boolean
    ): TemplateDefinition | undefined {
        const kind: ArgoWorkflowKind = clusterScope ? 'ClusterWorkflowTemplate' : 'WorkflowTemplate';
        const key = `${kind}:${workflowTemplateName}`;

        debugLog('findTemplate:', { workflowTemplateName, templateName, clusterScope, key });
        debugLog('Available keys:', Array.from(this.renderedIndex.keys()));

        const indexed = this.renderedIndex.get(key);
        if (!indexed) {
            debugLog('No indexed WorkflowTemplate found for key:', key);
            return undefined;
        }

        debugLog('Found indexed WorkflowTemplate, templates:', Array.from(indexed.templates.keys()));
        const result = indexed.templates.get(templateName);
        debugLog('Template lookup result:', result ? 'found' : 'not found');
        return result;
    }

    /**
     * WorkflowTemplate を検索
     */
    findWorkflowTemplate(
        workflowTemplateName: string,
        clusterScope: boolean
    ): IndexedWorkflowTemplate | undefined {
        const kind: ArgoWorkflowKind = clusterScope ? 'ClusterWorkflowTemplate' : 'WorkflowTemplate';
        const key = `${kind}:${workflowTemplateName}`;

        return this.renderedIndex.get(key);
    }

    /**
     * テンプレート名だけで検索（WorkflowTemplate 名が不明な場合）
     * Helm 構文で WorkflowTemplate 名が確定しない場合に使用
     */
    findTemplateByName(
        templateName: string,
        clusterScope: boolean
    ): TemplateDefinition | undefined {
        const kind: ArgoWorkflowKind = clusterScope ? 'ClusterWorkflowTemplate' : 'WorkflowTemplate';

        debugLog('findTemplateByName:', { templateName, clusterScope, kind });
        debugLog('Available keys:', Array.from(this.renderedIndex.keys()));

        // すべての WorkflowTemplate/ClusterWorkflowTemplate を走査
        for (const [key, indexed] of this.renderedIndex.entries()) {
            if (key.startsWith(`${kind}:`)) {
                const template = indexed.templates.get(templateName);
                if (template) {
                    debugLog('Found template by name:', { key, templateName });
                    return template;
                }
            }
        }

        debugLog('Template not found by name:', templateName);
        return undefined;
    }

    /**
     * インデックスにエントリがあるかどうか
     */
    hasEntries(): boolean {
        return this.renderedIndex.size > 0;
    }

    /**
     * リソースを解放
     */
    dispose(): void {
        this.disposables.forEach(d => d.dispose());
        this.chartWatchers.clear();
        this.renderedIndex.clear();
        this.indexedCharts.clear();
        this.fileToChartMap.clear();
    }
}
