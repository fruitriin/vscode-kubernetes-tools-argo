# Helm include/template ジャンプ & ホバー機能

## 概要

Helmテンプレートファイル内で使用される `include` / `template` 関数から、`_helpers.tpl` 等で定義された名前付きテンプレートへジャンプし、ホバーでテンプレート内容を表示する機能を追加する。

## 対象パターン

### include/template 参照 (ジャンプ元)

```yaml
# samples/helm/templates/workflow.yaml
metadata:
  generateName: {{ include "argo-workflow-sample.fullname" . }}-  # ← ここで F12
  labels:
    {{- include "argo-workflow-sample.labels" . | nindent 4 }}    # ← パイプ付き
```

### define 定義 (ジャンプ先)

```gotpl
# samples/helm/templates/_helpers.tpl
{{/*
Create a default fully qualified app name.
*/}}
{{- define "argo-workflow-sample.fullname" -}}   # ← ここにジャンプ
{{- if .Values.fullnameOverride }}
...
{{- end }}
```

## Helm テンプレート関数パターン

| パターン | 説明 | 優先度 |
|---------|------|--------|
| `{{ include "name" . }}` | 名前付きテンプレート呼び出し (出力を返す) | **Phase 1** |
| `{{ template "name" . }}` | 名前付きテンプレート呼び出し (直接出力) | **Phase 1** |
| `{{- include "name" . \| nindent 4 }}` | パイプ付き呼び出し | **Phase 1** |
| `{{ include "name" $scope }}` | カスタムスコープ | **Phase 1** |

## 現状の実装構造

### 関連ファイル

| ファイル | 役割 |
|---------|------|
| [argo-definition-provider.ts](src/argo/argo-definition-provider.ts) | DefinitionProvider 実装 |
| [argo-hover-provider.ts](src/argo/argo-hover-provider.ts) | HoverProvider 実装 |
| [helm-values-parser.ts](src/argo/helm-values-parser.ts) | Helm Values パーサー (参考) |
| [argo-types.ts](src/argo/argo-types.ts) | 型定義 |

### 既存の流れ

1. `provideDefinition()` でカーソル位置を受け取る
2. `isHelmTemplate()` で Helm テンプレートかチェック
3. `.Values.xxx` 参照 → `helm-values-parser.ts` でジャンプ
4. パラメータ参照またはテンプレート参照を検出してジャンプ

## 実装計画

### 1. 型定義の拡張 (`argo-types.ts`)

```typescript
/**
 * Helm include/template 参照の情報
 */
export interface HelmIncludeReference {
    /** 関数名 ('include' または 'template') */
    functionName: 'include' | 'template';
    /** テンプレート名 (例: "argo-workflow-sample.fullname") */
    templateName: string;
    /** 参照の位置 (テンプレート名部分) */
    range: vscode.Range;
}

/**
 * Helm define 定義の情報
 */
export interface HelmDefineDefinition {
    /** テンプレート名 */
    name: string;
    /** テンプレート本体 */
    body: string;
    /** 上のコメント ({{/* ... */}} 形式) */
    comment?: string;
    /** 定義の位置 (define 行) */
    range: vscode.Range;
    /** ファイルURI */
    uri: vscode.Uri;
}
```

### 2. Helm Include パーサー (`helm-include-parser.ts` - 新規作成)

#### 新規関数: `findHelmIncludeReferenceAtPosition()`

カーソル位置が `{{ include "xxx" . }}` または `{{ template "xxx" . }}` 内にあるか検出。

```typescript
export function findHelmIncludeReferenceAtPosition(
    document: vscode.TextDocument,
    position: vscode.Position
): HelmIncludeReference | undefined {
    const line = document.lineAt(position.line).text;
    const offset = position.character;

    // 正規表現: {{ include "template-name" . }} または {{ template "template-name" . }}
    // ハイフン付きも対応: {{- include "xxx" . }}
    const regex = /\{\{[-\s]*(include|template)\s+"([^"]+)"/g;
    let match;
    while ((match = regex.exec(line)) !== null) {
        const functionName = match[1] as 'include' | 'template';
        const templateName = match[2];

        // テンプレート名の位置を計算 (引用符内)
        const nameStart = match.index + match[0].indexOf('"') + 1;
        const nameEnd = nameStart + templateName.length;

        if (offset >= nameStart && offset <= nameEnd) {
            return {
                functionName,
                templateName,
                range: new vscode.Range(
                    position.line, nameStart,
                    position.line, nameEnd
                )
            };
        }
    }
    return undefined;
}
```

#### 新規関数: `findHelpersFilesForTemplate()`

Helm テンプレートファイルから対応する `_helpers.tpl` 等を見つける。

