# Helm `.Chart` 構文サポート実装計画

**ステータス**: ✅ 完了
**実装日**: 2026-01-24
**ブランチ**: plan-helm-chart

## 実装サマリー

Helm テンプレートの `.Chart` ビルトインオブジェクト（全14プロパティ）に対するジャンプ機能とホバー機能を実装しました。

### ✅ 実装完了項目

- [x] 型定義追加（`HelmChartReference`, `HelmChartDefinition`）
- [x] パーサー実装（`helm-chart-parser.ts` - 387行）
- [x] 定義ジャンプ機能（`argo-definition-provider.ts`）
- [x] ホバー表示機能（`argo-hover-provider.ts`）
- [x] サンプルファイル更新（Chart.yaml、workflow.yaml）
- [x] ユニットテスト作成（`helm-chart-parser.test.ts` - 271行）
- [x] 統合テスト追加（`argo-hover-provider.test.ts`）
- [x] ビルド・テスト成功確認

### 対応パターン

- ✅ 基本形: `{{ .Chart.Name }}`
- ✅ ハイフン付き: `{{- .Chart.Name -}}`
- ✅ パイプ付き: `{{ .Chart.Version | quote }}`
- ✅ 関数内: `{{ printf "%s-%s" .Chart.Name .Chart.Version }}`
- ✅ 複数参照: `{{ .Chart.Name }}-{{ .Chart.Version }}`
- ✅ ネスト関数: `{{ include "helper" (dict "name" .Chart.Name) }}`

## 概要

Helm テンプレートで使用される `.Chart` ビルトインオブジェクトに対するジャンプ機能とホバー機能を実装する。
`.Chart` は `Chart.yaml` ファイルに定義されている値を参照するため、定義へのジャンプと値のホバー表示を提供する。

## 対象構文

| プロパティ | 説明 | Chart.yaml のフィールド |
|-----------|------|------------------------|
| `{{ .Chart.Name }}` | チャート名 | `name` |
| `{{ .Chart.Version }}` | チャートバージョン | `version` |
| `{{ .Chart.AppVersion }}` | アプリバージョン | `appVersion` |
| `{{ .Chart.Description }}` | チャートの説明 | `description` |
| `{{ .Chart.Type }}` | チャートタイプ（application/library） | `type` |
| `{{ .Chart.Keywords }}` | キーワード配列 | `keywords` |
| `{{ .Chart.Home }}` | プロジェクトホームURL | `home` |
| `{{ .Chart.Sources }}` | ソースコードURL配列 | `sources` |
| `{{ .Chart.Maintainers }}` | メンテナー情報配列 | `maintainers` |
| `{{ .Chart.Icon }}` | アイコンURL | `icon` |
| `{{ .Chart.ApiVersion }}` | Chart API バージョン | `apiVersion` |
| `{{ .Chart.Deprecated }}` | 非推奨フラグ | `deprecated` |
| `{{ .Chart.KubeVersion }}` | 対応 Kubernetes バージョン | `kubeVersion` |
| `{{ .Chart.Annotations }}` | アノテーションマップ | `annotations` |

## 1. 型定義の変更

### ファイル: `src/argo/argo-types.ts`

新しいインターフェースを追加:

```typescript
/**
 * Helm Chart 参照の情報
 */
export interface HelmChartReference {
    /** プロパティ名 (例: "Name", "Version") */
    property: string;
    /** 対応する Chart.yaml のフィールド名 (例: "name", "version") */
    chartYamlField: string;
    /** 参照の位置 (.Chart.Property 全体) */
    range: vscode.Range;
}

/**
 * Helm Chart.yaml 定義の情報
 */
export interface HelmChartDefinition {
    /** フィールド名 (Chart.yaml 内のキー名) */
    field: string;
    /** 値 (文字列表現) */
    value: string;
    /** 値の型 */
    valueType: 'string' | 'number' | 'boolean' | 'array' | 'object' | 'null';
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

## 2. パーサーの変更

### 新規ファイル: `src/argo/helm-chart-parser.ts`

`.Values` パーサーと同様のパターンで実装:

```typescript
import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { HelmChartReference, HelmChartDefinition } from './argo-types';
import { findChartDirectory } from './helm-utils';

/**
 * .Chart プロパティ名から Chart.yaml フィールド名へのマッピング
 */
const CHART_PROPERTY_MAP: Record<string, string> = {
    'Name': 'name',
    'Version': 'version',
    'AppVersion': 'appVersion',
    'Description': 'description',
    'Type': 'type',
    'Keywords': 'keywords',
    'Home': 'home',
    'Sources': 'sources',
    'Maintainers': 'maintainers',
    'Icon': 'icon',
    'ApiVersion': 'apiVersion',
    'Deprecated': 'deprecated',
    'KubeVersion': 'kubeVersion',
    'Annotations': 'annotations'
};

/**
 * サポートする .Chart プロパティ名の正規表現パターン
 */
const CHART_PROPERTIES_PATTERN = Object.keys(CHART_PROPERTY_MAP).join('|');

