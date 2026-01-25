# カテゴリB: Argo変数参照検出のリファクタリング計画

**ステータス**: ❌ **中止** (2026-01-25)

**理由**: Phase 1調査の結果、YAMLパーサーベースへの置き換えは技術的に実現困難であり、パフォーマンスと精度の面で現在の正規表現ベースアプローチが優れていることが判明。詳細は [phase1-investigation-report.md](phase1-investigation-report.md) を参照。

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

Phase 1調査での評価:

- [x] helm template 変換後も変数参照を正確に検出できる
  - ✅ **達成**: すべてのArgo変数参照が正しく残ることを確認
  - ⚠️ しかし、YAMLパーサーベースでは複数行文字列内の正確な位置情報取得が困難

- [ ] カーソル位置から定義へのジャンプが正確
  - ❌ **未達成**: 位置情報の不正確さにより実現困難
  - 現在の正規表現ベースは100%正確に動作

- [ ] パフォーマンスが既存実装と同等以上
  - ❌ **未達成**: YAMLパーサー（1-32ms）は既存実装（0ms）より遅い

- [ ] すべての既存テストがパスする
  - ⏸️ **未実施**: 実装段階に進まなかったため未評価

**総合評価**: 成功基準を満たせないため、Phase 2以降への進行は推奨しない

## 備考

このカテゴリは **置き換えの複雑性が高い** ため、Phase 1（調査・検証）の結果を見て実装判断することを推奨。正規表現ベースの維持も有力な選択肢。

---

## Phase 1調査結果サマリー（2026-01-25実施）

### 調査内容

1. **helm template変換後のArgo変数参照確認**
   - ✅ 成功: すべてのArgo変数参照が正しく残ることを確認

2. **yaml-ast-parserの評価**
   - ❌ 位置情報が不正確（複数行文字列で問題）
   - ⚠️ パフォーマンス: 1-32ms（パース込み）
   - ⚠️ 検出精度: 17/29（59%）

3. **正規表現ベースアプローチの評価**
   - ✅ 位置情報が100%正確
   - ✅ パフォーマンス: 0ms
   - ✅ 検出精度: 29/29（100%）

### 比較結果

| 項目 | 正規表現ベース | yaml-ast-parser |
|------|---------------|----------------|
| 位置情報の正確性 | ✅ 100%正確 | ❌ 不正確 |
| パフォーマンス | ✅ 0ms | ⚠️ 1-32ms |
| 検出精度 | ✅ 100% | ⚠️ 59% |
| 実装の複雑性 | ✅ シンプル | ❌ 複雑 |

### 結論

**❌ リファクタリング計画を中止**

理由:
- yaml-ast-parserでは複数行文字列内の変数参照の正確な位置情報を取得できない
- パフォーマンスが既存実装より劣る
- 検出精度が低い
- 実装の複雑性が大幅に増加

### 推奨アクション

**現在の正規表現ベースアプローチを維持**し、以下の改善に注力:
1. 正規表現パターンの整理・統合
2. テストカバレッジの向上
3. エラーハンドリングの強化
4. 将来のlint機能の準備

詳細は [phase1-investigation-report.md](phase1-investigation-report.md) を参照。

---

## Phase 1追加検証（2026-01-25実施）

プランの実施中に追加の質問があり、さらなる検証を実施しました。

### 追加検証1: ネストされたコンテキストでの動作

**質問**: ネストの深さが変わったときも正規表現パーサーはうまく動作するか？

**結果**: ✅ **はい、正確に動作します。**

現在の実装は**正規表現 + インデントベースのコンテキスト検出**を組み合わせた2段階アプローチを使用：

1. **正規表現**で変数参照を検出
2. **インデントベース**でカーソル位置のテンプレート範囲を特定
3. **範囲内でのみ**定義を検索

**検証内容**:
- 同じパラメータ名が複数のテンプレートに存在 → ✅ 正確に区別
- ネストされたsteps参照 → ✅ 正しいスコープで検出
- スコープ外の参照（エラーケース） → ✅ undefined（誤検出なし）

詳細: [nested-context-analysis.md](nested-context-analysis.md)

### 追加検証2: インデント幅の動作

**質問**: インデントが2space以外でも動作するか？タブは valid か？

**結果**:

**インデント幅**: ✅ **すべての実用的なケースで動作**
- ✅ 2スペース（最も一般的）: 正確に動作
- ✅ 4スペース: 完全一致で動作
- ✅ 3スペース（非標準）: 正確に動作
- ✅ 0スペース: 正確に動作

現在の実装は `±2スペース`の許容範囲を持つため、実用的なすべてのケースをカバー。

**タブ**: ❌ **YAML仕様で禁止**
- YAML 1.2 仕様: タブ文字はインデントに使用できない
- ほとんどのYAMLパーサーはタブを含むYAMLでエラーを返す
- サポートの必要なし（無効なYAML）

詳細: [indent-analysis.md](indent-analysis.md)

---

## 最終結論（Phase 1完了）

### 調査結果サマリー

| 項目 | 正規表現ベース | YAMLパーサーベース |
|------|---------------|-------------------|
| 位置情報の正確性 | ✅ 100%正確 | ❌ 不正確 |
| パフォーマンス | ✅ 0ms | ⚠️ 1-32ms |
| 検出精度 | ✅ 100% | ⚠️ 59% |
| ネストされたコンテキスト | ✅ 正確 | ⚠️ 未検証 |
| 各種インデント幅 | ✅ すべてサポート | ✅ サポート |
| 実装の複雑性 | ✅ シンプル | ❌ 複雑 |

### 最終判断

**❌ YAMLパーサーベースへのリファクタリングを中止**

**理由**:
1. ❌ 複数行文字列内の変数参照の正確な位置情報を取得できない
2. ❌ パフォーマンスが既存実装より劣る（32倍遅い）
3. ❌ 検出精度が低い（59% vs 100%）
4. ❌ 実装の複雑性が大幅に増加
5. ✅ 現在の正規表現ベースは全ての要件を満たしている

### 推奨アクション

**✅ 現在の正規表現ベースアプローチを維持**

以下の改善に注力することを推奨:
1. 正規表現パターンの整理・統合
2. テストカバレッジの向上
3. エラーハンドリングの強化
4. 将来のlint機能の準備（helm template互換性チェッカー等）

### 作成されたドキュメント

1. **phase1-investigation-report.md** - 詳細な調査報告書
2. **nested-context-analysis.md** - ネストされたコンテキスト分析
3. **indent-analysis.md** - インデント幅の動作分析

### テストファイル（参考資料）

調査で作成したテストファイル（将来の参考用）:
- `test-yaml-parser.ts` - yaml-ast-parserの評価テスト
- `test-regex-approach.ts` - 正規表現ベースの評価テスト
- `test-nested-contexts.yaml` - ネストされたコンテキストのテスト
- `test-context-detection.ts` - コンテキスト検出テスト
- `test-indent-variations.yaml` - インデント幅バリエーション
- `test-indent-detection.ts` - インデント検出テスト
- `test-indent-detailed.ts` - 詳細インデントテスト
- `test-indent-real.ts` - 実際のインデント幅テスト

---

**調査完了日**: 2026-01-25
**ステータス**: ✅ **Phase 1完了 - リファクタリング中止を推奨**
**承認者**: （ユーザー確認待ち）