```typescript
export async function findHelpersFilesForTemplate(
    templatePath: string
): Promise<vscode.Uri[]> {
    const chartDir = findChartDirectory(templatePath);
    if (!chartDir) {
        return [];
    }

    const templatesDir = path.join(chartDir, 'templates');
    const helpers: vscode.Uri[] = [];

    // .tpl ファイルをすべて収集
    const tplFiles = await vscode.workspace.findFiles(
        new vscode.RelativePattern(templatesDir, '**/*.tpl')
    );

    helpers.push(...tplFiles);
    return helpers;
}
```

#### 新規関数: `findDefineDefinition()`

`.tpl` ファイル内から `define` 定義を検索。

```typescript
export function findDefineDefinition(
    document: vscode.TextDocument,
    templateName: string
): HelmDefineDefinition | undefined {
    const text = document.getText();
    const lines = text.split('\n');

    // {{- define "template-name" -}} パターンを検索
    const definePattern = new RegExp(
        `\\{\\{[-\\s]*define\\s+"${escapeRegex(templateName)}"`,
        'g'
    );

    let match;
    while ((match = definePattern.exec(text)) !== null) {
        const position = document.positionAt(match.index);
        const lineNum = position.line;

        // コメントを抽出 (define の直前の {{/* ... */}})
        const comment = extractDefineComment(lines, lineNum);

        // テンプレート本体を抽出 (define から end まで)
        const body = extractDefineBody(text, match.index);

        return {
            name: templateName,
            body,
            comment,
            range: new vscode.Range(
                lineNum, 0,
                lineNum, lines[lineNum].length
            ),
            uri: document.uri
        };
    }

    return undefined;
}
```

### 3. DefinitionProvider の拡張 (`argo-definition-provider.ts`)

```typescript
import {
    findHelmIncludeReferenceAtPosition,
    findHelpersFilesForTemplate,
    findDefineDefinition
} from './helm-include-parser';

// provideDefinition() 内に追加:

// Helm テンプレートファイルの場合
if (isHelmTemplate(document)) {
    // ... 既存の Values 参照チェック ...

    // include/template 参照をチェック
    const includeRef = findHelmIncludeReferenceAtPosition(document, position);
    if (includeRef) {
        return await this.findDefineDefinition(document, includeRef);
    }
}

// 新規メソッド:
private async findDefineDefinition(
    document: vscode.TextDocument,
    includeRef: HelmIncludeReference
): Promise<vscode.Location | undefined> {
    // .tpl ファイルを取得
    const helpersFiles = await findHelpersFilesForTemplate(document.uri.fsPath);

    for (const helperUri of helpersFiles) {
        const helperDoc = await vscode.workspace.openTextDocument(helperUri);
        const definition = findDefineDefinition(helperDoc, includeRef.templateName);

        if (definition) {
            return new vscode.Location(definition.uri, definition.range);
        }
    }

    // 同一ファイル内も検索 (テンプレートが同じファイルで定義される場合)
    const localDefinition = findDefineDefinition(document, includeRef.templateName);
    if (localDefinition) {
        return new vscode.Location(localDefinition.uri, localDefinition.range);
    }

    return undefined;
}
```

### 4. HoverProvider の拡張 (`argo-hover-provider.ts`)

```typescript
import {
    findHelmIncludeReferenceAtPosition,
    findHelpersFilesForTemplate,
    findDefineDefinition
} from './helm-include-parser';

// provideHover() 内に追加:

// include/template 参照をチェック
const includeRef = findHelmIncludeReferenceAtPosition(document, position);
if (includeRef) {
    return await this.createIncludeHover(document, includeRef);
}

// 新規メソッド:
private async createIncludeHover(
    document: vscode.TextDocument,
    includeRef: HelmIncludeReference
): Promise<vscode.Hover> {
    const md = new vscode.MarkdownString();
    md.appendMarkdown(`**Helm Template**\n\n`);
    md.appendMarkdown(`\`${includeRef.templateName}\`\n\n`);

    // 定義を検索
    const helpersFiles = await findHelpersFilesForTemplate(document.uri.fsPath);
    let definition: HelmDefineDefinition | undefined;

    for (const helperUri of helpersFiles) {
        const helperDoc = await vscode.workspace.openTextDocument(helperUri);
        definition = findDefineDefinition(helperDoc, includeRef.templateName);
        if (definition) break;
    }

    if (!definition) {
        definition = findDefineDefinition(document, includeRef.templateName);
    }

    if (definition) {
        // コメント説明
        if (definition.comment) {
            md.appendMarkdown(`${definition.comment}\n\n`);
        }

        // テンプレート本体 (最初の数行のみ)
        md.appendMarkdown(`**Template:**\n`);
        const previewBody = definition.body.split('\n').slice(0, 10).join('\n');
        md.appendCodeBlock(previewBody, 'gotpl');

        if (definition.body.split('\n').length > 10) {
            md.appendMarkdown(`\n*... (truncated)*\n`);
        }

        // 定義場所
        const relativePath = vscode.workspace.asRelativePath(definition.uri);
        const lineNumber = definition.range.start.line + 1;
        md.appendMarkdown(`\n[${relativePath}:${lineNumber}](${definition.uri.toString()}#L${lineNumber})`);
    } else {
        md.appendMarkdown(`*Template not found*`);
    }

    return new vscode.Hover(md, includeRef.range);
}
```

### 5. テストケース

**Go to Definition (F12)**

| テストケース | 期待動作 |
|-------------|---------|
| `{{ include "argo-workflow-sample.fullname" . }}` | `_helpers.tpl` の `define "argo-workflow-sample.fullname"` へジャンプ |
| `{{- include "argo-workflow-sample.labels" . \| nindent 4 }}` | パイプ付きでも正常にジャンプ |
| `{{ template "argo-workflow-sample.name" . }}` | `template` 関数でも動作 |
| `{{ include "nonexistent" . }}` | undefined を返す (ジャンプなし) |

**Hover**

| テストケース | 期待動作 |
|-------------|---------|
| `{{ include "argo-workflow-sample.fullname" . }}` | コメント、テンプレート本体、定義場所を表示 |
| `{{ include "argo-workflow-sample.labels" . }}` | コメント「Common labels」を表示 |
| `{{ include "nonexistent" . }}` | 「Template not found」を表示 |

### 6. サンプルファイルの確認

既存の `samples/helm/templates/_helpers.tpl` がテストに使用可能:

```gotpl
{{/*
Expand the name of the chart.
*/}}
{{- define "argo-workflow-sample.name" -}}
...
{{- end }}

