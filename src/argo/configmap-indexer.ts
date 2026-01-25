/**
 * Argo Workflows Support Extension - ConfigMap/Secret Indexer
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
import { ConfigMapDefinition } from './argo-types';

/**
 * ワークスペース内の ConfigMap/Secret をインデックスし、
 * 参照からの検索を高速化する
 */
export class ConfigMapIndexer implements vscode.Disposable {
    private index: Map<string, ConfigMapDefinition> = new Map();
    private watcher: vscode.FileSystemWatcher | undefined;
    private disposables: vscode.Disposable[] = [];
    private initialized = false;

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
            const definitions = this.findConfigMapsInDocument(document);

            for (const def of definitions) {
                const key = this.makeKey(def.name, def.kind);
                this.index.set(key, def);
            }
        } catch (err) {
            // ファイル読み込みエラーは無視
            console.error('Failed to index ConfigMap/Secret file:', uri.fsPath, err);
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

        for (const [key, def] of this.index.entries()) {
            if (def.uri.toString() === uriStr) {
                keysToDelete.push(key);
            }
        }

        for (const key of keysToDelete) {
            this.index.delete(key);
        }
    }

    /**
     * ConfigMap または Secret を検索
     */
    async findConfigMap(
        resourceName: string,
        kind: 'ConfigMap' | 'Secret'
    ): Promise<ConfigMapDefinition | undefined> {
        // 初期化されていない場合は初期化
        if (!this.initialized) {
            await this.initialize();
        }

        const key = this.makeKey(resourceName, kind);
        return this.index.get(key);
    }

    /**
     * ドキュメント内の ConfigMap/Secret 定義を検索
     */
    private findConfigMapsInDocument(document: vscode.TextDocument): ConfigMapDefinition[] {
        const results: ConfigMapDefinition[] = [];
        const text = document.getText();
        const lines = text.split('\n');

        let currentKind: string | undefined;
        let currentName: string | undefined;
        let nameRange: vscode.Range | undefined;
        let keys: string[] = [];
        let inDataSection = false;
        let dataSectionIndent = -1;

        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            const indent = this.getIndent(line);

            // --- でリセット
            if (/^---/.test(line)) {
                // 前のリソースを保存
                if ((currentKind === 'ConfigMap' || currentKind === 'Secret') && currentName && nameRange) {
                    results.push({
                        name: currentName,
                        kind: currentKind as 'ConfigMap' | 'Secret',
                        uri: document.uri,
                        nameRange: nameRange,
                        keys: keys
                    });
                }

                currentKind = undefined;
                currentName = undefined;
                nameRange = undefined;
                keys = [];
                inDataSection = false;
                dataSectionIndent = -1;
                continue;
            }

            // kind: をチェック
            const kindMatch = /^\s*kind:\s*(.+)/.exec(line);
            if (kindMatch) {
                currentKind = this.unquoteValue(kindMatch[1]);
                continue;
            }

            // metadata.name をチェック
            if ((currentKind === 'ConfigMap' || currentKind === 'Secret')) {
                const nameMatch = /^\s*name:\s*(.+)/.exec(line);
                if (nameMatch) {
                    // metadata セクション内かチェック（簡易判定）
                    let foundMetadata = false;
                    for (let j = i - 1; j >= 0 && j >= i - 10; j--) {
                        if (/^\s*metadata:/.test(lines[j])) {
                            const metadataIndent = this.getIndent(lines[j]);
                            if (indent > metadataIndent) {
                                foundMetadata = true;
                                break;
                            }
                        }
                    }

                    if (foundMetadata) {
                        currentName = this.unquoteValue(nameMatch[1]);
                        const valueStart = line.indexOf(nameMatch[1]);
                        nameRange = new vscode.Range(i, valueStart, i, valueStart + nameMatch[1].length);
                    }
                }
            }

            // data: セクションをチェック
            if ((currentKind === 'ConfigMap' || currentKind === 'Secret') && /^\s*data:/.test(line)) {
                inDataSection = true;
                dataSectionIndent = indent;
                continue;
            }

            // data セクション内のキーを収集
            if (inDataSection) {
                // インデントが data より浅くなったらセクション終了
                if (indent <= dataSectionIndent) {
                    inDataSection = false;
                    continue;
                }

                // キー名を抽出（data の直下のみ）
                const keyMatch = /^\s*([\w.-]+):\s*/.exec(line);
                if (keyMatch && indent === dataSectionIndent + 2) {
                    keys.push(keyMatch[1]);
                }
            }
        }

        // ファイル末尾に到達した場合
        if ((currentKind === 'ConfigMap' || currentKind === 'Secret') && currentName && nameRange) {
            results.push({
                name: currentName,
                kind: currentKind as 'ConfigMap' | 'Secret',
                uri: document.uri,
                nameRange: nameRange,
                keys: keys
            });
        }

        return results;
    }

    /**
     * インデックスキーを生成
     */
    private makeKey(name: string, kind: 'ConfigMap' | 'Secret'): string {
        return `${kind}:${name}`;
    }

    /**
     * 行のインデントを取得（スペース数）
     */
    private getIndent(line: string): number {
        const match = /^(\s*)/.exec(line);
        if (!match) {
            return 0;
        }
        // タブは4スペース相当として計算
        return match[1].replace(/\t/g, '    ').length;
    }

    /**
     * クオートを除去
     */
    private unquoteValue(value: string): string {
        const trimmed = value.trim();
        // インラインコメントを除去
        const withoutComment = trimmed.split('#')[0].trim();

        if ((withoutComment.startsWith('"') && withoutComment.endsWith('"')) ||
            (withoutComment.startsWith("'") && withoutComment.endsWith("'"))) {
            return withoutComment.slice(1, -1);
        }
        return withoutComment;
    }

    /**
     * リソースを解放
     */
    dispose(): void {
        this.disposables.forEach(d => d.dispose());
        this.index.clear();
    }
}
