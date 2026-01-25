# ConfigMap/Secret参照機能 実装プラン

## 📊 背景

Argo Workflowsでは、環境変数やボリュームを通じてConfigMapやSecretを参照できます。現在の拡張機能では、これらの参照から定義へのジャンプ機能がありません。

## 🎯 実装目標

ConfigMapとSecretの参照から定義へのコードジャンプ機能を実装し、開発者が素早く設定値を確認できるようにする。

## 📝 対応する参照パターン

### 1️⃣ 環境変数経由の参照（configMapKeyRef / secretKeyRef）

```yaml
spec:
  templates:
    - name: example
      container:
        env:
          # ConfigMap参照
          - name: CONFIG_VALUE
            valueFrom:
              configMapKeyRef:
                name: my-config      # → ConfigMapリソース定義へジャンプ
                key: some-key        # → ConfigMap内の data.some-key へジャンプ

          # Secret参照
          - name: SECRET_VALUE
            valueFrom:
              secretKeyRef:
                name: my-secret      # → Secretリソース定義へジャンプ
                key: password        # → Secret内の data.password へジャンプ
```

### 2️⃣ envFrom経由の参照（configMapRef / secretRef）

```yaml
spec:
  templates:
    - name: example
      container:
        envFrom:
          - configMapRef:
              name: my-config      # → ConfigMapリソース定義へジャンプ
          - secretRef:
              name: my-secret      # → Secretリソース定義へジャンプ
```

### 3️⃣ ボリュームマウント経由の参照

```yaml
spec:
  templates:
    - name: example
      volumes:
        - name: config-volume
          configMap:
            name: my-config      # → ConfigMapリソース定義へジャンプ
            items:
              - key: config.yaml # → ConfigMap内の data.config.yaml へジャンプ
                path: app.yaml

        - name: secret-volume
          secret:
            secretName: my-secret  # → Secretリソース定義へジャンプ
            items:
              - key: tls.crt       # → Secret内の data.tls.crt へジャンプ
                path: cert.crt
```

## 🔍 実装する機能

### 機能1: リソース名からリソース定義へのジャンプ

**対応フィールド**:
- `env[].valueFrom.configMapKeyRef.name`
- `env[].valueFrom.secretKeyRef.name`
- `envFrom[].configMapRef.name`
- `envFrom[].secretRef.name`
- `volumes[].configMap.name`
- `volumes[].secret.secretName`

**動作**:
1. カーソル位置がこれらのフィールドの値にある場合を検出
2. ワークスペース内から該当するConfigMap/Secretリソースを検索
3. リソース定義（`metadata.name`）の位置へジャンプ

### 機能2: キー名からデータ定義へのジャンプ

**対応フィールド**:
- `env[].valueFrom.configMapKeyRef.key`
- `env[].valueFrom.secretKeyRef.key`
- `volumes[].configMap.items[].key`
- `volumes[].secret.items[].key`

**動作**:
1. カーソル位置がキーフィールドの値にある場合を検出
2. 同じブロック内の `name` または `secretName` フィールドを探してリソース名を特定
3. ワークスペース内から該当するConfigMap/Secretを検索
4. リソース内の `data.{key}` の位置へジャンプ

### 機能3: ホバー情報の表示

**ConfigMapKeyRef / SecretKeyRef の name にホバー**:
- リソース種類（ConfigMap / Secret）
- リソース名
- 定義ファイルのパス
- 利用可能なキー一覧（最大5件）

**ConfigMapKeyRef / SecretKeyRef の key にホバー**:
- キー名
- 値のプレビュー（Secretの場合は `***` でマスク）
- 定義ファイルのパス

## 📁 実装ファイル構成

### 新規ファイル

#### 1. `src/argo/argo-yaml-parser/configmap-features.ts`

**注意**: `argo-yaml-parser`は現在モジュール構造に分割されています。

ConfigMapとSecretのパース処理を担当する新規モジュール。

