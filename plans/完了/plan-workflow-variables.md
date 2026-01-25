# Argo Workflows workflow.* 変数サポート実装計画

## 概要

Argo Workflows で使用される `{{workflow.*}}` 変数構文のホバー情報表示とジャンプ機能を追加する。

## 対象構文

### ジャンプ＋ホバー対応
| 構文 | 説明 |
|------|------|
| `{{workflow.parameters.xxx}}` | ワークフローパラメータ → `spec.arguments.parameters` の定義へジャンプ |

### ホバーのみ対応
| 構文 | 説明 |
|------|------|
| `{{workflow.name}}` | ワークフロー名（metadata.name または generateName から生成） |
| `{{workflow.namespace}}` | ワークフローの namespace |
| `{{workflow.uid}}` | ワークフローの UID（実行時に Kubernetes が割り当て） |
| `{{workflow.serviceAccountName}}` | サービスアカウント名 |
| `{{workflow.creationTimestamp}}` | 作成日時（RFC 3339 形式） |
| `{{workflow.creationTimestamp.xxx}}` | strftime 形式の日時 |
| `{{workflow.duration}}` | ワークフロー実行時間（秒） |
| `{{workflow.priority}}` | ワークフロー優先度 |
| `{{workflow.status}}` | ステータス（exit handler でのみ使用可） |
| `{{workflow.mainEntrypoint}}` | メインエントリポイント名 |
| `{{workflow.scheduledTime}}` | スケジュール実行時刻（CronWorkflow のみ） |
| `{{workflow.annotations.xxx}}` | アノテーション値 |
| `{{workflow.annotations.json}}` | 全アノテーション（JSON） |
| `{{workflow.labels.xxx}}` | ラベル値 |
| `{{workflow.labels.json}}` | 全ラベル（JSON） |
| `{{workflow.outputs.parameters.xxx}}` | グローバル出力パラメータ |
| `{{workflow.outputs.artifacts.xxx}}` | グローバル出力アーティファクト |

## 参照パターン例

### workflow.parameters (ジャンプ対応)

```yaml
apiVersion: argoproj.io/v1alpha1
kind: Workflow
metadata:
  generateName: param-test-
spec:
  arguments:
    parameters:
      - name: message      # ← ジャンプ先
        value: "hello"
  templates:
    - name: main
      container:
        args:
          - "{{workflow.parameters.message}}"  # ← ここで F12
```

### workflow.name (ホバーのみ)

```yaml
spec:
  templates:
    - name: main
      container:
        args:
          - "Workflow: {{workflow.name}}"  # ← ホバーで説明表示
```

## 1. 必要な型定義の変更

### `argo-types.ts`

#### 新しい型: WorkflowVariableReference

```typescript
/**
 * Workflow 変数参照の情報
 */
export interface WorkflowVariableReference {
    /** 参照タイプ */
    type:
        | 'workflow.name'
        | 'workflow.namespace'
        | 'workflow.uid'
        | 'workflow.serviceAccountName'
        | 'workflow.creationTimestamp'
        | 'workflow.duration'
        | 'workflow.priority'
        | 'workflow.status'
        | 'workflow.mainEntrypoint'
        | 'workflow.scheduledTime'
        | 'workflow.parameters'          // サブキーあり
        | 'workflow.outputs.parameters'   // サブキーあり
        | 'workflow.outputs.artifacts'    // サブキーあり
        | 'workflow.annotations'          // サブキーあり
        | 'workflow.labels';              // サブキーあり
    /** サブキー名 (parameters, annotations, labels の場合) */
    subKey?: string;
    /** strftime フォーマット (creationTimestamp の場合) */
    format?: string;
    /** 参照の位置 */
    range: vscode.Range;
}
```

#### 新しい型: WorkflowParameterDefinition

```typescript
/**
 * Workflow パラメータ定義の情報 (spec.arguments.parameters)
 */
export interface WorkflowParameterDefinition {
    /** パラメータ名 */
    name: string;
    /** デフォルト値 */
    value?: string;
    /** 上のコメント */
    aboveComment?: string;
    /** 行末コメント */
    inlineComment?: string;
    /** value の上のコメント */
    valueAboveComment?: string;
    /** value の行末コメント */
    valueInlineComment?: string;
    /** 定義の位置 */
    range: vscode.Range;
    /** ファイルURI */
    uri: vscode.Uri;
}
```

