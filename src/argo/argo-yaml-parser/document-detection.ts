/**
 * Argo Workflows Support Extension - Document Detection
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
import * as yl from '../../yaml-support/yaml-locator';
import { ArgoWorkflowKind } from '../argo-types';
import * as path from 'path';
import * as fs from 'fs';

/**
 * ============================================================================
 * Helm Template 互換性ポリシー
 * ============================================================================
 *
 * このパーサーは `helm template` コマンドでコンパイル可能な構文のみをサポートします。
 *
 * ## サポート対象
 * - helm template でレンダリング可能な標準的なHelm構文
 * - Argoワークフロー変数の正しいエスケープ
 *
 * ## サポート対象外（将来のlint機能で検出予定）
 *
 * ### 1. コメント内のHelm構文
 * 通常のYAMLコメント（#）内にHelm構文を書くとパースエラーが発生します。
 * Helmコメント形式を使用する必要があります。
 *
 * 非互換例:
 *   # 例: { { include "xxx" . } } の "xxx" 部分へジャンプ
 *
 * 互換例:
 *   { {/* 例: include "xxx" の "xxx" 部分へジャンプ *\/ } }
 *
 * ### 2. 誤ったバッククォート構文
 * ネストしたバッククォートはYAMLパースエラーを引き起こします。
 *
 * 非互換例:
 *   value: "{ {`{ {inputs.parameters.foo} }`} }"
 *
 * 互換例:
 *   value: { { print `"{ {inputs.parameters.foo} }"` } }
 *   value: { { `"{ {inputs.parameters.foo} }"` } }
 *
 * ### 3. include関数のシングルクォート
 * include関数はダブルクォートが必須です。
 *
 * 非互換例:
 *   name: { { include 'template-name' . } }
 *
 * 互換例:
 *   name: { { include "template-name" . } }
 *
 * ### 4. Argo変数のエスケープ忘れ
 * Argo変数はHelmテンプレートとして解釈されないようエスケープが必要です。
 *
 * 非互換例:
 *   args: ["{ {inputs.parameters.foo} }"]
 *
 * 互換例:
 *   args: [{ { `"{ {inputs.parameters.foo} }"` } }]
 *
 * ## 今後の拡張（lint機能）
 *
 * 将来的に以下の機能を実装予定:
 * - 非互換構文の検出と警告
 * - 修正候補の提案（Quick Fix）
 * - helm template互換性チェッカー
 *
 * 注意: 上記のコード例ではHelm構文の波括弧の間にスペースを入れています。
 * 実際のコードでは波括弧を直接繋げてください。
 *
 * ============================================================================
 */

const ARGO_API_GROUP = 'argoproj.io';
const ARGO_WORKFLOW_KINDS: ArgoWorkflowKind[] = [
    'Workflow', 'CronWorkflow', 'WorkflowTemplate', 'ClusterWorkflowTemplate'
];

/** ファイルパスごとのChart.yaml存在チェック結果をキャッシュ */
const chartYamlCache = new Map<string, boolean>();

/**
 * ドキュメントが Argo Workflow YAML かどうかを判定
 */
export function isArgoWorkflowDocument(document: vscode.TextDocument): boolean {
    // 通常のYAMLパース
    const yamlDocs = yl.yamlLocator.getYamlDocuments(document);
    if (yamlDocs.some(doc => doc.nodes.some(node => isArgoWorkflowNode(node)))) {
        return true;
    }

    // Helmテンプレート用フォールバック（テキストベース検出）
    const text = document.getText();
    const hasArgoApiVersion = /apiVersion:\s*['"]?argoproj\.io\//.test(text);
    const hasArgoKind = /kind:\s*['"]?(Workflow|CronWorkflow|WorkflowTemplate|ClusterWorkflowTemplate)['"]?/.test(text);

    return hasArgoApiVersion && hasArgoKind;
}

/**
 * YAMLノードが Argo Workflow リソースかどうかを判定
 */
function isArgoWorkflowNode(node: yl.YamlNode): boolean {
    if (!yl.isMapping(node)) {
        return false;
    }

    let apiVersion: string | undefined;
    let kind: string | undefined;

    for (const mapping of node.mappings) {
        if (mapping.key.raw === 'apiVersion') {
            apiVersion = mapping.value.raw;
        } else if (mapping.key.raw === 'kind') {
            kind = mapping.value.raw;
        }
    }

    return !!(
        apiVersion?.startsWith(ARGO_API_GROUP) &&
        kind &&
        ARGO_WORKFLOW_KINDS.includes(kind as ArgoWorkflowKind)
    );
}

/**
 * ファイルの親ディレクトリ階層に Chart.yaml または Chart.yml が存在するかチェック
 * @param filePath 対象ファイルのパス
 * @returns Chart.yaml/Chart.yml が見つかった場合は true
 */
function hasChartYaml(filePath: string): boolean {
    // キャッシュチェック
    if (chartYamlCache.has(filePath)) {
        return chartYamlCache.get(filePath)!;
    }

    let currentDir = path.dirname(filePath);
    const rootDir = path.parse(currentDir).root;

    // ルートディレクトリに到達するまで親ディレクトリを遡る
    while (currentDir !== rootDir) {
        const chartYamlPath = path.join(currentDir, 'Chart.yaml');
        const chartYmlPath = path.join(currentDir, 'Chart.yml');

        if (fs.existsSync(chartYamlPath) || fs.existsSync(chartYmlPath)) {
            chartYamlCache.set(filePath, true);
            return true;
        }

        const parentDir = path.dirname(currentDir);
        if (parentDir === currentDir) {
            break; // 無限ループ防止
        }
        currentDir = parentDir;
    }

    chartYamlCache.set(filePath, false);
    return false;
}

/**
 * Chart.yaml存在チェックのキャッシュをクリア
 * ファイルシステムの変更時やワークスペース変更時に呼び出す
 */
export function clearChartYamlCache(): void {
    chartYamlCache.clear();
}

/**
 * ドキュメントがYAML形式かどうかを判定
 * @param document VSCodeドキュメント
 * @returns YAML形式の場合は true
 */
function isYamlDocument(document: vscode.TextDocument): boolean {
    const languageId = document.languageId;
    return languageId === 'yaml' || languageId === 'yml' || languageId === 'helm';
}

/**
 * ドキュメントが Helm テンプレートかどうかを判定
 *
 * 判定基準:
 * 1. languageId が 'helm' → Helm モード
 * 2. /templates/ 内のファイルで、Chart.yaml が存在し、YAML形式 → Helm モード
 * 3. それ以外 → Argo モードまたは拡張対象外
 *
 * @param document VSCodeドキュメント
 * @returns Helm テンプレートの場合は true
 */
export function isHelmTemplate(document: vscode.TextDocument): boolean {
    const filePath = document.uri.fsPath;
    const languageId = document.languageId;

    // 1. languageId が 'helm' の場合は即座に true
    if (languageId === 'helm') {
        return true;
    }

    // 2. YAML形式でない場合は false（拡張対象外）
    if (!isYamlDocument(document)) {
        return false;
    }

    // 3. /templates/ ディレクトリ内のファイルかチェック
    const isInTemplatesDir = filePath.includes('/templates/') || filePath.includes('\\templates\\');

    if (isInTemplatesDir) {
        // /templates/ 内の場合、Chart.yaml の存在をチェック
        return hasChartYaml(filePath);
    }

    // 4. /templates/ 外のYAMLファイルは Helm ではない（Argo モード）
    return false;
}