**エクスポート関数**:
```typescript
/**
 * ConfigMap/Secret参照をカーソル位置で検出
 */
export function findConfigMapReferenceAtPosition(
    document: vscode.TextDocument,
    position: vscode.Position
): ConfigMapReference | undefined;

/**
 * ワークスペース内のConfigMap/Secretを検索
 */
export function findConfigMapDefinition(
    resourceName: string,
    kind: 'ConfigMap' | 'Secret'
): Promise<ConfigMapDefinition | undefined>;

/**
 * ConfigMap/Secret内のキー定義を検索
 */
export function findConfigMapKeyDefinition(
    document: vscode.TextDocument,
    keyName: string
): KeyDefinition | undefined;
```

**`src/argo/argo-yaml-parser/index.ts`へのre-export追加**:
```typescript
export {
    findConfigMapReferenceAtPosition,
    findConfigMapDefinition,
    findConfigMapKeyDefinition
} from './configmap-features';
```

**型定義**:
```typescript
export interface ConfigMapReference {
    type: 'configMapKeyRef' | 'secretKeyRef' | 'configMapRef' | 'secretRef' | 'volumeConfigMap' | 'volumeSecret';
    referenceType: 'name' | 'key';  // 参照しているのは名前かキーか
    resourceName?: string;  // リソース名（keyの場合は同じブロックから抽出）
    keyName?: string;       // キー名（keyの場合のみ）
    kind: 'ConfigMap' | 'Secret';
    range: vscode.Range;
}

export interface ConfigMapDefinition {
    name: string;
    kind: 'ConfigMap' | 'Secret';
    uri: vscode.Uri;
    nameRange: vscode.Range;  // metadata.name の位置
    keys: string[];  // data内のキー一覧
}

export interface KeyDefinition {
    keyName: string;
    value: string;  // Secretの場合はマスクする
    uri: vscode.Uri;
    range: vscode.Range;
    aboveComment?: string;
    inlineComment?: string;
}
```

#### 2. `src/argo/configmap-indexer.ts`
ConfigMapとSecretのインデックス管理

**役割**:
- ワークスペース内のConfigMap/Secretファイルを監視
- リソース名とファイルパスのマッピングを維持
- ファイル変更時にインデックスを更新

**参考**: `argo-template-index.ts` の実装パターンを踏襲

### 既存ファイルへの変更

#### 1. `src/argo/argo-definition-provider.ts`

**追加箇所**: `provideDefinition()` メソッド内

```typescript
// ConfigMap/Secret参照をチェック
const configMapRef = findConfigMapReferenceAtPosition(document, position);
if (configMapRef) {
    if (configMapRef.referenceType === 'name') {
        // リソース名からリソース定義へジャンプ
        const definition = await this.configMapIndexer.findConfigMap(
            configMapRef.resourceName!,
            configMapRef.kind
        );
        if (definition) {
            return new vscode.Location(definition.uri, definition.nameRange);
        }
    } else if (configMapRef.referenceType === 'key' && configMapRef.resourceName) {
        // キー名からデータ定義へジャンプ
        const configMapDef = await this.configMapIndexer.findConfigMap(
            configMapRef.resourceName,
            configMapRef.kind
        );
        if (configMapDef) {
            const doc = await vscode.workspace.openTextDocument(configMapDef.uri);
            const keyDef = findConfigMapKeyDefinition(doc, configMapRef.keyName!);
            if (keyDef) {
                return new vscode.Location(keyDef.uri, keyDef.range);
            }
        }
    }
}
```

#### 2. `src/argo/argo-hover-provider/`

**注意**: `argo-hover-provider`は現在モジュール構造に分割されています。

**追加対象ファイル**: `src/argo/argo-hover-provider/index.ts`

**追加箇所**: `provideHover()` メソッド内

```typescript
// ConfigMap/Secret参照のホバー
const configMapRef = findConfigMapReferenceAtPosition(document, position);
if (configMapRef) {
    return await createConfigMapHover(configMapRef, this.configMapIndexer);
}
```

**新規ファイル**: `src/argo/argo-hover-provider/configmap-hovers.ts`