/**
 * カーソル位置が {{ .Chart.xxx }} 内にあるか検出
 */
export function findHelmChartReferenceAtPosition(
    document: vscode.TextDocument,
    position: vscode.Position
): HelmChartReference | undefined {
    const line = document.lineAt(position.line).text;
    const offset = position.character;

    // 正規表現: {{ .Chart.Property }}
    // ハイフン付きも対応: {{- .Chart.Property }}
    // パイプ付きも対応: {{ .Chart.Name | quote }}
    const regex = new RegExp(`\\{\\{[-\\s]*\\.Chart\\.(${CHART_PROPERTIES_PATTERN})\\b`, 'g');

    let match;
    while ((match = regex.exec(line)) !== null) {
        const property = match[1];
        const chartYamlField = CHART_PROPERTY_MAP[property];

        // .Chart.Property 部分の範囲を計算
        const dotChartStart = match.index + match[0].indexOf('.Chart');
        const propertyEnd = dotChartStart + `.Chart.${property}`.length;

        if (offset >= dotChartStart && offset <= propertyEnd) {
            return {
                property,
                chartYamlField,
                range: new vscode.Range(
                    position.line, dotChartStart,
                    position.line, propertyEnd
                )
            };
        }
    }

    return undefined;
}

/**
 * Helm テンプレートファイルから対応する Chart.yaml を見つける
 */
export async function findChartYamlForTemplate(
    templatePath: string
): Promise<vscode.Uri | undefined> {
    const chartDir = findChartDirectory(templatePath);
    if (!chartDir) {
        return undefined;
    }

    const chartYamlPath = path.join(chartDir, 'Chart.yaml');
    if (fs.existsSync(chartYamlPath)) {
        return vscode.Uri.file(chartYamlPath);
    }

    return undefined;
}

/**
 * Chart.yaml 内からフィールド定義を検索
 * helm-values-parser.ts の findValuesDefinition と同様のアプローチ
 */
export function findChartDefinition(
    chartDocument: vscode.TextDocument,
    fieldName: string
): HelmChartDefinition | undefined {
    const text = chartDocument.getText();
    const lines = text.split('\n');

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const trimmed = line.trim();

        // 空行やコメント行はスキップ
        if (!trimmed || trimmed.startsWith('#')) {
            continue;
        }

        // トップレベルのキー: 値 のパターンを検出 (インデントなし)
        const keyMatch = line.match(/^([\w-]+):\s*(.*)/);
        if (!keyMatch) {
            continue;
        }

        const key = keyMatch[1];
        const rawValue = keyMatch[2].trim();

        if (key === fieldName) {
            return createChartDefinition(chartDocument, lines, i, key, rawValue);
        }
    }

    return undefined;
}

/**
 * 定義情報を作成
 */
function createChartDefinition(
    document: vscode.TextDocument,
    lines: string[],
    lineNum: number,
    field: string,
    rawValue: string
): HelmChartDefinition {
    const line = lines[lineNum];
    const keyStart = line.indexOf(field);

    // コメントを抽出
    const comments = extractFieldComments(lines, lineNum);

    // 値と行末コメントを分離
    let value = rawValue;
    let inlineComment = comments.inlineComment;

    const inlineCommentMatch = rawValue.match(/^(.+?)\s*#\s*(.+)$/);
    if (inlineCommentMatch) {
        value = inlineCommentMatch[1].trim();
        inlineComment = inlineCommentMatch[2].trim();
    }

    // 値の型を判定
    const { parsedValue, valueType } = parseChartValue(lines, lineNum, value);

    return {
        field,
        value: parsedValue,
        valueType,
        aboveComment: comments.aboveComment,
        inlineComment,
        range: new vscode.Range(
            lineNum, keyStart,
            lineNum, keyStart + field.length
        ),
        uri: document.uri
    };
}

/**
 * フィールドのコメントを抽出 (helm-values-parser.ts と同様)
 */
function extractFieldComments(
    lines: string[],
    fieldLineNum: number
): { aboveComment?: string; inlineComment?: string } {
    const aboveComments: string[] = [];

    for (let i = fieldLineNum - 1; i >= 0; i--) {
        const line = lines[i].trim();

        if (!line) {
            continue;
        }

        if (line.startsWith('#')) {
            const commentText = line.substring(1).trim();
            if (commentText) {
                aboveComments.unshift(commentText);
            }
        } else {
            break;
        }
    }

    const fieldLine = lines[fieldLineNum];
    const inlineCommentMatch = fieldLine.match(/#\s*(.+)$/);
    let inlineComment: string | undefined;
    if (inlineCommentMatch) {
        inlineComment = inlineCommentMatch[1].trim();
    }

    return {
        aboveComment: aboveComments.length > 0 ? aboveComments.join('\n') : undefined,
        inlineComment
    };
}

/**
 * Chart.yaml の値をパースして型と値を返す
 */
function parseChartValue(
    lines: string[],
    lineNum: number,
    value: string
): { parsedValue: string; valueType: HelmChartDefinition['valueType'] } {
    // 空の場合はオブジェクトまたは配列の可能性
    if (!value) {
        const childContent = extractChildContent(lines, lineNum);
        if (childContent) {
            const firstLine = childContent.split('\n').find(l => l.trim());
            if (firstLine && firstLine.trim().startsWith('-')) {
                return { parsedValue: childContent, valueType: 'array' };
            }
            return { parsedValue: childContent, valueType: 'object' };
        }
        return { parsedValue: '', valueType: 'null' };
    }

    // null
    if (value === 'null' || value === '~') {
        return { parsedValue: 'null', valueType: 'null' };
    }

    // boolean
    if (value === 'true' || value === 'false') {
        return { parsedValue: value, valueType: 'boolean' };
    }

    // number
    if (/^-?\d+(\.\d+)?$/.test(value)) {
        return { parsedValue: value, valueType: 'number' };
    }

    // 引用符で囲まれた文字列
    if ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))) {
        return { parsedValue: value.slice(1, -1), valueType: 'string' };
    }

    // その他は文字列として扱う
    return { parsedValue: value, valueType: 'string' };
}

