# カテゴリB: Argo変数参照検出のリファクタリング計画

## 概要

`argo-yaml-parser.ts` で正規表現を使用して検出している Argo 変数参照（`{{inputs.*}}`, `{{outputs.*}}`, `{{steps.*}}`, `{{tasks.*}}`, `{{item.*}}`, `{{workflow.*}}`）を、helm template 変換後のYAMLパーサーベース処理に置き換える可能性を検討する。

## 対象ファイル

- `src/argo/argo-yaml-parser.ts`（変数参照検出部分）

## 現在の実装

### 使用している正規表現（18個）

#### パラメータ/アーティファクト参照

| 正規表現 | 検出対象 | グループ |
|---------|---------|---------|
| `/\{\{inputs\.parameters\.([\w-]+)\}\}/g` | `{{inputs.parameters.xxx}}` | グループ1: パラメータ名 |
| `/\{\{inputs\.artifacts\.([\w-]+)\}\}/g` | `{{inputs.artifacts.xxx}}` | グループ1: アーティファクト名 |
| `/\{\{outputs\.parameters\.([\w-]+)\}\}/g` | `{{outputs.parameters.xxx}}` | グループ1: パラメータ名 |
| `/\{\{outputs\.artifacts\.([\w-]+)\}\}/g` | `{{outputs.artifacts.xxx}}` | グループ1: アーティファクト名 |

#### ステップ/タスク参照

| 正規表現 | 検出対象 | グループ |
|---------|---------|---------|
| `/\{\{steps\.([\w-]+)\.outputs\.parameters\.([\w-]+)\}\}/g` | `{{steps.xxx.outputs.parameters.yyy}}` | グループ1: ステップ名、グループ2: パラメータ名 |
| `/\{\{steps\.([\w-]+)\.outputs\.artifacts\.([\w-]+)\}\}/g` | `{{steps.xxx.outputs.artifacts.yyy}}` | グループ1: ステップ名、グループ2: アーティファクト名 |
| `/\{\{steps\.([\w-]+)\.outputs\.result\}\}/g` | `{{steps.xxx.outputs.result}}` | グループ1: ステップ名 |
| `/\{\{tasks\.([\w-]+)\.outputs\.parameters\.([\w-]+)\}\}/g` | `{{tasks.xxx.outputs.parameters.yyy}}` | グループ1: タスク名、グループ2: パラメータ名 |
| `/\{\{tasks\.([\w-]+)\.outputs\.artifacts\.([\w-]+)\}\}/g` | `{{tasks.xxx.outputs.artifacts.yyy}}` | グループ1: タスク名、グループ2: アーティファクト名 |
| `/\{\{tasks\.([\w-]+)\.outputs\.result\}\}/g` | `{{tasks.xxx.outputs.result}}` | グループ1: タスク名 |

#### item 変数

| 正規表現 | 検出対象 |
|---------|---------|
| `/\{\{item\.([\w-]+)\}\}/g` | `{{item.xxx}}` |
| `/\{\{item\}\}/g` | `{{item}}` |

#### workflow 変数

| 正規表現 | 検出対象 |
|---------|---------|
| `/\{\{workflow\.parameters\.([\w-]+)\}\}/g` | `{{workflow.parameters.xxx}}` |
| `/\{\{workflow\.outputs\.parameters\.([\w-]+)\}\}/g` | `{{workflow.outputs.parameters.xxx}}` |
| `/\{\{workflow\.outputs\.artifacts\.([\w-]+)\}\}/g` | `{{workflow.outputs.artifacts.xxx}}` |
| `/\{\{workflow\.annotations\.([\w.-]+)\}\}/g` | `{{workflow.annotations.xxx}}` |
| `/\{\{workflow\.labels\.([\w.-]+)\}\}/g` | `{{workflow.labels.xxx}}` |
| `/\{\{workflow\.creationTimestamp\.([A-Za-z0-9]+)\}\}/g` | `{{workflow.creationTimestamp.Format}}` |

### 処理の流れ