ConfigMap/Secret関連のホバー機能を専用モジュールとして作成:

```typescript
import * as vscode from 'vscode';
import { ConfigMapReference } from '../argo-types';
import { ConfigMapIndexer } from '../configmap-indexer';

/**
 * ConfigMap/Secret参照のホバー内容を生成
 */
export async function createConfigMapHover(
    configMapRef: ConfigMapReference,
    configMapIndexer: ConfigMapIndexer
): Promise<vscode.Hover> {
    const md = new vscode.MarkdownString();

    if (configMapRef.referenceType === 'name') {
        md.appendMarkdown(`**${configMapRef.kind} Reference**\n\n`);
        md.appendMarkdown(`\`${configMapRef.resourceName}\`\n\n`);

        const definition = await configMapIndexer.findConfigMap(
            configMapRef.resourceName!,
            configMapRef.kind
        );

        if (definition) {
            md.appendMarkdown(`**Available keys**:\n`);
            const keys = definition.keys.slice(0, 5);
            keys.forEach(key => md.appendMarkdown(`- \`${key}\`\n`));
            if (definition.keys.length > 5) {
                md.appendMarkdown(`- *... and ${definition.keys.length - 5} more*\n`);
            }

            const relativePath = vscode.workspace.asRelativePath(definition.uri);
            md.appendMarkdown(`\n[${relativePath}](${definition.uri.toString()})`);
        } else {
            md.appendMarkdown(`*${configMapRef.kind} not found in workspace*`);
        }
    } else if (configMapRef.referenceType === 'key') {
        // キーのホバー実装
    }

    return new vscode.Hover(md, configMapRef.range);
}
```

**index.tsへのimport追加**:
```typescript
import { createConfigMapHover } from './configmap-hovers';
```

#### 3. `src/argo/argo-types.ts`

ConfigMap関連の型定義を追加

#### 4. `src/extension.ts`

アクティベーション時にConfigMapIndexerを初期化:
```typescript
const configMapIndexer = new ConfigMapIndexer();
const argoDefinitionProvider = new ArgoDefinitionProvider(templateIndex, configMapIndexer);
const argoHoverProvider = new ArgoHoverProvider(templateIndex, configMapIndexer);
```

## 🧪 テストケース

### テスト用サンプルファイルの作成

#### `samples/argo/workflow-configmap.yaml`
```yaml
# ============================================================================
# ConfigMap/Secret参照 - 環境変数とボリューム
# ============================================================================
#
# 【テスト目的】
# - configMapKeyRef.name からConfigMap定義へのジャンプ
# - configMapKeyRef.key からConfigMapのdataキーへのジャンプ
# - secretKeyRef 参照のジャンプ
# - ボリュームマウントのConfigMap参照ジャンプ
#
# 【動作確認方法】
# 1. F5でExtension Development Hostを起動
# 2. このファイルとconfigmap-data.yamlを開く
# 3. configMapKeyRef.name の "app-config" にカーソルを置いてF12
# 4. configMapKeyRef.key の "database-url" にカーソルを置いてF12
#
# 【期待動作】
# ✅ "app-config" → configmap-data.yaml の metadata.name にジャンプ
# ✅ "database-url" → configmap-data.yaml の data.database-url にジャンプ
# ============================================================================

apiVersion: argoproj.io/v1alpha1
kind: Workflow
metadata:
  generateName: configmap-test-
  namespace: argo
spec:
  entrypoint: main
  templates:
    - name: main
      container:
        image: alpine:latest
        env:
          # ConfigMapKeyRef参照
          - name: DATABASE_URL
            valueFrom:
              configMapKeyRef:
                name: app-config      # → ConfigMap定義へジャンプ
                key: database-url     # → data.database-url へジャンプ

          - name: API_KEY
            valueFrom:
              configMapKeyRef:
                name: app-config
                key: api-endpoint

          # SecretKeyRef参照
          - name: DB_PASSWORD
            valueFrom:
              secretKeyRef:
                name: app-secrets     # → Secret定義へジャンプ
                key: db-password      # → data.db-password へジャンプ

        # envFrom参照
        envFrom:
          - configMapRef:
              name: app-config        # → ConfigMap定義へジャンプ

        volumeMounts:
          - name: config
            mountPath: /etc/config

      volumes:
        - name: config
          configMap:
            name: app-config          # → ConfigMap定義へジャンプ
            items:
              - key: config.yaml      # → data.config.yaml へジャンプ
                path: app.yaml
