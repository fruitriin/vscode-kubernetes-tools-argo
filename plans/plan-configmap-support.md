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
- [ ] `ConfigMapReference` 型定義を `argo-types.ts` に追加
- [ ] `configmap-parser.ts` を作成し、`findConfigMapReferenceAtPosition()` を実装
- [ ] テスト用サンプルファイル `workflow-configmap.yaml`, `configmap-data.yaml` を作成

### Phase 2: パーサー機能の実装
- [ ] `findConfigMapDefinition()` 実装 - ワークスペース内検索
- [ ] `findConfigMapKeyDefinition()` 実装 - data内のキー検索
- [ ] 各種参照パターンの検出ロジック実装

### Phase 3: インデックス機能の実装
- [ ] `configmap-indexer.ts` を作成
- [ ] ファイル監視とインデックス更新機能
- [ ] `ArgoTemplateIndex` との統合または独立したIndexerとして実装

### Phase 4: Definition Provider統合
- [ ] `argo-definition-provider.ts` にConfigMap参照処理を追加
- [ ] リソース名からのジャンプ機能実装
- [ ] キー名からのジャンプ機能実装

### Phase 5: Hover Provider統合
- [ ] `argo-hover-provider.ts` にConfigMapホバー処理を追加
- [ ] リソース情報表示機能実装
- [ ] キー値プレビュー機能実装（Secretはマスク）

### Phase 6: テストと検証
- [ ] すべてのテストケースで動作確認
- [ ] Helmテンプレート内でも動作確認
- [ ] エッジケース（存在しないリソース、複数namespace等）の確認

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

- [ ] すべてのConfigMap/Secret参照パターンでジャンプ機能が動作
- [ ] ホバー機能で適切な情報が表示される
- [ ] サンプルファイルですべてのテストケースが通過
- [ ] Helmテンプレート内でも動作確認完了
- [ ] コンパイルエラーなし
- [ ] 既存機能に影響なし