/**
 * 子要素のコンテンツを抽出 (helm-values-parser.ts と同様)
 */
function extractChildContent(lines: string[], parentLineNum: number): string | undefined {
    const parentLine = lines[parentLineNum];
    const parentIndent = parentLine.match(/^(\s*)/)?.[1].length ?? 0;

    const childLines: string[] = [];
    let childIndent: number | undefined;

    for (let i = parentLineNum + 1; i < lines.length; i++) {
        const line = lines[i];
        const trimmed = line.trim();

        if (!trimmed) {
            if (childLines.length > 0) {
                childLines.push('');
            }
            continue;
        }

        const currentIndent = line.match(/^(\s*)/)?.[1].length ?? 0;

        if (currentIndent <= parentIndent) {
            break;
        }

        if (childIndent === undefined) {
            childIndent = currentIndent;
        }

        const relativeIndent = currentIndent - (childIndent ?? 0);
        childLines.push(' '.repeat(relativeIndent) + trimmed);
    }

    while (childLines.length > 0 && childLines[childLines.length - 1] === '') {
        childLines.pop();
    }

    return childLines.length > 0 ? childLines.join('\n') : undefined;
}

/**
 * .Chart プロパティの説明を取得
 */
export function getChartPropertyDescription(property: string): {
    title: string;
    description: string;
    chartYamlField: string;
} {
    const descriptions: Record<string, {
        title: string;
        description: string;
        chartYamlField: string;
    }> = {
        Name: {
            title: 'Chart Name',
            description: 'The name of the chart as defined in Chart.yaml',
            chartYamlField: 'name'
        },
        Version: {
            title: 'Chart Version',
            description: 'The version of the chart following SemVer 2 specification',
            chartYamlField: 'version'
        },
        AppVersion: {
            title: 'Application Version',
            description: 'The version of the application being deployed. This is informational and does not affect chart versioning.',
            chartYamlField: 'appVersion'
        },
        Description: {
            title: 'Chart Description',
            description: 'A single-sentence description of the chart',
            chartYamlField: 'description'
        },
        Type: {
            title: 'Chart Type',
            description: 'The type of the chart: "application" (default) or "library"',
            chartYamlField: 'type'
        },
        Keywords: {
            title: 'Keywords',
            description: 'A list of keywords about the chart',
            chartYamlField: 'keywords'
        },
        Home: {
            title: 'Home URL',
            description: 'The URL of the project home page',
            chartYamlField: 'home'
        },
        Sources: {
            title: 'Source URLs',
            description: 'A list of URLs to source code for the chart',
            chartYamlField: 'sources'
        },
        Maintainers: {
            title: 'Maintainers',
            description: 'A list of maintainers with name, email, and url fields',
            chartYamlField: 'maintainers'
        },
        Icon: {
            title: 'Icon URL',
            description: 'A URL to an SVG or PNG image to be used as an icon',
            chartYamlField: 'icon'
        },
        ApiVersion: {
            title: 'API Version',
            description: 'The chart API version. "v2" for Helm 3 charts.',
            chartYamlField: 'apiVersion'
        },
        Deprecated: {
            title: 'Deprecated',
            description: 'Whether this chart is deprecated',
            chartYamlField: 'deprecated'
        },
        KubeVersion: {
            title: 'Kubernetes Version',
            description: 'A SemVer range of compatible Kubernetes versions',
            chartYamlField: 'kubeVersion'
        },
        Annotations: {
            title: 'Annotations',
            description: 'A map of annotations for the chart',
            chartYamlField: 'annotations'
        }
    };

    return descriptions[property] || {
        title: property,
        description: `Chart.yaml field: ${CHART_PROPERTY_MAP[property] || property.toLowerCase()}`,
        chartYamlField: CHART_PROPERTY_MAP[property] || property.toLowerCase()
    };
}
```

## 3. Chart.yaml ファイルの検索方法

既存の `helm-utils.ts` の `findChartDirectory` 関数を再利用:

1. テンプレートファイルのパスから親ディレクトリを辿る
2. `templates` ディレクトリを見つけたら、その親がチャートルート
3. チャートルート内の `Chart.yaml` を取得

```typescript
// helm-chart-parser.ts 内
import { findChartDirectory } from './helm-utils';

