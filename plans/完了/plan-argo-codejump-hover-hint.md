# Argo Workflow YAML 対応: vscode-kubernetes-tools Fork 戦略

## 方針
- **vscode-kubernetes-tools を Fork して直接機能追加**
- 本家へのマージは目指さない（野良Fork）
- 身内配布用にVSIXパッケージを作成

## 目標機能
1. **template へのジャンプ**: `spec.templates[].name` で定義したテンプレートへ Ctrl+Click でジャンプ
2. **templateRef へのジャンプ**:
   - 同一ファイル内の WorkflowTemplate への参照
   - ワークスペース内の WorkflowTemplate/ClusterWorkflowTemplate への参照

---

## 既存インフラの活用

### 再利用できるコンポーネント

| コンポーネント | ファイル | 用途 |
|--------------|---------|------|
| YAML Locator | `src/yaml-support/yaml-locator.ts` | YAML位置特定 |
| YAML Node 型定義 | `src/yaml-support/yaml-locator.ts` | YamlNode, YamlMap等 |
| Symbol Provider | `src/yaml-support/jsonalike-symbol-provider.ts` | シンボル抽出ロジック |
| Link Provider パターン | `src/kuberesources.linkprovider.ts` | DocumentLink実装例 |

### 依存ライブラリ（既にインストール済み）
- `yaml-ast-parser` - 位置情報付きYAML解析
- `node-yaml-parser` - YAML文書解析
- `lodash` - ユーティリティ

---

## 実装計画

### ファイル構成

```
src/
├── argo/                              # 新規ディレクトリ
│   ├── argo-definition-provider.ts    # DefinitionProvider実装
│   ├── argo-template-index.ts         # ワークスペース内テンプレートインデックス
│   ├── argo-yaml-parser.ts            # Argo YAML解析ユーティリティ
│   └── argo-types.ts                  # 型定義
├── extension.ts                       # プロバイダー登録を追加
└── ...
```

### Phase 1: 同一ファイル内 template ジャンプ

#### 1.1 型定義 (`src/argo/argo-types.ts`)

```typescript
import * as vscode from 'vscode';

export type ArgoWorkflowKind =
  | 'Workflow'
  | 'CronWorkflow'
  | 'WorkflowTemplate'
  | 'ClusterWorkflowTemplate';

export interface TemplateDefinition {
  name: string;
  range: vscode.Range;
  uri: vscode.Uri;
  kind: ArgoWorkflowKind;
  workflowName?: string;  // WorkflowTemplate の場合のメタデータ名
}

export interface TemplateReference {
  type: 'direct' | 'templateRef';
  templateName: string;
  // templateRef の場合のみ
  workflowTemplateName?: string;
  clusterScope?: boolean;
  range: vscode.Range;
}
```

#### 1.2 YAML解析 (`src/argo/argo-yaml-parser.ts`)

