# カテゴリA: Helm Chart インデックス処理のリファクタリング計画

## 概要

`helm-chart-indexer.ts` で使用している正規表現ベースのYAML解析を、YAMLパーサー（js-yaml）ベースの処理に置き換える。

## 対象ファイル

- `src/argo/helm-chart-indexer.ts`

## 現在の実装

### 使用している正規表現

| 正規表現 | 検出対象 | 使用箇所 | 目的 |
|---------|---------|--------|------|
| `/^#\s*Source:\s*(.+)$/` | `# Source: chart-name/templates/xxx.yaml` | L65 | helm template 出力内のソースファイルコメント抽出 |
| `/^(\s*)templates:/` | templates セクション開始 | L272 | Helm レンダリング後の YAML 構造解析 |
| `/^\s*-\s*name:\s*['"]?([^'"{\s]+)['"]?/` | テンプレート名（Helm 構文も考慮） | L292 | リテラル名が含まれている場合のみマッチ |

### 処理の流れ

1. `helm template` コマンドを実行して、Helmチャートをレンダリング
2. 出力から `# Source:` コメント行を正規表現で抽出し、ソースファイル情報を取得
3. templates セクションを正規表現で検出
4. テンプレート定義（`- name: xxx`）を正規表現で抽出
5. テンプレート定義をインデックスに登録

## 前提条件

**Helm Template 互換性ポリシー**

このリファクタリングは、`helm template` コマンドでコンパイル可能な構文のみをサポートします。非互換な構文（コメント内のHelm構文、誤ったバッククォート、シングルクォートのincludeなど）は将来のlint機能で検出予定です。詳細は [src/argo/argo-yaml-parser.ts](../src/argo/argo-yaml-parser.ts) の冒頭コメントを参照してください。

## 問題点

- helm template 出力は **すでに有効なYAML** であるため、YAMLパーサーで正確に解析可能
- 正規表現では以下の問題が発生する可能性：
  - テンプレート名のクオート処理が複雑
  - インデントレベルの判定が不正確になる可能性
  - YAMLの複雑なネスト構造（リスト、マップの組み合わせ）に対応できない
  - 複数ドキュメント（`---` 区切り）の処理が煩雑

## 提案する実装

### 新しい処理フロー

```typescript
// 1. helm template 出力をパース（Source コメント抽出は変更なし）
const renderedYaml = await runHelmTemplate(chartDir);
const sourceMap = extractSourceComments(renderedYaml); // 正規表現は維持

// 2. YAMLパーサーで解析
const documents = yaml.loadAll(renderedYaml);

// 3. 各ドキュメントをトラバース
for (const doc of documents) {
    if (isArgoWorkflowType(doc)) {
        const templates = extractTemplatesFromYaml(doc); // YAMLオブジェクトから抽出
        for (const template of templates) {
            indexTemplate(template.name, template.kind, sourceMap);
        }
    }
}
```

### YAMLベース抽出関数

```typescript
function extractTemplatesFromYaml(yamlDoc: any): Template[] {
    const templates: Template[] = [];

    // kind と metadata.name を取得
    const kind = yamlDoc.kind;
    const workflowName = yamlDoc.metadata?.name;

    // templates セクションを取得（配列であることを保証）
    const templatesArray = yamlDoc.spec?.templates || [];

    for (const template of templatesArray) {
        if (template.name && typeof template.name === 'string') {
            templates.push({
                name: template.name,
                kind: kind,
                workflowName: workflowName
            });
        }
    }

    return templates;
}
```

## メリット

1. **正確性向上**: YAMLの構文解析が確実になる
2. **保守性向上**: 正規表現パターンの複雑さが減る
3. **拡張性**: 新しいArgoフィールド（inputs, outputs など）の抽出が容易
4. **型安全性**: TypeScript型定義で YAML オブジェクト構造を保証できる

## デメリット

1. **Source コメント抽出**: `# Source:` 行の抽出は YAML パーサーでは不可能（コメントは破棄される）
   - **対策**: Source コメント抽出のみ正規表現を維持する

## 影響範囲

- `helm-chart-indexer.ts` のテンプレート抽出ロジック
- インデックス登録処理（変更なし）
- テストケース（既存テストの更新が必要）

## 実装ステップ

1. **Phase 1: YAMLベース抽出関数の実装**
   - `extractTemplatesFromYaml()` 関数を実装
   - 既存の正規表現処理と並行して動作するように追加

2. **Phase 2: テストケース追加**
   - YAMLベース抽出関数の単体テスト
   - 既存のテストケースが通ることを確認

3. **Phase 3: 正規表現処理の置き換え**
   - メインロジックをYAMLベース処理に切り替え
   - Source コメント抽出のみ正規表現を維持

4. **Phase 4: クリーンアップ**
   - 不要になった正規表現パターンを削除
   - コメント・ドキュメント更新

## リスク評価

| リスク | 影響度 | 対策 |
|--------|--------|------|
| Source コメントが抽出できない | 高 | Source コメント抽出は正規表現を維持 |
| YAML パーサーのパフォーマンス低下 | 低 | helm template 出力は通常小〜中規模のため問題なし |
| 既存機能の破壊 | 中 | 段階的な実装とテストで回避 |

## 成功基準

- [x] すべての既存テストがパスする (146 passing, 0 failures)
- [x] helm template 出力から正しくテンプレート定義を抽出できる
- [x] Source コメントとテンプレート定義の紐付けが正確
- [x] パフォーマンスが既存実装と同等以上

## 実装完了記録

**実装日**: 2026-01-25

**実装状況**: ✅ 完了

このリファクタリングは既に完了しています。実装の詳細:

1. **helm template出力の解析**: `parseRenderedOutput()` メソッドで `yaml.load()` を使用してYAMLをパース (L153)
2. **テンプレート抽出**: `parsed.spec?.templates` で直接取得 (L216)
3. **Sourceコメント抽出**: `splitYamlDocuments()` 関数で正規表現を使用して `# Source:` コメントを抽出 (L65) - プラン通り維持
4. **ソースファイル位置検索**: `findTemplateRangeInSource()` メソッドで正規表現を使用 - Helm構文を含む可能性があるため必要

**テスト結果**: 全146件のテストがパス。HelmChartIndexer関連のテストも全て成功。

## 備考

このカテゴリは **置き換え可能性が最も高い** ため、優先的に実装することを推奨。
