# workflow.* 変数のコードジャンプ機能 実装プラン

## 📊 現状分析

### ✅ 実装済み機能

#### ホバー機能（完全対応）
**注意**: `argo-hover-provider`は現在モジュール構造に分割されています。

`argo-hover-provider/workflow-variable-hovers.ts` で以下の変数すべてにホバー表示を実装済み:

- **基本情報**: `workflow.name`, `workflow.namespace`, `workflow.uid`
- **実行情報**: `workflow.serviceAccountName`, `workflow.duration`, `workflow.priority`
- **テンプレート**: `workflow.mainEntrypoint`
- **ステータス**: `workflow.status` (Exit handler専用)
- **時刻**: `workflow.scheduledTime` (CronWorkflow専用)
- **タイムスタンプ**: `workflow.creationTimestamp` (フォーマット付きも対応: `.RFC3339`, `.Y`, `.m`, `.d` など)
- **メタデータ**: `workflow.labels.*`, `workflow.annotations.*`
- **パラメータ**: `workflow.parameters.*`
- **グローバル出力**: `workflow.outputs.parameters.*`, `workflow.outputs.artifacts.*`

#### コードジャンプ機能（部分対応）
`argo-definition-provider.ts` (L80-94) で以下のみ実装済み:

- ✅ `workflow.parameters.xxx` → `spec.arguments.parameters` の定義へジャンプ可能

### ❌ 不足している機能

以下の2つの変数タイプは**ホバー実装済み**だが、**コードジャンプが未実装**:

1. **`workflow.labels.xxx`**
   - ジャンプ先: `metadata.labels` 内の該当ラベル定義
   - 例: `{{workflow.labels.app}}` → `metadata.labels` セクションの `app: test-workflow`

2. **`workflow.annotations.xxx`**
   - ジャンプ先: `metadata.annotations` 内の該当アノテーション定義
   - 例: `{{workflow.annotations.description}}` → `metadata.annotations` セクションの `description: "..."`

## 🎯 実装目標

`workflow.labels.*` と `workflow.annotations.*` のコードジャンプ機能を実装し、他の変数（`workflow.parameters.*` など）と同等の機能を提供する。

## 📝 実装手順

### 1️⃣ argo-yaml-parser にヘルパー関数を追加

**注意**: `argo-yaml-parser`は現在モジュール構造に分割されています。

**追加対象ファイル**: `src/argo/argo-yaml-parser/workflow-features.ts`

新しい関数を追加:
- `findWorkflowLabelDefinition(document: TextDocument, labelKey: string): DefinitionInfo | undefined`
- `findWorkflowAnnotationDefinition(document: TextDocument, annotationKey: string): DefinitionInfo | undefined`

**実装方針**:
- `metadata.labels` / `metadata.annotations` セクションを検索
- 指定されたキー名に一致する行を特定
- コメント情報（上コメント、行末コメント）を保持
- `DefinitionInfo` 型で位置情報とコメントを返す

**参考実装**: `findWorkflowParameterDefinition()` (既存の実装パターンを踏襲)

**`src/argo/argo-yaml-parser/index.ts`へのre-export追加**:
```typescript
export {
    // ... 既存のエクスポート ...
    findWorkflowLabelDefinition,
    findWorkflowAnnotationDefinition
} from './workflow-features';
```

### 2️⃣ argo-definition-provider.ts にジャンプロジックを追加

**ファイル**: `src/argo/argo-definition-provider.ts`

**変更箇所**: L80-94 の `workflow.*` 変数処理部分

**現在のコード** (L80-94):
```typescript
// 0. Workflow 変数参照をチェック ({{workflow.*}})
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
```

