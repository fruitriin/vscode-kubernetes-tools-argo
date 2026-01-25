# Argo Workflows Support

このフォークは [vscode-kubernetes-tools](https://github.com/vscode-kubernetes-tools/vscode-kubernetes-tools) に Argo Workflows のサポートを追加したものです。

## 機能

### テンプレート参照ナビゲーション

Argo Workflows のテンプレート参照で「定義へ移動」(F12) とホバーが使用できます。

#### ローカルテンプレート参照
```yaml
steps:
  - - name: step1
      template: my-template  # ← Ctrl+Click または F12 で定義へジャンプ
```

#### templateRef (WorkflowTemplate/ClusterWorkflowTemplate)
```yaml
steps:
  - - name: step1
      templateRef:
        name: my-workflow-template  # ← 定義へジャンプ
        template: some-template
```

### パラメータ参照ナビゲーション

#### inputs.parameters
```yaml
container:
  args:
    - "{{inputs.parameters.message}}"  # ← パラメータ定義へジャンプ
```

#### outputs.parameters
```yaml
script:
  source: |
    echo "{{outputs.parameters.result}}"  # ← outputs 定義へジャンプ
```

#### steps/tasks の出力パラメータ
```yaml
arguments:
  parameters:
    - name: data
      value: "{{steps.generate.outputs.parameters.result}}"  # ← ステップのテンプレートの outputs へジャンプ
```

```yaml
arguments:
  parameters:
    - name: data
      value: "{{tasks.generate.outputs.parameters.result}}"  # ← タスクのテンプレートの outputs へジャンプ
```

### ConfigMap/Secret参照ナビゲーション

環境変数やボリュームマウントでのConfigMap/Secret参照をサポートしています。

#### configMapKeyRef / secretKeyRef
```yaml
env:
  - name: DATABASE_URL
    valueFrom:
      configMapKeyRef:
        name: app-config      # ← ConfigMap定義へジャンプ
        key: database-url     # ← data.database-url へジャンプ
  - name: DB_PASSWORD
    valueFrom:
      secretKeyRef:
        name: app-secrets     # ← Secret定義へジャンプ
        key: db-password      # ← data.db-password へジャンプ（値はマスク表示）
```

#### envFrom
```yaml
envFrom:
  - configMapRef:
      name: app-config        # ← ConfigMap定義へジャンプ
  - secretRef:
      name: app-secrets       # ← Secret定義へジャンプ
```

#### volumes
```yaml
volumes:
  - name: config
    configMap:
      name: app-config        # ← ConfigMap定義へジャンプ
      items:
        - key: config.yaml    # ← data.config.yaml へジャンプ
          path: app.yaml
  - name: secrets
    secret:
      secretName: app-secrets # ← Secret定義へジャンプ
      items:
        - key: db-password    # ← data.db-password へジャンプ
          path: password.txt
```

### Helm テンプレートサポート

Helm チャート形式の Argo Workflows もサポートしています。

#### Values 参照
```yaml
metadata:
  name: {{ .Values.workflow.name }}  # ← values.yaml の定義へジャンプ
```

#### include/template 参照
```yaml
metadata:
  labels:
    {{- include "mychart.labels" . | nindent 4 }}  # ← _helpers.tpl の定義へジャンプ
```

## 対応リソース

- Workflow
- WorkflowTemplate
- ClusterWorkflowTemplate
- CronWorkflow

## インストール

```bash
# ビルド
npm install
npm run compile

# VSIX パッケージ作成
npm run package

# VS Code にインストール
code --install-extension vscode-kubernetes-tools-argo-*.vsix
```

## 使い方

1. Argo Workflow の YAML ファイルを開く
2. テンプレート名やパラメータ参照にカーソルを合わせる
3. `F12` または `Ctrl+Click` で定義へジャンプ
4. ホバーで定義の詳細を確認

## 制限事項

- 外部ファイル（別の WorkflowTemplate など）へのジャンプは同一ワークスペース内に限る
- Helm テンプレートの `{{...}}` 内の Argo 構文は部分的にサポート
- ConfigMap/Secret の参照は同一ワークスペース内のYAMLファイルのみ対象（クラスタ内リソースは未対応）
- ConfigMap/Secret 名が Helm 構文（`{{ .Values.* }}`）の場合は動的解決不可

## 構文サポート状況

### 動作モード

この拡張機能は、ファイルの種類に応じて以下3つのパースモードを使用します：

| モード | 説明 | 対象ファイル |
|--------|------|------------|
| ⭐ **YAMLモード** | YAMLパーサーを使用した構造解析 | 通常のArgo Workflows YAMLファイル |
| ✨ **Helmモード** | Helmテンプレート検出後、YAMLパーサーを使用 | Helmチャート内で`{{}}`構文を含まない部分 |
| 📝 **テキストモード** | 正規表現ベースのテキスト解析 | Helmテンプレート（`{{}}`含む）、YAMLパース失敗時のフォールバック |

**モード判定ロジ:** [argo-yaml-parser.ts:71-90](src/argo/argo-yaml-parser.ts#L71-L90), [argo-yaml-parser.ts:95-110](src/argo/argo-yaml-parser.ts#L95-L110)

### テンプレート参照

| 構文 | ジャンプ | ホバー | 対応モード | 備考 |
|------|:------:|:-----:|:----------:|------|
| `template: xxx` | ✅ | ✅ | ⭐📝 | ローカルテンプレート |
| `templateRef.name` | ✅ | ✅ | ⭐📝 | WorkflowTemplate/ClusterWorkflowTemplate |
| `templateRef.template` | ✅ | ✅ | ⭐📝 | 外部テンプレート内のテンプレート名 |

### パラメータ参照

| 構文 | ジャンプ | ホバー | 対応モード | 備考 |
|------|:------:|:-----:|:----------:|------|
| `{{inputs.parameters.xxx}}` | ✅ | ✅ | 📝 | 入力パラメータ |
| `{{inputs.artifacts.xxx}}` | ✅ | ✅ | 📝 | 入力アーティファクト |
| `{{outputs.parameters.xxx}}` | ✅ | ✅ | 📝 | 出力パラメータ（同一テンプレート内） |
| `{{outputs.artifacts.xxx}}` | ✅ | ✅ | 📝 | 出力アーティファクト |
| `{{steps.xxx.outputs.parameters.yyy}}` | ✅ | ✅ | 📝 | ステップの出力パラメータ |
| `{{steps.xxx.outputs.artifacts.yyy}}` | ✅ | ✅ | 📝 | ステップの出力アーティファクト |
| `{{steps.xxx.outputs.result}}` | ✅ | ✅ | 📝 | スクリプト結果 |
| `{{tasks.xxx.outputs.parameters.yyy}}` | ✅ | ✅ | 📝 | タスクの出力パラメータ |
| `{{tasks.xxx.outputs.artifacts.yyy}}` | ✅ | ✅ | 📝 | タスクの出力アーティファクト |
| `{{tasks.xxx.outputs.result}}` | ✅ | ✅ | 📝 | スクリプト結果 |
| `{{workflow.parameters.xxx}}` | ✅ | ✅ | 📝 | ワークフローパラメータ（spec.arguments.parameters） |
| `{{workflow.outputs.parameters.xxx}}` | ❌ | ✅ | 📝 | ワークフロー出力パラメータ |
| `{{workflow.outputs.artifacts.xxx}}` | ❌ | ✅ | 📝 | ワークフロー出力アーティファクト |
| `{{workflow.name}}` | ❌ | ✅ | 📝 | ワークフロー名 |
| `{{workflow.namespace}}` | ❌ | ✅ | 📝 | ワークフロー名前空間 |
| `{{workflow.uid}}` | ❌ | ✅ | 📝 | ワークフローUID |
| `{{workflow.serviceAccountName}}` | ❌ | ✅ | 📝 | サービスアカウント名 |
| `{{workflow.creationTimestamp}}` | ❌ | ✅ | 📝 | 作成タイムスタンプ |
| `{{workflow.creationTimestamp.xxx}}` | ❌ | ✅ | 📝 | タイムスタンプフォーマット（strftime） |
| `{{workflow.duration}}` | ❌ | ✅ | 📝 | 実行時間（秒） |
| `{{workflow.priority}}` | ❌ | ✅ | 📝 | 優先度 |
| `{{workflow.status}}` | ❌ | ✅ | 📝 | ステータス（exit handlerのみ） |
| `{{workflow.mainEntrypoint}}` | ❌ | ✅ | 📝 | メインエントリポイント名 |
| `{{workflow.scheduledTime}}` | ❌ | ✅ | 📝 | スケジュール実行時刻（CronWorkflow） |
| `{{workflow.annotations.xxx}}` | ❌ | ✅ | 📝 | アノテーション値 |
| `{{workflow.labels.xxx}}` | ❌ | ✅ | 📝 | ラベル値 |
| `{{item}}` / `{{item.xxx}}` | ✅ | ✅ | 📝 | withItems/withParam ループ変数 |

### ConfigMap/Secret参照

| 構文 | ジャンプ | ホバー | 対応モード | 備考 |
|------|:------:|:-----:|:----------:|------|
| `env[].valueFrom.configMapKeyRef.name` | ✅ | ✅ | ⭐📝 | ConfigMapリソース名 |
| `env[].valueFrom.configMapKeyRef.key` | ✅ | ✅ | ⭐📝 | ConfigMap内のdataキー |
| `env[].valueFrom.secretKeyRef.name` | ✅ | ✅ | ⭐📝 | Secretリソース名 |
| `env[].valueFrom.secretKeyRef.key` | ✅ | ✅ | ⭐📝 | Secret内のdataキー（値はマスク表示） |
| `envFrom[].configMapRef.name` | ✅ | ✅ | ⭐📝 | envFromでのConfigMap参照 |
| `envFrom[].secretRef.name` | ✅ | ✅ | ⭐📝 | envFromでのSecret参照 |
| `volumes[].configMap.name` | ✅ | ✅ | ⭐📝 | ボリュームマウントのConfigMap |
| `volumes[].configMap.items[].key` | ✅ | ✅ | ⭐📝 | マウントするConfigMapキー |
| `volumes[].secret.secretName` | ✅ | ✅ | ⭐📝 | ボリュームマウントのSecret |
| `volumes[].secret.items[].key` | ✅ | ✅ | ⭐📝 | マウントするSecretキー（値はマスク表示） |

### Helm テンプレート

| 構文 | ジャンプ | ホバー | 対応モード | 備考 |
|------|:------:|:-----:|:----------:|------|
| `{{ .Values.xxx }}` | ✅ | ✅ | 📝 | values.yaml の値 |
| `{{ include "xxx" . }}` | ✅ | ✅ | 📝 | ヘルパー関数 |
| `{{ template "xxx" . }}` | ✅ | ✅ | 📝 | ヘルパー関数 |
| `{{ .Release.xxx }}` | ✅ | ✅ | 📝 | リリース情報（`.Release.Name`など） |
| `{{ .Chart.xxx }}` | ❌ | ❌ | - | Chart.yaml の値 |

### その他

| 機能 | 状況 | 備考 |
|------|:----:|------|
| 診断 (Diagnostics) | ❌ | 未定義パラメータの警告など |
| 補完 (Completion) | ❌ | テンプレート名・パラメータ名の補完 |
| リネーム (Rename) | ❌ | シンボルの一括リネーム |
| 参照検索 (References) | ❌ | パラメータの使用箇所検索 |
