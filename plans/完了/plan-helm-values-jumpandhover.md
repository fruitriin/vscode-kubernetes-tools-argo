# Helm Values ジャンプ & ホバー機能

## 概要

Helmテンプレートファイル内で使用される `.Values.xxx` 参照から、同一チャート内の `values.yaml` のキー定義へジャンプし、ホバーで値を表示する機能を追加する。

## 対象パターン

### Values 参照 (ジャンプ元)

```yaml
# samples/helm/templates/workflow.yaml
apiVersion: argoproj.io/v1alpha1
kind: Workflow
metadata:
  namespace: {{ .Values.namespace }}  # ← ここで F12
spec:
  templates:
    - name: local-task
      container:
        image: {{ .Values.workflow.image.repository }}:{{ .Values.workflow.image.tag }}
```

### Values 定義 (ジャンプ先)

```yaml
# samples/helm/values.yaml
namespace: argo  # ← ここにジャンプ

workflow:
  enabled: true
  image:
    repository: alpine  # ← .Values.workflow.image.repository
    tag: latest         # ← .Values.workflow.image.tag
```

## Helm 参照パターン分析

Helm テンプレートで使用される主な変数参照パターン：

| パターン | 説明 | 優先度 |
|---------|------|--------|
| `{{ .Values.xxx }}` | values.yaml の値を参照 | **Phase 1** |
| `{{ .Values.xxx.yyy }}` | ネストした values を参照 | **Phase 1** |
| `{{ .Values.xxx \| default "yyy" }}` | パイプ付き参照 | **Phase 1** |
| `{{ include "chart.name" . }}` | 名前付きテンプレート呼び出し | Phase 2 |
| `{{ .Release.Name }}` | Release 情報 | Phase 2 |
| `{{ .Chart.Name }}` | Chart 情報 | Phase 2 |
| `{{- with .Values.xxx }}` | with スコープ内の参照 | Phase 3 |
| `{{- range .Values.list }}` | range ループ内の参照 | Phase 3 |

本計画では **Phase 1**: `.Values` 直接参照のみを対象とする。

## 現状の実装構造

### 関連ファイル

| ファイル | 役割 |
|---------|------|
| [argo-definition-provider.ts](src/argo/argo-definition-provider.ts) | DefinitionProvider 実装 |
| [argo-hover-provider.ts](src/argo/argo-hover-provider.ts) | HoverProvider 実装 |
| [argo-yaml-parser.ts](src/argo/argo-yaml-parser.ts) | YAML パース、参照検出 |
| [argo-types.ts](src/argo/argo-types.ts) | 型定義 |
| [helm-chart-indexer.ts](src/argo/helm-chart-indexer.ts) | Helm チャートのインデックス管理 |

### 既存の流れ

1. `provideDefinition()` でカーソル位置を受け取る
2. `isHelmTemplate()` で Helm テンプレートかチェック
3. パラメータ参照またはテンプレート参照を検出してジャンプ

## 実装計画

### 1. 型定義の拡張 (`argo-types.ts`)

```typescript
/**
 * Helm Values 参照の情報
 */
export interface HelmValuesReference {
    /** 参照パス (例: "workflow.image.repository") */
    path: string;
    /** パス配列 (例: ["workflow", "image", "repository"]) */
    pathParts: string[];
    /** 参照の位置 (パス部分) */
    range: vscode.Range;
}

/**
 * Helm Values 定義の情報
 */
export interface HelmValuesDefinition {
    /** キー名 */
    key: string;
    /** 完全パス */
    fullPath: string;
    /** 値 (YAML 表現) */
    value: string;
    /** 値の型 (string, number, boolean, object, array) */
    valueType: 'string' | 'number' | 'boolean' | 'object' | 'array' | 'null';
    /** 上のコメント */
    aboveComment?: string;
    /** 行末コメント */
    inlineComment?: string;
    /** 定義の位置 */
    range: vscode.Range;
    /** ファイルURI */
    uri: vscode.Uri;
}
```

### 2. Helm Values パーサー (`helm-values-parser.ts` - 新規作成)

#### 新規関数: `findHelmValuesReferenceAtPosition()`

カーソル位置が `{{ .Values.xxx }}` 内にあるか検出。

