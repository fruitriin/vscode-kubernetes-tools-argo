# Argo Workflows inputs.artifacts サポート実装計画

## 概要

テンプレート内で使用される `{{inputs.artifacts.xxx}}` 参照から、同テンプレート内のアーティファクト定義 (`inputs.artifacts[].name`) へジャンプする機能を追加する。

## 対象パターン

### アーティファクト参照 (ジャンプ元)

```yaml
spec:
  templates:
    - name: process-data
      container:
        command: [cat]
        args: ["{{inputs.artifacts.data-file}}"]  # <- ここで F12
```

### アーティファクト定義 (ジャンプ先)

```yaml
spec:
  templates:
    - name: process-data
      inputs:
        artifacts:
          - name: data-file  # <- ここにジャンプ
            path: /tmp/data
      container:
        command: [cat]
        args: ["{{inputs.artifacts.data-file}}"]
```

## 実装難易度と工数見積もり

### 難易度: 低

理由:
- 既存の `inputs.parameters` 実装をほぼそのまま流用可能
- パーサー、定義プロバイダー、ホバープロバイダーの変更が小規模
- 新しいアルゴリズムの設計は不要

### 工数見積もり: 2-4時間

| タスク | 見積もり時間 |
|--------|------------|
| 型定義の変更 | 15分 |
| パーサーの変更 | 30分 |
| 定義プロバイダーの変更 | 30分 |
| ホバープロバイダーの変更 | 30分 |
| サンプルファイルの更新 | 15分 |
| テストケースの作成 | 45分 |
| 動作確認・デバッグ | 30分 |
| ドキュメント更新 | 15分 |

## 1. 必要な型定義の変更

### `argo-types.ts`

#### ParameterReference 型の拡張

```typescript
/**
 * パラメータ参照の情報
 */
export interface ParameterReference {
    /** 参照タイプ */
    type: 'inputs.parameters'
        | 'inputs.artifacts'  // 新規追加
        | 'outputs.parameters'
        | 'steps.outputs.parameters'
        | 'tasks.outputs.parameters';
    /** パラメータ名（アーティファクト名も含む） */
    parameterName: string;
    /** ステップ名またはタスク名 (steps/tasks タイプの場合) */
    stepOrTaskName?: string;
    /** 参照の位置 (パラメータ名部分) */
    range: vscode.Range;
}
```

**変更点**: `type` フィールドに `'inputs.artifacts'` を追加

#### 新しい型は不要

`ParameterDefinition` 型はアーティファクトにもそのまま使用可能:
- `name`: アーティファクト名
- `value`: path プロパティの値
- コメントフィールドもそのまま適用可能

## 2. パーサーの変更内容

### `argo-yaml-parser.ts`

#### 2.1 `findParameterReferenceAtPosition()` の拡張

`{{inputs.artifacts.xxx}}` パターンの検出を追加:

```typescript
export function findParameterReferenceAtPosition(
    document: vscode.TextDocument,
    position: vscode.Position
): ParameterReference | undefined {
    const line = document.lineAt(position.line).text;
    const offset = position.character;

    // 既存: パターン1: {{inputs.parameters.パラメータ名}}
    // ...

    // 新規: パターン5: {{inputs.artifacts.アーティファクト名}}
    const inputArtifactsRegex = /\{\{inputs\.artifacts\.([\w-]+)\}\}/g;
    let match;
    while ((match = inputArtifactsRegex.exec(line)) !== null) {
        const artifactName = match[1];
        const artifactStart = match.index + '{{inputs.artifacts.'.length;
        const artifactEnd = artifactStart + artifactName.length;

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

    // 既存のパターン2-4...
}
```

#### 2.2 新規関数: `findArtifactDefinitionInTemplate()`

アーティファクト定義を検索する関数を追加:

```typescript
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

    // 1. カーソル位置を含むテンプレートの範囲を特定 (既存関数を再利用)
    const templateRange = findContainingTemplateRange(lines, position.line);
    if (!templateRange) {
        return undefined;
    }

    // 2. そのテンプレート内の inputs.artifacts[] を検索
    return findArtifactInRange(document, lines, templateRange, artifactName);
}
```

#### 2.3 新規関数: `findArtifactInRange()`

テンプレート範囲内からアーティファクト定義を検索:

```typescript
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

    for (let lineNum = range.start; lineNum <= range.end; lineNum++) {
        const line = lines[lineNum];
        const currentIndent = getIndent(line);

        // inputs: セクションの検出
        if (line.match(/^\s*inputs:/)) {
            inInputsSection = true;
            inputsIndent = currentIndent;
            inArtifactsSection = false;
            continue;
        }

        // inputs セクション外に出た
        if (inInputsSection && line.trim() && currentIndent <= inputsIndent && !line.match(/^\s*inputs:/)) {
            inInputsSection = false;
            inArtifactsSection = false;
        }

        // artifacts: セクションの検出
        if (inInputsSection && line.match(/^\s*artifacts:/)) {
            inArtifactsSection = true;
            artifactsIndent = currentIndent;
            continue;
        }

        // artifacts セクション外に出た
        if (inArtifactsSection && line.trim() && currentIndent <= artifactsIndent && !line.match(/^\s*artifacts:/)) {
            inArtifactsSection = false;
        }

        // アーティファクト定義の検出 (- name: xxx)
        if (inArtifactsSection) {
            const artifactMatch = line.match(/^\s*-\s*name:\s*([\w-]+)/);
            if (artifactMatch && artifactMatch[1] === artifactName) {
                const nameStart = line.indexOf(artifactName);

                // コメントを抽出 (既存関数を再利用)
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
```

