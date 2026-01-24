# Argo Workflows outputs.parameters コードジャンプ機能

## 概要

テンプレート内で使用される `{{outputs.parameters.xxx}}` 参照から、同テンプレート内のパラメータ定義 (`outputs.parameters[].name`) へジャンプする機能を追加する。

`inputs.parameters` の実装（[plan-workflow-input-codejump.md](plan-workflow-input-codejump.md)）と同様のアプローチを採用。

## 対象パターン

### パラメータ参照 (ジャンプ元)

```yaml
spec:
  templates:
    - name: generate-output
      script:
        command: [sh]
        source: |
          echo "result: {{outputs.parameters.result}}"  # ← ここで F12
```

### パラメータ定義 (ジャンプ先)

```yaml
spec:
  templates:
    - name: generate-output
      outputs:
        parameters:
          - name: result  # ← ここにジャンプ
            valueFrom:
              path: /tmp/result.txt
      script:
        command: [sh]
        source: |
          echo "result: {{outputs.parameters.result}}"
```

## Argo 式のパターン分析

Argo Workflows の出力関連の変数参照パターン：

| パターン | 説明 | 状態 |
|---------|------|------|
| `{{outputs.parameters.xxx}}` | テンプレートの出力パラメータ | ✅ **実装完了** |
| `{{outputs.artifacts.xxx}}` | テンプレートの出力アーティファクト | Phase 2 (未実装) |
| `{{outputs.result}}` | スクリプトの戻り値 | Phase 2 (未実装) |
| `{{outputs.exitCode}}` | 終了コード | Phase 2 (未実装) |
| `{{steps.xxx.outputs.parameters.yyy}}` | ステップ出力参照 | ✅ **実装完了** |
| `{{tasks.xxx.outputs.parameters.yyy}}` | タスク出力参照 (DAG) | ✅ **実装完了** |

Phase 1 と Phase 3 は実装完了。Phase 2 は今後対応予定。

## 現状の実装構造

### 関連ファイル

| ファイル | 役割 |
|---------|------|
| [argo-definition-provider.ts](src/argo/argo-definition-provider.ts) | DefinitionProvider 実装 |
| [argo-yaml-parser.ts](src/argo/argo-yaml-parser.ts) | YAML パース、参照検出 |
| [argo-types.ts](src/argo/argo-types.ts) | 型定義 |
| [argo-hover-provider.ts](src/argo/argo-hover-provider.ts) | HoverProvider 実装 |

### 既存の流れ (inputs.parameters)

1. `provideDefinition()` でカーソル位置を受け取る
2. `findParameterReferenceAtPosition()` でパラメータ参照を検出
3. `findParameterDefinitionInTemplate()` でテンプレート内の定義を検索

## 実装計画

### 1. 型定義の拡張 (`argo-types.ts`)

```typescript
/**
 * パラメータ参照の情報
 */
export interface ParameterReference {
    /** 参照タイプ */
    type: 'inputs.parameters' | 'outputs.parameters';  // outputs.parameters を追加
    /** パラメータ名 */
    parameterName: string;
    /** 参照の位置 (パラメータ名部分) */
    range: vscode.Range;
}
```

> **注意**: `ParameterDefinition` は inputs/outputs 共通で使用可能（既存のまま）

### 2. パーサーの拡張 (`argo-yaml-parser.ts`)

#### 既存関数の修正: `findParameterReferenceAtPosition()`

`outputs.parameters` パターンを追加検出。

```typescript
export function findParameterReferenceAtPosition(
    document: vscode.TextDocument,
    position: vscode.Position
): ParameterReference | undefined {
    const line = document.lineAt(position.line).text;
    const offset = position.character;

    // パターン1: {{inputs.parameters.xxx}}
    const inputsRegex = /\{\{inputs\.parameters\.(\w+)\}\}/g;
    // ... 既存処理 ...

    // パターン2: {{outputs.parameters.xxx}} (新規)
    const outputsRegex = /\{\{outputs\.parameters\.(\w+)\}\}/g;
    let match;
    while ((match = outputsRegex.exec(line)) !== null) {
        const paramName = match[1];
        const paramStart = match.index + '{{outputs.parameters.'.length;
        const paramEnd = paramStart + paramName.length;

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
    return undefined;
}
```

#### 新規関数: `findOutputParameterDefinitionInTemplate()`

テンプレート内の `outputs.parameters[]` を検索。

```typescript
export function findOutputParameterDefinitionInTemplate(
    document: vscode.TextDocument,
    position: vscode.Position,
    parameterName: string
): ParameterDefinition | undefined {
    const text = document.getText();
    const lines = text.split('\n');

    // 1. カーソル位置を含むテンプレートの範囲を特定 (既存関数を再利用)
    const templateRange = findContainingTemplateRange(lines, position.line);
    if (!templateRange) {
        return undefined;
    }

    // 2. そのテンプレート内の outputs.parameters[] を検索
    return findOutputParameterInRange(document, lines, templateRange, parameterName);
}
```

