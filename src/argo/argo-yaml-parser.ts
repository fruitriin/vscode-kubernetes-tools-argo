import * as vscode from 'vscode';
import * as yl from '../yaml-support/yaml-locator';
import { TemplateDefinition, TemplateReference, ArgoWorkflowKind } from './argo-types';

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
 * ドキュメントが Helm テンプレートかどうかを判定
 * 検出方法:
 * 1. languageId が 'helm'
 * 2. ファイルパスに '/templates/' を含む（Helm チャート構造）
 * 3. コンテンツに Helm 構文 '{{' を含む
 */
export function isHelmTemplate(document: vscode.TextDocument): boolean {
    const filePath = document.uri.fsPath;
    const languageId = document.languageId;

    // languageId での判定
    if (languageId === 'helm') {
        return true;
    }

    // ファイルパスでの判定（Helm チャートの templates ディレクトリ）
    if (filePath.includes('/templates/') || filePath.includes('\\templates\\')) {
        // templates ディレクトリ内で、かつ Helm 構文を含むファイル
        const text = document.getText();
        if (text.includes('{{')) {
            return true;
        }
    }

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
                for (const templateNode of templatesNode.items) {
                    if (!yl.isMapping(templateNode)) {
                        continue;
                    }

                    const nameMapping = templateNode.mappings.find(m => m.key.raw === 'name');
                    if (nameMapping && nameMapping.value) {
                        definitions.push({
                            name: nameMapping.value.raw,
                            range: new vscode.Range(
                                document.positionAt(nameMapping.value.startPosition),
                                document.positionAt(nameMapping.value.endPosition)
                            ),
                            uri: document.uri,
                            kind,
                            workflowName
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

                    definitions.push({
                        name: templateName,
                        range: new vscode.Range(
                            new vscode.Position(lineNum, nameStart),
                            new vscode.Position(lineNum, nameStart + templateName.length)
                        ),
                        uri: document.uri,
                        kind: currentKind ?? 'Workflow',
                        workflowName: currentWorkflowName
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