## 2. パーサーの変更内容

### `argo-yaml-parser.ts`

#### 2.1 新規関数: `findWorkflowVariableReferenceAtPosition()`

カーソル位置の workflow.* 変数参照を検出:

```typescript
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
        const regex = new RegExp(`\\{\\{${varName.replace('.', '\\.')}\\}\\}`, 'g');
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
```

#### 2.2 新規関数: `findWorkflowParameterDefinition()`

ドキュメント内の `spec.arguments.parameters` から定義を検索:

```typescript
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
```

## 3. 定義プロバイダーの変更

### `argo-definition-provider.ts`

`provideDefinition()` に workflow.parameters のジャンプ処理を追加:

```typescript
async provideDefinition(
    document: vscode.TextDocument,
    position: vscode.Position,
    _token: vscode.CancellationToken
): Promise<vscode.Definition | undefined> {
    if (!isArgoWorkflowDocument(document)) {
        return undefined;
    }

    // ... 既存の Helm 処理 ...

    // 0. Workflow 変数参照をチェック
    const workflowRef = findWorkflowVariableReferenceAtPosition(document, position);
    if (workflowRef) {
        // workflow.parameters のみジャンプ対応
        if (workflowRef.type === 'workflow.parameters' && workflowRef.subKey) {
            const definition = findWorkflowParameterDefinition(
                document, workflowRef.subKey
            );
            if (definition) {
                return new vscode.Location(definition.uri, definition.range);
            }
        }
        // 他の workflow.* 変数はジャンプ非対応（undefined を返す）
        return undefined;
    }

    // 1. パラメータ参照をチェック
    const paramRef = findParameterReferenceAtPosition(document, position);
    // ... 既存処理 ...
}
```

## 4. ホバープロバイダーの変更

### `argo-hover-provider.ts`

#### 4.1 `provideHover()` に workflow 変数のホバー処理を追加

```typescript
async provideHover(
    document: vscode.TextDocument,
    position: vscode.Position,
    _token: vscode.CancellationToken
): Promise<vscode.Hover | undefined> {
    if (!isArgoWorkflowDocument(document)) {
        return undefined;
    }

    // ... 既存の Helm 処理 ...

    // 0. Workflow 変数参照をチェック
    const workflowRef = findWorkflowVariableReferenceAtPosition(document, position);
    if (workflowRef) {
        return this.createWorkflowVariableHover(document, workflowRef);
    }

    // 1. パラメータ参照をチェック
    // ... 既存処理 ...
}
```

#### 4.2 新規メソッド: `createWorkflowVariableHover()`

```typescript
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
```

## 5. テストケース

### 検出テスト (パーサー)

| 構文 | 期待動作 |
|------|---------|
| `{{workflow.parameters.message}}` | type: 'workflow.parameters', subKey: 'message' |
| `{{workflow.name}}` | type: 'workflow.name' |
| `{{workflow.uid}}` | type: 'workflow.uid' |
| `{{workflow.namespace}}` | type: 'workflow.namespace' |
| `{{workflow.creationTimestamp}}` | type: 'workflow.creationTimestamp' |
| `{{workflow.creationTimestamp.Y}}` | type: 'workflow.creationTimestamp', format: 'Y' |
| `{{workflow.creationTimestamp.RFC3339}}` | type: 'workflow.creationTimestamp', format: 'RFC3339' |
| `{{workflow.duration}}` | type: 'workflow.duration' |
| `{{workflow.status}}` | type: 'workflow.status' |
| `{{workflow.annotations.app}}` | type: 'workflow.annotations', subKey: 'app' |
| `{{workflow.labels.team}}` | type: 'workflow.labels', subKey: 'team' |
| `{{workflow.outputs.parameters.result}}` | type: 'workflow.outputs.parameters', subKey: 'result' |
| `{{workflow.outputs.artifacts.report}}` | type: 'workflow.outputs.artifacts', subKey: 'report' |

### Go to Definition (F12)