#### 新規関数: `findOutputParameterInRange()`

outputs セクション内からパラメータ定義を検索（`findParameterInRange()` の outputs 版）。

```typescript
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

    for (let lineNum = range.start; lineNum <= range.end; lineNum++) {
        const line = lines[lineNum];
        const currentIndent = getIndent(line);

        // outputs: セクションの検出
        if (line.match(/^\s*outputs:/)) {
            inOutputsSection = true;
            outputsIndent = currentIndent;
            inParametersSection = false;
            continue;
        }

        // outputs セクション外に出た
        if (inOutputsSection && line.trim() && currentIndent <= outputsIndent && !line.match(/^\s*outputs:/)) {
            inOutputsSection = false;
            inParametersSection = false;
        }

        // parameters: セクションの検出
        if (inOutputsSection && line.match(/^\s*parameters:/)) {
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
            const paramMatch = line.match(/^\s*-\s*name:\s*(\w+)/);
            if (paramMatch && paramMatch[1] === parameterName) {
                const nameStart = line.indexOf(parameterName);
                const paramComments = extractParameterDescription(lines, lineNum, range.start);

                // valueFrom を探す (次の行以降)
                let valueFrom: string | undefined;
                // ... valueFrom 解析 ...

                return {
                    name: parameterName,
                    value: valueFrom,  // outputs では valueFrom のパスを表示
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
```

### 3. DefinitionProvider の拡張 (`argo-definition-provider.ts`)

```typescript
async provideDefinition(
    document: vscode.TextDocument,
    position: vscode.Position,
    _token: vscode.CancellationToken
): Promise<vscode.Definition | undefined> {
    if (!isArgoWorkflowDocument(document)) {
        return undefined;
    }

    // 1. パラメータ参照をチェック
    const paramRef = findParameterReferenceAtPosition(document, position);
    if (paramRef) {
        if (paramRef.type === 'inputs.parameters') {
            return this.findInputParameterDefinition(document, position, paramRef);
        } else if (paramRef.type === 'outputs.parameters') {
            return this.findOutputParameterDefinition(document, position, paramRef);
        }
    }

    // 2. テンプレート参照をチェック (既存)
    // ...
}

private findOutputParameterDefinition(
    document: vscode.TextDocument,
    position: vscode.Position,
    paramRef: ParameterReference
): vscode.Location | undefined {
    const definition = findOutputParameterDefinitionInTemplate(
        document, position, paramRef.parameterName
    );
    if (definition) {
        return new vscode.Location(definition.uri, definition.range);
    }
    return undefined;
}
```

### 4. HoverProvider の拡張 (`argo-hover-provider.ts`)

```typescript
async provideHover(
    document: vscode.TextDocument,
    position: vscode.Position,
    _token: vscode.CancellationToken
): Promise<vscode.Hover | undefined> {
    if (!isArgoWorkflowDocument(document)) {
        return undefined;
    }

    // 1. パラメータ参照をチェック
    const paramRef = findParameterReferenceAtPosition(document, position);
    if (paramRef) {
        if (paramRef.type === 'inputs.parameters') {
            return this.createInputParameterHover(document, position, paramRef);
        } else if (paramRef.type === 'outputs.parameters') {
            return this.createOutputParameterHover(document, position, paramRef);
        }
    }

    // 2. テンプレート参照をチェック (既存)
    // ...
}

private createOutputParameterHover(
    document: vscode.TextDocument,
    position: vscode.Position,
    paramRef: ParameterReference
): vscode.Hover {
    const definition = findOutputParameterDefinitionInTemplate(
        document, position, paramRef.parameterName
    );

    const md = new vscode.MarkdownString();
    md.appendMarkdown(`**Argo Output Parameter**\n\n`);
    md.appendMarkdown(`\`${paramRef.parameterName}\`\n\n`);

    if (definition) {
        // コメント説明
        if (definition.aboveComment) {
            md.appendMarkdown(`${definition.aboveComment}\n\n`);
        }
        if (definition.inlineComment) {
            md.appendMarkdown(`${definition.inlineComment}\n\n`);
        }

        // valueFrom パス
        if (definition.value) {
            md.appendMarkdown(`**Source**: \`${definition.value}\`\n\n`);
        }

        const lineNumber = definition.range.start.line + 1;
        md.appendMarkdown(`Defined at line ${lineNumber} in this template`);
    } else {
        md.appendMarkdown(`⚠️ Parameter not found in this template`);
    }

    return new vscode.Hover(md, paramRef.range);
}
```

### 5. テストケース

**Go to Definition (F12)**

| テストケース | 期待動作 |
|-------------|---------|
| `{{outputs.parameters.result}}` でジャンプ | 同テンプレート内の `- name: result` へジャンプ |
| パラメータ定義がない場合 | undefined を返す (ジャンプなし) |
| 異なるテンプレートのパラメータ | 他テンプレートの定義にはジャンプしない |
| Helm テンプレートファイル | テキストベースパーサーで動作 |
| 中間位置でのカーソル | `result` の任意の位置でジャンプ可能 |

**Hover**

| テストケース | 期待動作 |
|-------------|---------|
| `{{outputs.parameters.result}}` でホバー | パラメータ名と valueFrom パスを表示 |
| パラメータ定義がない場合 | 「Parameter not found」を表示 |
| Helm テンプレートファイル | テキストベースパーサーで動作 |

### 6. サンプルファイルの更新

`samples/argo/workflow.yaml` に outputs.parameters テストケースを追加:

```yaml
- name: generate-output
  outputs:
    parameters:
      # 計算結果を出力
      - name: result  # 出力パラメータ
        valueFrom:
          path: /tmp/result.txt
  script:
    image: alpine:latest
    command: [sh]
    source: |
      echo "Computing..."
      echo "42" > /tmp/result.txt
      echo "Result is: {{outputs.parameters.result}}"