```typescript
export function findHelmValuesReferenceAtPosition(
    document: vscode.TextDocument,
    position: vscode.Position
): HelmValuesReference | undefined {
    const line = document.lineAt(position.line).text;
    const offset = position.character;

    // 正規表現: {{ .Values.path.to.key }}
    // パイプやその他のヘルパーも考慮: {{ .Values.xxx | default "yyy" }}
    const regex = /\{\{[-\s]*\.Values\.([\w.]+)/g;
    let match;
    while ((match = regex.exec(line)) !== null) {
        const fullPath = match[1];
        const pathStart = match.index + match[0].indexOf(fullPath);
        const pathEnd = pathStart + fullPath.length;

        if (offset >= pathStart && offset <= pathEnd) {
            return {
                path: fullPath,
                pathParts: fullPath.split('.'),
                range: new vscode.Range(
                    position.line, pathStart,
                    position.line, pathEnd
                )
            };
        }
    }
    return undefined;
}
```

#### 新規関数: `findValuesDefinition()`

values.yaml 内からキー定義を検索。

```typescript
export function findValuesDefinition(
    valuesDocument: vscode.TextDocument,
    pathParts: string[]
): HelmValuesDefinition | undefined {
    const text = valuesDocument.getText();
    const lines = text.split('\n');

    // YAML パスをたどって定義を見つける
    let currentIndent = 0;
    let matchedPath: string[] = [];
    let targetLine = -1;

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;

        const indent = getIndent(line);
        const keyMatch = line.match(/^(\s*)([\w-]+):\s*(.*)/);

        if (!keyMatch) continue;

        const key = keyMatch[2];
        const value = keyMatch[3].trim();

        // インデントレベルを追跡してパスを更新
        while (matchedPath.length > 0 && indent <= currentIndent) {
            matchedPath.pop();
            // 親のインデントレベルを再計算
        }

        matchedPath.push(key);
        currentIndent = indent;

        // パスが一致するか確認
        if (arraysEqual(matchedPath, pathParts)) {
            return createDefinition(valuesDocument, lines, i, key, matchedPath, value);
        }
    }

    return undefined;
}
```

#### 新規関数: `findValuesYamlForTemplate()`

Helm テンプレートファイルから対応する values.yaml を見つける。

```typescript
export async function findValuesYamlForTemplate(
    templatePath: string
): Promise<vscode.Uri | undefined> {
    // テンプレートファイルのパス: /path/to/chart/templates/xxx.yaml
    // values.yaml のパス: /path/to/chart/values.yaml
    const chartDir = findChartDirectory(templatePath);
    if (!chartDir) {
        return undefined;
    }

    const valuesPath = path.join(chartDir, 'values.yaml');
    if (await fileExists(valuesPath)) {
        return vscode.Uri.file(valuesPath);
    }

    return undefined;
}

function findChartDirectory(filePath: string): string | undefined {
    let dir = path.dirname(filePath);

    // templates ディレクトリを見つけるまで親をたどる
    while (dir !== path.dirname(dir)) {
        if (path.basename(dir) === 'templates') {
            return path.dirname(dir);  // Chart ルートディレクトリ
        }
        dir = path.dirname(dir);
    }

    return undefined;
}
```

### 3. DefinitionProvider の拡張 (`argo-definition-provider.ts`)

```typescript
import {
    findHelmValuesReferenceAtPosition,
    findValuesDefinition,
    findValuesYamlForTemplate
} from './helm-values-parser';

async provideDefinition(
    document: vscode.TextDocument,
    position: vscode.Position,
    _token: vscode.CancellationToken
): Promise<vscode.Definition | undefined> {
    // Helm テンプレートの場合、Values 参照をチェック
    if (isHelmTemplate(document)) {
        const valuesRef = findHelmValuesReferenceAtPosition(document, position);
        if (valuesRef) {
            return await this.findValuesDefinition(document, valuesRef);
        }
    }

    // 既存の処理...
}

private async findValuesDefinition(
    document: vscode.TextDocument,
    valuesRef: HelmValuesReference
): Promise<vscode.Location | undefined> {
    // 対応する values.yaml を見つける
    const valuesUri = await findValuesYamlForTemplate(document.uri.fsPath);
    if (!valuesUri) {
        return undefined;
    }

    // values.yaml を読み込んで定義を検索
    const valuesDoc = await vscode.workspace.openTextDocument(valuesUri);
    const definition = findValuesDefinition(valuesDoc, valuesRef.pathParts);

    if (definition) {
        return new vscode.Location(definition.uri, definition.range);
    }

    return undefined;
}
```