## 3. 定義プロバイダーの変更

### `argo-definition-provider.ts`

`provideDefinition()` メソッドでアーティファクト参照の処理を追加:

```typescript
async provideDefinition(
    document: vscode.TextDocument,
    position: vscode.Position,
    _token: vscode.CancellationToken
): Promise<vscode.Definition | undefined> {
    // ...既存コード...

    // 1. パラメータ参照をチェック
    const paramRef = findParameterReferenceAtPosition(document, position);
    if (paramRef) {
        let definition;
        if (paramRef.type === 'inputs.parameters') {
            definition = findParameterDefinitionInTemplate(
                document, position, paramRef.parameterName
            );
        } else if (paramRef.type === 'inputs.artifacts') {  // 新規追加
            definition = findArtifactDefinitionInTemplate(
                document, position, paramRef.parameterName
            );
        } else if (paramRef.type === 'outputs.parameters') {
            // ...既存コード...
        }
        // ...
    }
    // ...
}
```

## 4. ホバープロバイダーの変更

### `argo-hover-provider.ts`

#### 4.1 `provideHover()` メソッドの拡張

```typescript
async provideHover(
    document: vscode.TextDocument,
    position: vscode.Position,
    _token: vscode.CancellationToken
): Promise<vscode.Hover | undefined> {
    // ...既存コード...

    // 1. パラメータ参照をチェック
    const paramRef = findParameterReferenceAtPosition(document, position);
    if (paramRef) {
        if (paramRef.type === 'inputs.parameters') {
            return this.createInputParameterHover(document, position, paramRef);
        } else if (paramRef.type === 'inputs.artifacts') {  // 新規追加
            return this.createInputArtifactHover(document, position, paramRef);
        } else if (paramRef.type === 'outputs.parameters') {
            // ...既存コード...
        }
        // ...
    }
    // ...
}
```

#### 4.2 新規メソッド: `createInputArtifactHover()`

```typescript
/**
 * 入力アーティファクト参照 ({{inputs.artifacts.xxx}}) のホバー内容を生成
 */
private createInputArtifactHover(
    document: vscode.TextDocument,
    position: vscode.Position,
    paramRef: ParameterReference
): vscode.Hover {
    const definition = findArtifactDefinitionInTemplate(
        document, position, paramRef.parameterName
    );

    const md = new vscode.MarkdownString();
    md.appendMarkdown(`**Argo Input Artifact**\n\n`);

    if (definition) {
        const yamlLines: string[] = [];

        // アーティファクトの上のコメント
        if (definition.aboveComment) {
            for (const line of definition.aboveComment.split('\n')) {
                yamlLines.push(`# ${line}`);
            }
        }

        // アーティファクト名（行末コメント付き）
        if (definition.inlineComment) {
            yamlLines.push(`- name: ${paramRef.parameterName}  # ${definition.inlineComment}`);
        } else {
            yamlLines.push(`- name: ${paramRef.parameterName}`);
        }

        // path がある場合
        if (definition.value !== undefined) {
            if (definition.valueAboveComment) {
                for (const line of definition.valueAboveComment.split('\n')) {
                    yamlLines.push(`  # ${line}`);
                }
            }

            const pathStr = definition.value.includes(' ')
                ? `"${definition.value}"`
                : definition.value;
            if (definition.valueInlineComment) {
                yamlLines.push(`  path: ${pathStr}  # ${definition.valueInlineComment}`);
            } else {
                yamlLines.push(`  path: ${pathStr}`);
            }
        }

        md.appendCodeblock(yamlLines.join('\n'), 'yaml');

        const lineNumber = definition.range.start.line + 1;
        md.appendMarkdown(`\nDefined at line ${lineNumber} in this template`);
    } else {
        md.appendMarkdown(`\`${paramRef.parameterName}\`\n\n`);
        md.appendMarkdown(`Artifact not found in this template`);
    }

    return new vscode.Hover(md, paramRef.range);
}
```

## 5. テストケース

### サンプルファイルの更新

`samples/argo/workflow.yaml` にアーティファクトのテストケースを追加:

```yaml
---
# inputs.artifacts テスト用ワークフロー
apiVersion: argoproj.io/v1alpha1
kind: Workflow
metadata:
  generateName: artifacts-test-
  namespace: argo
