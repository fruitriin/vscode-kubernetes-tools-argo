# Helm `.Release` 構文サポート実装計画

## 概要

Helm テンプレートで使用される `.Release` ビルトインオブジェクトに対するホバー機能を実装する。
`.Release` は実行時にHelmが動的に設定する値であるため、定義へのジャンプは不要で、ホバーで説明を表示するのみとする。

## 対象構文

| プロパティ | 説明 |
|-----------|------|
| `{{ .Release.Name }}` | リリース名（`helm install <name>` で指定した名前） |
| `{{ .Release.Namespace }}` | リリースの名前空間 |
| `{{ .Release.Service }}` | リリースを管理しているサービス（常に "Helm"） |
| `{{ .Release.IsUpgrade }}` | アップグレード操作の場合は true |
| `{{ .Release.IsInstall }}` | インストール操作の場合は true |
| `{{ .Release.Revision }}` | リビジョン番号（1から始まる整数） |

## 1. 型定義の変更

### ファイル: `src/argo/argo-types.ts`

新しいインターフェースを追加:

```typescript
/**
 * Helm Release 参照の情報
 */
export interface HelmReleaseReference {
    /** プロパティ名 (例: "Name", "Namespace") */
    property: HelmReleaseProperty;
    /** 参照の位置 (.Release.Property 全体) */
    range: vscode.Range;
}

/**
 * Helm Release のプロパティ
 */
export type HelmReleaseProperty =
    | 'Name'
    | 'Namespace'
    | 'Service'
    | 'IsUpgrade'
    | 'IsInstall'
    | 'Revision';
```

## 2. パーサーの変更

### 新規ファイル: `src/argo/helm-release-parser.ts`

`.Values` パーサーと同様のパターンで実装:

```typescript
import * as vscode from 'vscode';
import { HelmReleaseReference, HelmReleaseProperty } from './argo-types';

/**
 * サポートする .Release プロパティ一覧
 */
const RELEASE_PROPERTIES: HelmReleaseProperty[] = [
    'Name',
    'Namespace',
    'Service',
    'IsUpgrade',
    'IsInstall',
    'Revision'
];

/**
 * カーソル位置が {{ .Release.xxx }} 内にあるか検出
 */
export function findHelmReleaseReferenceAtPosition(
    document: vscode.TextDocument,
    position: vscode.Position
): HelmReleaseReference | undefined {
    const line = document.lineAt(position.line).text;
    const offset = position.character;

    // 正規表現: {{ .Release.Property }}
    // ハイフン付きも対応: {{- .Release.Property }}
    // パイプ付きも対応: {{ .Release.Name | quote }}
    const regex = /\{\{[-\s]*\.Release\.(Name|Namespace|Service|IsUpgrade|IsInstall|Revision)\b/g;

    let match;
    while ((match = regex.exec(line)) !== null) {
        const property = match[1] as HelmReleaseProperty;

        // .Release.Property 部分の範囲を計算
        const dotReleaseStart = match.index + match[0].indexOf('.Release');
        const propertyEnd = dotReleaseStart + `.Release.${property}`.length;

        if (offset >= dotReleaseStart && offset <= propertyEnd) {
            return {
                property,
                range: new vscode.Range(
                    position.line, dotReleaseStart,
                    position.line, propertyEnd
                )
            };
        }
    }

    return undefined;
}

/**
 * .Release プロパティの説明を取得
 */
export function getReleasePropertyDescription(property: HelmReleaseProperty): {
    title: string;
    description: string;
    valueType: string;
    example?: string;
} {
    const descriptions: Record<HelmReleaseProperty, {
        title: string;
        description: string;
        valueType: string;
        example?: string;
    }> = {
        Name: {
            title: 'Release Name',
            description: 'The name of the release, specified with `helm install <name>` or auto-generated.',
            valueType: 'string',
            example: 'my-release'
        },
        Namespace: {
            title: 'Release Namespace',
            description: 'The namespace where the release is deployed. Specified with `helm install --namespace <ns>` or defaults to the current kubectl context namespace.',
            valueType: 'string',
            example: 'default'
        },
        Service: {
            title: 'Release Service',
            description: 'The service that is rendering the present template. Always "Helm" when using Helm.',
            valueType: 'string',
            example: 'Helm'
        },
        IsUpgrade: {
            title: 'Is Upgrade',
            description: 'Returns `true` if the current operation is an upgrade (`helm upgrade`). Useful for conditional logic during upgrades.',
            valueType: 'boolean',
            example: 'true'
        },
        IsInstall: {
            title: 'Is Install',
            description: 'Returns `true` if the current operation is an install (`helm install`). Useful for conditional logic during initial installation.',
            valueType: 'boolean',
            example: 'true'
        },
        Revision: {
            title: 'Release Revision',
            description: 'The revision number of the release. Starts at 1 for `helm install` and increments with each `helm upgrade`.',
            valueType: 'integer',
            example: '1'
        }
    };

    return descriptions[property];
}
```