```

## 実装順序

1. [x] 動作確認用サンプルYAMLの作成 (`samples/helm/templates/workflow.yaml` にテストケース追加済み)
2. [x] `argo-types.ts` の `ParameterReference.type` を拡張
   - `'outputs.parameters'` 追加
   - `'steps.outputs.parameters'` 追加 (Phase 3)
   - `'tasks.outputs.parameters'` 追加 (Phase 3)
   - `stepOrTaskName?: string` フィールド追加
3. [x] `argo-yaml-parser.ts` の `findParameterReferenceAtPosition()` を拡張
   - `{{outputs.parameters.xxx}}` パターン追加
   - `{{steps.xxx.outputs.parameters.yyy}}` パターン追加 (Phase 3)
   - `{{tasks.xxx.outputs.parameters.yyy}}` パターン追加 (Phase 3)
4. [x] `argo-yaml-parser.ts` に出力パラメータ検索関数を実装
   - `findOutputParameterDefinitionInTemplate()` - テンプレート内 outputs.parameters 検索
   - `findOutputParameterInRange()` - 範囲内の outputs.parameters 検索
   - `findStepOutputParameterDefinition()` - steps/tasks 出力検索 (Phase 3)
   - `resolveStepOrTaskTemplate()` - step/task からテンプレート名を解決 (Phase 3)
   - `findTemplateRangeByName()` - テンプレート名から範囲を検索 (Phase 3)
5. [x] `argo-definition-provider.ts` で outputs.parameters 参照の処理を追加
6. [x] `argo-hover-provider.ts` で outputs.parameters 参照のホバー機能を追加
   - `createOutputParameterHover()` - outputs.parameters ホバー
   - `createStepOutputParameterHover()` - steps/tasks outputs ホバー (Phase 3)
7. [ ] テストケースの作成 (`test/suite/argo/argo-output-parameter-provider.test.ts`)
8. [x] 動作確認完了

## 技術的考慮事項

### outputs パラメータの構造

inputs と異なり、outputs パラメータは `valueFrom` を持つ:

```yaml
outputs:
  parameters:
    - name: result
      valueFrom:
        path: /tmp/result.txt      # ファイルから読み取り
        # または
        expression: "steps.xxx.outputs.result"
        # または
        parameter: "{{inputs.parameters.xxx}}"
        # または
        default: "default-value"
```

ホバー表示では `valueFrom` の内容を表示することで、出力元を確認できるようにする。

### 既存コードの再利用

| 関数 | 再利用可否 |
|------|----------|
| `findContainingTemplateRange()` | ✅ そのまま再利用 |
| `extractParameterDescription()` | ✅ そのまま再利用 |
| `getIndent()` | ✅ そのまま再利用 |
| `findParameterInRange()` | ❌ outputs 用に新規作成 (inOutputsSection 判定が必要) |

### エッジケース

| ケース | 対応 |
|-------|------|
| `{{outputs.result}}` (parameters なし) | Phase 2 で対応予定 (スクリプト戻り値) |
| `{{outputs.artifacts.xxx}}` | Phase 2 で対応予定 |
| DAG/steps からの出力参照 | ✅ **実装完了** |
| 複数の valueFrom | 最初にマッチしたものを使用 |

## 将来の拡張

Phase 2: (未実装)
- `outputs.artifacts` → `outputs.artifacts[].name`
- `outputs.result` → スクリプトテンプレートの result プロパティ
- `outputs.exitCode` → 終了コード

Phase 3: ✅ **実装完了**
- `steps.xxx.outputs.parameters.yyy` → ステップの出力定義
- `tasks.xxx.outputs.parameters.yyy` → DAGタスクの出力定義

## 備考

- `inputs.parameters` の実装パターンを踏襲
- 共通関数（テンプレート範囲検出、コメント抽出）を再利用
- Helm テンプレートでも動作する設計
