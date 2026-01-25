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
import { TemplateDefinition, ArgoWorkflowKind, IndexedWorkflowTemplate } from './argo-types';
import { isArgoWorkflowDocument, findTemplateDefinitions } from './argo-yaml-parser';
import { HelmChartIndexer } from './helm-chart-indexer';

/**
 * ワークスペース内の WorkflowTemplate/ClusterWorkflowTemplate をインデックスし、
 * templateRef からの参照解決を提供する
 */
export class ArgoTemplateIndex implements vscode.Disposable {
    private index: Map<string, IndexedWorkflowTemplate> = new Map();
    private watcher: vscode.FileSystemWatcher | undefined;
    private disposables: vscode.Disposable[] = [];
    private initialized = false;
    private helmIndexer: HelmChartIndexer;

    constructor() {
        this.helmIndexer = new HelmChartIndexer();
    }

    /**
     * インデックスを初期化し、ファイル監視を開始
     */
    async initialize(): Promise<void> {
        if (this.initialized) {
            return;
        }

        // ワークスペース内のすべての YAML ファイルをインデックス
        const files = await vscode.workspace.findFiles(
            '**/*.{yaml,yml}',
            '**/node_modules/**'
        );
        await Promise.all(files.map(uri => this.indexFile(uri)));

        // ファイル変更を監視
        this.watcher = vscode.workspace.createFileSystemWatcher('**/*.{yaml,yml}');
        this.disposables.push(
            this.watcher.onDidChange(uri => this.updateFile(uri)),
            this.watcher.onDidCreate(uri => this.indexFile(uri)),
            this.watcher.onDidDelete(uri => this.removeFile(uri)),
            this.watcher
        );

        this.initialized = true;
    }

    /**
     * ファイルをインデックスに追加
     */
    private async indexFile(uri: vscode.Uri): Promise<void> {
        try {
            const document = await vscode.workspace.openTextDocument(uri);
            if (!isArgoWorkflowDocument(document)) {
                return;
            }

            const definitions = findTemplateDefinitions(document);

            // WorkflowTemplate/ClusterWorkflowTemplate のみインデックス
            for (const def of definitions) {
                if (def.kind !== 'WorkflowTemplate' && def.kind !== 'ClusterWorkflowTemplate') {
                    continue;
                }

                if (!def.workflowName) {
                    continue;
                }

                const key = this.makeKey(def.workflowName, def.kind);

                let indexed = this.index.get(key);
                if (!indexed) {
                    indexed = {
                        name: def.workflowName,
                        kind: def.kind,
                        uri: def.uri,
                        templates: new Map()
                    };
                    this.index.set(key, indexed);
                }

                indexed.templates.set(def.name, def);
            }
        } catch (err) {
            vscode.window.showWarningMessage(
                `Failed to index Argo Workflow file: ${uri.fsPath}`
            );
            console.error('Failed to index file:', uri.fsPath, err);
        }
    }

    /**
     * ファイルのインデックスを更新
     */
    private async updateFile(uri: vscode.Uri): Promise<void> {
        this.removeFile(uri);
        await this.indexFile(uri);
    }

    /**
     * ファイルをインデックスから削除
     */
    private removeFile(uri: vscode.Uri): void {
        const uriStr = uri.toString();
        const keysToDelete: string[] = [];

        for (const [key, indexed] of this.index.entries()) {
            if (indexed.uri.toString() === uriStr) {
                keysToDelete.push(key);
            }
        }

        for (const key of keysToDelete) {
            this.index.delete(key);
        }
    }

    /**
     * テンプレートを検索
     * @param workflowTemplateName WorkflowTemplate/ClusterWorkflowTemplate の metadata.name
     * @param templateName テンプレート名 (spec.templates[].name)
     * @param clusterScope ClusterWorkflowTemplate を検索するかどうか
     */
    async findTemplate(
        workflowTemplateName: string,
        templateName: string,
        clusterScope: boolean
    ): Promise<TemplateDefinition | undefined> {
        // 初期化されていない場合は初期化
        if (!this.initialized) {
            await this.initialize();
        }

        // 1. まず Helm レンダリング済みインデックスから検索
        const helmResult = this.helmIndexer.findTemplate(workflowTemplateName, templateName, clusterScope);
        if (helmResult) {
            return helmResult;
        }

        // 2. フォールバック: 通常のインデックス
        const kind: ArgoWorkflowKind = clusterScope ? 'ClusterWorkflowTemplate' : 'WorkflowTemplate';
        const key = this.makeKey(workflowTemplateName, kind);

        const indexed = this.index.get(key);
        if (!indexed) {
            return undefined;
        }

        return indexed.templates.get(templateName);
    }

    /**
     * WorkflowTemplate を検索 (テンプレート名を指定せず、WorkflowTemplate 自体を検索)
     */
    async findWorkflowTemplate(
        workflowTemplateName: string,
        clusterScope: boolean
    ): Promise<IndexedWorkflowTemplate | undefined> {
        if (!this.initialized) {
            await this.initialize();
        }

        // 1. まず Helm レンダリング済みインデックスから検索
        const helmResult = this.helmIndexer.findWorkflowTemplate(workflowTemplateName, clusterScope);
        if (helmResult) {
            return helmResult;
        }

        // 2. フォールバック: 通常のインデックス
        const kind: ArgoWorkflowKind = clusterScope ? 'ClusterWorkflowTemplate' : 'WorkflowTemplate';
        const key = this.makeKey(workflowTemplateName, kind);

        return this.index.get(key);
    }

    /**
     * ファイルが属する Helm チャートをインデックス
     */
    async indexHelmChartForFile(filePath: string): Promise<void> {
        await this.helmIndexer.indexChartForFile(filePath);
    }

    /**
     * テンプレート名だけで検索（WorkflowTemplate 名が不明な場合）
     * Helm 構文で WorkflowTemplate 名が確定しない場合に使用
     */
    async findTemplateByName(
        templateName: string,
        clusterScope: boolean
    ): Promise<TemplateDefinition | undefined> {
        if (!this.initialized) {
            await this.initialize();
        }

        // HelmChartIndexer から検索
        const helmResult = this.helmIndexer.findTemplateByName(templateName, clusterScope);
        if (helmResult) {
            return helmResult;
        }

        // 通常のインデックスから検索（すべての WorkflowTemplate を走査）
        const kind = clusterScope ? 'ClusterWorkflowTemplate' : 'WorkflowTemplate';
        for (const [key, indexed] of this.index.entries()) {
            if (key.startsWith(`${kind}:`)) {
                const template = indexed.templates.get(templateName);
                if (template) {
                    return template;
                }
            }
        }

        return undefined;
    }

    /**
     * インデックスキーを生成
     */
    private makeKey(name: string, kind: ArgoWorkflowKind): string {
        return `${kind}:${name}`;
    }

    /**
     * リソースを解放
     */
    dispose(): void {
        this.disposables.forEach(d => d.dispose());
        this.helmIndexer.dispose();
        this.index.clear();
    }
}
