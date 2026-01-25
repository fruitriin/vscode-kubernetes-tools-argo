# 正規表現 → YAMLパーサー リファクタリング計画（総括）

## 概要

HelmとArgoサポートにおける正規表現ベースの実装を、helm template変換 → YAMLパーサー方式に置き換える可能性を検討し、カテゴリごとに計画を策定しました。

## 前提条件

**Helm Template 互換性ポリシー**

このリファクタリングは、`helm template` コマンドでコンパイル可能な構文のみをサポートします。

非互換な構文は将来のlint機能で検出予定です：
- コメント内のHelm構文
- 誤ったバッククォート構文
- include関数のシングルクォート
- Argo変数のエスケープ忘れ

詳細は [src/argo/argo-yaml-parser.ts](../src/argo/argo-yaml-parser.ts) の冒頭コメントを参照してください。

## 調査結果サマリー

現在の実装では **約35個以上の正規表現** が使用されており、以下の5つのファイルに集中しています：

| ファイル | 正規表現数 | 主な用途 |
|---------|-----------|---------|
| `argo-yaml-parser.ts` | 18+ | Argo変数参照、テンプレート構造解析 |
| `helm-values-parser.ts` | 6 | `.Values.*` 参照と values.yaml 解析 |
| `helm-include-parser.ts` | 6 | `include/template/define` 検出 |
| `helm-chart-indexer.ts` | 3 | helm template 出力のインデックス化 |
| `helm-release-parser.ts` | 1 | `.Release.*` プロパティ検出 |

## カテゴリ分類と計画ファイル

修正対象が被らないよう、機能別に4つのカテゴリに分割しました：

### カテゴリA: Helm Chart インデックス処理

**計画ファイル**: [plan-helm-chart-indexer-refactor.md](plan-helm-chart-indexer-refactor.md)

**対象ファイル**: `helm-chart-indexer.ts`

**置き換え可能性**: ✅ **高**（最優先実装推奨）

**理由**:
- helm template 出力は**すでに有効なYAML**
- YAMLパーサーで正確に構造解析可能
- Source コメント抽出のみ正規表現を維持すればOK

**期待効果**:
- 正確性向上（YAMLの構文解析が確実）
- 保守性向上（正規表現パターンの複雑さ削減）
- 拡張性向上（新しいArgoフィールドの抽出が容易）

---

### カテゴリB: Argo変数参照検出

**計画ファイル**: [plan-argo-variable-reference-refactor.md](plan-argo-variable-reference-refactor.md)

**対象ファイル**: `argo-yaml-parser.ts`（変数参照検出部分）

**置き換え可能性**: ⚠️ **中**（調査・検証フェーズのみ推奨）

**理由**:
- helm template 変換後もArgo変数参照（`{{inputs.*}}`など）は残る
- YAMLパーサーは `{{...}}` を文字列リテラルとして扱う
- 結局、文字列内容の正規表現解析が必要

**課題**:
- 位置情報が失われる（js-yamlの場合）
- YAMLパーサー + 文字列解析の2段階処理が必要
- 複雑性の増加

**推奨アプローチ**:
- Phase 1（調査・検証）のみ実施
- yaml-ast-parser の評価
- 結果を見て、正規表現ベース維持も検討

---

### カテゴリC: Argoテンプレート構造解析

**計画ファイル**: [plan-argo-template-structure-refactor.md](plan-argo-template-structure-refactor.md)

**対象ファイル**: `argo-yaml-parser.ts`（テンプレート構造解析部分）

**置き換え可能性**:
- 通常YAML: ✅ **高**
- Helmテンプレート: ⚠️ **中**

**理由**:
- **通常YAML**: YAMLパーサーで完全に対応可能
- **Helmテンプレート**: helm template 変換が必要、位置情報の取得が課題

**推奨アプローチ**:
- Phase 1（通常YAML対応）を優先実装
- Phase 2（Helm対応）はパフォーマンスとメリットを評価してから判断

**期待効果**（通常YAMLの場合）:
- YAML構造の正確な解析
- 保守性向上
- 新しいArgoフィールドへの対応が容易

---

### カテゴリD: Helm固有構文検出（置き換え不可）

**計画ファイル**: [plan-helm-syntax-detection-no-change.md](plan-helm-syntax-detection-no-change.md)

**対象ファイル**:
- `helm-values-parser.ts`
- `helm-include-parser.ts`
- `helm-release-parser.ts`

**置き換え可能性**: ❌ **不可**

**理由**:
- helm template 変換で情報が失われる
  - `.Values.*` → 具体的な値
  - `include "xxx"` → 展開済みのテンプレート
  - `.Release.*` → リリース名などの具体値
- Helm テンプレート編集時のサポートが目的

**推奨アクション**:
- 正規表現ベースの実装を維持
- 以下の改善を実施：
  - 正規表現パターンの整理・定数化
  - テストカバレッジの向上
  - パフォーマンス最適化（キャッシング）
  - エラーハンドリングの強化

---

## 実装優先順位