**追加するコード**:
```typescript
// workflow.labels へのジャンプ
if (workflowRef.type === 'workflow.labels' && workflowRef.subKey && workflowRef.subKey !== 'json') {
    const definition = findWorkflowLabelDefinition(
        document, workflowRef.subKey
    );
    if (definition) {
        return new vscode.Location(definition.uri, definition.range);
    }
}

// workflow.annotations へのジャンプ
if (workflowRef.type === 'workflow.annotations' && workflowRef.subKey && workflowRef.subKey !== 'json') {
    const definition = findWorkflowAnnotationDefinition(
        document, workflowRef.subKey
    );
    if (definition) {
        return new vscode.Location(definition.uri, definition.range);
    }
}
```

**注意点**:
- `.json` サフィックス（例: `workflow.labels.json`）の場合はジャンプ不可（すべてのラベル/アノテーションをJSON形式で返すため、特定の定義位置が存在しない）
- 定義が見つからない場合は `undefined` を返し、エラーを表示しない（ホバー機能は引き続き動作）

### 3️⃣ import文の追加

**ファイル**: `src/argo/argo-definition-provider.ts`

import文に追加（`argo-yaml-parser/index.ts`からre-exportされた関数をimport）:
```typescript
import {
    // ... 既存のインポート ...
    findWorkflowLabelDefinition,
    findWorkflowAnnotationDefinition
} from './argo-yaml-parser';
```

## 🧪 テスト方法

### テストファイル
`samples/argo/workflow-variables.yaml` を使用

### テストケース

#### 1. workflow.labels へのジャンプ
1. `workflow-variables.yaml` を開く
2. 84行目 `{{workflow.labels.app}}` の `app` にカーソルを配置
3. F12 (Go to Definition) を押下
4. **期待結果**: 33行目 `app: test-workflow` にジャンプ

#### 2. workflow.annotations へのジャンプ
1. 85行目 `{{workflow.annotations.description}}` の `description` にカーソルを配置
2. F12 を押下
3. **期待結果**: 35行目 `description: "Test workflow for workflow variables"` にジャンプ

#### 3. 存在しないキーの場合
1. `{{workflow.labels.nonexistent}}` のようなコードを一時的に追加
2. F12 を押下
3. **期待結果**: ジャンプせず、エラーも表示しない（ホバーは引き続き機能する）

#### 4. .json サフィックスの場合
1. `{{workflow.labels.json}}` にカーソルを配置
2. F12 を押下
3. **期待結果**: ジャンプしない（すべてのラベルをJSON形式で返すため、特定の定義位置がない）

## 📁 変更ファイル一覧

1. `src/argo/argo-yaml-parser/workflow-features.ts`
   - 新規関数追加: `findWorkflowLabelDefinition()`
   - 新規関数追加: `findWorkflowAnnotationDefinition()`

2. `src/argo/argo-yaml-parser/index.ts`
   - 上記関数のre-export追加

3. `src/argo/argo-definition-provider.ts`
   - インポート追加
   - L80-94 の workflow 変数処理部分にコード追加

## 🎨 実装パターン参考

既存の `findWorkflowParameterDefinition()` (`argo-yaml-parser/workflow-features.ts`内) 実装を参考にする:
- YAML パース方法
- コメント抽出方法
- `DefinitionInfo` の構築方法
- インデント判定ロジック
- `utils.ts` の共通ユーティリティ関数の活用

## ⚠️ 注意事項

1. **Helmテンプレート対応**
   - `metadata.labels` や `metadata.annotations` 内に Helm 構文（`{{ .Values.* }}`）が含まれる場合も考慮
   - テキストベースのパース処理が必要

2. **複数ドキュメント対応**
   - `---` で区切られた複数のマニフェストがある場合、カーソル位置に最も近いドキュメントの `metadata` を検索

3. **エラーハンドリング**
   - 定義が見つからない場合は `undefined` を返す
   - ユーザーにエラーメッセージを表示しない（他の機能との一貫性）

## ✅ 完了条件

- [ ] `findWorkflowLabelDefinition()` 実装完了
- [ ] `findWorkflowAnnotationDefinition()` 実装完了
- [ ] `argo-definition-provider.ts` に統合完了
- [ ] テストケース全通過
- [ ] コンパイルエラーなし
- [ ] 既存機能に影響なし