```typescript
import * as vscode from 'vscode';
import * as yl from '../yaml-support/yaml-locator';
import { TemplateDefinition, TemplateReference, ArgoWorkflowKind } from './argo-types';

const ARGO_API_GROUP = 'argoproj.io';
const ARGO_WORKFLOW_KINDS: ArgoWorkflowKind[] = [
  'Workflow', 'CronWorkflow', 'WorkflowTemplate', 'ClusterWorkflowTemplate'
];

export function isArgoWorkflowDocument(document: vscode.TextDocument): boolean {
  const yamlDocs = yl.yamlLocator.getYamlDocuments(document);
  return yamlDocs.some(doc => isArgoWorkflowNode(doc.nodes[0]));
}

function isArgoWorkflowNode(node: yl.YamlNode): boolean {
  if (!yl.isMapping(node)) return false;

  let apiVersion: string | undefined;
  let kind: string | undefined;

  for (const mapping of node.mappings) {
    if (mapping.key.raw === 'apiVersion') {
      apiVersion = mapping.value.raw;
    } else if (mapping.key.raw === 'kind') {
      kind = mapping.value.raw;
    }
  }

  return apiVersion?.startsWith(ARGO_API_GROUP) &&
         ARGO_WORKFLOW_KINDS.includes(kind as ArgoWorkflowKind);
}

export function findTemplateDefinitions(
  document: vscode.TextDocument
): TemplateDefinition[] {
  const definitions: TemplateDefinition[] = [];
  const yamlDocs = yl.yamlLocator.getYamlDocuments(document);

  for (const yamlDoc of yamlDocs) {
    for (const rootNode of yamlDoc.nodes) {
      if (!yl.isMapping(rootNode)) continue;

      const kind = getFieldValue(rootNode, 'kind') as ArgoWorkflowKind;
      const workflowName = getNestedFieldValue(rootNode, ['metadata', 'name']);
      const templatesNode = findTemplatesNode(rootNode);

      if (templatesNode && yl.isSequence(templatesNode)) {
        for (const templateNode of templatesNode.items) {
          if (!yl.isMapping(templateNode)) continue;

          const nameMapping = templateNode.mappings.find(m => m.key.raw === 'name');
          if (nameMapping) {
            definitions.push({
              name: nameMapping.value.raw,
              range: new vscode.Range(
                document.positionAt(nameMapping.value.startPosition),
                document.positionAt(nameMapping.value.endPosition)
              ),
              uri: document.uri,
              kind,
              workflowName
            });
          }
        }
      }
    }
  }

  return definitions;
}

export function findTemplateReferenceAtPosition(
  document: vscode.TextDocument,
  position: vscode.Position
): TemplateReference | undefined {
  const matched = yl.yamlLocator.getMatchedElement(document, position);
  if (!matched) return undefined;

  const node = matched.matchedNode;
  if (!yl.isMappingItem(node)) return undefined;

  // パターン1: template: xxx
  if (node.key.raw === 'template' && !isInsideTemplateRef(node)) {
    return {
      type: 'direct',
      templateName: node.value.raw,
      range: new vscode.Range(
        document.positionAt(node.value.startPosition),
        document.positionAt(node.value.endPosition)
      )
    };
  }

  // パターン2: templateRef 内
  if (isInsideTemplateRef(node)) {
    return parseTemplateRef(document, node);
  }

  return undefined;
}

function isInsideTemplateRef(node: yl.YamlNode): boolean {
  let current = node.parent;
  while (current) {
    if (yl.isMappingItem(current) && current.key.raw === 'templateRef') {
      return true;
    }
    current = current.parent;
  }
  return false;
}

function parseTemplateRef(
  document: vscode.TextDocument,
  node: yl.YamlMappingItem
): TemplateReference | undefined {
  // templateRef の親ノードを取得
  let templateRefNode = node.parent;
  while (templateRefNode &&
         !(yl.isMappingItem(templateRefNode) && templateRefNode.key.raw === 'templateRef')) {
    templateRefNode = templateRefNode.parent;
  }

  if (!templateRefNode || !yl.isMappingItem(templateRefNode)) return undefined;

  const refMapping = templateRefNode.value;
  if (!yl.isMapping(refMapping)) return undefined;

  let name: string | undefined;
  let template: string | undefined;
  let clusterScope = false;

  for (const mapping of refMapping.mappings) {
    switch (mapping.key.raw) {
      case 'name': name = mapping.value.raw; break;
      case 'template': template = mapping.value.raw; break;
      case 'clusterScope': clusterScope = mapping.value.raw === 'true'; break;
    }
  }

  if (!name || !template) return undefined;

  return {
    type: 'templateRef',
    templateName: template,
    workflowTemplateName: name,
    clusterScope,
    range: new vscode.Range(
      document.positionAt(node.value.startPosition),
      document.positionAt(node.value.endPosition)
    )
  };
}

// ヘルパー関数
function getFieldValue(node: yl.YamlMap, key: string): string | undefined {
  const mapping = node.mappings.find(m => m.key.raw === key);
  return mapping?.value.raw;
}

function getNestedFieldValue(node: yl.YamlMap, keys: string[]): string | undefined {
  let current: yl.YamlNode = node;
  for (const key of keys) {
    if (!yl.isMapping(current)) return undefined;
    const mapping = current.mappings.find(m => m.key.raw === key);
    if (!mapping) return undefined;
    current = mapping.value;
  }
  return current.raw;
}

function findTemplatesNode(root: yl.YamlMap): yl.YamlNode | undefined {
  // spec.templates を探す
  const specMapping = root.mappings.find(m => m.key.raw === 'spec');
  if (!specMapping || !yl.isMapping(specMapping.value)) return undefined;

  const templatesMapping = specMapping.value.mappings.find(m => m.key.raw === 'templates');
  return templatesMapping?.value;
}
```

#### 1.3 DefinitionProvider (`src/argo/argo-definition-provider.ts`)