1. カーソル位置の行を取得
2. 正規表現で変数参照パターンをマッチ
3. カーソル位置が参照位置内にあるかチェック
4. 参照先の定義を検索（inputs/outputs セクション、steps/tasks 定義など）
5. 定義位置を返す

## 前提条件

**Helm Template 互換性ポリシー**

このリファクタリングは、`helm template` コマンドでコンパイル可能な構文のみをサポートします。非互換な構文（コメント内のHelm構文、誤ったバッククォート、シングルクォートのincludeなど）は将来のlint機能で検出予定です。詳細は [src/argo/argo-yaml-parser.ts](../src/argo/argo-yaml-parser.ts) の冒頭コメントを参照してください。

## 問題点と課題

### 現在の正規表現ベースアプローチの問題

1. **YAMLパーサーの制限**: `{{...}}` はYAMLパーサーでは文字列リテラルとして扱われる
   ```yaml
   value: "{{inputs.parameters.foo}}"  # YAMLパーサーでは単なる文字列
   ```

2. **コンテキスト情報の欠如**: 正規表現では以下が判別できない
   - 変数参照がどのテンプレート内に存在するか
   - 参照がコメント内かどうか
   - 参照がクオート内かどうか

3. **パフォーマンス**: 1行ごとに複数の正規表現を適用するため、大きなファイルで遅くなる可能性

### helm template 変換後のYAMLパーサーアプローチの課題

1. **Helm構文の残存**: helm template 変換後も Argo 変数参照（`{{inputs.*}}`）は残る
   ```yaml
   # Helm変換前
   value: "{{ .Values.prefix }}-{{inputs.parameters.foo}}"

   # Helm変換後
   value: "my-prefix-{{inputs.parameters.foo}}"  # Argo変数は残る
   ```

2. **文字列解析の必要性**: YAMLパーサー後も、文字列値の内容を解析する必要がある
   ```typescript
   // YAMLパース後のオブジェクト
   { value: "my-prefix-{{inputs.parameters.foo}}" }

   // 文字列内の {{...}} を抽出する処理が必要（正規表現は避けられない）
   ```

## 提案する実装

### ハイブリッドアプローチ: YAMLパーサー + AST解析 + 文字列内容解析

```typescript
/**
 * Step 1: Helmテンプレートの場合は helm template で変換
 */
async function preprocessDocument(document: vscode.TextDocument): Promise<string> {
    if (isHelmTemplate(document)) {
        return await runHelmTemplate(document);
    }
    return document.getText();
}

/**
 * Step 2: YAMLパーサーでドキュメントを解析
 */
function parseYamlDocument(yamlText: string): YamlDocument {
    return yaml.load(yamlText);
}

/**
 * Step 3: YAMLツリーをトラバースして文字列値を抽出
 */
function extractStringValues(yamlDoc: any): StringValue[] {
    const values: StringValue[] = [];

    function traverse(obj: any, path: string[]) {
        if (typeof obj === 'string') {
            // 文字列値を記録（パス情報付き）
            values.push({ value: obj, path: path });
        } else if (Array.isArray(obj)) {
            obj.forEach((item, index) => traverse(item, [...path, `[${index}]`]));
        } else if (obj && typeof obj === 'object') {
            Object.keys(obj).forEach(key => traverse(obj[key], [...path, key]));
        }
    }

    traverse(yamlDoc, []);
    return values;
}

/**
 * Step 4: 文字列値内の変数参照を検出（正規表現使用）
 */
function findVariableReferences(stringValues: StringValue[]): VariableReference[] {
    const references: VariableReference[] = [];

    // 正規表現パターンマップ（既存のものを再利用）
    const patterns = [
        { regex: /\{\{inputs\.parameters\.([\w-]+)\}\}/g, type: 'input-parameter' },
        { regex: /\{\{steps\.([\w-]+)\.outputs\.parameters\.([\w-]+)\}\}/g, type: 'step-output' },
        // ... 他のパターン
    ];

    for (const { value, path } of stringValues) {
        for (const { regex, type } of patterns) {
            let match;
            while ((match = regex.exec(value)) !== null) {
                references.push({
                    type: type,
                    path: path,
                    value: match[0],
                    groups: match.slice(1)
                });
            }
        }
    }

    return references;
}
```