## 3. ホバープロバイダーの変更

### ファイル: `src/argo/argo-hover-provider.ts`

#### インポートの追加

```typescript
import {
    findHelmReleaseReferenceAtPosition,
    getReleasePropertyDescription
} from './helm-release-parser';
import { HelmReleaseReference } from './argo-types';
```

#### `provideHover` メソッドへの追加

Helm テンプレートチェック内（`.Values` チェックの近く）に追加:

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

    // 0.5. Helm Release 参照をチェック ({{ .Release.xxx }})
    const releaseRef = findHelmReleaseReferenceAtPosition(document, position);
    if (releaseRef) {
        return this.createReleaseHover(releaseRef);
    }

    // 1. Helm include/template 参照をチェック ({{ include "xxx" . }})
    // ...
}
```

#### 新メソッド `createReleaseHover` の追加

```typescript
/**
 * Helm Release 参照 ({{ .Release.xxx }}) のホバー内容を生成
 */
private createReleaseHover(releaseRef: HelmReleaseReference): vscode.Hover {
    const info = getReleasePropertyDescription(releaseRef.property);

    const md = new vscode.MarkdownString();
    md.appendMarkdown(`**Helm Release: ${info.title}**\n\n`);
    md.appendMarkdown(`\`.Release.${releaseRef.property}\`\n\n`);
    md.appendMarkdown(`${info.description}\n\n`);
    md.appendMarkdown(`**Type**: \`${info.valueType}\`\n\n`);

    if (info.example) {
        md.appendMarkdown(`**Example**: \`${info.example}\``);
    }

    return new vscode.Hover(md, releaseRef.range);
}
```

## 4. 各プロパティの説明文

| プロパティ | タイトル | 説明 | 型 | 例 |
|-----------|---------|------|-----|-----|
| `Name` | Release Name | The name of the release, specified with `helm install <name>` or auto-generated. | string | `my-release` |
| `Namespace` | Release Namespace | The namespace where the release is deployed. Specified with `helm install --namespace <ns>` or defaults to the current kubectl context namespace. | string | `default` |
| `Service` | Release Service | The service that is rendering the present template. Always "Helm" when using Helm. | string | `Helm` |
| `IsUpgrade` | Is Upgrade | Returns `true` if the current operation is an upgrade (`helm upgrade`). Useful for conditional logic during upgrades. | boolean | `true` |
| `IsInstall` | Is Install | Returns `true` if the current operation is an install (`helm install`). Useful for conditional logic during initial installation. | boolean | `true` |
| `Revision` | Release Revision | The revision number of the release. Starts at 1 for `helm install` and increments with each `helm upgrade`. | integer | `1` |

## 5. テストケース

### 新規ファイル: `test/suite/argo/helm-release-parser.test.ts`

```typescript
import * as assert from 'assert';
import * as vscode from 'vscode';
import {
    findHelmReleaseReferenceAtPosition,
    getReleasePropertyDescription
} from '../../../src/argo/helm-release-parser';