export async function findChartYamlForTemplate(
    templatePath: string
): Promise<vscode.Uri | undefined> {
    const chartDir = findChartDirectory(templatePath);
    if (!chartDir) {
        return undefined;
    }

    const chartYamlPath = path.join(chartDir, 'Chart.yaml');
    if (fs.existsSync(chartYamlPath)) {
        return vscode.Uri.file(chartYamlPath);
    }

    return undefined;
}
```

## 4. 定義プロバイダーの変更

### ファイル: `src/argo/argo-definition-provider.ts`

#### インポートの追加

```typescript
import {
    findHelmChartReferenceAtPosition,
    findChartYamlForTemplate,
    findChartDefinition
} from './helm-chart-parser';
import { HelmChartReference } from './argo-types';
```

#### `provideDefinition` メソッドへの追加

Helm テンプレートチェック内（`.Values` チェックの後）に追加:

```typescript
// Helm テンプレートファイルの場合
if (isHelmTemplate(document)) {
    // チャートをインデックス
    await this.templateIndex.indexHelmChartForFile(document.uri.fsPath);

    // 0. Helm Values 参照をチェック ({{ .Values.xxx }})
    const valuesRef = findHelmValuesReferenceAtPosition(document, position);
    if (valuesRef) {
        return await this.findHelmValuesDefinition(document, valuesRef);
    }

    // 0.5. Helm Chart 参照をチェック ({{ .Chart.xxx }})
    const chartRef = findHelmChartReferenceAtPosition(document, position);
    if (chartRef) {
        return await this.findHelmChartDefinition(document, chartRef);
    }

    // 1. Helm include/template 参照をチェック ({{ include "xxx" . }})
    // ...
}
```

#### 新メソッド `findHelmChartDefinition` の追加

```typescript
/**
 * Helm Chart 参照から Chart.yaml 内の定義を検索
 */
private async findHelmChartDefinition(
    document: vscode.TextDocument,
    chartRef: HelmChartReference
): Promise<vscode.Location | undefined> {
    // 対応する Chart.yaml を見つける
    const chartYamlUri = await findChartYamlForTemplate(document.uri.fsPath);
    if (!chartYamlUri) {
        return undefined;
    }

    // Chart.yaml を読み込んで定義を検索
    try {
        const chartDoc = await vscode.workspace.openTextDocument(chartYamlUri);
        const definition = findChartDefinition(chartDoc, chartRef.chartYamlField);

        if (definition) {
            return new vscode.Location(definition.uri, definition.range);
        }
    } catch {
        // ファイル読み込み失敗時は無視
    }

    return undefined;
}
```

## 5. ホバープロバイダーの変更

### ファイル: `src/argo/argo-hover-provider.ts`

#### インポートの追加

```typescript
import {
    findHelmChartReferenceAtPosition,
    findChartYamlForTemplate,
    findChartDefinition,
    getChartPropertyDescription
} from './helm-chart-parser';
import { HelmChartReference } from './argo-types';
```

#### `provideHover` メソッドへの追加

Helm テンプレートチェック内（`.Values` チェックの後）に追加:

```typescript
// Helm テンプレートファイルの場合
if (isHelmTemplate(document)) {
    // チャートをインデックス
    await this.templateIndex.indexHelmChartForFile(document.uri.fsPath);

    // 0. Helm Values 参照をチェック ({{ .Values.xxx }})
    const valuesRef = findHelmValuesReferenceAtPosition(document, position);
    if (valuesRef) {
        return await this.createValuesHover(document, valuesRef);
    }

    // 0.5. Helm Chart 参照をチェック ({{ .Chart.xxx }})
    const chartRef = findHelmChartReferenceAtPosition(document, position);
    if (chartRef) {
        return await this.createChartHover(document, chartRef);
    }

    // 1. Helm include/template 参照をチェック ({{ include "xxx" . }})
    // ...
}
```

#### 新メソッド `createChartHover` の追加

```typescript
/**
 * Helm Chart 参照 ({{ .Chart.xxx }}) のホバー内容を生成
 */