```typescript
import * as vscode from 'vscode';
import {
  isArgoWorkflowDocument,
  findTemplateDefinitions,
  findTemplateReferenceAtPosition
} from './argo-yaml-parser';
import { ArgoTemplateIndex } from './argo-template-index';

export class ArgoDefinitionProvider implements vscode.DefinitionProvider {
  constructor(private templateIndex: ArgoTemplateIndex) {}

  async provideDefinition(
    document: vscode.TextDocument,
    position: vscode.Position,
    _token: vscode.CancellationToken
  ): Promise<vscode.Definition | undefined> {
    if (!isArgoWorkflowDocument(document)) {
      return undefined;
    }

    const reference = findTemplateReferenceAtPosition(document, position);
    if (!reference) return undefined;

    // 直接参照: 同一ファイル内のtemplateを検索
    if (reference.type === 'direct') {
      const definitions = findTemplateDefinitions(document);
      const target = definitions.find(d => d.name === reference.templateName);
      if (target) {
        return new vscode.Location(target.uri, target.range);
      }
    }

    // templateRef: ワークスペース内のWorkflowTemplateを検索
    if (reference.type === 'templateRef' && reference.workflowTemplateName) {
      const template = await this.templateIndex.findTemplate(
        reference.workflowTemplateName,
        reference.templateName,
        reference.clusterScope ?? false
      );
      if (template) {
        return new vscode.Location(template.uri, template.range);
      }
    }

    return undefined;
  }
}
```

### Phase 2: ワークスペース内 templateRef 解決

#### 2.1 テンプレートインデックス (`src/argo/argo-template-index.ts`)

```typescript
import * as vscode from 'vscode';
import { TemplateDefinition, ArgoWorkflowKind } from './argo-types';
import { isArgoWorkflowDocument, findTemplateDefinitions } from './argo-yaml-parser';

interface IndexedWorkflowTemplate {
  name: string;
  kind: ArgoWorkflowKind;
  uri: vscode.Uri;
  templates: Map<string, TemplateDefinition>;
}

export class ArgoTemplateIndex implements vscode.Disposable {
  private index: Map<string, IndexedWorkflowTemplate> = new Map();
  private watcher: vscode.FileSystemWatcher;
  private disposables: vscode.Disposable[] = [];

  constructor() {
    this.watcher = vscode.workspace.createFileSystemWatcher('**/*.{yaml,yml}');

    this.disposables.push(
      this.watcher.onDidChange(uri => this.updateFile(uri)),
      this.watcher.onDidCreate(uri => this.indexFile(uri)),
      this.watcher.onDidDelete(uri => this.removeFile(uri)),
      this.watcher
    );
  }

  async initialize(): Promise<void> {
    const files = await vscode.workspace.findFiles('**/*.{yaml,yml}', '**/node_modules/**');
    await Promise.all(files.map(uri => this.indexFile(uri)));
  }

  private async indexFile(uri: vscode.Uri): Promise<void> {
    try {
      const document = await vscode.workspace.openTextDocument(uri);
      if (!isArgoWorkflowDocument(document)) return;

      const definitions = findTemplateDefinitions(document);

      // WorkflowTemplate/ClusterWorkflowTemplate のみインデックス
      for (const def of definitions) {
        if (def.kind === 'WorkflowTemplate' || def.kind === 'ClusterWorkflowTemplate') {
          const key = this.makeKey(def.workflowName ?? '', def.kind);

          let indexed = this.index.get(key);
          if (!indexed) {
            indexed = {
              name: def.workflowName ?? '',
              kind: def.kind,
              uri: def.uri,
              templates: new Map()
            };
            this.index.set(key, indexed);
          }

          indexed.templates.set(def.name, def);
        }
      }
    } catch (e) {
      // ファイル読み込みエラーは無視
    }
  }

  private async updateFile(uri: vscode.Uri): Promise<void> {
    this.removeFile(uri);
    await this.indexFile(uri);
  }

  private removeFile(uri: vscode.Uri): void {
    const uriStr = uri.toString();
    for (const [key, indexed] of this.index.entries()) {
      if (indexed.uri.toString() === uriStr) {
        this.index.delete(key);
      }
    }
  }

  async findTemplate(
    workflowTemplateName: string,
    templateName: string,
    clusterScope: boolean
  ): Promise<TemplateDefinition | undefined> {
    const kind: ArgoWorkflowKind = clusterScope ? 'ClusterWorkflowTemplate' : 'WorkflowTemplate';
    const key = this.makeKey(workflowTemplateName, kind);

    const indexed = this.index.get(key);
    if (!indexed) return undefined;

    return indexed.templates.get(templateName);
  }

  private makeKey(name: string, kind: ArgoWorkflowKind): string {
    return `${kind}:${name}`;
  }

  dispose(): void {
    this.disposables.forEach(d => d.dispose());
  }
}
```

