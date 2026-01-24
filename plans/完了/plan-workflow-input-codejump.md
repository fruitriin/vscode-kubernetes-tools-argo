# Argo Workflows inputs.parameters コードジャンプ機能

## 概要

テンプレート内で使用される `{{inputs.parameters.xxx}}` 参照から、同テンプレート内のパラメータ定義 (`inputs.parameters[].name`) へジャンプする機能を追加する。

## 対象パターン

### パラメータ参照 (ジャンプ元)

```yaml
spec:
  templates:
    - name: echo-task
      container:
        args: ["{{inputs.parameters.message}}"]  # ← ここで F12
```

### パラメータ定義 (ジャンプ先)

```yaml
spec:
  templates:
    - name: echo-task
      inputs:
        parameters:
          - name: message  # ← ここにジャンプ
      container:
        args: ["{{inputs.parameters.message}}"]
```

## Argo 式のパターン分析

Argo Workflows では以下の変数参照パターンがある：

| パターン | 説明 | 優先度 |
|---------|------|--------|
| `{{inputs.parameters.xxx}}` | テンプレートの入力パラメータ | **Phase 1** |
| `{{inputs.artifacts.xxx}}` | テンプレートの入力アーティファクト | Phase 2 |
| `{{outputs.parameters.xxx}}` | テンプレートの出力パラメータ | Phase 2 |
| `{{outputs.artifacts.xxx}}` | テンプレートの出力アーティファクト | Phase 2 |
| `{{workflow.parameters.xxx}}` | ワークフロー引数 | Phase 3 |
| `{{steps.xxx.outputs.yyy}}` | ステップ出力参照 | Phase 3 |
| `{{tasks.xxx.outputs.yyy}}` | タスク出力参照 (DAG) | Phase 3 |

本計画では **Phase 1**: `inputs.parameters` のみを対象とする。

## 現状の実装構造

### 関連ファイル

| ファイル | 役割 |
|---------|------|
| [argo-definition-provider.ts](src/argo/argo-definition-provider.ts) | DefinitionProvider 実装 |
| [argo-yaml-parser.ts](src/argo/argo-yaml-parser.ts) | YAML パース、参照検出 |
| [argo-types.ts](src/argo/argo-types.ts) | 型定義 |

### 既存の流れ

1. `provideDefinition()` でカーソル位置を受け取る
2. `findTemplateReferenceAtPosition()` でテンプレート参照を検出
3. 参照タイプに応じてジャンプ先を検索

## 実装計画

### 1. 型定義の拡張 (`argo-types.ts`)

```typescript
/**
 * パラメータ参照の情報
 */
export interface ParameterReference {
    /** 参照タイプ */
    type: 'inputs.parameters';  // 将来: 'inputs.artifacts' | 'workflow.parameters' 等
    /** パラメータ名 */
    parameterName: string;
    /** 参照の位置 (パラメータ名部分) */
    range: vscode.Range;
}

/**
 * パラメータ定義の情報
 */
export interface ParameterDefinition {
    /** パラメータ名 */
    name: string;
    /** 定義の位置 */
    range: vscode.Range;
    /** ファイルURI */
    uri: vscode.Uri;
}
```

### 2. パーサーの拡張 (`argo-yaml-parser.ts`)

#### 新規関数: `findParameterReferenceAtPosition()`

カーソル位置が `{{inputs.parameters.xxx}}` 内にあるか検出。

```typescript
export function findParameterReferenceAtPosition(
    document: vscode.TextDocument,
    position: vscode.Position
): ParameterReference | undefined {
    const line = document.lineAt(position.line).text;
    const offset = position.character;

    // 正規表現: {{inputs.parameters.パラメータ名}}
    // パラメータ名部分にカーソルがあるか確認
    const regex = /\{\{inputs\.parameters\.(\w+)\}\}/g;
    let match;
    while ((match = regex.exec(line)) !== null) {
        const paramName = match[1];
        const paramStart = match.index + '{{inputs.parameters.'.length;
        const paramEnd = paramStart + paramName.length;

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
    return undefined;
}
```