private async createChartHover(
    document: vscode.TextDocument,
    chartRef: HelmChartReference
): Promise<vscode.Hover> {
    const propertyInfo = getChartPropertyDescription(chartRef.property);
    const chartYamlUri = await findChartYamlForTemplate(document.uri.fsPath);

    const md = new vscode.MarkdownString();
    md.appendMarkdown(`**Helm Chart: ${propertyInfo.title}**\n\n`);
    md.appendMarkdown(`\`.Chart.${chartRef.property}\`\n\n`);
    md.appendMarkdown(`${propertyInfo.description}\n\n`);
    md.appendMarkdown(`**Chart.yaml field**: \`${propertyInfo.chartYamlField}\`\n\n`);

    if (!chartYamlUri) {
        md.appendMarkdown(`*Chart.yaml not found*`);
        return new vscode.Hover(md, chartRef.range);
    }

    let chartDoc: vscode.TextDocument;
    try {
        chartDoc = await vscode.workspace.openTextDocument(chartYamlUri);
    } catch {
        md.appendMarkdown(`*Failed to read Chart.yaml*`);
        return new vscode.Hover(md, chartRef.range);
    }

    const definition = findChartDefinition(chartDoc, chartRef.chartYamlField);

    if (definition) {
        // コメント説明
        if (definition.aboveComment) {
            md.appendMarkdown(`${definition.aboveComment}\n\n`);
        }
        if (definition.inlineComment) {
            md.appendMarkdown(`*${definition.inlineComment}*\n\n`);
        }

        // 値の表示
        md.appendMarkdown(`**Value** (\`${definition.valueType}\`):\n`);
        if (definition.valueType === 'object' || definition.valueType === 'array') {
            md.appendCodeblock(definition.value, 'yaml');
        } else {
            md.appendMarkdown(`\`${definition.value}\`\n\n`);
        }

        // 定義場所
        const relativePath = vscode.workspace.asRelativePath(definition.uri);
        const lineNumber = definition.range.start.line + 1;
        md.appendMarkdown(`\n[${relativePath}:${lineNumber}](${definition.uri.toString()}#L${lineNumber})`);
    } else {
        md.appendMarkdown(`*Field not defined in Chart.yaml*`);
    }

    return new vscode.Hover(md, chartRef.range);
}
```

## 6. テストケース

### 新規ファイル: `test/suite/argo/helm-chart-parser.test.ts`

```typescript
import * as assert from 'assert';
import * as vscode from 'vscode';
import {
    findHelmChartReferenceAtPosition,
    findChartYamlForTemplate,
    findChartDefinition,
    getChartPropertyDescription
} from '../../../src/argo/helm-chart-parser';