suite('Helm Release Parser Test Suite', () => {

    suite('findHelmReleaseReferenceAtPosition', () => {

        async function createDocument(content: string): Promise<vscode.TextDocument> {
            return vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });
        }

        test('should detect .Release.Name', async () => {
            const doc = await createDocument('name: {{ .Release.Name }}');
            const ref = findHelmReleaseReferenceAtPosition(doc, new vscode.Position(0, 15));

            assert.ok(ref);
            assert.strictEqual(ref.property, 'Name');
        });

        test('should detect .Release.Namespace', async () => {
            const doc = await createDocument('namespace: {{ .Release.Namespace }}');
            const ref = findHelmReleaseReferenceAtPosition(doc, new vscode.Position(0, 20));

            assert.ok(ref);
            assert.strictEqual(ref.property, 'Namespace');
        });

        test('should detect .Release.Service', async () => {
            const doc = await createDocument('service: {{ .Release.Service }}');
            const ref = findHelmReleaseReferenceAtPosition(doc, new vscode.Position(0, 18));

            assert.ok(ref);
            assert.strictEqual(ref.property, 'Service');
        });

        test('should detect .Release.IsUpgrade', async () => {
            const doc = await createDocument('{{- if .Release.IsUpgrade }}');
            const ref = findHelmReleaseReferenceAtPosition(doc, new vscode.Position(0, 15));

            assert.ok(ref);
            assert.strictEqual(ref.property, 'IsUpgrade');
        });

        test('should detect .Release.IsInstall', async () => {
            const doc = await createDocument('{{- if .Release.IsInstall }}');
            const ref = findHelmReleaseReferenceAtPosition(doc, new vscode.Position(0, 15));

            assert.ok(ref);
            assert.strictEqual(ref.property, 'IsInstall');
        });

        test('should detect .Release.Revision', async () => {
            const doc = await createDocument('revision: {{ .Release.Revision }}');
            const ref = findHelmReleaseReferenceAtPosition(doc, new vscode.Position(0, 20));

            assert.ok(ref);
            assert.strictEqual(ref.property, 'Revision');
        });

        test('should detect with hyphen prefix', async () => {
            const doc = await createDocument('{{- .Release.Name -}}');
            const ref = findHelmReleaseReferenceAtPosition(doc, new vscode.Position(0, 10));

            assert.ok(ref);
            assert.strictEqual(ref.property, 'Name');
        });

        test('should detect with pipe', async () => {
            const doc = await createDocument('name: {{ .Release.Name | quote }}');
            const ref = findHelmReleaseReferenceAtPosition(doc, new vscode.Position(0, 15));

            assert.ok(ref);
            assert.strictEqual(ref.property, 'Name');
        });

        test('should return undefined for .Values', async () => {
            const doc = await createDocument('{{ .Values.name }}');
            const ref = findHelmReleaseReferenceAtPosition(doc, new vscode.Position(0, 10));

            assert.strictEqual(ref, undefined);
        });

        test('should return undefined when cursor outside range', async () => {
            const doc = await createDocument('name: {{ .Release.Name }}');
            const ref = findHelmReleaseReferenceAtPosition(doc, new vscode.Position(0, 0));

            assert.strictEqual(ref, undefined);
        });

        test('should return undefined for unsupported property', async () => {
            const doc = await createDocument('{{ .Release.Unknown }}');
            const ref = findHelmReleaseReferenceAtPosition(doc, new vscode.Position(0, 15));

            assert.strictEqual(ref, undefined);
        });
    });

    suite('getReleasePropertyDescription', () => {

        test('should return description for Name', () => {
            const desc = getReleasePropertyDescription('Name');
            assert.strictEqual(desc.title, 'Release Name');
            assert.strictEqual(desc.valueType, 'string');
            assert.ok(desc.description.includes('helm install'));
        });

        test('should return description for all properties', () => {
            const properties = ['Name', 'Namespace', 'Service', 'IsUpgrade', 'IsInstall', 'Revision'] as const;

            for (const prop of properties) {
                const desc = getReleasePropertyDescription(prop);
                assert.ok(desc.title, `${prop} should have title`);
                assert.ok(desc.description, `${prop} should have description`);
                assert.ok(desc.valueType, `${prop} should have valueType`);
            }
        });
    });
});
```

### ホバープロバイダーテストへの追加

`test/suite/argo/argo-hover-provider.test.ts` に追加:

```typescript
suite('Helm Release hover', () => {
    test('should return hover for .Release.Name in Helm template', async function() {
        this.timeout(10000);

        const sampleFile = path.resolve(__dirname, '../../../../samples/helm/templates/workflow.yaml');
        const document = await vscode.workspace.openTextDocument(sampleFile);

        // {{ .Release.Name }} を含む行を探す
        const text = document.getText();
        const releaseMatch = text.match(/\.Release\.Name/);
        if (!releaseMatch) {
            this.skip();
            return;
        }

        const releaseIndex = text.indexOf('.Release.Name');
        const position = document.positionAt(releaseIndex + 9); // "Name" の位置

        const hover = await hoverProvider.provideHover(
            document,
            position,
            new vscode.CancellationTokenSource().token
        );

        assert.ok(hover, 'Hover should be returned');

        const content = hover.contents[0];
        if (content instanceof vscode.MarkdownString) {
            assert.ok(content.value.includes('Helm Release'), 'Should include Helm Release header');
            assert.ok(content.value.includes('Name'), 'Should include property name');
        }
    });
});
```

## 6. 動作確認用サンプル

### 既存ファイルへの追記: `samples/helm/templates/workflow.yaml`

ファイル末尾に以下のセクションを追加:

```yaml
---
# =============================================================================
# Helm .Release 参照 動作確認用サンプル
# =============================================================================
#
# 【テスト方法】
# 1. F5 で Extension Development Host を起動
# 2. このファイルを開く
# 3. .Release.xxx にカーソルを置いてホバー
#
# 【対応パターン】
# ✅ .Release.Name       - リリース名
# ✅ .Release.Namespace  - 名前空間
# ✅ .Release.Service    - サービス名 (常に "Helm")
# ✅ .Release.IsUpgrade  - アップグレード判定
# ✅ .Release.IsInstall  - インストール判定
# ✅ .Release.Revision   - リビジョン番号
# =============================================================================