| テストケース | 期待動作 |
|-------------|---------|
| `{{workflow.parameters.message}}` | `spec.arguments.parameters` の該当パラメータにジャンプ |
| パラメータが定義されていない | undefined (ジャンプなし) |
| `{{workflow.name}}` | undefined (ジャンプなし、ホバーのみ) |
| `{{workflow.uid}}` | undefined (ジャンプなし、ホバーのみ) |

### Hover

| テストケース | 期待動作 |
|-------------|---------|
| `{{workflow.parameters.message}}` | パラメータ定義を YAML 形式で表示 |
| `{{workflow.name}}` | 変数の説明を表示 |
| `{{workflow.uid}}` | 変数の説明を表示 |
| `{{workflow.creationTimestamp.Y}}` | strftime フォーマットの説明を表示 |
| `{{workflow.status}}` | exit handler でのみ使用可能な旨を表示 |

## 6. 動作確認用サンプルの追加

### `samples/argo/workflow.yaml` に追加

```yaml
---
# workflow.* 変数テスト用ワークフロー
apiVersion: argoproj.io/v1alpha1
kind: Workflow
metadata:
  generateName: workflow-vars-test-
  namespace: argo
  labels:
    team: platform
    app: test
  annotations:
    description: "Workflow variables test"
spec:
  entrypoint: main
  serviceAccountName: argo-workflow
  # Workflow パラメータ
  arguments:
    parameters:
      # 入力メッセージ
      - name: message  # メインメッセージ
        value: "Hello World"
      - name: count
        value: "5"
      - name: environment
        value: "development"
  templates:
    - name: main
      steps:
        - - name: show-workflow-info
            template: workflow-info

    # workflow.* 変数を使用するテンプレート
    - name: workflow-info
      container:
        image: alpine:latest
        command: [sh, -c]
        args:
          - |
            echo "=== Workflow Variables ==="
            echo "Name: {{workflow.name}}"
            echo "Namespace: {{workflow.namespace}}"
            echo "UID: {{workflow.uid}}"
            echo "Service Account: {{workflow.serviceAccountName}}"
            echo "Duration: {{workflow.duration}}"
            echo "Priority: {{workflow.priority}}"
            echo "Main Entrypoint: {{workflow.mainEntrypoint}}"
            echo ""
            echo "=== Timestamp Formats ==="
            echo "Default: {{workflow.creationTimestamp}}"
            echo "RFC3339: {{workflow.creationTimestamp.RFC3339}}"
            echo "Year: {{workflow.creationTimestamp.Y}}"
            echo "Month: {{workflow.creationTimestamp.m}}"
            echo "Day: {{workflow.creationTimestamp.d}}"
            echo ""
            echo "=== Parameters ==="
            echo "Message: {{workflow.parameters.message}}"
            echo "Count: {{workflow.parameters.count}}"
            echo "Environment: {{workflow.parameters.environment}}"
            echo ""
            echo "=== Labels & Annotations ==="
            echo "Team Label: {{workflow.labels.team}}"
            echo "App Label: {{workflow.labels.app}}"
            echo "Description: {{workflow.annotations.description}}"
            echo "All Labels (JSON): {{workflow.labels.json}}"

---
# Exit handler での workflow.status テスト
apiVersion: argoproj.io/v1alpha1
kind: Workflow
metadata:
  generateName: workflow-exit-handler-test-
  namespace: argo
spec:
  entrypoint: main
  onExit: exit-handler
  templates:
    - name: main
      container:
        image: alpine:latest
        command: [echo, "Main task completed"]

    # Exit handler で workflow.status を参照
    - name: exit-handler
      container:
        image: alpine:latest
        command: [sh, -c]
        args:
          - |
            echo "Workflow {{workflow.name}} finished"
            echo "Final status: {{workflow.status}}"
```

### `samples/argo/cron-workflow.yaml` に追加