### メリット

1. **コンテキスト情報の取得**: YAMLパスから参照がどのテンプレート内か判別可能
2. **Helm構文の処理**: helm template 変換で Helm 構文を事前に解決
3. **構造化データ**: YAMLオブジェクトとして扱えるため、定義検索が容易

### デメリット

1. **複雑性の増加**: YAMLパーサー + 文字列解析の2段階処理が必要
2. **位置情報の喪失**: YAMLパーサーは行番号・カラム情報を保持しない（js-yamlの場合）
3. **パフォーマンス**: helm template 実行のオーバーヘッド

## 代替案: 位置情報保持可能なYAMLパーサー

### yaml-astparser の使用

```typescript
import * as yamlAst from 'yaml-ast-parser';

function parseWithPositionInfo(yamlText: string): yamlAst.YAMLNode {
    return yamlAst.load(yamlText);
}

// ASTノードは startPosition, endPosition を持つ
function findNodeAtPosition(ast: yamlAst.YAMLNode, position: vscode.Position): yamlAst.YAMLNode | undefined {
    // カーソル位置のノードを検索
}
```

**メリット:**
- 行番号・カラム情報を保持
- カーソル位置からノードを直接検索可能

**デメリット:**
- yaml-ast-parser は型定義が不完全
- js-yaml より機能が少ない

## 実装ステップ

### Phase 1: 調査・検証

1. **helm template 変換後の変数参照確認**
   - サンプルファイルで helm template 実行
   - Argo 変数参照が正しく残ることを確認

2. **yaml-astparser の評価**
   - 位置情報の精度確認
   - パフォーマンステスト
   - 既存コードとの互換性チェック

### Phase 2: プロトタイプ実装

1. **YAMLパーサー + 文字列解析のプロトタイプ**
   - 簡単な変数参照（inputs.parameters）のみ対応
   - 既存の正規表現ベースと結果を比較

2. **パフォーマンス測定**
   - 大きなファイルでのベンチマーク
   - helm template 実行時間の測定

### Phase 3: 段階的置き換え

1. **通常YAMLファイル対応**
   - Helmでないファイルから置き換え開始
   - 既存テストがパスすることを確認

2. **Helmテンプレート対応**
   - helm template 変換を組み込み
   - キャッシング戦略の実装

### Phase 4: 最適化

1. **パフォーマンス改善**
   - 変換結果のキャッシング
   - 増分解析の実装

2. **エラーハンドリング強化**
   - helm template 失敗時のフォールバック
   - YAML パースエラー時の処理

## リスク評価

| リスク | 影響度 | 対策 |
|--------|--------|------|
| 位置情報が失われる | 高 | yaml-astparser の使用を検討 |
| helm template が遅い | 中 | 結果をキャッシュ、バックグラウンド実行 |
| 既存機能の破壊 | 高 | 段階的実装、テストカバレッジ強化 |
| 複雑性の増加 | 中 | モジュール分割、ドキュメント整備 |

## 推奨アプローチ

**Phase 1のみ実施を推奨**: 調査・検証フェーズを完了してから、本格的な実装を判断する。

理由:
- 変数参照検出は正規表現が最もシンプルで効果的
- YAMLパーサーを使っても文字列解析は避けられない
- 位置情報の保持が困難（yaml-astparser の評価が必要）

**代替提案**: 正規表現ベースを維持しつつ、以下の改善を検討
- 正規表現パターンの整理・統合
- テストカバレッジの向上
- パフォーマンス最適化（キャッシング）

## 成功基準

- [ ] helm template 変換後も変数参照を正確に検出できる
- [ ] カーソル位置から定義へのジャンプが正確
- [ ] パフォーマンスが既存実装と同等以上
- [ ] すべての既存テストがパスする

## 備考

このカテゴリは **置き換えの複雑性が高い** ため、Phase 1（調査・検証）の結果を見て実装判断することを推奨。正規表現ベースの維持も有力な選択肢。