### 4. HoverProvider の拡張 (`argo-hover-provider.ts`)

```typescript
import {
    findHelmValuesReferenceAtPosition,
    findValuesDefinition,
    findValuesYamlForTemplate
} from './helm-values-parser';

async provideHover(
    document: vscode.TextDocument,
    position: vscode.Position,
    _token: vscode.CancellationToken
): Promise<vscode.Hover | undefined> {
    // Helm テンプレートの場合、Values 参照をチェック
    if (isHelmTemplate(document)) {
        const valuesRef = findHelmValuesReferenceAtPosition(document, position);
        if (valuesRef) {
            return await this.createValuesHover(document, valuesRef);
        }
    }

    // 既存の処理...
}

private async createValuesHover(
    document: vscode.TextDocument,
    valuesRef: HelmValuesReference
): Promise<vscode.Hover | undefined> {
    const valuesUri = await findValuesYamlForTemplate(document.uri.fsPath);
    if (!valuesUri) {
        return new vscode.Hover(
            new vscode.MarkdownString('⚠️ values.yaml not found'),
            valuesRef.range
        );
    }

    const valuesDoc = await vscode.workspace.openTextDocument(valuesUri);
    const definition = findValuesDefinition(valuesDoc, valuesRef.pathParts);

    const md = new vscode.MarkdownString();
    md.appendMarkdown(`**Helm Value**\n\n`);
    md.appendMarkdown(`\`.Values.${valuesRef.path}\`\n\n`);

    if (definition) {
        // コメント説明
        if (definition.aboveComment) {
            md.appendMarkdown(`${definition.aboveComment}\n\n`);
        }
        if (definition.inlineComment) {
            md.appendMarkdown(`${definition.inlineComment}\n\n`);
        }

        // 値の表示
        md.appendMarkdown(`**Value** (\`${definition.valueType}\`):\n`);
        if (definition.valueType === 'object' || definition.valueType === 'array') {
            md.appendCodeBlock(definition.value, 'yaml');
        } else {
            md.appendMarkdown(`\`${definition.value}\`\n\n`);
        }

        // 定義場所
        const relativePath = vscode.workspace.asRelativePath(definition.uri);
        const lineNumber = definition.range.start.line + 1;
        md.appendMarkdown(`\n📍 [${relativePath}:${lineNumber}](${definition.uri}#L${lineNumber})`);
    } else {
        md.appendMarkdown(`⚠️ Key not found in values.yaml`);
    }

    return new vscode.Hover(md, valuesRef.range);
}
```

### 5. テストケース

**Go to Definition (F12)**

| テストケース | 期待動作 |
|-------------|---------|
| `{{ .Values.namespace }}` でジャンプ | values.yaml の `namespace:` へジャンプ |
| `{{ .Values.workflow.image.repository }}` でジャンプ | values.yaml のネストされた `repository:` へジャンプ |
| `{{ .Values.nonexistent }}` でジャンプ | undefined を返す (ジャンプなし) |
| `{{- .Values.xxx }}` (ハイフン付き) | 正常にジャンプ |
| `{{ .Values.xxx \| default "yyy" }}` (パイプ付き) | 正常にジャンプ |

**Hover**

| テストケース | 期待動作 |
|-------------|---------|
| `{{ .Values.namespace }}` でホバー | パス、値 `argo` を表示 |
| `{{ .Values.workflow.image }}` でホバー | オブジェクト構造を YAML 形式で表示 |
| `{{ .Values.nonexistent }}` でホバー | 「Key not found」を表示 |
| コメント付きのキー | コメント説明を表示 |

### 6. サンプルファイルの更新

`samples/helm/values.yaml` にコメント付きのテストケースを追加:

```yaml
# デプロイ先の Namespace
namespace: argo  # K8s namespace

workflow:
  # ワークフローの有効/無効
  enabled: true
  image:
    # コンテナイメージ
    repository: alpine  # Docker Hub のイメージ
    tag: latest
  # CronWorkflow のスケジュール
  schedule: "0 * * * *"
  concurrencyPolicy: Replace

workflowTemplate:
  enabled: true
  templates:
    hello:
      message: "Hello from Helm!"
    whalesay:
      image: docker/whalesay:latest

clusterWorkflowTemplate:
  enabled: false