{{/*
Create a default fully qualified app name.
*/}}
{{- define "argo-workflow-sample.fullname" -}}
...
{{- end }}

{{/*
Common labels
*/}}
{{- define "argo-workflow-sample.labels" -}}
...
{{- end }}
```

## 実装順序

1. [x] `argo-types.ts` に `HelmIncludeReference`, `HelmDefineDefinition` 型を追加
2. [x] `helm-include-parser.ts` を新規作成
   - [x] `findHelmIncludeReferenceAtPosition()` - カーソル位置の include/template 参照を検出
   - [x] `findHelpersFilesForTemplate()` - チャート内の .tpl ファイルを検索
   - [x] `findDefineDefinition()` - .tpl ファイル内の define 定義を検索
   - [x] `extractDefineComment()` - define 前のコメントを抽出
   - [x] `extractDefineBody()` - define から end までの本体を抽出
3. [x] `argo-definition-provider.ts` で include/template 参照の処理を追加
4. [x] `argo-hover-provider.ts` で include/template 参照のホバー機能を追加
5. [x] 動作確認

## 追加実装 (2024-01-24)

- [x] シングルクォート対応 (`{{ include 'xxx' . }}`)
- [x] エラーハンドリング (`openTextDocument` の try-catch)
- [x] サンプル追加 (`samples/helm/templates/workflow.yaml` に include/template パターン網羅)

## 技術的考慮事項

### define ブロックの検出

`{{- define "name" -}}` から `{{- end }}` までを正確に検出する必要がある:

```gotpl
{{- define "argo-workflow-sample.fullname" -}}
{{- if .Values.fullnameOverride }}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" }}
{{- else }}
...
{{- end }}
{{- end }}
```

**アルゴリズム:**
1. `define` の位置を見つける
2. `end` をカウント (ネストした if/range 等の end を考慮)
3. 対応する最外の `end` を見つけてブロック終了

### コメント抽出

`{{/* ... */}}` 形式のコメントは `define` の直前にある:

```gotpl
{{/*
Create a default fully qualified app name.
We truncate at 63 chars...
*/}}
{{- define "argo-workflow-sample.fullname" -}}
```

複数行コメントも対応する。

### .tpl ファイルの検索順序

1. `templates/_helpers.tpl` (最も一般的)
2. `templates/` 配下のすべての `.tpl` ファイル
3. 現在のファイル自体 (同一ファイル内定義)

### エッジケース

| ケース | 対応 |
|-------|------|
| 同一ファイル内の define | 検索対象に含める |
| サブチャートの define | Phase 2 で対応 |
| 同名テンプレート (複数定義) | 最初に見つかったものを使用 |
| シングルクォート `'name'` | ダブルクォートのみ対応 (Helm標準) |

## 将来の拡張

Phase 2:
- サブチャート (`charts/`) 内のテンプレートへのジャンプ
- `tpl` 関数の動的テンプレート評価
- テンプレート名の補完 (CompletionProvider)

Phase 3:
- テンプレート使用箇所の検索 (Find All References)
- テンプレートのリネーム (Rename Symbol)

## 備考

- 既存の Values ジャンプ機能と同じ構造で実装
- Helm テンプレートかどうかは `isHelmTemplate()` で判定済み
- include 参照のチェックは Values 参照の後に行う（優先順位）