### Phase 3: extension.ts への統合

```typescript
// src/extension.ts に追加

import { ArgoDefinitionProvider } from './argo/argo-definition-provider';
import { ArgoTemplateIndex } from './argo/argo-template-index';

// activate() 内に追加
const argoTemplateIndex = new ArgoTemplateIndex();
await argoTemplateIndex.initialize();

const argoDefinitionProvider = new ArgoDefinitionProvider(argoTemplateIndex);

// subscriptions に追加
subscriptions.push(
  vscode.languages.registerDefinitionProvider(
    { language: 'yaml', scheme: 'file' },
    argoDefinitionProvider
  ),
  argoTemplateIndex
);
```

---

## ビルドと配布

### ビルド手順

```bash
cd vscode-kubernetes-tools

# 依存インストール
npm install

# ビルド
npm run compile

# VSIXパッケージ作成
npm run package
# または
npx vsce package
```

### 生成物
- `vscode-kubernetes-tools-X.X.X.vsix`

### インストール方法（身内向け）

```bash
# CLI からインストール
code --install-extension vscode-kubernetes-tools-X.X.X.vsix

# または VSCode UI から
# Extensions → ... → Install from VSIX...
```

### package.json の変更

```json
{
  "name": "vscode-kubernetes-tools-argo",
  "displayName": "Kubernetes (with Argo Workflows Support)",
  "version": "1.3.29-argo.1",
  "publisher": "your-team-name",
  // ...
}
```

---

## 開発ワークフロー

### 1. Fork のセットアップ

```bash
# すでにクローン済み
cd /Users/riin/workspace/argo-workflows/vscode-kubernetes-tools

# upstream の設定（本家の更新を取り込む用）
git remote add upstream https://github.com/vscode-kubernetes-tools/vscode-kubernetes-tools.git

# 開発ブランチ作成
git checkout -b feature/argo-workflow-support
```

### 2. 本家からの更新取り込み

```bash
git fetch upstream
git merge upstream/master
# コンフリクト解消
```

### 3. デバッグ実行

```bash
# VSCode で開いて F5 でデバッグ実行
code .
```

---

## テスト計画

### 手動テストケース

| ケース | 期待動作 |
|--------|---------|
| Workflow 内 `template: xxx` で Ctrl+Click | 同一ファイル内の template 定義へジャンプ |
| `templateRef.name` で Ctrl+Click | ワークスペース内の WorkflowTemplate へジャンプ |
| `templateRef.template` で Ctrl+Click | WorkflowTemplate 内の該当 template へジャンプ |
| `clusterScope: true` の templateRef | ClusterWorkflowTemplate を検索 |
| 存在しない template 参照 | ジャンプしない（何も起きない） |
| Argo 以外の YAML | 既存動作に影響なし |

### テストファイル配置

```
mywork/
├── workflow-templates.yaml        # WorkflowTemplate 定義
├── cluster-workflow-templates.yaml # ClusterWorkflowTemplate 定義
├── workflows-with-templateref.yaml # 参照を含む Workflow
└── test-workflows.yaml            # 直接 template 参照
```

---

## 今後の拡張案（オプション）

1. **DocumentSymbolProvider**: Workflow 内のテンプレートをアウトラインに表示
2. **CodeLens**: テンプレート定義に参照カウントを表示
3. **HoverProvider**: templateRef にホバーで定義をプレビュー
4. **DiagnosticProvider**: 存在しないテンプレート参照をエラー表示

---

## 実装チェックリスト

- [ ] `src/argo/` ディレクトリ作成
- [ ] `argo-types.ts` 実装
- [ ] `argo-yaml-parser.ts` 実装
- [ ] `argo-template-index.ts` 実装
- [ ] `argo-definition-provider.ts` 実装
- [ ] `extension.ts` に統合
- [ ] package.json のバージョン/名前変更
- [ ] ビルド確認
- [ ] 手動テスト
- [ ] VSIX パッケージ作成
