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

## 構文サポート状況

### 動作モード

この拡張機能は、ファイルの種類に応じて以下3つのパースモードを使用します：

| モード | 説明 | 対象ファイル |
|--------|------|------------|
| **YAMLモード** | YAMLパーサーを使用した構造解析 | 通常のArgo Workflows YAMLファイル |
| **Helmモード** | Helmテンプレート検出後、YAMLパーサーを使用 | Helmチャート内で`{{}}`構文を含まない部分 |
| **テキストモード** | 正規表現ベースのテキスト解析 | Helmテンプレート（`{{}}`含む）、YAMLパース失敗時のフォールバック |

**モード判定ロジ:** [argo-yaml-parser.ts:71-90](src/argo/argo-yaml-parser.ts#L71-L90), [argo-yaml-parser.ts:95-110](src/argo/argo-yaml-parser.ts#L95-L110)

### テンプレート参照

| 構文 | ジャンプ | ホバー | 対応モード | 備考 |
|------|:------:|:-----:|:----------:|------|
| `template: xxx` | ✅ | ✅ | YAML / テキスト | ローカルテンプレート |
| `templateRef.name` | ✅ | ✅ | YAML / テキスト | WorkflowTemplate/ClusterWorkflowTemplate |
| `templateRef.template` | ✅ | ✅ | YAML / テキスト | 外部テンプレート内のテンプレート名 |

### パラメータ参照

| 構文 | ジャンプ | ホバー | 対応モード | 備考 |
|------|:------:|:-----:|:----------:|------|
| `{{inputs.parameters.xxx}}` | ✅ | ✅ | テキスト | 入力パラメータ |
| `{{inputs.artifacts.xxx}}` | ✅ | ✅ | テキスト | 入力アーティファクト |
| `{{outputs.parameters.xxx}}` | ✅ | ✅ | テキスト | 出力パラメータ（同一テンプレート内） |
| `{{outputs.artifacts.xxx}}` | ✅ | ✅ | テキスト | 出力アーティファクト |
| `{{steps.xxx.outputs.parameters.yyy}}` | ✅ | ✅ | テキスト | ステップの出力パラメータ |
| `{{steps.xxx.outputs.artifacts.yyy}}` | ✅ | ✅ | テキスト | ステップの出力アーティファクト |
| `{{steps.xxx.outputs.result}}` | ✅ | ✅ | テキスト | スクリプト結果 |
| `{{tasks.xxx.outputs.parameters.yyy}}` | ✅ | ✅ | テキスト | タスクの出力パラメータ |
| `{{tasks.xxx.outputs.artifacts.yyy}}` | ✅ | ✅ | テキスト | タスクの出力アーティファクト |
| `{{tasks.xxx.outputs.result}}` | ✅ | ✅ | テキスト | スクリプト結果 |
| `{{workflow.parameters.xxx}}` | ✅ | ✅ | テキスト | ワークフローパラメータ（spec.arguments.parameters） |
| `{{workflow.outputs.parameters.xxx}}` | ❌ | ✅ | テキスト | ワークフロー出力パラメータ |
| `{{workflow.outputs.artifacts.xxx}}` | ❌ | ✅ | テキスト | ワークフロー出力アーティファクト |
| `{{workflow.name}}` | ❌ | ✅ | テキスト | ワークフロー名 |
| `{{workflow.namespace}}` | ❌ | ✅ | テキスト | ワークフロー名前空間 |
| `{{workflow.uid}}` | ❌ | ✅ | テキスト | ワークフローUID |
| `{{workflow.serviceAccountName}}` | ❌ | ✅ | テキスト | サービスアカウント名 |
| `{{workflow.creationTimestamp}}` | ❌ | ✅ | テキスト | 作成タイムスタンプ |
| `{{workflow.creationTimestamp.xxx}}` | ❌ | ✅ | テキスト | タイムスタンプフォーマット（strftime） |
| `{{workflow.duration}}` | ❌ | ✅ | テキスト | 実行時間（秒） |
| `{{workflow.priority}}` | ❌ | ✅ | テキスト | 優先度 |
| `{{workflow.status}}` | ❌ | ✅ | テキスト | ステータス（exit handlerのみ） |
| `{{workflow.mainEntrypoint}}` | ❌ | ✅ | テキスト | メインエントリポイント名 |
| `{{workflow.scheduledTime}}` | ❌ | ✅ | テキスト | スケジュール実行時刻（CronWorkflow） |
| `{{workflow.annotations.xxx}}` | ❌ | ✅ | テキスト | アノテーション値 |
| `{{workflow.labels.xxx}}` | ❌ | ✅ | テキスト | ラベル値 |
| `{{item}}` / `{{item.xxx}}` | ✅ | ✅ | テキスト | withItems/withParam ループ変数 |

### Helm テンプレート

| 構文 | ジャンプ | ホバー | 対応モード | 備考 |
|------|:------:|:-----:|:----------:|------|
| `{{ .Values.xxx }}` | ✅ | ✅ | テキスト | values.yaml の値 |
| `{{ include "xxx" . }}` | ✅ | ✅ | テキスト | ヘルパー関数 |
| `{{ template "xxx" . }}` | ✅ | ✅ | テキスト | ヘルパー関数 |
| `{{ .Release.xxx }}` | ✅ | ✅ | テキスト | リリース情報（`.Release.Name`など） |
| `{{ .Chart.xxx }}` | ❌ | ❌ | - | Chart.yaml の値 |

### その他

| 機能 | 状況 | 備考 |
|------|:----:|------|
| 診断 (Diagnostics) | ❌ | 未定義パラメータの警告など |
| 補完 (Completion) | ❌ | テンプレート名・パラメータ名の補完 |
| リネーム (Rename) | ❌ | シンボルの一括リネーム |
| 参照検索 (References) | ❌ | パラメータの使用箇所検索 |