実装の優先順位と推奨度を以下に示します：

| 優先度 | カテゴリ | ファイル | 推奨アクション | 理由 |
|--------|---------|---------|-------------|------|
| **🥇 1** | A | `helm-chart-indexer.ts` | **即座に実装** | 置き換え可能性が最も高く、メリットが明確 |
| **🥈 2** | C | `argo-yaml-parser.ts`（通常YAML部分） | **Phase 1実装** | 通常YAMLは容易に対応可能 |
| **🥉 3** | D | Helm構文検出3ファイル | **最適化のみ** | 置き換え不可、現状維持が最適 |
| 4 | C | `argo-yaml-parser.ts`（Helm部分） | **Phase 1の結果次第** | 複雑性とメリットのバランスを評価 |
| 5 | B | `argo-yaml-parser.ts`（変数参照） | **調査のみ** | 複雑性が高く、正規表現維持も有力 |

## 全体スケジュール案

### フェーズ1: 即効性の高い改善（1-2週間）

1. **カテゴリA実装**（優先度1）
   - `helm-chart-indexer.ts` の YAMLパーサー化
   - テストケース追加
   - リリース

2. **カテゴリD最適化**（優先度3）
   - 正規表現パターンの整理
   - テストカバレッジ向上

### フェーズ2: 通常YAML対応（2-3週間）

1. **カテゴリC - Phase 1実装**（優先度2）
   - 通常YAMLのテンプレート構造解析
   - YAMLパーサーベース実装
   - テストとリリース

### フェーズ3: 調査・評価（1-2週間）

1. **カテゴリB調査**（優先度5）
   - yaml-ast-parser の評価
   - パフォーマンステスト
   - 実装判断

2. **カテゴリC - Phase 2評価**（優先度4）
   - Helmテンプレート対応の検討
   - パフォーマンス測定
   - 実装判断

## リスク管理

### 共通リスク

| リスク | 影響度 | 対策 |
|--------|--------|------|
| 既存機能の破壊 | 高 | フォールバック戦略、段階的実装、テスト強化 |
| パフォーマンス低下 | 中 | ベンチマーク、キャッシング、バックグラウンド処理 |
| 位置情報の喪失 | 高 | yaml-ast-parser の評価、テキスト検索の併用 |
| 実装の複雑化 | 中 | モジュール分割、ドキュメント整備 |

### カテゴリ別リスク

- **カテゴリA**: リスク低（helm template出力は確実にYAML）
- **カテゴリB**: リスク高（位置情報、複雑性）
- **カテゴリC**: リスク中（通常YAMLは低、Helmは中）
- **カテゴリD**: リスク低（現状維持）

## 成功基準

各カテゴリ共通の成功基準：

- [ ] すべての既存テストがパスする
- [ ] 新機能のテストカバレッジ80%以上
- [ ] パフォーマンスが既存実装と同等以上
- [ ] ドキュメントが整備されている
- [ ] エッジケースが考慮されている

## 技術選定

### YAMLパーサー

| パーサー | 用途 | メリット | デメリット |
|---------|------|---------|-----------|
| **js-yaml** | カテゴリA、C（Phase 1） | 高速、安定、豊富な機能 | 位置情報なし |
| **yaml-ast-parser** | カテゴリB、C（評価中） | 位置情報保持、AST処理 | 型定義不完全、Helm未対応 |
| **テキストベース** | カテゴリD、フォールバック | Helm対応、インデント情報 | 複雑、エラー処理が難 |

### 推奨構成

```typescript
// メイン処理分岐
if (isHelmTemplate(document)) {
    // Helm テンプレート
    if (canUseHelmTemplate()) {
        return await processViaHelmTemplate(document);  // カテゴリA, C-Phase2
    } else {
        return processViaTextParser(document);  // カテゴリD, フォールバック
    }
} else {
    // 通常 YAML
    try {
        return processViaYamlParser(document);  // カテゴリC-Phase1
    } catch (error) {
        return processViaTextParser(document);  // フォールバック
    }
}
```

## 参考資料

- [helm template コマンド仕様](https://helm.sh/docs/helm/helm_template/)
- [js-yaml ドキュメント](https://github.com/nodeca/js-yaml)
- [yaml-ast-parser](https://github.com/mulesoft-labs/yaml-ast-parser)
- [Argo Workflows 仕様](https://argoproj.github.io/argo-workflows/)

## まとめ

| 項目 | 内容 |
|------|------|
| **即座に実装すべき** | カテゴリA（Helmチャートインデックス） |
| **段階的に実装** | カテゴリC Phase 1（通常YAMLのテンプレート構造） |
| **現状維持** | カテゴリD（Helm固有構文検出） |
| **要調査** | カテゴリB（Argo変数参照）、カテゴリC Phase 2（Helmテンプレート構造） |

**全体的な方針**:
- 置き換え可能性の高い部分から段階的に実装
- Helm固有機能は正規表現ベースを維持しつつ最適化
- 各フェーズで効果測定し、次フェーズの実施を判断