apiVersion: v1
kind: ConfigMap
metadata:
  # -------------------------------------------------------------------------
  # .Release.Name - リリース名
  # ホバーで説明が表示されるはず
  # -------------------------------------------------------------------------
  name: {{ .Release.Name }}-release-test

  # -------------------------------------------------------------------------
  # .Release.Namespace - 名前空間
  # -------------------------------------------------------------------------
  namespace: {{ .Release.Namespace }}

  labels:
    app.kubernetes.io/managed-by: {{ .Release.Service }}

  annotations:
    # -------------------------------------------------------------------------
    # .Release.Revision - リビジョン番号
    # -------------------------------------------------------------------------
    helm.sh/revision: "{{ .Release.Revision }}"

data:
  release-info: |
    Name: {{ .Release.Name }}
    Namespace: {{ .Release.Namespace }}
    Service: {{ .Release.Service }}
    Revision: {{ .Release.Revision }}

---
# =============================================================================
# 条件分岐での .Release 使用パターン
# =============================================================================
{{- if .Release.IsInstall }}
apiVersion: v1
kind: ConfigMap
metadata:
  name: {{ .Release.Name }}-install-only
  namespace: {{ .Release.Namespace }}
data:
  message: "This ConfigMap is only created on initial install"
{{- end }}

---
{{- if .Release.IsUpgrade }}
apiVersion: v1
kind: ConfigMap
metadata:
  name: {{ .Release.Name }}-upgrade-only
  namespace: {{ .Release.Namespace }}