suite('Helm Chart Parser Test Suite', () => {

    suite('findHelmChartReferenceAtPosition', () => {

        async function createDocument(content: string): Promise<vscode.TextDocument> {
            return vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });
        }

        test('should detect .Chart.Name', async () => {
            const doc = await createDocument('name: {{ .Chart.Name }}');
            const ref = findHelmChartReferenceAtPosition(doc, new vscode.Position(0, 15));

            assert.ok(ref);
            assert.strictEqual(ref.property, 'Name');
            assert.strictEqual(ref.chartYamlField, 'name');
        });

        test('should detect .Chart.Version', async () => {
            const doc = await createDocument('version: {{ .Chart.Version }}');
            const ref = findHelmChartReferenceAtPosition(doc, new vscode.Position(0, 18));

            assert.ok(ref);
            assert.strictEqual(ref.property, 'Version');
            assert.strictEqual(ref.chartYamlField, 'version');
        });

        test('should detect .Chart.AppVersion', async () => {
            const doc = await createDocument('appVersion: {{ .Chart.AppVersion }}');
            const ref = findHelmChartReferenceAtPosition(doc, new vscode.Position(0, 22));

            assert.ok(ref);
            assert.strictEqual(ref.property, 'AppVersion');
            assert.strictEqual(ref.chartYamlField, 'appVersion');
        });

        test('should detect .Chart.Description', async () => {
            const doc = await createDocument('desc: {{ .Chart.Description }}');
            const ref = findHelmChartReferenceAtPosition(doc, new vscode.Position(0, 18));

            assert.ok(ref);
            assert.strictEqual(ref.property, 'Description');
            assert.strictEqual(ref.chartYamlField, 'description');
        });

        test('should detect with hyphen prefix', async () => {
            const doc = await createDocument('{{- .Chart.Name -}}');
            const ref = findHelmChartReferenceAtPosition(doc, new vscode.Position(0, 10));

            assert.ok(ref);
            assert.strictEqual(ref.property, 'Name');
        });

        test('should detect with pipe', async () => {
            const doc = await createDocument('name: {{ .Chart.Name | quote }}');
            const ref = findHelmChartReferenceAtPosition(doc, new vscode.Position(0, 15));

            assert.ok(ref);
            assert.strictEqual(ref.property, 'Name');
        });

        test('should return undefined for .Values', async () => {
            const doc = await createDocument('{{ .Values.name }}');
            const ref = findHelmChartReferenceAtPosition(doc, new vscode.Position(0, 10));

            assert.strictEqual(ref, undefined);
        });

        test('should return undefined for .Release', async () => {
            const doc = await createDocument('{{ .Release.Name }}');
            const ref = findHelmChartReferenceAtPosition(doc, new vscode.Position(0, 12));

            assert.strictEqual(ref, undefined);
        });

        test('should return undefined when cursor outside range', async () => {
            const doc = await createDocument('name: {{ .Chart.Name }}');
            const ref = findHelmChartReferenceAtPosition(doc, new vscode.Position(0, 0));

            assert.strictEqual(ref, undefined);
        });

        test('should detect all supported properties', async () => {
            const properties = [
                'Name', 'Version', 'AppVersion', 'Description', 'Type',
                'Keywords', 'Home', 'Sources', 'Maintainers', 'Icon',
                'ApiVersion', 'Deprecated', 'KubeVersion', 'Annotations'
            ];

            for (const prop of properties) {
                const doc = await createDocument(`{{ .Chart.${prop} }}`);
                const ref = findHelmChartReferenceAtPosition(doc, new vscode.Position(0, 10));

                assert.ok(ref, `Should detect .Chart.${prop}`);
                assert.strictEqual(ref.property, prop);
            }
        });
    });

    suite('findChartDefinition', () => {

        async function createDocument(content: string): Promise<vscode.TextDocument> {
            return vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });
        }

        test('should find name field', async () => {
            const doc = await createDocument(`apiVersion: v2
name: my-chart
version: 1.0.0`);
            const def = findChartDefinition(doc, 'name');

            assert.ok(def);
            assert.strictEqual(def.field, 'name');
            assert.strictEqual(def.value, 'my-chart');
            assert.strictEqual(def.valueType, 'string');
        });

        test('should find version field', async () => {
            const doc = await createDocument(`apiVersion: v2
name: my-chart
version: 1.0.0`);
            const def = findChartDefinition(doc, 'version');

            assert.ok(def);
            assert.strictEqual(def.field, 'version');
            assert.strictEqual(def.value, '1.0.0');
        });

        test('should find appVersion with quotes', async () => {
            const doc = await createDocument(`apiVersion: v2
name: my-chart
appVersion: "3.5.0"`);
            const def = findChartDefinition(doc, 'appVersion');

            assert.ok(def);
            assert.strictEqual(def.value, '3.5.0');
            assert.strictEqual(def.valueType, 'string');
        });

        test('should extract above comment', async () => {
            const doc = await createDocument(`# This is my chart
# It does cool things
name: my-chart`);
            const def = findChartDefinition(doc, 'name');

            assert.ok(def);
            assert.ok(def.aboveComment);
            assert.ok(def.aboveComment.includes('cool things'));
        });

        test('should extract inline comment', async () => {
            const doc = await createDocument(`name: my-chart # The chart name`);
            const def = findChartDefinition(doc, 'name');

            assert.ok(def);
            assert.strictEqual(def.inlineComment, 'The chart name');
        });

        test('should handle boolean deprecated', async () => {
            const doc = await createDocument(`deprecated: true`);
            const def = findChartDefinition(doc, 'deprecated');

            assert.ok(def);
            assert.strictEqual(def.value, 'true');
            assert.strictEqual(def.valueType, 'boolean');
        });

        test('should return undefined for non-existent field', async () => {
            const doc = await createDocument(`name: my-chart`);
            const def = findChartDefinition(doc, 'nonexistent');

            assert.strictEqual(def, undefined);
        });

        test('should handle array values (keywords)', async () => {
            const doc = await createDocument(`keywords:
  - kubernetes
  - helm
  - argo`);
            const def = findChartDefinition(doc, 'keywords');

            assert.ok(def);
            assert.strictEqual(def.valueType, 'array');
            assert.ok(def.value.includes('kubernetes'));
        });

        test('should handle object values (annotations)', async () => {
            const doc = await createDocument(`annotations:
  category: workflow
  support: community`);
            const def = findChartDefinition(doc, 'annotations');

            assert.ok(def);
            assert.strictEqual(def.valueType, 'object');
            assert.ok(def.value.includes('category'));
        });
    });

    suite('getChartPropertyDescription', () => {

        test('should return description for Name', () => {
            const desc = getChartPropertyDescription('Name');
            assert.strictEqual(desc.title, 'Chart Name');
            assert.strictEqual(desc.chartYamlField, 'name');
        });

        test('should return description for all properties', () => {
            const properties = [
                'Name', 'Version', 'AppVersion', 'Description', 'Type',
                'Keywords', 'Home', 'Sources', 'Maintainers', 'Icon',
                'ApiVersion', 'Deprecated', 'KubeVersion', 'Annotations'
            ];

            for (const prop of properties) {
                const desc = getChartPropertyDescription(prop);
                assert.ok(desc.title, `${prop} should have title`);
                assert.ok(desc.description, `${prop} should have description`);
                assert.ok(desc.chartYamlField, `${prop} should have chartYamlField`);
            }
        });
    });
});
```

### ホバープロバイダーテストへの追加

`test/suite/argo/argo-hover-provider.test.ts` に追加:

```typescript
suite('Helm Chart hover', () => {
    test('should return hover for .Chart.Name in Helm template', async function() {
        this.timeout(10000);

        const sampleFile = path.resolve(__dirname, '../../../../samples/helm/templates/workflow.yaml');
        const document = await vscode.workspace.openTextDocument(sampleFile);

        // {{ .Chart.Name }} を含む行を探す
        const text = document.getText();
        const chartMatch = text.match(/\.Chart\.Name/);
        if (!chartMatch) {
            this.skip();
            return;
        }

        const chartIndex = text.indexOf('.Chart.Name');
        const position = document.positionAt(chartIndex + 7); // "Name" の位置

        const hover = await hoverProvider.provideHover(
            document,
            position,
            new vscode.CancellationTokenSource().token
        );

        assert.ok(hover, 'Hover should be returned');

        const content = hover.contents[0];
        if (content instanceof vscode.MarkdownString) {
            assert.ok(content.value.includes('Helm Chart'), 'Should include Helm Chart header');
            assert.ok(content.value.includes('argo-workflow-sample'), 'Should include chart name value');
        }
    });

    test('should return hover for .Chart.Version', async function() {
        this.timeout(10000);

        const sampleFile = path.resolve(__dirname, '../../../../samples/helm/templates/workflow.yaml');
        const document = await vscode.workspace.openTextDocument(sampleFile);

        const text = document.getText();
        const chartMatch = text.match(/\.Chart\.Version/);
        if (!chartMatch) {
            this.skip();
            return;
        }

        const chartIndex = text.indexOf('.Chart.Version');
        const position = document.positionAt(chartIndex + 7);

        const hover = await hoverProvider.provideHover(
            document,
            position,
            new vscode.CancellationTokenSource().token
        );

        assert.ok(hover, 'Hover should be returned');

        const content = hover.contents[0];
        if (content instanceof vscode.MarkdownString) {
            assert.ok(content.value.includes('Chart Version'), 'Should include Chart Version header');
            assert.ok(content.value.includes('0.1.0'), 'Should include version value');
        }
    });
});
```

### 定義プロバイダーテストへの追加

`test/suite/argo/argo-definition-provider.test.ts` に追加（存在しない場合は新規作成）:

```typescript
suite('Helm Chart definition', () => {
    test('should jump to Chart.yaml for .Chart.Name', async function() {
        this.timeout(10000);

        const sampleFile = path.resolve(__dirname, '../../../../samples/helm/templates/workflow.yaml');
        const document = await vscode.workspace.openTextDocument(sampleFile);

        const text = document.getText();
        const chartMatch = text.match(/\.Chart\.Name/);
        if (!chartMatch) {
            this.skip();
            return;
        }

        const chartIndex = text.indexOf('.Chart.Name');
        const position = document.positionAt(chartIndex + 7);

        const definition = await definitionProvider.provideDefinition(
            document,
            position,
            new vscode.CancellationTokenSource().token
        );

        assert.ok(definition, 'Definition should be returned');

        if (definition instanceof vscode.Location) {
            assert.ok(definition.uri.fsPath.endsWith('Chart.yaml'), 'Should point to Chart.yaml');
        }
    });
});
```

## 7. 動作確認用サンプルの追加

### 既存ファイルへの追記: `samples/helm/templates/workflow.yaml`

ファイル末尾に以下のセクションを追加:

```yaml
---
# =============================================================================
# Helm .Chart 参照 動作確認用サンプル
# =============================================================================
#
# 【テスト方法】
# 1. F5 で Extension Development Host を起動
# 2. このファイルを開く
# 3. .Chart.xxx にカーソルを置いて F12 (Go to Definition) または ホバー
#
# 【対応パターン】
# ✅ .Chart.Name        - チャート名 → Chart.yaml:name へジャンプ
# ✅ .Chart.Version     - バージョン → Chart.yaml:version へジャンプ
# ✅ .Chart.AppVersion  - アプリバージョン → Chart.yaml:appVersion へジャンプ
# ✅ .Chart.Description - 説明 → Chart.yaml:description へジャンプ
# ✅ .Chart.Type        - タイプ → Chart.yaml:type へジャンプ
# =============================================================================