#### 新規関数: `findParameterDefinitionInTemplate()`

カーソル位置を含むテンプレート内から、パラメータ定義を検索。

```typescript
export function findParameterDefinitionInTemplate(
    document: vscode.TextDocument,
    position: vscode.Position,
    parameterName: string
): ParameterDefinition | undefined {
    // 1. カーソル位置を含むテンプレートの範囲を特定
    // 2. そのテンプレート内の inputs.parameters[] を検索
    // 3. parameterName と一致する定義を返す
}
```

**アルゴリズム詳細:**

テンプレート範囲の特定:
1. カーソル位置から上方向に走査
2. `- name:` パターン (テンプレート定義の開始) を検出
3. `templates:` より上に出たら終了

パラメータ定義の検索:
1. テンプレート範囲内で `inputs:` → `parameters:` → `- name: xxx` を検索
2. インデントレベルを追跡してスコープを管理

### 3. DefinitionProvider の拡張 (`argo-definition-provider.ts`)

> **現状**: テンプレート参照（`template:`/`templateRef:`）のジャンプは実装済み

```typescript
async provideDefinition(
    document: vscode.TextDocument,
    position: vscode.Position,
    _token: vscode.CancellationToken
): Promise<vscode.Definition | undefined> {
    if (!isArgoWorkflowDocument(document)) {
        return undefined;
    }

    // 1. パラメータ参照をチェック (新規)
    const paramRef = findParameterReferenceAtPosition(document, position);
    if (paramRef) {
        return this.findParameterDefinition(document, position, paramRef);
    }

    // 2. テンプレート参照をチェック (既存)
    const templateRef = findTemplateReferenceAtPosition(document, position);
    if (templateRef) {
        // ... 既存処理
    }

    return undefined;
}

private findParameterDefinition(
    document: vscode.TextDocument,
    position: vscode.Position,
    paramRef: ParameterReference
): vscode.Location | undefined {
    const definition = findParameterDefinitionInTemplate(
        document, position, paramRef.parameterName
    );
    if (definition) {
        return new vscode.Location(definition.uri, definition.range);
    }
    return undefined;
}
```

### 4. HoverProvider の拡張 (`argo-hover-provider.ts`)

> **現状**: テンプレート参照（`template:`/`templateRef:`）のホバーは実装済み

DefinitionProvider と同様に、パラメータ参照のホバー機能を追加。

```typescript
async provideHover(
    document: vscode.TextDocument,
    position: vscode.Position,
    _token: vscode.CancellationToken
): Promise<vscode.Hover | undefined> {
    if (!isArgoWorkflowDocument(document)) {
        return undefined;
    }

    // 1. パラメータ参照をチェック (新規)
    const paramRef = findParameterReferenceAtPosition(document, position);
    if (paramRef) {
        return this.createParameterReferenceHover(document, position, paramRef);
    }

    // 2. テンプレート参照をチェック (既存)
    const templateRef = findTemplateReferenceAtPosition(document, position);
    // ... 既存処理
}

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
    md.appendMarkdown(`\`${paramRef.parameterName}\`\n\n`);

    if (definition) {
        const lineNumber = definition.range.start.line + 1;
        md.appendMarkdown(`Defined at line ${lineNumber} in this template`);
    } else {
        md.appendMarkdown(`Parameter not found in this template`);
    }

    return new vscode.Hover(md, paramRef.range);
}
```

**ホバー表示内容:**
- パラメータ名
- 定義行番号（見つかった場合）
- 未定義の場合は警告メッセージ

### 5. テストケース

**Go to Definition (F12)**

| テストケース | 期待動作 |
|-------------|---------|
| `{{inputs.parameters.message}}` でジャンプ | 同テンプレート内の `- name: message` へジャンプ |
| パラメータ定義がない場合 | undefined を返す (ジャンプなし) |
| 異なるテンプレートのパラメータ | 他テンプレートの定義にはジャンプしない |
| Helm テンプレートファイル | テキストベースパーサーで動作 |
| 中間位置でのカーソル | `message` の任意の位置でジャンプ可能 |

**Hover**

| テストケース | 期待動作 |
|-------------|---------|
| `{{inputs.parameters.message}}` でホバー | パラメータ名と定義行番号を表示 |
| パラメータ定義がない場合 | 「Parameter not found」を表示 |
| Helm テンプレートファイル | テキストベースパーサーで動作 |

### 6. サンプルファイルの更新

`samples/argo/workflow.yaml` にパラメータ参照のテストケースを追加:

```yaml
- name: echo-task
  inputs:
    parameters:
      - name: message
      - name: count
  container:
    image: alpine:latest
    command: [echo]
    args:
      - "Message: {{inputs.parameters.message}}"
      - "Count: {{inputs.parameters.count}}"