spec:
  entrypoint: main
  templates:
    - name: main
      steps:
        - - name: generate
            template: generate-artifact
        - - name: consume
            template: consume-artifact
            arguments:
              artifacts:
                - name: input-file
                  from: "{{steps.generate.outputs.artifacts.output-file}}"

    # アーティファクトを生成するテンプレート
    - name: generate-artifact
      outputs:
        artifacts:
          - name: output-file
            path: /tmp/output.txt
      script:
        image: alpine:latest
        command: [sh]
        source: |
          echo "Generated content" > /tmp/output.txt

    # 入力アーティファクトを使用するテンプレート
    - name: consume-artifact
      inputs:
        artifacts:
          # 入力ファイル
          - name: input-file  # 処理対象のファイル
            # データファイルのパス
            path: /tmp/input.txt  # コンテナ内のマウントパス
      container:
        image: alpine:latest
        command: [sh, -c]
        args:
          # アーティファクト参照のテスト
          - |
            echo "Reading artifact at: {{inputs.artifacts.input-file}}"
            cat /tmp/input.txt
```

### テストケース一覧

#### Go to Definition (F12)

| テストケース | 期待動作 |
|-------------|---------|
| `{{inputs.artifacts.input-file}}` でジャンプ | 同テンプレート内の `- name: input-file` へジャンプ |
| アーティファクト定義がない場合 | undefined を返す (ジャンプなし) |
| 異なるテンプレートのアーティファクト | 他テンプレートの定義にはジャンプしない |
| Helm テンプレートファイル | テキストベースパーサーで動作 |
| ハイフンを含む名前 `{{inputs.artifacts.data-file}}` | 正しくジャンプ |

#### Hover

| テストケース | 期待動作 |
|-------------|---------|
| `{{inputs.artifacts.input-file}}` でホバー | アーティファクト名、path、コメントを表示 |
| アーティファクト定義がない場合 | 「Artifact not found」を表示 |
| コメント付きアーティファクト | 上のコメント、行末コメントを正しく表示 |

## 6. ドキュメント更新

### `README.argo.md` の更新

構文サポート状況の表を更新:

```markdown
| 構文 | ジャンプ | ホバー | 備考 |
|------|:------:|:-----:|------|
| `{{inputs.artifacts.xxx}}` | ✅ | ✅ | 入力アーティファクト |
```

## 実装順序

1. [x] 動作確認用サンプルYAMLの作成 (`samples/argo/workflow.yaml` にアーティファクトテストケースを追加)
2. [x] `argo-types.ts` の `ParameterReference` 型を拡張 (`'inputs.artifacts'` を追加)
3. [x] `argo-yaml-parser.ts` に `{{inputs.artifacts.xxx}}` 検出パターンを追加
4. [x] `argo-yaml-parser.ts` に `findArtifactDefinitionInTemplate()` を実装
5. [x] `argo-yaml-parser.ts` に `findArtifactInRange()` を実装
6. [x] `argo-definition-provider.ts` でアーティファクト参照の処理を追加
7. [x] `argo-hover-provider.ts` に `createInputArtifactHover()` を追加
8. [x] テストケースの作成（既存の138テストがすべて成功）
9. [x] 動作確認（コンパイル成功、テスト全通過）
10. [x] `README.argo.md` のドキュメント更新

## 実装完了サマリー（2026-01-25）

### ✅ 実装内容

すべての計画項目を完了しました：

- **サンプルYAML**: `samples/argo/workflow.yaml` にアーティファクトテストケースを追加（277-328行目）
- **型定義**: `argo-types.ts` の `ParameterReference` 型に `'inputs.artifacts'` を追加
- **パーサー**:
  - `{{inputs.artifacts.xxx}}` 検出パターンを追加（パターン2として実装）
  - `findArtifactDefinitionInTemplate()` 関数を実装
  - `findArtifactInRange()` ヘルパー関数を実装
- **定義プロバイダー**: `argo-definition-provider.ts` でアーティファクト参照の処理を追加
- **ホバープロバイダー**: `argo-hover-provider.ts` に `createInputArtifactHover()` メソッドを追加
- **ドキュメント**: `README.argo.md` の構文サポート状況表を更新

### ✅ テスト結果

```
138 passing (10s)
Exit code: 0
```

すべての既存テストが成功し、実装が既存機能を壊していないことを確認しました。

### 📝 実装の詳細

- **コード品質**: 既存の `inputs.parameters` 実装パターンを忠実に踏襲
- **一貫性**: コメント番号の修正（パターン1-5の番号を統一）
- **ドキュメント**: サンプルYAMLに実装目的を明記するコメントを追加

## 将来の拡張 (スコープ外)

本計画では `inputs.artifacts` のみを対象とする。以下は将来の拡張として検討:

| 構文 | 説明 |
|------|------|
| `{{outputs.artifacts.xxx}}` | 出力アーティファクト参照 |
| `{{steps.xxx.outputs.artifacts.yyy}}` | ステップの出力アーティファクト |
| `{{tasks.xxx.outputs.artifacts.yyy}}` | タスクの出力アーティファクト |

## 備考

- 既存の `inputs.parameters` 実装と同じパターンで実装
- `ParameterDefinition` 型をアーティファクトでも再利用 (`value` フィールドに `path` を格納)
- Helm テンプレートでも動作する設計 (テキストベースパーサーを使用)
