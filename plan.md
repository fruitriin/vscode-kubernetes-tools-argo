# Helm templateRef "定義へ移動" 実装計画

## 目的

Helmテンプレート内のtemplateRef参照から、リテラル名を持つWorkflowTemplateへの"定義へ移動"機能を実装する。

## 現状

### 完了した実装

1. **isHelmTemplate関数** (`argo-yaml-parser.ts`)
   - languageId、ファイルパス、コンテンツでHelmテンプレートを検出
   - `/templates/`ディレクトリ内かつ`{{`を含むファイルを検出

2. **findTemplateDefinitionsByText関数** (`argo-yaml-parser.ts`)
   - テキストベースでテンプレート定義を抽出
   - kind、workflowName、templatesセクションを追跡
   - 正しいインデントレベルのテンプレート名のみマッチ

3. **extractNearestTemplateRef関数** (`argo-yaml-parser.ts`)
   - カーソルに最も近いtemplateRefブロックを検索
   - name、clusterScopeを抽出

4. **サンプルファイル**
   - `samples/helm/templates/workflow-template.yaml` に `shared-templates` WorkflowTemplate追加
   - `samples/helm/templates/workflow.yaml` に `shared-templates` への参照追加

### 解決済み ✅

**問題: インデックスに`shared-templates`が追加されない**

**原因**: `findTemplateDefinitionsByText`の`kind:`検出正規表現で、選択肢の順序が問題だった。

```typescript
// 修正前: Workflow が WorkflowTemplate より先にマッチしてしまう
/^kind:\s*['"]?(Workflow|CronWorkflow|WorkflowTemplate|ClusterWorkflowTemplate)['"]?/

// 修正後: 長いものから先にマッチさせる
/^kind:\s*['"]?(ClusterWorkflowTemplate|WorkflowTemplate|CronWorkflow|Workflow)['"]?/
```

**修正**: [argo-yaml-parser.ts:471](src/argo/argo-yaml-parser.ts#L471) で正規表現の選択肢順序を変更

## テストシナリオ

| ファイル | 操作 | 期待動作 |
|----------|------|----------|
| `workflow.yaml` (Helm) | `template: echo-message` Cmd+Click | `workflow-template.yaml`の`echo-message`にジャンプ |
| `workflow.yaml` (Helm) | `template: whalesay` Cmd+Click | ジャンプなし（Helm構文で解決不可） |
| `workflow.yaml` (Helm) | `template: local-task` Cmd+Click | 同一ファイル内の`local-task`にジャンプ |
| `workflow.yaml` (plain) | `template: hello` Cmd+Click | `workflow-template.yaml`の`hello`にジャンプ |

## ファイル構成

```
src/argo/
├── argo-types.ts              # 型定義
├── argo-definition-provider.ts # DefinitionProvider実装
├── argo-template-index.ts     # WorkflowTemplateインデックス
└── argo-yaml-parser.ts        # YAMLパース（テキストベースフォールバック含む）

samples/
├── argo/                      # プレーンYAMLサンプル
│   ├── workflow.yaml
│   ├── workflow-template.yaml # hello-world-template
│   └── cluster-workflow-template.yaml
└── helm/                      # Helmテンプレートサンプル
    └── templates/
        ├── workflow.yaml      # shared-templatesへの参照
        └── workflow-template.yaml # shared-templates (リテラル名)
```