```

## 実装順序

1. [x] 動作確認用サンプルの更新 (`samples/helm/values.yaml` にコメントを追加)
2. [x] `argo-types.ts` に `HelmValuesReference`, `HelmValuesDefinition` 型を追加
3. [x] `helm-values-parser.ts` を新規作成
   - [x] `findHelmValuesReferenceAtPosition()` - カーソル位置の Values 参照を検出
   - [x] `findValuesYamlForTemplate()` - テンプレートに対応する values.yaml を検索
   - [x] `findValuesDefinition()` - values.yaml 内のキー定義を検索
   - [x] `parseYamlValue()` - 値の型と内容を解析
   - [x] `extractKeyComments()` - キーに付随するコメントを抽出
   - [x] `findAllValuesYamlForTemplate()` - すべての values ファイルを検索
4. [x] `argo-definition-provider.ts` で Values 参照の処理を追加
5. [x] `argo-hover-provider.ts` で Values 参照のホバー機能を追加
6. [x] 動作確認 (Step 1 で作成したサンプルで F12 ジャンプ・ホバーをテスト)
7. [ ] テストケースの作成 (`test/suite/helm/helm-values-provider.test.ts`) - 将来対応

## 追加実装 (2024-01-24)

- [x] 配列インデックス対応 (`{{ .Values.items[0].name }}`)
- [x] エラーハンドリング (`openTextDocument` の try-catch)
- [x] `values-*.yaml` パターン対応
- [x] `helm-utils.ts` に `findChartDirectory` を抽出（共通化）

## 技術的考慮事項

### YAML パスの追跡

YAML のネスト構造をインデントベースで追跡：

```yaml
workflow:       # indent=0, path=["workflow"]
  image:        # indent=2, path=["workflow", "image"]
    repository: # indent=4, path=["workflow", "image", "repository"]
    tag:        # indent=4, path=["workflow", "image", "tag"]
  schedule:     # indent=2, path=["workflow", "schedule"]
```

**アルゴリズム:**
1. 各行のインデントを計測
2. 現在の行のインデント ≤ 前の行のインデント → パスをポップ
3. キー名をパスにプッシュ
4. 目的のパスと一致するか確認

### ネストした値の表示

オブジェクトや配列の場合、YAML ブロックとして表示：

```markdown
**Helm Value**
`.Values.workflow.image`

**Value** (`object`):
```yaml
repository: alpine
tag: latest
```
```

### Chart ディレクトリの検出

```
/path/to/chart/
├── Chart.yaml          # Chart メタデータ (存在確認に使用可能)
├── values.yaml         # ← ジャンプ先
└── templates/
    └── workflow.yaml   # ← ジャンプ元
```

テンプレートファイルのパスから `templates/` ディレクトリを見つけ、その親を Chart ルートとする。

### エッジケース

| ケース | 対応 |
|-------|------|
| マルチドキュメント YAML (`---`) | 先頭のドキュメントのみ対象 |
| Helm 変数展開 `{{ .Values.{{ .name }} }}` | Phase 1 では対象外 |
| `with` スコープ内の `.xxx` | Phase 3 で対応 |
| `range` ループ内の `.` | Phase 3 で対応 |
| YAML アンカー `&` / エイリアス `*` | Phase 2 で対応 |
| values.yaml が複数 (`values-dev.yaml` 等) | Phase 2 で対応 |

### パフォーマンス考慮

- values.yaml は通常小さいファイルなので、毎回全文パースしても問題ない
- 大規模チャートの場合、キャッシュを検討 (HelmChartIndexer と同様)

## 将来の拡張

Phase 2:
- `include` / `template` 関数へのジャンプ (`_helpers.tpl`)
- `.Release.Name`, `.Chart.Name` 等の組み込み変数のドキュメント表示
- 複数の values ファイル対応 (`values-prod.yaml` 等)
- YAML アンカー/エイリアスの追跡

Phase 3:
- `with` / `range` スコープ内の変数解決
- `define` / `block` テンプレートへのジャンプ
- 値の自動補完 (CompletionProvider)

## 備考

- 既存の Argo パラメータジャンプ・ホバー機能と共存
- Helm テンプレートかどうかは `isHelmTemplate()` で判定済み
- Values 参照のチェックをパラメータ参照より先に行う（Helm 構文は Argo 構文と競合しない）