```yaml
---
# CronWorkflow での workflow.scheduledTime テスト
apiVersion: argoproj.io/v1alpha1
kind: CronWorkflow
metadata:
  name: scheduled-time-test
  namespace: argo
spec:
  schedule: "0 * * * *"
  timezone: "Asia/Tokyo"
  workflowSpec:
    entrypoint: main
    templates:
      - name: main
        container:
          image: alpine:latest
          command: [sh, -c]
          args:
            - |
              echo "Scheduled time: {{workflow.scheduledTime}}"
              echo "Actual time: {{workflow.creationTimestamp}}"
```

## 実装順序

1. `argo-types.ts` に `WorkflowVariableReference` と `WorkflowParameterDefinition` 型を追加
2. `argo-yaml-parser.ts` に `findWorkflowVariableReferenceAtPosition()` を実装
3. `argo-yaml-parser.ts` に `findWorkflowParameterDefinition()` を実装
4. `argo-hover-provider.ts` に `createWorkflowVariableHover()` を追加
5. `argo-definition-provider.ts` に `workflow.parameters` のジャンプ処理を追加
6. `samples/argo/workflow.yaml` にテストケースを追加
7. `samples/argo/cron-workflow.yaml` にテストケースを追加
8. 動作確認

## 備考

- `workflow.parameters.xxx` のみジャンプ対応（他はホバーのみ）
- ランタイム専用の変数（`workflow.uid`, `workflow.status` 等）は定義場所がないためジャンプ非対応
- `workflow.outputs.*` は exit handler や template で動的に設定されるためジャンプ非対応
- strftime フォーマットはホバーで一般的なコードを説明表示
- 既存の `ParameterReference` 型とは別の `WorkflowVariableReference` 型を使用（構造が異なるため）

---

## 実装完了記録 (2026-01-25)

### 実装内容

✅ **型定義** ([argo-types.ts:225-274](../../src/argo/argo-types.ts))
- `WorkflowVariableReference`: workflow変数参照の情報
- `WorkflowParameterDefinition`: spec.arguments.parametersのパラメータ定義

✅ **パーサー関数** ([argo-yaml-parser.ts:1850-2143](../../src/argo/argo-yaml-parser.ts))
- `findWorkflowVariableReferenceAtPosition()`: カーソル位置のworkflow変数を検出（7パターン対応）
- `findWorkflowParameterDefinition()`: spec.arguments.parametersからパラメータ定義を検索

✅ **ホバー機能** ([argo-hover-provider.ts:631-808](../../src/argo/argo-hover-provider.ts))
- `createWorkflowVariableHover()`: すべてのworkflow変数に対応
- `workflow.parameters.*`の場合は定義情報をYAML形式で表示
- その他の変数は説明文を表示

✅ **ジャンプ機能** ([argo-definition-provider.ts:61-75](../../src/argo/argo-definition-provider.ts))
- `workflow.parameters.*` のみF12で定義にジャンプ可能
- ランタイム変数はジャンプ非対応

✅ **サンプルファイル**
- `samples/argo/workflow.yaml`: workflow変数のテストケース2つ追加（workflow-vars-test、workflow-exit-handler-test）
- `samples/argo/cron-workflow.yaml`: workflow.scheduledTimeのテストケース追加

### テスト結果

```
138 passing (10s)
```

すべてのテストが正常に完了。既存機能への影響なし。

### 修正履歴

- 正規表現の修正: `varName.replace('.', '\\.')` → `varName.replace(/\./g, '\\.')` で複数ドットの変数名に対応

### 対応した変数一覧

**ジャンプ＋ホバー:**
- ✅ `{{workflow.parameters.xxx}}`

**ホバーのみ:**
- ✅ `{{workflow.name}}`、`{{workflow.namespace}}`、`{{workflow.uid}}`
- ✅ `{{workflow.serviceAccountName}}`、`{{workflow.creationTimestamp}}`
- ✅ `{{workflow.creationTimestamp.Y}}`（strftimeフォーマット対応）
- ✅ `{{workflow.duration}}`、`{{workflow.priority}}`、`{{workflow.status}}`
- ✅ `{{workflow.mainEntrypoint}}`、`{{workflow.scheduledTime}}`
- ✅ `{{workflow.annotations.xxx}}`、`{{workflow.labels.xxx}}`
- ✅ `{{workflow.outputs.parameters.xxx}}`、`{{workflow.outputs.artifacts.xxx}}`