apiVersion: v1
kind: ConfigMap
metadata:
  # -------------------------------------------------------------------------
  # .Chart.Name - チャート名
  # F12 で Chart.yaml の name フィールドへジャンプ
  # ホバーで "argo-workflow-sample" が表示される
  # -------------------------------------------------------------------------
  name: {{ .Chart.Name }}-chart-test

  labels:
    # -------------------------------------------------------------------------
    # .Chart.Name と .Chart.Version の組み合わせ
    # -------------------------------------------------------------------------
    helm.sh/chart: {{ .Chart.Name }}-{{ .Chart.Version }}

    # -------------------------------------------------------------------------
    # .Chart.AppVersion - アプリケーションバージョン
    # -------------------------------------------------------------------------
    app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}

data:
  chart-info: |
    # -------------------------------------------------------------------------
    # 複数の .Chart プロパティ使用例
    # 各プロパティでホバーとジャンプが動作する
    # -------------------------------------------------------------------------
    Chart Name: {{ .Chart.Name }}
    Chart Version: {{ .Chart.Version }}
    App Version: {{ .Chart.AppVersion }}
    Description: {{ .Chart.Description }}
    Type: {{ .Chart.Type }}

---
# =============================================================================
# .Chart を使用した条件分岐
# =============================================================================
apiVersion: v1
kind: ConfigMap
metadata:
  name: {{ .Chart.Name }}-version-info