```

## 実装順序

1. [x] 動作確認用サンプルYAMLの作成 (`samples/argo/workflow.yaml` にパラメータ参照テストケースを追加)
   - 実装前にテスト対象を明確化し、完成後すぐに動作確認できる環境を整える
2. [x] `argo-types.ts` に `ParameterReference`, `ParameterDefinition` 型を追加
   - `value?: string` - デフォルト値
   - `valueAboveComment?: string` - デフォルト値の上のコメント
   - `valueInlineComment?: string` - デフォルト値の行末コメント
   - `aboveComment?: string` - パラメータの上のコメント
   - `inlineComment?: string` - パラメータの行末コメント
3. [x] `argo-yaml-parser.ts` に `findParameterReferenceAtPosition()` を実装
4. [x] `argo-yaml-parser.ts` に `findParameterDefinitionInTemplate()` を実装
   - `findContainingTemplateRange()` - カーソル位置のテンプレート範囲を特定
   - `findParameterInRange()` - テンプレート内のパラメータ定義を検索
   - `extractParameterDescription()` - パラメータのコメントを抽出（上/行末を分離）
   - `extractValueComments()` - value のコメントを抽出（上/行末を分離）
5. [x] `argo-definition-provider.ts` でパラメータ参照の処理を追加
6. [x] `argo-hover-provider.ts` でパラメータ参照のホバー機能を追加
   - YAMLコードブロックでコメント位置を保持した表示
   - パラメータ名、上コメント、行末コメント、デフォルト値を表示
7. [x] `argo-types.ts` に `TemplateDefinition` のコメントフィールドを追加
   - `aboveComment?: string` - テンプレートの上のコメント
   - `inlineComment?: string` - テンプレートの行末コメント
8. [x] `argo-yaml-parser.ts` でテンプレート定義のコメント抽出
   - `findTemplateDefinitions()` (YAMLパーサー版)
   - `findTemplateDefinitionsByText()` (テキストベース版)
   - `extractTemplateComments()` - 新規関数
9. [x] `argo-hover-provider.ts` でテンプレート参照のホバーにコメント表示
   - `createDirectReferenceHover()` - 直接参照
   - `createTemplateRefHover()` - templateRef 参照
10. [x] `helm-chart-indexer.ts` でコメント抽出に対応
    - `findTemplateRangeInSource()` でコメントも返す
    - `extractTemplateComments()` - 新規メソッド
11. [x] テストケースの作成 (`test/suite/argo/argo-parameter-provider.test.ts`)
12. [x] 動作確認 (サンプルで F12 ジャンプ・ホバーをテスト)

### 追加実装: コメント抽出機能（位置保持）

パラメータ定義およびデフォルト値に付随するコメントをホバーに表示。
**コメントの位置（上/行末）を区別して、元のYAML構造を保持した表示にする。**

```yaml
# パラメータの上のコメント
- name: message  # パラメータの行末コメント
  # デフォルト値の上のコメント
  value: "Hello World"  # デフォルト値の行末コメント
