# Argo Workflows テンプレート参照ホバーヒント機能

## 概要

既存のコードジャンプ（Go to Definition）機能と同じ位置で、マウスホバー時にテンプレート参照の詳細情報を表示する機能を追加する。

## 現状の実装

### コードジャンプ対応箇所

1. **直接参照 (direct)**
   ```yaml
   steps:
     - - name: step1
         template: whalesay  # ← ここでホバー
   ```
   同一ファイル内の `spec.templates[].name` へジャンプ

2. **templateRef 参照**
   ```yaml
   steps:
     - - name: step1
         templateRef:
           name: my-workflow-template
           template: inner-template  # ← ここでホバー
           clusterScope: false
   ```
   ワークスペース内の `WorkflowTemplate` / `ClusterWorkflowTemplate` へジャンプ

### 関連ファイル

| ファイル | 役割 |
|---------|------|
| [argo-definition-provider.ts](src/argo/argo-definition-provider.ts) | DefinitionProvider 実装 |
| [argo-yaml-parser.ts](src/argo/argo-yaml-parser.ts) | `findTemplateReferenceAtPosition()` でカーソル位置のテンプレート参照を検出 |
| [argo-template-index.ts](src/argo/argo-template-index.ts) | ワークスペース内テンプレートのインデックス |
| [argo-types.ts](src/argo/argo-types.ts) | `TemplateReference`, `TemplateDefinition` 型定義 |
| [extension.ts](src/extension.ts:322-329) | プロバイダー登録 |

## 実装計画

### 1. ArgoHoverProvider クラスの作成

**ファイル**: `src/argo/argo-hover-provider.ts`

```typescript
import * as vscode from 'vscode';
import { findTemplateReferenceAtPosition, isArgoWorkflowDocument, isHelmTemplate } from './argo-yaml-parser';
import { ArgoTemplateIndex } from './argo-template-index';

export class ArgoHoverProvider implements vscode.HoverProvider {
    constructor(private templateIndex: ArgoTemplateIndex) {}

    async provideHover(
        document: vscode.TextDocument,
        position: vscode.Position,
        _token: vscode.CancellationToken
    ): Promise<vscode.Hover | undefined> {
        // 1. Argo Workflow ドキュメントでなければスキップ
        // 2. テンプレート参照を検出
        // 3. 参照タイプに応じたホバー内容を生成
    }
}
```

### 2. ホバー表示内容

#### 直接参照 (direct)

```markdown
**Argo Template**

`whalesay`

📍 Defined at line 42 in this file
```

ジャンプ先が見つからない場合:
```markdown
**Argo Template**

`whalesay`

⚠️ Template not found in this file
```

#### templateRef 参照

```markdown
**Argo Template Reference**

📦 **WorkflowTemplate**: `my-workflow-template`
📄 **Template**: `inner-template`

📍 [workflow-template.yaml:15](file:///.../workflow-template.yaml#L15)
```

ClusterWorkflowTemplate の場合:
```markdown
**Argo Template Reference**

🌐 **ClusterWorkflowTemplate**: `shared-templates`
📄 **Template**: `inner-template`

📍 [cluster-workflow-template.yaml:22](file:///.../cluster-workflow-template.yaml#L22)
```

ジャンプ先が見つからない場合:
```markdown
**Argo Template Reference**

📦 **WorkflowTemplate**: `my-workflow-template`
📄 **Template**: `inner-template`

⚠️ Template not found in workspace
```

### 3. extension.ts への登録

```typescript
import { ArgoHoverProvider } from './argo/argo-hover-provider';

// ... 既存のコード ...

const argoHoverProvider = new ArgoHoverProvider(argoTemplateIndex);

const subscriptions = [
    // ... 既存の subscriptions ...

    // Argo Workflow template hover provider
    vscode.languages.registerHoverProvider(
        { language: 'yaml', scheme: 'file' },
        argoHoverProvider
    ),
    vscode.languages.registerHoverProvider(
        { language: 'helm', scheme: 'file' },
        argoHoverProvider
    ),
];
```

### 4. テストケース

**ファイル**: `test/suite/argo/argo-hover-provider.test.ts`

| テストケース | 内容 |
|-------------|------|
| 直接参照でホバー | template名にホバーでテンプレート情報が表示される |
| templateRefでホバー | template名にホバーでWorkflowTemplate情報が表示される |
| ClusterWorkflowTemplateでホバー | clusterScope: true の場合の表示確認 |
| 未定義テンプレート | 警告メッセージが表示される |
| 非Argoドキュメント | ホバーが表示されない |

## 実装順序

1. [x] `src/argo/argo-hover-provider.ts` を作成
2. [x] `provideHover` メソッドの基本実装
3. [x] 直接参照のホバー内容生成
4. [x] templateRef のホバー内容生成
5. [x] extension.ts に登録
6. [x] テストケースの作成
7. [ ] samples ディレクトリで動作確認

## 備考

- 既存の `findTemplateReferenceAtPosition()` を再利用するため、コードジャンプと同じ位置でホバーが動作する
- `ArgoTemplateIndex` を共有するため、インデックスの再構築は不要
- Helm テンプレートファイルでも動作する（既存のテキストベースパーサーを利用）