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
import * as yl from '../yaml-support/yaml-locator';
import { TemplateDefinition, TemplateReference, ArgoWorkflowKind, ParameterReference, ParameterDefinition, ArtifactDefinition, ScriptResultDefinition, ItemVariableReference, ItemSourceDefinition, ItemValue, WorkflowVariableReference, WorkflowParameterDefinition } from './argo-types';
import * as path from 'path';
import * as fs from 'fs';

/** デバッグログを有効にするフラグ（開発時のみ true に設定） */
const DEBUG_ARGO_PARSER = false;

/** ファイルパスごとのChart.yaml存在チェック結果をキャッシュ */
const chartYamlCache = new Map<string, boolean>();

/** デバッグログ出力（DEBUG_ARGO_PARSER が true の場合のみ出力） */
function debugLog(message: string, ...args: unknown[]): void {
    if (DEBUG_ARGO_PARSER) {
        console.log(message, ...args);
    }
}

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

/**
 * ドキュメント内のすべてのテンプレート定義を抽出
 */
export function findTemplateDefinitions(document: vscode.TextDocument): TemplateDefinition[] {
    const definitions: TemplateDefinition[] = [];

    // Helmテンプレートファイルは常にテキストベースパーサーを使用
    // （YAMLパーサーは {{...}} を文字列として解析してしまうため）
    // 検出方法: languageId, ファイルパス, またはコンテンツに Helm 構文が含まれるか
    if (isHelmTemplate(document)) {
        return findTemplateDefinitionsByText(document);
    }

    const yamlDocs = yl.yamlLocator.getYamlDocuments(document);

    // YAMLパースが失敗した場合はテキストベースでフォールバック
    if (yamlDocs.length === 0 || !yamlDocs.some(doc => doc.nodes.length > 0)) {
        return findTemplateDefinitionsByText(document);
    }

    for (const yamlDoc of yamlDocs) {
        for (const rootNode of yamlDoc.nodes) {
            if (!yl.isMapping(rootNode)) {
                continue;
            }

            if (!isArgoWorkflowNode(rootNode)) {
                continue;
            }

            const kind = getFieldValue(rootNode, 'kind') as ArgoWorkflowKind;
            const workflowName = getNestedFieldValue(rootNode, ['metadata', 'name']);
            const templatesNode = findTemplatesNode(rootNode);

            if (templatesNode && yl.isSequence(templatesNode)) {
                const text = document.getText();
                const lines = text.split('\n');

                for (const templateNode of templatesNode.items) {
                    if (!yl.isMapping(templateNode)) {
                        continue;
                    }

                    const nameMapping = templateNode.mappings.find(m => m.key.raw === 'name');
                    if (nameMapping && nameMapping.value) {
                        const namePosition = document.positionAt(nameMapping.value.startPosition);
                        const lineNum = namePosition.line;

                        // コメントを抽出
                        const comments = extractTemplateComments(lines, lineNum);

                        definitions.push({
                            name: nameMapping.value.raw,
                            range: new vscode.Range(
                                namePosition,
                                document.positionAt(nameMapping.value.endPosition)
                            ),
                            uri: document.uri,
                            kind,
                            workflowName,
                            aboveComment: comments.aboveComment,
                            inlineComment: comments.inlineComment
                        });
                    }
                }
            }
        }
    }

    return definitions;
}

/**
 * ノードを含む MappingItem を検索
 */
function findContainingMappingItem(node: yl.YamlNode): yl.YamlMappingItem | undefined {
    let current: yl.YamlNode | undefined = node;
    while (current) {
        if (yl.isMappingItem(current)) {
            return current;
        }
        // 親がMAPPINGの場合、mappings配列から現在のノードを含むPAIRを探す
        const parent: yl.YamlNode | undefined = current.parent;
        if (parent && yl.isMapping(parent)) {
            for (const mapping of (parent as yl.YamlMap).mappings) {
                if (mapping.value === current || mapping.key === current) {
                    return mapping;
                }
            }
        }
        current = current.parent;
    }
    return undefined;
}

/**
 * 指定位置にあるテンプレート参照を取得
 */
export function findTemplateReferenceAtPosition(
    document: vscode.TextDocument,
    position: vscode.Position
): TemplateReference | undefined {
    const matched = yl.yamlLocator.getMatchedElement(document, position);

    if (!matched) {
        // Helmテンプレート用フォールバック（テキストベース）
        return findTemplateReferenceByText(document, position);
    }

    // ノード自体または親から MappingItem を探す
    const mappingItem = findContainingMappingItem(matched.matchedNode);

    if (!mappingItem) {
        return undefined;
    }

    // パターン1: template: xxx (templateRef の外)
    if (mappingItem.key.raw === 'template' && !isInsideTemplateRef(mappingItem)) {
        return {
            type: 'direct',
            templateName: mappingItem.value.raw,
            range: new vscode.Range(
                document.positionAt(mappingItem.value.startPosition),
                document.positionAt(mappingItem.value.endPosition)
            )
        };
    }

    // パターン2: templateRef 内のフィールド
    if (isInsideTemplateRef(mappingItem)) {
        return parseTemplateRef(document, mappingItem);
    }

    return undefined;
}

/**
 * ノードが templateRef の内部にあるかどうかを判定
 */
function isInsideTemplateRef(node: yl.YamlNode): boolean {
    let current: yl.YamlNode | undefined = node;
    while (current) {
        // 親がMAPPINGの場合、mappings配列からtemplateRefを探す
        const parent: yl.YamlNode | undefined = current.parent;
        if (parent && yl.isMapping(parent)) {
            for (const mapping of (parent as yl.YamlMap).mappings) {
                if (mapping.key.raw === 'templateRef' && mapping.value === current) {
                    return true;
                }
            }
        }
        // 通常のparent traversal
        if (yl.isMappingItem(current) && current.key.raw === 'templateRef') {
            return true;
        }
        current = current.parent;
    }
    return false;
}

/**
 * templateRef ノードをパースしてテンプレート参照を生成
 */
function parseTemplateRef(
    document: vscode.TextDocument,
    node: yl.YamlMappingItem
): TemplateReference | undefined {
    // templateRef の親ノードを取得（mappings配列も検索）
    let templateRefMapping: yl.YamlMappingItem | undefined;
    let current: yl.YamlNode | undefined = node;

    while (current && !templateRefMapping) {
        const parent: yl.YamlNode | undefined = current.parent;
        if (parent && yl.isMapping(parent)) {
            for (const mapping of (parent as yl.YamlMap).mappings) {
                if (mapping.key.raw === 'templateRef' && mapping.value === current) {
                    templateRefMapping = mapping;
                    break;
                }
            }
        }
        if (yl.isMappingItem(current) && current.key.raw === 'templateRef') {
            templateRefMapping = current;
            break;
        }
        current = current.parent;
    }

    if (!templateRefMapping) {
        return undefined;
    }

    const refMapping = templateRefMapping.value;
    if (!yl.isMapping(refMapping)) {
        return undefined;
    }

    let name: string | undefined;
    let template: string | undefined;
    let clusterScope = false;

    for (const mapping of refMapping.mappings) {
        switch (mapping.key.raw) {
            case 'name':
                name = mapping.value.raw;
                break;
            case 'template':
                template = mapping.value.raw;
                break;
            case 'clusterScope':
                clusterScope = mapping.value.raw === 'true';
                break;
        }
    }

    if (!name || !template) {
        return undefined;
    }

    return {
        type: 'templateRef',
        templateName: template,
        workflowTemplateName: name,
        clusterScope,
        range: new vscode.Range(
            document.positionAt(node.value.startPosition),
            document.positionAt(node.value.endPosition)
        )
    };
}

/**
 * Helmテンプレート用テキストベースのテンプレート参照検索
 */