```

**ホバー表示例（YAMLコードブロック）:**

```markdown
**Argo Input Parameter**

\`\`\`yaml
# パラメータの上のコメント
- name: message  # パラメータの行末コメント
  # デフォルト値の上のコメント
  value: "Hello World"  # デフォルト値の行末コメント
\`\`\`

Defined at line 72 in this template
```

**型定義（`argo-types.ts`）:**

```typescript
export interface ParameterDefinition {
    name: string;
    value?: string;
    valueAboveComment?: string;   // デフォルト値の上のコメント
    valueInlineComment?: string;  // デフォルト値の行末コメント
    aboveComment?: string;        // パラメータの上のコメント
    inlineComment?: string;       // パラメータの行末コメント
    range: vscode.Range;
    uri: vscode.Uri;
}
```

### 追加実装: テンプレート名のホバーにコメント表示

テンプレート参照（`template: xxx` および `templateRef:`）のホバーにもコメントを表示。

**対象:**
- 直接参照（`template: xxx`）- 同一ファイル内
- templateRef 参照 - 外部ファイル（WorkflowTemplate/ClusterWorkflowTemplate）

**型定義（`argo-types.ts`）:**

```typescript
export interface TemplateDefinition {
    name: string;
    range: vscode.Range;
    uri: vscode.Uri;
    kind: ArgoWorkflowKind;
    workflowName?: string;
    aboveComment?: string;   // テンプレートの上のコメント
    inlineComment?: string;  // テンプレートの行末コメント
}
```

**変更ファイル:**
- `argo-yaml-parser.ts`: `findTemplateDefinitions()`, `findTemplateDefinitionsByText()` でコメント抽出
- `argo-hover-provider.ts`: `createDirectReferenceHover()`, `createTemplateRefHover()` でYAMLコードブロック表示
- `helm-chart-indexer.ts`: `findTemplateRangeInSource()` でコメント抽出を追加

## 技術的考慮事項

### テンプレート範囲の特定

YAMLパーサー使用時:
- `yamlLocator.getMatchedElement()` でカーソル位置のノードを取得
- 親ノードを辿って `- name:` を持つ Mapping ノード (テンプレート定義) を見つける
- そのノード内の `inputs.parameters` を検索

テキストベース (Helm テンプレート) 時:
- インデントレベルを追跡
- `- name:` パターン (テンプレート定義開始) を検出
- 次のテンプレート定義または `templates:` セクション終了まで検索

### パフォーマンス

- 検索範囲をカーソル位置のテンプレート内に限定
- 全ファイル走査は不要 (同一テンプレート内のみ)

### エッジケース

| ケース | 対応 |
|-------|------|
| ネストした `{{}}` | 最初のマッチを使用 |
| 複数行にまたがる参照 | 行単位で検出 (通常は1行内) |
| 引用符内 `"{{...}}"` | 正規表現で対応可能 |
| Helm構文混在 `"{{ .Values.x }} {{inputs.parameters.y}}"` | 両パターンを区別して検出 |

## 将来の拡張

Phase 2 以降で対応可能:
- `inputs.artifacts` → `inputs.artifacts[].name`
- `outputs.parameters` → `outputs.parameters[].name`
- `workflow.parameters` → `spec.arguments.parameters[].name`
- `steps.xxx.outputs.yyy` → ステップの出力定義
- `tasks.xxx.outputs.yyy` → DAGタスクの出力定義

## 備考

- 既存の `findTemplateReferenceAtPosition()` と共存
- パラメータ参照チェックを先に行い、マッチしなければテンプレート参照をチェック
- Helm テンプレートでも動作する設計 (テキストベースパーサーを使用)