data:
  # ハイフン付きの構文
  name: {{- .Chart.Name -}}

  # パイプ付きの構文
  version-quoted: {{ .Chart.Version | quote }}

  # 複合使用
  full-name: {{ printf "%s-%s" .Chart.Name .Chart.Version }}
```

### サンプル Chart.yaml の更新（必要に応じて）: `samples/helm/Chart.yaml`

現在のファイルにコメントを追加して、より詳細なテストが可能に:

```yaml
# Helm Chart for Argo Workflow samples
# This chart demonstrates various Argo Workflow patterns
apiVersion: v2
name: argo-workflow-sample  # The chart name used in templates
description: Sample Helm chart for Argo Workflows  # Chart description
type: application  # application or library
version: 0.1.0  # The chart version (SemVer 2)
appVersion: "3.5.0"  # The application version being deployed
```

## 実装順序（完了）

1. ✅ `src/argo/argo-types.ts` に型定義を追加
2. ✅ `src/argo/helm-chart-parser.ts` を新規作成（387行）
3. ✅ `src/argo/argo-definition-provider.ts` を修正
4. ✅ `src/argo/argo-hover-provider.ts` を修正
5. ✅ `samples/helm/templates/workflow.yaml` にサンプルを追加
6. ✅ `samples/helm/Chart.yaml` にコメントを追加
7. ✅ `test/suite/argo/helm-chart-parser.test.ts` を新規作成（271行）
8. ✅ 既存のホバー/定義プロバイダーテストに `.Chart` テストを追加
9. ✅ 動作確認（F5 で Extension Development Host を起動）
10. ✅ ビルド成功（`npm run compile`）
11. ✅ テストコンパイル成功（`npm run test-compile`）

## 実装時の追加対応

### 正規表現の改善

初期実装では `{{` の直後に `.Chart` があることを要求していましたが、`{{ printf "%s" .Chart.Name }}` のような関数内での使用に対応するため、以下のように改善：

- `.Chart.Property` パターンを直接検索
- マッチ後に前後の `{{` と `}}` の存在を確認
- 柔軟な検出を実現

### エッジケースのテスト追加

サンプルに以下のエッジケースを追加：

- ✅ ApiVersion プロパティ
- ✅ 文字列リテラル内: `"{{ .Chart.Name }}"`
- ✅ 複数行YAML文字列内
- ✅ 同一行複数参照
- ✅ ネストした関数内

### テストケース拡充

- `should detect in printf function` - 関数内での検出
- `should detect .Chart.ApiVersion` - ApiVersion プロパティ
- `should detect even in comment line` - コメント行での検出（制限事項）
- `should return undefined when no braces` - `{{ }}` なしは検出しない
- ホバープロバイダーの統合テスト2件追加

## `.Values` との違い

| 項目 | `.Values` | `.Chart` |
|------|-----------|----------|
| ソースファイル | `values.yaml` | `Chart.yaml` |
| パス構造 | ネスト可能（`.Values.a.b.c`） | フラット（`.Chart.Name`のみ） |
| 定義の検索 | インデントベースのパス追跡 | トップレベルキーのみ |
| 値の型 | 任意の YAML 構造 | 固定のスキーマ |
| ジャンプ機能 | 必要（値の定義場所へ） | 必要（フィールド定義へ） |
| ホバー | 値 + コメント | プロパティ説明 + 値 + コメント |

## 関連ファイル

### 新規作成

- [helm-chart-parser.ts](../../src/argo/helm-chart-parser.ts) - `.Chart` 参照検出とChart.yaml解析（387行）
- [helm-chart-parser.test.ts](../../test/suite/argo/helm-chart-parser.test.ts) - ユニットテスト（271行）

### 変更ファイル

- [argo-types.ts](../../src/argo/argo-types.ts) - 型定義（`HelmChartReference`, `HelmChartDefinition` 追加）
- [argo-definition-provider.ts](../../src/argo/argo-definition-provider.ts) - 定義ジャンプ機能追加
- [argo-hover-provider.ts](../../src/argo/argo-hover-provider.ts) - ホバー表示機能追加
- [argo-hover-provider.test.ts](../../test/suite/argo/argo-hover-provider.test.ts) - テスト追加

### サンプルファイル

- [samples/helm/Chart.yaml](../../samples/helm/Chart.yaml) - コメント追加
- [samples/helm/templates/workflow.yaml](../../samples/helm/templates/workflow.yaml) - `.Chart` 動作確認サンプル追加

### 参考実装

- [helm-values-parser.ts](../../src/argo/helm-values-parser.ts) - `.Values` の実装（参考）
- [helm-release-parser.ts](../../src/argo/helm-release-parser.ts) - `.Release` の実装（参考、ホバーのみ）
- [helm-utils.ts](../../src/argo/helm-utils.ts) - Chart ディレクトリ検索ユーティリティ