function findTemplateReferenceByText(
    document: vscode.TextDocument,
    position: vscode.Position
): TemplateReference | undefined {
    const line = document.lineAt(position.line).text;
    const offset = document.offsetAt(position);

    // パターン1: template: xxx (直接参照)
    // テンプレート名にはハイフンも含まれる可能性がある
    const directTemplateMatch = line.match(/template:\s*['"]?([\w-]+)['"]?/);
    if (directTemplateMatch) {
        const templateName = directTemplateMatch[1];
        const templateStart = line.indexOf(templateName, line.indexOf('template:'));
        const lineStartOffset = document.offsetAt(new vscode.Position(position.line, 0));

        // カーソルがテンプレート名の範囲内にあるか確認
        const templateStartOffset = lineStartOffset + templateStart;
        const templateEndOffset = templateStartOffset + templateName.length;

        if (offset >= templateStartOffset && offset <= templateEndOffset) {
            // templateRef内かどうかを確認（前の行を見る）
            const textBefore = document.getText(new vscode.Range(
                new vscode.Position(Math.max(0, position.line - 10), 0),
                position
            ));

            if (textBefore.includes('templateRef:')) {
                // カーソルに最も近いtemplateRefブロックを探す
                const templateRefResult = extractNearestTemplateRef(textBefore);

                if (templateRefResult && templateRefResult.name) {
                    // Helm構文を含む場合でも返す（helm template でレンダリング後の名前で検索可能）
                    // workflowTemplateName が undefined の場合、HelmChartIndexer で template 名だけで検索する
                    const hasHelmSyntax = templateRefResult.name.includes('{{');
                    return {
                        type: 'templateRef',
                        templateName,
                        // Helm構文を含む場合は undefined にして、template名だけで検索させる
                        workflowTemplateName: hasHelmSyntax ? undefined : templateRefResult.name,
                        clusterScope: templateRefResult.clusterScope,
                        range: new vscode.Range(
                            document.positionAt(templateStartOffset),
                            document.positionAt(templateEndOffset)
                        )
                    };
                }
                return undefined;
            } else {
                return {
                    type: 'direct',
                    templateName,
                    range: new vscode.Range(
                        document.positionAt(templateStartOffset),
                        document.positionAt(templateEndOffset)
                    )
                };
            }
        }
    }

    return undefined;
}

/**
 * テキストから最も近い（最後の）templateRefブロックのname/clusterScopeを抽出
 * 複数のtemplateRefがある場合、カーソルに最も近いもの（最後のもの）を使用
 */
function extractNearestTemplateRef(text: string): { name: string | undefined; clusterScope: boolean } | undefined {
    // 最後のtemplateRefブロックを見つける
    const lastTemplateRefIndex = text.lastIndexOf('templateRef:');
    if (lastTemplateRefIndex === -1) {
        return undefined;
    }

    // templateRef以降のテキストを取得
    const textAfterTemplateRef = text.substring(lastTemplateRefIndex);

    // templateRefブロックの終わりを検出（同じまたは浅いインデントの行）
    const lines = textAfterTemplateRef.split('\n');
    const templateRefLine = lines[0];
    const templateRefIndent = templateRefLine.match(/^\s*/)?.[0].length ?? 0;

    let blockText = templateRefLine + '\n';
    for (let i = 1; i < lines.length; i++) {
        const line = lines[i];
        const lineContent = line.trim();
        if (!lineContent) {
            blockText += line + '\n';
            continue;
        }
        const lineIndent = line.match(/^\s*/)?.[0].length ?? 0;
        // templateRefより深いインデントの行のみブロックに含める
        if (lineIndent > templateRefIndent) {
            blockText += line + '\n';
        } else {
            break;
        }
    }

    // ブロック内からnameを抽出（Helm構文を含む場合もそのまま返す）
    const nameMatch = blockText.match(/name:\s*(.+)/);
    const name = nameMatch ? nameMatch[1].trim() : undefined;

    // clusterScopeを抽出
    const clusterScopeMatch = blockText.match(/clusterScope:\s*(true)/);
    const clusterScope = !!clusterScopeMatch;

    return { name, clusterScope };
}

/**
 * Helmテンプレート用テキストベースのテンプレート定義検索
 */
function findTemplateDefinitionsByText(document: vscode.TextDocument): TemplateDefinition[] {
    const definitions: TemplateDefinition[] = [];
    const text = document.getText();
    const lines = text.split('\n');

    // 現在のドキュメントの状態を追跡
    let currentKind: ArgoWorkflowKind | undefined;
    let currentWorkflowName: string | undefined;
    let inTemplatesSection = false;
    let templatesIndent = 0;

    for (let lineNum = 0; lineNum < lines.length; lineNum++) {
        const line = lines[lineNum];

        // ドキュメント区切り (---) でリセット
        if (line.trim() === '---') {
            currentKind = undefined;
            currentWorkflowName = undefined;
            inTemplatesSection = false;
            continue;
        }

        // kind: の検出（長いものから先にマッチさせる）
        const kindMatch = line.match(/^kind:\s*['"]?(ClusterWorkflowTemplate|WorkflowTemplate|CronWorkflow|Workflow)['"]?/);
        if (kindMatch) {
            currentKind = kindMatch[1] as ArgoWorkflowKind;
            continue;
        }

        // metadata.name: の検出（リテラル名のみ、Helm構文 {{ }} を含まない）
        const metadataNameMatch = line.match(/^\s*name:\s*['"]?([\w-]+)['"]?\s*$/);
        if (metadataNameMatch && !inTemplatesSection) {
            const potentialName = metadataNameMatch[1];
            // Helm構文を含まない場合のみworkflowNameとして使用
            if (!line.includes('{{')) {
                currentWorkflowName = potentialName;
            }
            continue;
        }

        // templates: の検出
        const templatesMatch = line.match(/^(\s*)templates:/);
        if (templatesMatch) {
            inTemplatesSection = true;
            templatesIndent = templatesMatch[1].length;
            continue;
        }

        // templatesセクション内でインデントが戻ったら終了
        if (inTemplatesSection) {
            const currentIndent = line.match(/^(\s*)/)?.[1].length ?? 0;
            if (line.trim() && currentIndent <= templatesIndent && !line.trim().startsWith('-')) {
                inTemplatesSection = false;
            }
        }

        // templatesセクション内でテンプレート定義を検索
        // テンプレート定義は "- name:" で始まり、templates:の直下の配列要素である
        // (ステップ名、パラメータ名、templateRef名などは除外)
        if (inTemplatesSection) {
            // テンプレート定義は templates: の直下のリスト要素のみ
            // 期待されるインデント: templatesIndent + 4 (2 for list indent + 2 for content)
            // パターン: "    - name: xxx" where leading spaces = templatesIndent + 4
            const expectedTemplateIndent = templatesIndent + 4;

            // "- name:" パターンをチェック（リスト要素の最初のキーがname）
            const templateNameMatch = line.match(/^(\s*)-\s*name:\s*['"]?([\w-]+)['"]?/);
            if (templateNameMatch) {
                const matchIndent = templateNameMatch[1].length;
                // インデントがテンプレート定義レベルと一致するか確認
                // (多少の誤差を許容: expectedTemplateIndent ± 2)
                if (Math.abs(matchIndent - expectedTemplateIndent) <= 2) {
                    const templateName = templateNameMatch[2];
                    const nameStart = line.indexOf(templateName);

                    // コメントを抽出
                    const comments = extractTemplateComments(lines, lineNum);

                    definitions.push({
                        name: templateName,
                        range: new vscode.Range(
                            new vscode.Position(lineNum, nameStart),
                            new vscode.Position(lineNum, nameStart + templateName.length)
                        ),
                        uri: document.uri,
                        kind: currentKind ?? 'Workflow',
                        workflowName: currentWorkflowName,
                        aboveComment: comments.aboveComment,
                        inlineComment: comments.inlineComment
                    });
                }
            }
        }
    }

    return definitions;
}

/**
 * マッピングノードから指定キーの値を取得
 */
function getFieldValue(node: yl.YamlMap, key: string): string | undefined {
    const mapping = node.mappings.find(m => m.key.raw === key);
    return mapping?.value?.raw;
}

/**
 * ネストしたフィールドの値を取得 (例: ['metadata', 'name'])
 */
function getNestedFieldValue(node: yl.YamlMap, keys: string[]): string | undefined {
    let current: yl.YamlNode = node;
    for (const key of keys) {
        if (!yl.isMapping(current)) {
            return undefined;
        }
        const mapping = current.mappings.find(m => m.key.raw === key);
        if (!mapping || !mapping.value) {
            return undefined;
        }
        current = mapping.value;
    }
    return current.raw;
}

/**
 * spec.templates ノードを探す
 */
function findTemplatesNode(root: yl.YamlMap): yl.YamlNode | undefined {
    // spec.templates を探す
    const specMapping = root.mappings.find(m => m.key.raw === 'spec');
    if (!specMapping || !specMapping.value || !yl.isMapping(specMapping.value)) {
        return undefined;
    }

    // workflowSpec.templates も確認 (CronWorkflow の場合)
    let templatesMapping = specMapping.value.mappings.find(m => m.key.raw === 'templates');
    if (!templatesMapping) {
        // CronWorkflow: spec.workflowSpec.templates
        const workflowSpecMapping = specMapping.value.mappings.find(m => m.key.raw === 'workflowSpec');
        if (workflowSpecMapping && workflowSpecMapping.value && yl.isMapping(workflowSpecMapping.value)) {
            templatesMapping = workflowSpecMapping.value.mappings.find(m => m.key.raw === 'templates');
        }
    }

    return templatesMapping?.value;
}

/**
 * カーソル位置がパラメータ参照 ({{inputs.parameters.xxx}} または {{outputs.parameters.xxx}}) 内にあるか検出
 */
export function findParameterReferenceAtPosition(
    document: vscode.TextDocument,
    position: vscode.Position
): ParameterReference | undefined {
    const line = document.lineAt(position.line).text;
    const offset = position.character;

    debugLog('[findParameterReferenceAtPosition] line:', position.line, 'char:', offset);
    debugLog('[findParameterReferenceAtPosition] text:', line);

    // パターン1: {{inputs.parameters.パラメータ名}}
    const inputsRegex = /\{\{inputs\.parameters\.([\w-]+)\}\}/g;
    let match;
    while ((match = inputsRegex.exec(line)) !== null) {
        const paramName = match[1];
        const paramStart = match.index + '{{inputs.parameters.'.length;
        const paramEnd = paramStart + paramName.length;

        debugLog('[findParameterReferenceAtPosition] inputs match:', paramName, 'range:', paramStart, '-', paramEnd, 'cursor:', offset);

        if (offset >= paramStart && offset <= paramEnd) {
            return {
                type: 'inputs.parameters',
                parameterName: paramName,
                range: new vscode.Range(
                    position.line, paramStart,
                    position.line, paramEnd
                )
            };
        }
    }

    // パターン2: {{inputs.artifacts.アーティファクト名}}
    const inputArtifactsRegex = /\{\{inputs\.artifacts\.([\w-]+)\}\}/g;
    while ((match = inputArtifactsRegex.exec(line)) !== null) {
        const artifactName = match[1];
        const artifactStart = match.index + '{{inputs.artifacts.'.length;
        const artifactEnd = artifactStart + artifactName.length;

        debugLog('[findParameterReferenceAtPosition] inputs.artifacts match:', artifactName, 'range:', artifactStart, '-', artifactEnd, 'cursor:', offset);

        if (offset >= artifactStart && offset <= artifactEnd) {
            return {
                type: 'inputs.artifacts',
                parameterName: artifactName,
                range: new vscode.Range(
                    position.line, artifactStart,
                    position.line, artifactEnd
                )
            };
        }
    }

    // パターン3: {{outputs.parameters.パラメータ名}}
    const outputsRegex = /\{\{outputs\.parameters\.([\w-]+)\}\}/g;
    while ((match = outputsRegex.exec(line)) !== null) {
        const paramName = match[1];
        const paramStart = match.index + '{{outputs.parameters.'.length;
        const paramEnd = paramStart + paramName.length;

        debugLog('[findParameterReferenceAtPosition] outputs match:', paramName, 'range:', paramStart, '-', paramEnd, 'cursor:', offset);

        if (offset >= paramStart && offset <= paramEnd) {
            return {
                type: 'outputs.parameters',
                parameterName: paramName,
                range: new vscode.Range(
                    position.line, paramStart,
                    position.line, paramEnd
                )
            };
        }
    }

    // パターン4: {{steps.ステップ名.outputs.parameters.パラメータ名}}
    const stepsRegex = /\{\{steps\.([\w-]+)\.outputs\.parameters\.([\w-]+)\}\}/g;
    while ((match = stepsRegex.exec(line)) !== null) {
        const stepName = match[1];
        const paramName = match[2];
        const paramStart = match.index + '{{steps.'.length + stepName.length + '.outputs.parameters.'.length;
        const paramEnd = paramStart + paramName.length;

        debugLog('[findParameterReferenceAtPosition] steps.outputs match:', stepName, paramName, 'range:', paramStart, '-', paramEnd, 'cursor:', offset);

        if (offset >= paramStart && offset <= paramEnd) {
            return {
                type: 'steps.outputs.parameters',
                parameterName: paramName,
                stepOrTaskName: stepName,
                range: new vscode.Range(
                    position.line, paramStart,
                    position.line, paramEnd
                )
            };
        }
    }

    // パターン5: {{tasks.タスク名.outputs.parameters.パラメータ名}}
    const tasksRegex = /\{\{tasks\.([\w-]+)\.outputs\.parameters\.([\w-]+)\}\}/g;
    while ((match = tasksRegex.exec(line)) !== null) {
        const taskName = match[1];
        const paramName = match[2];
        const paramStart = match.index + '{{tasks.'.length + taskName.length + '.outputs.parameters.'.length;
        const paramEnd = paramStart + paramName.length;

        debugLog('[findParameterReferenceAtPosition] tasks.outputs match:', taskName, paramName, 'range:', paramStart, '-', paramEnd, 'cursor:', offset);

        if (offset >= paramStart && offset <= paramEnd) {
            return {
                type: 'tasks.outputs.parameters',
                parameterName: paramName,
                stepOrTaskName: taskName,
                range: new vscode.Range(
                    position.line, paramStart,
                    position.line, paramEnd
                )
            };
        }
    }

    // パターン5: {{outputs.artifacts.アーティファクト名}}
    const outputArtifactsRegex = /\{\{outputs\.artifacts\.([\w-]+)\}\}/g;
    while ((match = outputArtifactsRegex.exec(line)) !== null) {
        const artifactName = match[1];
        const artifactStart = match.index + '{{outputs.artifacts.'.length;
        const artifactEnd = artifactStart + artifactName.length;

        debugLog('[findParameterReferenceAtPosition] outputs.artifacts match:', artifactName, 'range:', artifactStart, '-', artifactEnd, 'cursor:', offset);

        if (offset >= artifactStart && offset <= artifactEnd) {
            return {
                type: 'outputs.artifacts',
                parameterName: artifactName,
                range: new vscode.Range(
                    position.line, artifactStart,
                    position.line, artifactEnd
                )
            };
        }
    }

    // パターン6: {{steps.ステップ名.outputs.artifacts.アーティファクト名}}
    const stepsArtifactsRegex = /\{\{steps\.([\w-]+)\.outputs\.artifacts\.([\w-]+)\}\}/g;
    while ((match = stepsArtifactsRegex.exec(line)) !== null) {
        const stepName = match[1];
        const artifactName = match[2];
        const artifactStart = match.index + '{{steps.'.length + stepName.length + '.outputs.artifacts.'.length;
        const artifactEnd = artifactStart + artifactName.length;

        debugLog('[findParameterReferenceAtPosition] steps.outputs.artifacts match:', stepName, artifactName, 'range:', artifactStart, '-', artifactEnd, 'cursor:', offset);

        if (offset >= artifactStart && offset <= artifactEnd) {
            return {
                type: 'steps.outputs.artifacts',
                parameterName: artifactName,
                stepOrTaskName: stepName,
                range: new vscode.Range(
                    position.line, artifactStart,
                    position.line, artifactEnd
                )
            };
        }
    }

    // パターン7: {{steps.ステップ名.outputs.result}}
    const stepsResultRegex = /\{\{steps\.([\w-]+)\.outputs\.result\}\}/g;
    while ((match = stepsResultRegex.exec(line)) !== null) {
        const stepName = match[1];
        const resultStart = match.index + '{{steps.'.length + stepName.length + '.outputs.'.length;
        const resultEnd = resultStart + 'result'.length;

        debugLog('[findParameterReferenceAtPosition] steps.outputs.result match:', stepName, 'range:', resultStart, '-', resultEnd, 'cursor:', offset);

        if (offset >= resultStart && offset <= resultEnd) {
            return {
                type: 'steps.outputs.result',
                parameterName: 'result',
                stepOrTaskName: stepName,
                range: new vscode.Range(
                    position.line, resultStart,
                    position.line, resultEnd
                )
            };
        }
    }

    // パターン8: {{tasks.タスク名.outputs.artifacts.アーティファクト名}}
    const tasksArtifactsRegex = /\{\{tasks\.([\w-]+)\.outputs\.artifacts\.([\w-]+)\}\}/g;
    while ((match = tasksArtifactsRegex.exec(line)) !== null) {
        const taskName = match[1];
        const artifactName = match[2];
        const artifactStart = match.index + '{{tasks.'.length + taskName.length + '.outputs.artifacts.'.length;
        const artifactEnd = artifactStart + artifactName.length;

        debugLog('[findParameterReferenceAtPosition] tasks.outputs.artifacts match:', taskName, artifactName, 'range:', artifactStart, '-', artifactEnd, 'cursor:', offset);

        if (offset >= artifactStart && offset <= artifactEnd) {
            return {
                type: 'tasks.outputs.artifacts',
                parameterName: artifactName,
                stepOrTaskName: taskName,
                range: new vscode.Range(
                    position.line, artifactStart,
                    position.line, artifactEnd
                )
            };
        }
    }

    // パターン9: {{tasks.タスク名.outputs.result}}
    const tasksResultRegex = /\{\{tasks\.([\w-]+)\.outputs\.result\}\}/g;
    while ((match = tasksResultRegex.exec(line)) !== null) {
        const taskName = match[1];
        const resultStart = match.index + '{{tasks.'.length + taskName.length + '.outputs.'.length;
        const resultEnd = resultStart + 'result'.length;

        debugLog('[findParameterReferenceAtPosition] tasks.outputs.result match:', taskName, 'range:', resultStart, '-', resultEnd, 'cursor:', offset);

        if (offset >= resultStart && offset <= resultEnd) {
            return {
                type: 'tasks.outputs.result',
                parameterName: 'result',
                stepOrTaskName: taskName,
                range: new vscode.Range(
                    position.line, resultStart,
                    position.line, resultEnd
                )
            };
        }
    }

    return undefined;
}

/**
 * カーソル位置を含むテンプレート内から、指定名のパラメータ定義を検索
 */
export function findParameterDefinitionInTemplate(
    document: vscode.TextDocument,
    position: vscode.Position,
    parameterName: string
): ParameterDefinition | undefined {
    const text = document.getText();
    const lines = text.split('\n');

    debugLog('[findParameterDefinitionInTemplate] parameterName:', parameterName, 'cursorLine:', position.line);

    // 1. カーソル位置を含むテンプレートの範囲を特定
    const templateRange = findContainingTemplateRange(lines, position.line);
    debugLog('[findParameterDefinitionInTemplate] templateRange:', templateRange);
    if (!templateRange) {
        return undefined;
    }

    // 2. そのテンプレート内の inputs.parameters[] を検索
    const result = findParameterInRange(document, lines, templateRange, parameterName);
    debugLog('[findParameterDefinitionInTemplate] result:', result);
    return result;
}

/**
 * カーソル位置を含むテンプレート内から、指定名の入力アーティファクト定義を検索
 */
export function findArtifactDefinitionInTemplate(
    document: vscode.TextDocument,
    position: vscode.Position,
    artifactName: string
): ParameterDefinition | undefined {
    const text = document.getText();
    const lines = text.split('\n');

    debugLog('[findArtifactDefinitionInTemplate] artifactName:', artifactName, 'cursorLine:', position.line);

    // 1. カーソル位置を含むテンプレートの範囲を特定
    const templateRange = findContainingTemplateRange(lines, position.line);
    debugLog('[findArtifactDefinitionInTemplate] templateRange:', templateRange);
    if (!templateRange) {
        return undefined;
    }

    // 2. そのテンプレート内の inputs.artifacts[] を検索
    const result = findArtifactInRange(document, lines, templateRange, artifactName);
    debugLog('[findArtifactDefinitionInTemplate] result:', result);
    return result;
}

/**
 * 指定行を含むテンプレートの範囲 (開始行, 終了行) を返す
 */
function findContainingTemplateRange(
    lines: string[],
    cursorLine: number
): { start: number; end: number } | undefined {
    // まず templates: セクションを見つけてそのインデントを取得
    let templatesLine = -1;
    let templatesIndent = 0;

    for (let i = cursorLine; i >= 0; i--) {
        const line = lines[i];

        // ドキュメント区切り
        if (line.trim() === '---') {
            break;
        }

        const templatesMatch = line.match(/^(\s*)templates:/);
        if (templatesMatch) {
            templatesLine = i;
            templatesIndent = templatesMatch[1].length;
            break;
        }
    }

    if (templatesLine === -1) {
        debugLog('[findContainingTemplateRange] templates: not found');
        return undefined;
    }

    // テンプレート定義のインデント: templates: のインデント + 2〜4
    // (例: templates: が 2 なら、- name: は 4〜6)
    const expectedTemplateIndent = templatesIndent + 4;

    debugLog('[findContainingTemplateRange] templatesLine:', templatesLine, 'templatesIndent:', templatesIndent, 'expectedTemplateIndent:', expectedTemplateIndent);

    // カーソル位置から上方向に走査してテンプレート定義を探す
    let templateStartLine = -1;

    for (let i = cursorLine; i > templatesLine; i--) {
        const line = lines[i];

        // ドキュメント区切り
        if (line.trim() === '---') {
            break;
        }

        // テンプレート定義の開始 (- name: xxx) を検出
        const templateNameMatch = line.match(/^(\s*)-\s*name:\s*[\w-]+/);
        if (templateNameMatch) {
            const indent = templateNameMatch[1].length;
            // templates: 直下のテンプレート定義のみマッチ (インデント許容範囲: ±2)
            if (Math.abs(indent - expectedTemplateIndent) <= 2) {
                templateStartLine = i;
                debugLog('[findContainingTemplateRange] found template at line:', i, 'indent:', indent);
                break;
            }
        }
    }

    if (templateStartLine === -1) {
        debugLog('[findContainingTemplateRange] template definition not found');
        return undefined;
    }

    // テンプレート終了行を探す (下方向に走査)
    const templateIndent = getIndent(lines[templateStartLine]);
    let templateEndLine = lines.length - 1;

    for (let i = templateStartLine + 1; i < lines.length; i++) {
        const line = lines[i];

        // 空行はスキップ
        if (!line.trim()) {
            continue;
        }

        // ドキュメント区切り
        if (line.trim() === '---') {
            templateEndLine = i - 1;
            break;
        }

        // 同じまたは浅いインデントで新しいテンプレート定義が始まったら終了
        const currentIndent = getIndent(line);
        if (currentIndent <= templateIndent && line.match(/^\s*-\s*name:/)) {
            templateEndLine = i - 1;
            break;
        }
    }

    debugLog('[findContainingTemplateRange] result:', { start: templateStartLine, end: templateEndLine });
    return { start: templateStartLine, end: templateEndLine };
}

/**
 * 行のインデントを取得
 */
function getIndent(line: string): number {
    const match = line.match(/^(\s*)/);
    return match ? match[1].length : 0;
}

/**
 * カーソル位置を含むテンプレート内から、指定名の出力パラメータ定義を検索
 */
export function findOutputParameterDefinitionInTemplate(
    document: vscode.TextDocument,
    position: vscode.Position,
    parameterName: string
): ParameterDefinition | undefined {
    const text = document.getText();
    const lines = text.split('\n');

    debugLog('[findOutputParameterDefinitionInTemplate] parameterName:', parameterName, 'cursorLine:', position.line);

    // 1. カーソル位置を含むテンプレートの範囲を特定 (既存関数を再利用)
    const templateRange = findContainingTemplateRange(lines, position.line);
    debugLog('[findOutputParameterDefinitionInTemplate] templateRange:', templateRange);
    if (!templateRange) {
        return undefined;
    }

    // 2. そのテンプレート内の outputs.parameters[] を検索
    const result = findOutputParameterInRange(document, lines, templateRange, parameterName);
    debugLog('[findOutputParameterDefinitionInTemplate] result:', result);
    return result;
}

/**
 * 指定範囲内から出力パラメータ定義を検索 (outputs.parameters)
 */
function findOutputParameterInRange(
    document: vscode.TextDocument,
    lines: string[],
    range: { start: number; end: number },
    parameterName: string
): ParameterDefinition | undefined {
    let inOutputsSection = false;
    let inParametersSection = false;
    let outputsIndent = 0;
    let parametersIndent = 0;

    debugLog('[findOutputParameterInRange] searching for:', parameterName, 'in range:', range);

    for (let lineNum = range.start; lineNum <= range.end; lineNum++) {
        const line = lines[lineNum];
        const currentIndent = getIndent(line);

        // outputs: セクションの検出
        if (line.match(/^\s*outputs:/)) {
            inOutputsSection = true;
            outputsIndent = currentIndent;
            inParametersSection = false;
            debugLog('[findOutputParameterInRange] found outputs: at line', lineNum, 'indent:', outputsIndent);
            continue;
        }

        // outputs セクション外に出た
        if (inOutputsSection && line.trim() && currentIndent <= outputsIndent && !line.match(/^\s*outputs:/)) {
            debugLog('[findOutputParameterInRange] left outputs section at line', lineNum, 'currentIndent:', currentIndent, 'outputsIndent:', outputsIndent);
            inOutputsSection = false;
            inParametersSection = false;
        }

        // parameters: セクションの検出
        if (inOutputsSection && line.match(/^\s*parameters:/)) {
            inParametersSection = true;
            parametersIndent = currentIndent;
            debugLog('[findOutputParameterInRange] found parameters: at line', lineNum, 'indent:', parametersIndent);
            continue;
        }

        // parameters セクション外に出た
        if (inParametersSection && line.trim() && currentIndent <= parametersIndent && !line.match(/^\s*parameters:/)) {
            debugLog('[findOutputParameterInRange] left parameters section at line', lineNum);
            inParametersSection = false;
        }

        // パラメータ定義の検出 (- name: xxx)
        if (inParametersSection) {
            debugLog('[findOutputParameterInRange] in parameters section, checking line', lineNum, ':', line.trim());
            const paramMatch = line.match(/^\s*-\s*name:\s*([\w-]+)/);
            debugLog('[findOutputParameterInRange] paramMatch:', paramMatch ? paramMatch[1] : 'null', 'target:', parameterName);
            if (paramMatch && paramMatch[1] === parameterName) {
                debugLog('[findOutputParameterInRange] FOUND parameter at line', lineNum);
                const nameStart = line.indexOf(parameterName);

                // パラメータのコメントを抽出（上/行末を分離）
                const paramComments = extractParameterDescription(lines, lineNum, range.start);

                // valueFrom を探す (次の行以降)
                let valueFrom: string | undefined;
                let valueAboveComment: string | undefined;
                let valueInlineComment: string | undefined;
                const paramIndent = getIndent(line);

                for (let j = lineNum + 1; j <= range.end; j++) {
                    const nextLine = lines[j];
                    const nextIndent = getIndent(nextLine);

                    // 空行はスキップ
                    if (!nextLine.trim()) {
                        continue;
                    }

                    // インデントが浅くなったらパラメータ定義の終わり
                    if (nextIndent <= paramIndent) {
                        break;
                    }

                    // valueFrom: セクションを検出
                    if (nextLine.match(/^\s*valueFrom:/)) {
                        // valueFrom の中身を探す
                        const valueFromIndent = nextIndent;
                        for (let k = j + 1; k <= range.end; k++) {
                            const valueFromLine = lines[k];
                            const valueFromLineIndent = getIndent(valueFromLine);

                            if (!valueFromLine.trim()) {
                                continue;
                            }

                            if (valueFromLineIndent <= valueFromIndent) {
                                break;
                            }

                            // path:, expression:, parameter:, default: を検出
                            const pathMatch = valueFromLine.match(/^\s*(path|expression|parameter|default):\s*(.+)/);
                            if (pathMatch) {
                                const valueType = pathMatch[1];
                                let valueContent = pathMatch[2].trim();

                                // 行末コメントを分離
                                const commentMatch = valueContent.match(/^(.+?)\s*#\s*(.+)$/);
                                if (commentMatch) {
                                    valueContent = commentMatch[1].trim();
                                    valueInlineComment = commentMatch[2].trim();
                                }

                                // 引用符を除去
                                if ((valueContent.startsWith('"') && valueContent.endsWith('"')) ||
                                    (valueContent.startsWith("'") && valueContent.endsWith("'"))) {
                                    valueContent = valueContent.slice(1, -1);
                                }

                                valueFrom = `${valueType}: ${valueContent}`;

                                // value の上の行のコメントも取得
                                const valueComments = extractValueComments(lines, k, j + 1, valueInlineComment);
                                valueAboveComment = valueComments.aboveComment;
                                valueInlineComment = valueComments.inlineComment;
                                break;
                            }
                        }
                        break;
                    }
                }

                return {
                    name: parameterName,
                    value: valueFrom,
                    valueAboveComment,
                    valueInlineComment,
                    aboveComment: paramComments.aboveComment,
                    inlineComment: paramComments.inlineComment,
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
 * テンプレート名からテンプレートの範囲を検索
 */
function findTemplateRangeByName(
    lines: string[],
    templateName: string,
    cursorLine: number
): { start: number; end: number } | undefined {
    // まず templates: セクションを見つける (カーソル位置から上方向に検索)
    let templatesLine = -1;
    let templatesIndent = 0;

    for (let i = cursorLine; i >= 0; i--) {
        const line = lines[i];

        if (line.trim() === '---') {
            break;
        }

        const templatesMatch = line.match(/^(\s*)templates:/);
        if (templatesMatch) {
            templatesLine = i;
            templatesIndent = templatesMatch[1].length;
            break;
        }
    }

    if (templatesLine === -1) {
        // 上に見つからなかった場合、下方向にも検索
        for (let i = cursorLine; i < lines.length; i++) {
            const line = lines[i];

            if (line.trim() === '---') {
                break;
            }

            const templatesMatch = line.match(/^(\s*)templates:/);
            if (templatesMatch) {
                templatesLine = i;
                templatesIndent = templatesMatch[1].length;
                break;
            }
        }
    }

    if (templatesLine === -1) {
        debugLog('[findTemplateRangeByName] templates: not found');
        return undefined;
    }

    const expectedTemplateIndent = templatesIndent + 4;

    // 指定名のテンプレートを検索
    for (let i = templatesLine + 1; i < lines.length; i++) {
        const line = lines[i];

        if (line.trim() === '---') {
            break;
        }

        // テンプレート定義の開始
        const templateNameMatch = line.match(/^(\s*)-\s*name:\s*([\w-]+)/);
        if (templateNameMatch) {
            const indent = templateNameMatch[1].length;
            const name = templateNameMatch[2];

            if (Math.abs(indent - expectedTemplateIndent) <= 2 && name === templateName) {
                // テンプレートの終了行を見つける
                const templateIndent = indent;
                let templateEndLine = lines.length - 1;

                for (let j = i + 1; j < lines.length; j++) {
                    const nextLine = lines[j];

                    if (!nextLine.trim()) continue;

                    if (nextLine.trim() === '---') {
                        templateEndLine = j - 1;
                        break;
                    }

                    const nextIndent = getIndent(nextLine);
                    if (nextIndent <= templateIndent && nextLine.match(/^\s*-\s*name:/)) {
                        templateEndLine = j - 1;
                        break;
                    }
                }

                debugLog('[findTemplateRangeByName] found template:', templateName, 'range:', { start: i, end: templateEndLine });
                return { start: i, end: templateEndLine };
            }
        }
    }

    debugLog('[findTemplateRangeByName] template not found:', templateName);
    return undefined;
}

/**
 * 指定範囲内からパラメータ定義を検索
 */
function findParameterInRange(
    document: vscode.TextDocument,
    lines: string[],
    range: { start: number; end: number },
    parameterName: string
): ParameterDefinition | undefined {
    let inInputsSection = false;
    let inParametersSection = false;
    let inputsIndent = 0;
    let parametersIndent = 0;

    for (let lineNum = range.start; lineNum <= range.end; lineNum++) {
        const line = lines[lineNum];
        const currentIndent = getIndent(line);

        // inputs: セクションの検出
        if (line.match(/^\s*inputs:/)) {
            inInputsSection = true;
            inputsIndent = currentIndent;
            inParametersSection = false;
            continue;
        }

        // inputs セクション外に出た
        if (inInputsSection && line.trim() && currentIndent <= inputsIndent && !line.match(/^\s*inputs:/)) {
            inInputsSection = false;
            inParametersSection = false;
        }

        // parameters: セクションの検出
        if (inInputsSection && line.match(/^\s*parameters:/)) {
            inParametersSection = true;
            parametersIndent = currentIndent;
            continue;
        }

        // parameters セクション外に出た
        if (inParametersSection && line.trim() && currentIndent <= parametersIndent && !line.match(/^\s*parameters:/)) {
            inParametersSection = false;
        }

        // パラメータ定義の検出 (- name: xxx)
        if (inParametersSection) {
            const paramMatch = line.match(/^\s*-\s*name:\s*([\w-]+)/);
            if (paramMatch && paramMatch[1] === parameterName) {
                const nameStart = line.indexOf(parameterName);

                // パラメータのコメントを抽出（上/行末を分離）
                const paramComments = extractParameterDescription(lines, lineNum, range.start);

                // value を探す (次の行以降)
                let value: string | undefined;
                let valueAboveComment: string | undefined;
                let valueInlineComment: string | undefined;
                const paramIndent = getIndent(line);
                for (let j = lineNum + 1; j <= range.end; j++) {
                    const nextLine = lines[j];
                    const nextIndent = getIndent(nextLine);

                    // 空行はスキップ
                    if (!nextLine.trim()) {
                        continue;
                    }

                    // インデントが浅くなったらパラメータ定義の終わり
                    if (nextIndent <= paramIndent) {
                        break;
                    }

                    // value: を検出
                    const valueMatch = nextLine.match(/^\s*value:\s*(.+)/);
                    if (valueMatch) {
                        value = valueMatch[1].trim();
                        // 行末コメントを分離
                        const valueCommentMatch = value.match(/^(.+?)\s*#\s*(.+)$/);
                        if (valueCommentMatch) {
                            value = valueCommentMatch[1].trim();
                            valueInlineComment = valueCommentMatch[2].trim();
                        }
                        // 引用符を除去
                        if ((value.startsWith('"') && value.endsWith('"')) ||
                            (value.startsWith("'") && value.endsWith("'"))) {
                            value = value.slice(1, -1);
                        }
                        // value の上の行のコメントも取得
                        const valueComments = extractValueComments(lines, j, lineNum + 1, valueInlineComment);
                        valueAboveComment = valueComments.aboveComment;
                        valueInlineComment = valueComments.inlineComment;
                        break;
                    }
                }

                return {
                    name: parameterName,
                    value,
                    valueAboveComment,
                    valueInlineComment,
                    aboveComment: paramComments.aboveComment,
                    inlineComment: paramComments.inlineComment,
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

/**
 * 指定範囲内から入力アーティファクト定義を検索
 */
function findArtifactInRange(
    document: vscode.TextDocument,
    lines: string[],
    range: { start: number; end: number },
    artifactName: string
): ParameterDefinition | undefined {
    let inInputsSection = false;
    let inArtifactsSection = false;
    let inputsIndent = 0;
    let artifactsIndent = 0;

    debugLog('[findArtifactInRange] searching for:', artifactName, 'in range:', range);

    for (let lineNum = range.start; lineNum <= range.end; lineNum++) {
        const line = lines[lineNum];
        const currentIndent = getIndent(line);

        // inputs: セクションの検出
        if (line.match(/^\s*inputs:/)) {
            inInputsSection = true;
            inputsIndent = currentIndent;
            inArtifactsSection = false;
            debugLog('[findArtifactInRange] found inputs: at line', lineNum, 'indent:', inputsIndent);
            continue;
        }

        // inputs セクション外に出た
        if (inInputsSection && line.trim() && currentIndent <= inputsIndent && !line.match(/^\s*inputs:/)) {
            debugLog('[findArtifactInRange] left inputs section at line', lineNum);
            inInputsSection = false;
            inArtifactsSection = false;
        }

        // artifacts: セクションの検出
        if (inInputsSection && line.match(/^\s*artifacts:/)) {
            inArtifactsSection = true;
            artifactsIndent = currentIndent;
            debugLog('[findArtifactInRange] found artifacts: at line', lineNum, 'indent:', artifactsIndent);
            continue;
        }

        // artifacts セクション外に出た
        if (inArtifactsSection && line.trim() && currentIndent <= artifactsIndent && !line.match(/^\s*artifacts:/)) {
            debugLog('[findArtifactInRange] left artifacts section at line', lineNum);
            inArtifactsSection = false;
        }

        // アーティファクト定義の検出 (- name: xxx)
        if (inArtifactsSection) {
            debugLog('[findArtifactInRange] in artifacts section, checking line', lineNum, ':', line.trim());
            const artifactMatch = line.match(/^\s*-\s*name:\s*([\w-]+)/);
            debugLog('[findArtifactInRange] artifactMatch:', artifactMatch ? artifactMatch[1] : 'null', 'target:', artifactName);
            if (artifactMatch && artifactMatch[1] === artifactName) {
                debugLog('[findArtifactInRange] FOUND artifact at line', lineNum);
                const nameStart = line.indexOf(artifactName);

                // コメントを抽出
                const comments = extractParameterDescription(lines, lineNum, range.start);

                // path プロパティを探す
                let path: string | undefined;
                let pathAboveComment: string | undefined;
                let pathInlineComment: string | undefined;
                const artifactIndent = getIndent(line);

                for (let j = lineNum + 1; j <= range.end; j++) {
                    const nextLine = lines[j];
                    const nextIndent = getIndent(nextLine);

                    if (!nextLine.trim()) continue;
                    if (nextIndent <= artifactIndent) break;

                    const pathMatch = nextLine.match(/^\s*path:\s*(.+)/);
                    if (pathMatch) {
                        path = pathMatch[1].trim();
                        // 行末コメントを分離
                        const commentMatch = path.match(/^(.+?)\s*#\s*(.+)$/);
                        if (commentMatch) {
                            path = commentMatch[1].trim();
                            pathInlineComment = commentMatch[2].trim();
                        }
                        // 引用符を除去
                        if ((path.startsWith('"') && path.endsWith('"')) ||
                            (path.startsWith("'") && path.endsWith("'"))) {
                            path = path.slice(1, -1);
                        }
                        // path の上のコメントを取得
                        const pathComments = extractValueComments(lines, j, lineNum + 1, pathInlineComment);
                        pathAboveComment = pathComments.aboveComment;
                        pathInlineComment = pathComments.inlineComment;
                        break;
                    }
                }

                return {
                    name: artifactName,
                    value: path,
                    valueAboveComment: pathAboveComment,
                    valueInlineComment: pathInlineComment,
                    aboveComment: comments.aboveComment,
                    inlineComment: comments.inlineComment,
                    range: new vscode.Range(
                        lineNum, nameStart,
                        lineNum, nameStart + artifactName.length
                    ),
                    uri: document.uri
                };
            }
        }
    }

    return undefined;
}

/**
 * パラメータ定義のコメントから説明を抽出
 * - aboveComment: パラメータ行の上にあるコメント行
 * - inlineComment: パラメータ行の行末コメント
 */
function extractParameterDescription(
    lines: string[],
    paramLineNum: number,
    rangeStart: number
): { aboveComment?: string; inlineComment?: string } {
    const aboveComments: string[] = [];

    // 1. 上の行のコメントを収集 (連続するコメント行のみ)
    for (let i = paramLineNum - 1; i >= rangeStart; i--) {
        const line = lines[i].trim();

        // 空行はスキップして続行
        if (!line) {
            continue;
        }

        // コメント行の場合
        if (line.startsWith('#')) {
            // # を除去してコメント内容を取得
            const commentText = line.substring(1).trim();
            if (commentText) {
                aboveComments.unshift(commentText);  // 先頭に追加
            }
        } else {
            // コメント以外の行に到達したら終了
            break;
        }
    }

    // 2. パラメータ行の行末コメントを取得
    const paramLine = lines[paramLineNum];
    const inlineCommentMatch = paramLine.match(/#\s*(.+)$/);
    let inlineComment: string | undefined;
    if (inlineCommentMatch) {
        const comment = inlineCommentMatch[1].trim();
        if (comment) {
            inlineComment = comment;
        }
    }

    return {
        aboveComment: aboveComments.length > 0 ? aboveComments.join('\n') : undefined,
        inlineComment
    };
}

/**
 * value 行のコメントを抽出
 * - aboveComment: value 行の上にあるコメント行
 * - inlineComment: value 行の行末コメント
 */
function extractValueComments(
    lines: string[],
    valueLineNum: number,
    rangeStart: number,
    valueInlineComment?: string
): { aboveComment?: string; inlineComment?: string } {
    const aboveComments: string[] = [];

    // 上の行のコメントを収集 (連続するコメント行のみ)
    for (let i = valueLineNum - 1; i >= rangeStart; i--) {
        const line = lines[i].trim();

        // 空行はスキップして続行
        if (!line) {
            continue;
        }

        // コメント行の場合
        if (line.startsWith('#')) {
            const commentText = line.substring(1).trim();
            if (commentText) {
                aboveComments.unshift(commentText);
            }
        } else {
            // コメント以外の行に到達したら終了
            break;
        }
    }

    return {
        aboveComment: aboveComments.length > 0 ? aboveComments.join('\n') : undefined,
        inlineComment: valueInlineComment
    };
}

/**
 * テンプレート定義のコメントを抽出
 * - aboveComment: テンプレート行の上にあるコメント行
 * - inlineComment: テンプレート行の行末コメント
 */
export function extractTemplateComments(
    lines: string[],
    templateLineNum: number
): { aboveComment?: string; inlineComment?: string } {
    const aboveComments: string[] = [];

    // 1. 上の行のコメントを収集 (連続するコメント行のみ)
    for (let i = templateLineNum - 1; i >= 0; i--) {
        const line = lines[i].trim();

        // 空行はスキップして続行
        if (!line) {
            continue;
        }

        // コメント行の場合
        if (line.startsWith('#')) {
            const commentText = line.substring(1).trim();
            if (commentText) {
                aboveComments.unshift(commentText);
            }
        } else {
            // コメント以外の行に到達したら終了
            break;
        }
    }

    // 2. テンプレート行の行末コメントを取得
    const templateLine = lines[templateLineNum];
    const inlineCommentMatch = templateLine.match(/#\s*(.+)$/);
    let inlineComment: string | undefined;
    if (inlineCommentMatch) {
        const comment = inlineCommentMatch[1].trim();
        if (comment) {
            inlineComment = comment;
        }
    }

    return {
        aboveComment: aboveComments.length > 0 ? aboveComments.join('\n') : undefined,
        inlineComment
    };
}

/**
 * カーソル位置が item 変数参照内にあるか検出
 */
export function findItemVariableReferenceAtPosition(
    document: vscode.TextDocument,
    position: vscode.Position
): ItemVariableReference | undefined {
    const line = document.lineAt(position.line).text;
    const offset = position.character;

    debugLog('[findItemVariableReferenceAtPosition] line:', position.line, 'char:', offset);
    debugLog('[findItemVariableReferenceAtPosition] text:', line);

    // パターン1: {{item.xxx}} (プロパティアクセス)
    // item.xxx の部分全体を range とする
    const itemPropertyRegex = /\{\{item\.([\w-]+)\}\}/g;
    let match;
    while ((match = itemPropertyRegex.exec(line)) !== null) {
        const propertyName = match[1];
        const itemStart = match.index + 2;  // '{{' の後
        const itemEnd = match.index + match[0].length - 2;  // '}}' の前

        debugLog('[findItemVariableReferenceAtPosition] item.property match:', propertyName, 'range:', itemStart, '-', itemEnd);

        if (offset >= itemStart && offset <= itemEnd) {
            return {
                type: 'item.property',
                propertyName,
                range: new vscode.Range(
                    position.line, itemStart,
                    position.line, itemEnd
                )
            };
        }
    }

    // パターン2: {{item}} (スカラー値)
    // ただし {{item.xxx}} にマッチしないようにする
    const itemRegex = /\{\{item\}\}/g;
    while ((match = itemRegex.exec(line)) !== null) {
        const itemStart = match.index + 2;  // '{{' の後
        const itemEnd = match.index + match[0].length - 2;  // '}}' の前

        debugLog('[findItemVariableReferenceAtPosition] item match, range:', itemStart, '-', itemEnd);

        if (offset >= itemStart && offset <= itemEnd) {
            return {
                type: 'item',
                range: new vscode.Range(
                    position.line, itemStart,
                    position.line, itemEnd
                )
            };
        }
    }

    return undefined;
}

/**
 * カーソル位置を含むステップ/タスクの withItems または withParam を検索
 */
export function findItemSourceDefinition(
    document: vscode.TextDocument,
    position: vscode.Position
): ItemSourceDefinition | undefined {
    const text = document.getText();
    const lines = text.split('\n');

    debugLog('[findItemSourceDefinition] cursorLine:', position.line);

    // 1. カーソル位置を含むステップ/タスクの範囲を特定
    const stepRange = findContainingStepOrTaskRange(lines, position.line);
    if (!stepRange) {
        debugLog('[findItemSourceDefinition] step/task range not found');
        return undefined;
    }

    debugLog('[findItemSourceDefinition] stepRange:', stepRange);

    // 2. そのステップ/タスク内で withItems または withParam を検索
    return findWithItemsOrParamInRange(document, lines, stepRange);
}

/**
 * 指定行を含むステップ/タスクの範囲を返す
 */
function findContainingStepOrTaskRange(
    lines: string[],
    cursorLine: number
): { start: number; end: number } | undefined {
    // steps/dag の中のステップ/タスクを探す
    // ステップは "- - name:" または "- name:" パターン
    // タスクは dag.tasks 内の "- name:" パターン

    let stepStartLine = -1;
    let stepIndent = 0;
    let stepsOrTasksIndent = -1;
    let stepCandidateLine = -1;
    let stepCandidateIndent = 0;

    debugLog('[findContainingStepOrTaskRange] cursorLine:', cursorLine);

    // カーソル位置から上方向に検索して、steps/tasksセクションとステップ/タスク定義を探す
    for (let i = cursorLine; i >= 0; i--) {
        const line = lines[i];

        // ドキュメント区切り
        if (line.trim() === '---') {
            break;
        }

        // steps: または tasks: セクションの検出
        const stepsMatch = line.match(/^(\s*)(steps|tasks):/);
        if (stepsMatch) {
            stepsOrTasksIndent = stepsMatch[1].length;
            debugLog('[findContainingStepOrTaskRange] found steps/tasks at line:', i, 'indent:', stepsOrTasksIndent);

            // 候補ステップが有効かチェック
            if (stepCandidateLine !== -1 && stepCandidateIndent > stepsOrTasksIndent) {
                stepStartLine = stepCandidateLine;
                stepIndent = stepCandidateIndent;
                debugLog('[findContainingStepOrTaskRange] validated candidate step at line:', stepStartLine, 'indent:', stepIndent);
                break;
            }
            // 候補が無効だった場合は検索続行
            continue;
        }

        // ステップ/タスク名の検出
        // steps の場合: "- - name:" または "- name:"
        // tasks の場合: "- name:"
        const stepMatch = line.match(/^(\s*)-\s*(?:-\s*)?name:\s*([\w-]+)/);
        if (stepMatch) {
            const indent = stepMatch[1].length;
            debugLog('[findContainingStepOrTaskRange] line', i, 'matched step pattern, indent:', indent, 'line:', line.trim());

            // まだ候補を見つけていない場合、または今見つけたものがより浅いインデントの場合、候補として保持
            // （ステップはparametersなどの内部要素より浅いインデントのはず）
            if (stepCandidateLine === -1 || indent < stepCandidateIndent) {
                stepCandidateLine = i;
                stepCandidateIndent = indent;
                debugLog('[findContainingStepOrTaskRange] set as candidate, indent:', indent);
            }
        }
    }

    if (stepStartLine === -1) {
        debugLog('[findContainingStepOrTaskRange] step/task not found');
        return undefined;
    }

    // ステップ終了行を探す（下方向に検索）
    let stepEndLine = lines.length - 1;
    for (let i = stepStartLine + 1; i < lines.length; i++) {
        const line = lines[i];

        if (!line.trim()) continue;

        if (line.trim() === '---') {
            stepEndLine = i - 1;
            break;
        }

        const currentIndent = getIndent(line);
        // 同じまたは浅いインデントで新しいステップが始まったら終了
        if (currentIndent <= stepIndent && line.match(/^\s*-/)) {
            stepEndLine = i - 1;
            break;
        }
    }

    debugLog('[findContainingStepOrTaskRange] result:', { start: stepStartLine, end: stepEndLine });
    return { start: stepStartLine, end: stepEndLine };
}

/**
 * 指定範囲内から withItems または withParam を検索
 */
function findWithItemsOrParamInRange(
    document: vscode.TextDocument,
    lines: string[],
    range: { start: number; end: number }
): ItemSourceDefinition | undefined {
    debugLog('[findWithItemsOrParamInRange] range:', range);

    for (let lineNum = range.start; lineNum <= range.end; lineNum++) {
        const line = lines[lineNum];

        // withItems: の検出
        const withItemsMatch = line.match(/^(\s*)withItems:/);
        if (withItemsMatch) {
            debugLog('[findWithItemsOrParamInRange] found withItems at line:', lineNum);
            const items = parseWithItemsValues(lines, lineNum);
            const comments = extractLineComments(lines, lineNum);

            return {
                type: 'withItems',
                items,
                aboveComment: comments.aboveComment,
                inlineComment: comments.inlineComment,
                range: new vscode.Range(
                    lineNum, withItemsMatch[1].length,
                    lineNum, line.length
                ),
                uri: document.uri
            };
        }

        // withParam: の検出
        const withParamMatch = line.match(/^(\s*)withParam:\s*(.+)/);
        if (withParamMatch) {
            debugLog('[findWithItemsOrParamInRange] found withParam at line:', lineNum);
            let paramExpression = withParamMatch[2].trim();
            // クオートを除去
            if ((paramExpression.startsWith('"') && paramExpression.endsWith('"')) ||
                (paramExpression.startsWith("'") && paramExpression.endsWith("'"))) {
                paramExpression = paramExpression.slice(1, -1);
            }
            const comments = extractLineComments(lines, lineNum);

            return {
                type: 'withParam',
                paramExpression,
                aboveComment: comments.aboveComment,
                inlineComment: comments.inlineComment,
                range: new vscode.Range(
                    lineNum, withParamMatch[1].length,
                    lineNum, line.length
                ),
                uri: document.uri
            };
        }
    }

    debugLog('[findWithItemsOrParamInRange] withItems/withParam not found');
    return undefined;
}

/**
 * withItems の値配列を解析
 */
function parseWithItemsValues(
    lines: string[],
    withItemsLine: number
): ItemValue[] {
    const items: ItemValue[] = [];
    const withItemsIndent = getIndent(lines[withItemsLine]);
    const line = lines[withItemsLine];

    debugLog('[parseWithItemsValues] withItemsLine:', withItemsLine, 'indent:', withItemsIndent);

    // インライン配列の検出: withItems: [a, b, c]
    const inlineMatch = line.match(/withItems:\s*\[(.+)\]/);
    if (inlineMatch) {
        debugLog('[parseWithItemsValues] inline array detected');
        const inlineItems = inlineMatch[1].split(',').map(s => s.trim());
        for (const item of inlineItems) {
            items.push(parseItemValue(item));
        }
        return items;
    }

    // 複数行配列の解析
    for (let i = withItemsLine + 1; i < lines.length; i++) {
        const currentLine = lines[i];

        if (!currentLine.trim()) continue;

        const currentIndent = getIndent(currentLine);
        // インデントが浅くなったら終了
        if (currentIndent <= withItemsIndent) {
            break;
        }

        // 配列要素の検出: "- xxx" または "- { key: value }"
        const itemMatch = currentLine.match(/^\s*-\s*(.+)/);
        if (itemMatch) {
            const value = itemMatch[1].trim();
            items.push(parseItemValue(value));
        }
    }

    debugLog('[parseWithItemsValues] parsed items:', items.length);
    return items;
}

/**
 * 個別のアイテム値を解析
 */
function parseItemValue(value: string): ItemValue {
    // オブジェクト形式: { key: value, ... }
    if (value.startsWith('{') && value.endsWith('}')) {
        const properties = extractObjectProperties(value);
        return {
            value,
            valueType: 'object',
            properties
        };
    }

    // 数値
    if (/^-?\d+(\.\d+)?$/.test(value)) {
        return { value, valueType: 'number' };
    }

    // 真偽値
    if (value === 'true' || value === 'false') {
        return { value, valueType: 'boolean' };
    }

    // 文字列（クオート除去）
    let strValue = value;
    if ((strValue.startsWith('"') && strValue.endsWith('"')) ||
        (strValue.startsWith("'") && strValue.endsWith("'"))) {
        strValue = strValue.slice(1, -1);
    }

    return { value: strValue, valueType: 'string' };
}

/**
 * オブジェクト形式からプロパティ名を抽出
 */
function extractObjectProperties(objStr: string): string[] {
    const properties: string[] = [];
    // { key1: value1, key2: value2 } から key1, key2 を抽出
    const propRegex = /(\w+)\s*:/g;
    let match;
    while ((match = propRegex.exec(objStr)) !== null) {
        properties.push(match[1]);
    }
    return properties;
}

/**
 * 行のコメントを抽出（上のコメントと行末コメント）
 */
function extractLineComments(
    lines: string[],
    lineNum: number
): { aboveComment?: string; inlineComment?: string } {
    const aboveComments: string[] = [];

    // 上の行のコメントを収集
    for (let i = lineNum - 1; i >= 0; i--) {
        const line = lines[i].trim();

        if (!line) continue;

        if (line.startsWith('#')) {
            const commentText = line.substring(1).trim();
            if (commentText) {
                aboveComments.unshift(commentText);
            }
        } else {
            break;
        }
    }

    // 行末コメントを取得
    const currentLine = lines[lineNum];
    const inlineCommentMatch = currentLine.match(/#\s*(.+)$/);
    let inlineComment: string | undefined;
    if (inlineCommentMatch) {
        inlineComment = inlineCommentMatch[1].trim();
    }

    return {
        aboveComment: aboveComments.length > 0 ? aboveComments.join('\n') : undefined,
        inlineComment
    };
}

/**
<<<<<<< HEAD
 * カーソル位置を含むテンプレート内から、指定名の出力アーティファクト定義を検索
 */
export function findOutputArtifactDefinitionInTemplate(
    document: vscode.TextDocument,
    position: vscode.Position,
    artifactName: string
): ArtifactDefinition | undefined {
    const text = document.getText();
    const lines = text.split('\n');

    debugLog('[findOutputArtifactDefinitionInTemplate] artifactName:', artifactName, 'cursorLine:', position.line);

    const templateRange = findContainingTemplateRange(lines, position.line);
    debugLog('[findOutputArtifactDefinitionInTemplate] templateRange:', templateRange);
    if (!templateRange) {
        return undefined;
    }

    const result = findOutputArtifactInRange(document, lines, templateRange, artifactName);
    debugLog('[findOutputArtifactDefinitionInTemplate] result:', result);
    return result;
}

/**
 * 指定範囲内から出力アーティファクト定義を検索 (outputs.artifacts)
 */
function findOutputArtifactInRange(
    document: vscode.TextDocument,
    lines: string[],
    range: { start: number; end: number },
    artifactName: string
): ArtifactDefinition | undefined {
    let inOutputsSection = false;
    let inArtifactsSection = false;
    let outputsIndent = 0;
    let artifactsIndent = 0;

    debugLog('[findOutputArtifactInRange] searching for:', artifactName, 'in range:', range);

    for (let lineNum = range.start; lineNum <= range.end; lineNum++) {
        const line = lines[lineNum];
        const currentIndent = getIndent(line);

        // outputs: セクションの検出
        if (line.match(/^\s*outputs:/)) {
            inOutputsSection = true;
            outputsIndent = currentIndent;
            inArtifactsSection = false;
            debugLog('[findOutputArtifactInRange] found outputs: at line', lineNum, 'indent:', outputsIndent);
            continue;
        }

        // outputs セクション外に出た
        if (inOutputsSection && line.trim() && currentIndent <= outputsIndent && !line.match(/^\s*outputs:/)) {
            debugLog('[findOutputArtifactInRange] left outputs section at line', lineNum);
            inOutputsSection = false;
            inArtifactsSection = false;
        }

        // artifacts: セクションの検出
        if (inOutputsSection && line.match(/^\s*artifacts:/)) {
            inArtifactsSection = true;
            artifactsIndent = currentIndent;
            debugLog('[findOutputArtifactInRange] found artifacts: at line', lineNum, 'indent:', artifactsIndent);
            continue;
        }

        // artifacts セクション外に出た
        if (inArtifactsSection && line.trim() && currentIndent <= artifactsIndent && !line.match(/^\s*artifacts:/)) {
            debugLog('[findOutputArtifactInRange] left artifacts section at line', lineNum);
            inArtifactsSection = false;
        }

        // アーティファクト定義の検出 (- name: xxx)
        if (inArtifactsSection) {
            debugLog('[findOutputArtifactInRange] in artifacts section, checking line', lineNum, ':', line.trim());
            const artifactMatch = line.match(/^\s*-\s*name:\s*([\w-]+)/);
            debugLog('[findOutputArtifactInRange] artifactMatch:', artifactMatch ? artifactMatch[1] : 'null', 'target:', artifactName);
            if (artifactMatch && artifactMatch[1] === artifactName) {
                debugLog('[findOutputArtifactInRange] FOUND artifact at line', lineNum);
                const nameStart = line.indexOf(artifactName);

                // コメントを抽出
                const comments = extractParameterDescription(lines, lineNum, range.start);

                // path を探す
                let path: string | undefined;
                let pathAboveComment: string | undefined;
                let pathInlineComment: string | undefined;
                const artifactIndent = getIndent(line);

                for (let j = lineNum + 1; j <= range.end; j++) {
                    const nextLine = lines[j];
                    const nextIndent = getIndent(nextLine);

                    if (!nextLine.trim()) {
                        continue;
                    }
                    if (nextIndent <= artifactIndent) {
                        break;
                    }

                    const pathMatch = nextLine.match(/^\s*path:\s*(.+)/);
                    if (pathMatch) {
                        path = pathMatch[1].trim();
                        // 行末コメントを分離
                        const commentMatch = path.match(/^(.+?)\s*#\s*(.+)$/);
                        if (commentMatch) {
                            path = commentMatch[1].trim();
                            pathInlineComment = commentMatch[2].trim();
                        }
                        // 引用符を除去
                        if ((path.startsWith('"') && path.endsWith('"')) ||
                            (path.startsWith("'") && path.endsWith("'"))) {
                            path = path.slice(1, -1);
                        }
                        // path の上のコメントを取得
                        const pathComments = extractValueComments(lines, j, lineNum + 1, pathInlineComment);
                        pathAboveComment = pathComments.aboveComment;
                        pathInlineComment = pathComments.inlineComment;
                        break;
                    }
                }

                return {
                    name: artifactName,
                    path,
                    pathAboveComment,
                    pathInlineComment,
                    aboveComment: comments.aboveComment,
                    inlineComment: comments.inlineComment,
                    range: new vscode.Range(
                        lineNum, nameStart,
                        lineNum, nameStart + artifactName.length
                    ),
                    uri: document.uri
                };
            }
        }
    }

    return undefined;
}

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

/**
<<<<<<< HEAD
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
                        value = valueMatch[1].trim();
                        // 行末コメントを分離
                        const commentMatch = value.match(/^(.+?)\s*#\s*(.+)$/);
                        if (commentMatch) {
                            value = commentMatch[1].trim();
                            valueInlineComment = commentMatch[2].trim();
                        }
                        // 引用符を除去
                        if ((value.startsWith('"') && value.endsWith('"')) ||
                            (value.startsWith("'") && value.endsWith("'"))) {
                            value = value.slice(1, -1);
                        }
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