```

#### `samples/argo/configmap-data.yaml`
```yaml
apiVersion: v1
kind: ConfigMap
metadata:
  name: app-config
  namespace: argo
data:
  database-url: "postgresql://localhost:5432/mydb"
  api-endpoint: "https://api.example.com"
  config.yaml: |
    server:
      port: 8080
      host: 0.0.0.0

---
apiVersion: v1
kind: Secret
metadata:
  name: app-secrets
  namespace: argo
type: Opaque
data:
  db-password: cGFzc3dvcmQxMjM=  # base64: password123
```

#### Helm版: `samples/helm/templates/workflow-configmap.yaml`
Helm構文を含むバージョン（`.Values` 参照など）

### テスト手順

1. **リソース名のジャンプテスト**
   - `workflow-configmap.yaml` 23行目 `name: app-config` にカーソル → F12
   - 期待: `configmap-data.yaml` 4行目 `name: app-config` にジャンプ

2. **キー名のジャンプテスト**
   - `workflow-configmap.yaml` 24行目 `key: database-url` にカーソル → F12
   - 期待: `configmap-data.yaml` 7行目 `database-url: "..."` にジャンプ

3. **Secretのジャンプテスト**
   - `workflow-configmap.yaml` 34行目 `name: app-secrets` にカーソル → F12
   - 期待: `configmap-data.yaml` 17行目 `name: app-secrets` にジャンプ

4. **ホバーテスト**
   - `name: app-config` にホバー
   - 期待: ConfigMap情報と利用可能なキー一覧が表示される

## 📋 実装ステップ

### Phase 1: 基本構造の実装
- [x] `ConfigMapReference` 型定義を `argo-types.ts` に追加
- [x] `configmap-features.ts` を作成し、`findConfigMapReferenceAtPosition()` を実装
- [x] テスト用サンプルファイル `workflow-configmap.yaml`, `configmap-data.yaml` を作成

### Phase 2: パーサー機能の実装
- [x] `findConfigMapDefinition()` 実装 - ワークスペース内検索
- [x] `findConfigMapKeyDefinition()` 実装 - data内のキー検索
- [x] 各種参照パターンの検出ロジック実装（8パターン）

### Phase 3: インデックス機能の実装
- [x] `configmap-indexer.ts` を作成
- [x] ファイル監視とインデックス更新機能
- [x] 独立したIndexerとして実装（`ArgoTemplateIndex`とは分離）

### Phase 4: Definition Provider統合
- [x] `argo-definition-provider.ts` にConfigMap参照処理を追加
- [x] リソース名からのジャンプ機能実装
- [x] キー名からのジャンプ機能実装

### Phase 5: Hover Provider統合
- [x] `argo-hover-provider/configmap-hovers.ts` にConfigMapホバー処理を追加
- [x] リソース情報表示機能実装
- [x] キー値プレビュー機能実装（Secretはマスク）

### Phase 6: テストと検証
- [x] すべてのテストケースで動作確認（14個のテスト、すべて成功）
- [ ] Helmテンプレート内でも動作確認
- [x] エッジケース（存在しないリソース、CRLF改行、配列要素等）の確認

## ⚠️ 注意事項

### 1. Namespace対応
- ConfigMapとSecretはnamespace-scopedリソース
- 同じ名前のリソースが異なるnamespaceに存在する可能性
- Workflowの `metadata.namespace` を考慮した検索が必要

### 2. Secret値のマスク
- Secretの `data` 値はbase64エンコードされている
- ホバー表示時は `***` でマスクし、実際の値を表示しない
- ジャンプ機能は提供するが、値の表示は避ける

### 3. Helm構文対応
- ConfigMap名やキー名がHelm構文（`{{ .Values.* }}`）の場合
- 動的な値は解決できないため、ジャンプ機能は提供しない
- ホバーで「Helm template」と表示

### 4. 外部リソース
- クラスタ内のリソースは検索対象外（ワークスペース内のみ）
- 存在しないリソースへの参照は「not found」と表示

### 5. パフォーマンス
- ワークスペース全体を検索するため、大規模プロジェクトではインデックス化が重要
- ファイル変更時の増分更新を実装

## 🔄 将来の拡張可能性

1. **PersistentVolumeClaimの参照対応**
2. **Serviceの参照対応**（serviceAccountName等）
3. **クラスタリソースとの統合**（kubectl経由）
4. **補完機能**（configMapKeyRefのname/key入力時に候補表示）

## ✅ 完了条件

- [x] すべてのConfigMap/Secret参照パターンでジャンプ機能が動作
- [x] ホバー機能で適切な情報が表示される
- [x] サンプルファイルですべてのテストケースが通過
- [ ] Helmテンプレート内でも動作確認完了
- [x] コンパイルエラーなし
- [x] 既存機能に影響なし

---

## 📊 実装結果

**実装完了日**: 2026-01-25

### ✅ テスト結果

**160 passing** (元の146個 + 新規ConfigMapテスト14個)

すべてのテストが成功しました：

| テストケース | 状態 |
|------------|------|
| `configMapKeyRef.name` の検出 | ✅ |
| `configMapKeyRef.key` の検出 | ✅ |
| `secretKeyRef.name` の検出 | ✅ |
| `secretKeyRef.key` の検出 | ✅ |
| `envFrom.configMapRef.name` の検出 | ✅ |
| `envFrom.secretRef.name` の検出 | ✅ |
| `volumes[].configMap.name` の検出 | ✅ |
| `volumes[].configMap.items[].key` の検出 | ✅ |
| `volumes[].secret.secretName` の検出 | ✅ |
| `volumes[].secret.items[].key` の検出 | ✅ |
| ConfigMapキー定義の検索 | ✅ |
| Secretキー定義の検索とマスク | ✅ |
| 存在しないキーの検索 | ✅ |
| マルチラインConfigMapキーの検索 | ✅ |

### 🔧 修正した問題

#### 1. CRLF改行の対応
- **問題**: サンプルファイルがWindows形式の改行 (`\r\n`) を使用していた
- **症状**: 正規表現が `\r` に対応していないため、キー名のマッチングが失敗
- **修正**: 正規表現を `/^\s*([\w.-]+):\s*(.*?)\r?$/` に変更してCRLFに対応

#### 2. 直近親ブロックの判定
- **問題**: `isInBlock`関数が遠くのブロックも検出していた
- **症状**: `secretKeyRef`が`configMapKeyRef`として誤検出される
- **修正**: 直近の親ブロックのみをチェックするように変更し、見つかったらすぐに結果を返す

#### 3. 配列要素の`-`対応
- **問題**: `envFrom`の`- configMapRef:`パターンに未対応
- **症状**: `envFrom.configMapRef.name`が検出されない
- **修正**: 正規表現に`-?`を追加して配列要素の`-`に対応

#### 4. volume要素の分離
- **問題**: 同じ`volumes`配列内の`configMap`と`secret`が混同されていた
- **症状**: `volumes[].secret.items[].key`が`volumeConfigMap`として誤検出される
- **修正**: `findVolumeElementStart`関数を追加し、最も近いvolume要素を特定してその範囲内でのみconfigMap/secretを検索

### 📁 実装されたファイル

#### 新規ファイル
1. `src/argo/argo-yaml-parser/configmap-features.ts` (957行)
   - ConfigMap/Secret参照の検出ロジック
   - リソース定義とキー定義の検索
   - 8種類の参照パターンに対応

2. `src/argo/configmap-indexer.ts` (286行)
   - ワークスペース内のConfigMap/Secretをインデックス化
   - ファイル監視と自動更新
   - 高速検索のためのキャッシュ機能

3. `src/argo/argo-hover-provider/configmap-hovers.ts` (85行)
   - ConfigMap/Secret参照のホバー内容生成
   - リソース情報とキー一覧の表示
   - Secretの値マスク表示

4. `test/suite/argo/argo-configmap.test.ts` (154行)
   - 14個のテストケース
   - すべての参照パターンをカバー

5. `samples/argo/workflow-configmap.yaml` (80行)
   - 手動テスト用サンプルWorkflow
   - すべての参照パターンを含む

6. `samples/argo/configmap-data.yaml` (23行)
   - テスト用ConfigMapとSecret定義

#### 変更ファイル
1. `src/argo/argo-types.ts`
   - `ConfigMapReference` インターフェース追加
   - `ConfigMapDefinition` インターフェース追加
   - `KeyDefinition` インターフェース追加

2. `src/extension.ts`
   - `ConfigMapIndexer`のインポートと初期化
   - `ArgoDefinitionProvider`と`ArgoHoverProvider`にindexerを渡す

3. `src/argo/argo-definition-provider.ts`
   - ConfigMap/Secret参照からの"定義へ移動"機能を追加
   - リソース名とキー名の両方に対応

4. `src/argo/argo-hover-provider/index.ts`
   - ConfigMap/Secret参照のホバー機能を追加
   - `createConfigMapHover`関数の呼び出し

5. `src/argo/argo-yaml-parser/index.ts`
   - `configmap-features`モジュールの再エクスポート

### 🎯 実装した機能

#### 機能1: リソース名からリソース定義へのジャンプ
- `env[].valueFrom.configMapKeyRef.name` → ConfigMap定義
- `env[].valueFrom.secretKeyRef.name` → Secret定義
- `envFrom[].configMapRef.name` → ConfigMap定義
- `envFrom[].secretRef.name` → Secret定義
- `volumes[].configMap.name` → ConfigMap定義
- `volumes[].secret.secretName` → Secret定義

#### 機能2: キー名からデータ定義へのジャンプ
- `env[].valueFrom.configMapKeyRef.key` → `data.{key}`
- `env[].valueFrom.secretKeyRef.key` → `data.{key}`
- `volumes[].configMap.items[].key` → `data.{key}`
- `volumes[].secret.items[].key` → `data.{key}`

#### 機能3: ホバー情報の表示
- リソース名にホバー: リソース種類、名前、利用可能なキー一覧、ファイルパス
- キー名にホバー: キー名、値のプレビュー（Secretはマスク）、ファイルパス

### 🔍 実装の特徴

1. **CRLF改行への対応**
   - Windows環境とmacOS/Linux環境の両方で動作

2. **厳密なブロック判定**
   - 直近の親ブロックのみをチェック
   - 誤検出を防止

3. **配列要素の対応**
   - `- configMapRef:` のような配列記法に対応
   - `- key:` のような配列要素内のフィールドに対応

4. **volume要素の分離**
   - 同じvolumes配列内の複数要素を正確に識別
   - configMapとsecretの混同を防止

5. **インデックス機能**
   - ワークスペース全体を初回スキャン
   - ファイル変更を自動検出して増分更新
   - 高速な検索を実現

6. **Secretの安全性**
   - Secret値を自動的にマスク表示 (`***`)
   - base64エンコード値を表示しない

### 📈 コード品質

- **型安全性**: 完全なTypeScript型定義
- **テストカバレッジ**: 14個のテストケースで主要パスをカバー
- **コンパイル**: エラー・警告なし
- **既存機能**: 影響なし（146個のテストすべて成功）

### 🎉 結論

ConfigMap/Secret参照機能の実装が完了しました。すべての参照パターンに対応し、"定義へ移動"とホバー機能が正常に動作することが自動テストで確認されています。