data:
  message: "This ConfigMap is only created on upgrade"
  previous-revision: "{{ sub .Release.Revision 1 }}"
{{- end }}
```

## 実装順序

1. `src/argo/argo-types.ts` に型定義を追加
2. `src/argo/helm-release-parser.ts` を新規作成
3. `src/argo/argo-hover-provider.ts` を修正
4. `samples/helm/templates/workflow.yaml` にサンプルを追加
5. `test/suite/argo/helm-release-parser.test.ts` を新規作成
6. `test/suite/argo/argo-hover-provider.test.ts` にテストを追加
7. 動作確認（F5 で Extension Development Host を起動）

## 注意事項

- `.Release` は Helm が実行時に設定する値のため、`values.yaml` には存在しない
- 定義へのジャンプ機能は不要（動的な値のため）
- ホバーでは説明文と型情報のみを表示
- `.Release` 以外のビルトインオブジェクト（`.Chart`, `.Files`, `.Capabilities`）は将来の拡張として別計画で対応

## 関連ファイル

- [helm-values-parser.ts](../src/argo/helm-values-parser.ts) - `.Values` の実装（参考）
- [argo-hover-provider.ts](../src/argo/argo-hover-provider.ts) - ホバープロバイダー
- [argo-types.ts](../src/argo/argo-types.ts) - 型定義

---

## 実装完了 (2026-01-24)

### ✅ 実装済みファイル

| ファイル | 状態 | 備考 |
|---------|------|------|
| `src/argo/argo-types.ts` | ✅ 完了 | `HelmReleaseReference`, `HelmReleaseProperty` 型を追加 |
| `src/argo/helm-release-parser.ts` | ✅ 完了 | 新規作成。`.Release` 参照の検出と説明取得 |
| `src/argo/argo-hover-provider.ts` | ✅ 完了 | `.Release` ホバーサポートを追加。Helm テンプレート優先処理に変更 |
| `samples/helm/templates/workflow.yaml` | ✅ 完了 | `.Release` 動作確認用サンプルを追加 |
| `test/suite/argo/helm-release-parser.test.ts` | ✅ 完了 | 新規作成。パーサーのユニットテスト |
| `test/suite/argo/argo-hover-provider.test.ts` | ✅ 完了 | `.Release` ホバーのテストを追加 |

### 📝 実装の詳細

#### 正規表現の改善
計画時の正規表現では `{{- if .Release.IsInstall }}` のような条件文に対応できなかったため、以下のように修正：

```typescript
// 修正前（計画時）
const regex = /\{\{[-\s]*\.Release\.(Name|Namespace|Service|IsUpgrade|IsInstall|Revision)\b/g;

// 修正後（実装時）
const regex = /\{\{[^}]*\.Release\.(Name|Namespace|Service|IsUpgrade|IsInstall|Revision)\b/g;
```

`{{` と `.Release` の間に任意の文字（`if `, `-`, スペースなど）を許可することで、より柔軟なマッチングを実現。

#### ホバープロバイダーの処理順序変更
Helm テンプレート内の `.Release` は Argo Workflow 以外のリソース（ConfigMap など）でも使用されるため、処理順序を変更：

```typescript
// Helm テンプレートファイルの場合（Argo 以外のリソースでも Helm 機能をサポート）
if (isHelmTemplate(document)) {
    // Helm 固有の機能を先に処理
    // - .Values
    // - .Release ← 追加
    // - include/template
}

// Argo Workflow YAML でなければ以降の Argo 固有機能をスキップ
if (!isArgoWorkflowDocument(document)) {
    return undefined;
}
```

### 🎯 動作確認済み

- ✅ 全6プロパティのホバー表示
- ✅ 条件文 (`{{- if .Release.IsInstall }}`) 内の検出
- ✅ パイプ (`{{ .Release.Name | quote }}`) 付きパターン
- ✅ Argo Workflow 以外のリソース（ConfigMap）でも動作
- ✅ ユニットテストすべて通過

### 🔄 計画との差分

| 項目 | 計画 | 実装 | 備考 |
|------|------|------|------|
| 正規表現パターン | `\{\{[-\s]*\.Release\.` | `\{\{[^}]*\.Release\.` | 条件文対応のため改善 |
| ホバープロバイダー処理順 | Argo チェック → Helm 処理 | Helm 処理 → Argo チェック | ConfigMap 等での動作保証 |

### 📦 ビルド確認

```bash
npm run compile      # ✅ 成功
npm run test-compile # ✅ 成功
npm run test         # ✅ すべてのテスト通過
```

### 次のステップ（将来の拡張）

- `.Chart` ビルトインオブジェクトのサポート
- `.Files` ビルトインオブジェクトのサポート
- `.Capabilities` ビルトインオブジェクトのサポート
