# カテゴリC: Argoテンプレート構造解析のリファクタリング計画

## 概要

`argo-yaml-parser.ts` で正規表現を使用している Argo テンプレート構造解析（templates セクション検出、テンプレート定義検出、templateRef 解決など）を、YAMLパーサーベース処理に置き換える。

## 対象ファイル

- `src/argo/argo-yaml-parser.ts`（テンプレート構造解析部分）

## 現在の実装

### 使用している正規表現

#### Argo Workflow の検出（フォールバック用）

| 正規表現 | 目的 | 使用箇所 |
|---------|------|--------|
| `/apiVersion:\s*['"]?argoproj\.io\//` | apiVersion フィールドが argoproj.io であるか検出 | L50: `isArgoWorkflowDocument()` |
| `/kind:\s*['"]?(Workflow\|CronWorkflow\|WorkflowTemplate\|ClusterWorkflowTemplate)['"]?/` | kind フィールドが Argo 系リソースであるか検出 | L51: `isArgoWorkflowDocument()` |

#### テンプレート定義の検出（テキストベースパーサー）

| 正規表現 | 目的 | 使用箇所 |
|---------|------|--------|
| `/^kind:\s*['"]?(ClusterWorkflowTemplate\|WorkflowTemplate\|CronWorkflow\|Workflow)['"]?/` | kind の検出 | L542 |
| `/^\s*name:\s*['"]?([\w-]+)['"]?\s*$/` | metadata.name の検出 | L549 |
| `/^(\s*)templates:/` | templates セクションの検出 | L560, L974, L1379, 他多数 |
| `/^(\s*)-\s*name:\s*['"]?([\w-]+)['"]?/` | テンプレート定義（`- name: xxx`）の検出 | L585, L1309 |
| `/^\s*template:\s*([\w-]+)/` | template: フィールド | L1309 |

#### YAML 構造解析用

| 正規表現 | 検出対象 | 使用箇所 |
|---------|---------|--------|
| `/^(\s*)inputs:/` | inputs セクション開始 | L1476, L1593, 他 |
| `/^(\s*)outputs:/` | outputs セクション開始 | L2249 |
| `/^(\s*)parameters:/` | parameters セクション開始 | L1123, L1491, 他 |
| `/^(\s*)artifacts:/` | artifacts セクション開始 | L1609, L2265 |
| `/^\s*-\s*name:\s*([\w-]+)/` | パラメータ/アーティファクト定義 | L1139, L1504, 他 |

#### templateRef 解決

| 正規表現 | 検出対象 | 使用箇所 |
|---------|---------|--------|
| `/template:\s*['"]?([\w-]+)['"]?/` | template: xxx パターン | L415 |
| `/name:\s*(.+)/` | name: フィールド | L506 |
| `/clusterScope:\s*(true)/` | clusterScope: true の検出 | L510 |

### 処理の流れ（テキストベースパーサー）

1. ファイルを1行ずつ処理
2. `kind:` 行を検出して kind を記録
3. `metadata.name:` 行を検出して workflowName を記録
4. `templates:` 行を検出してセクション開始とインデントを記録
5. `- name:` 行（正しいインデントレベル）を検出してテンプレート定義として記録
6. インデント追跡でセクション境界を判定

### なぜテキストベースパーサーを使用？

- **Helm テンプレート対応**: YAMLパーサーは `{{...}}` を文字列として解析
- **インデント情報**: セクション境界の正確な判定にインデント情報が必要
- **複数ドキュメント**: `---` 区切りで複数の YAML ドキュメントを処理

## 前提条件

**Helm Template 互換性ポリシー**

このリファクタリングは、`helm template` コマンドでコンパイル可能な構文のみをサポートします。非互換な構文（コメント内のHelm構文、誤ったバッククォート、シングルクォートのincludeなど）は将来のlint機能で検出予定です。詳細は [src/argo/argo-yaml-parser.ts](../src/argo/argo-yaml-parser.ts) の冒頭コメントを参照してください。

## 問題点

1. **正規表現の複雑さ**: インデント追跡とパターンマッチングの組み合わせが複雑
2. **保守性**: 新しい Argo フィールドへの対応が困難
3. **エラー処理**: YAML 構文エラー時の挙動が不明確
4. **Helm 構文の扱い**: `name: "{{.Values.templateName}}"` のような動的名前に未対応

## 提案する実装

### 二段階アプローチ: 通常YAML vs Helmテンプレート

```typescript
/**
 * メイン処理: ファイルタイプに応じて処理を分岐
 */
function findTemplateDefinitions(document: vscode.TextDocument): TemplateDefinition[] {
    if (isHelmTemplate(document)) {
        // Helm テンプレートの場合: helm template 変換 -> YAML パーサー
        return findTemplateDefinitionsViaHelmTemplate(document);
    } else {
        // 通常 YAML の場合: 既存の YAML パーサー（js-yaml）を使用
        return findTemplateDefinitionsViaYamlParser(document);
    }
}
```

### 通常YAMLの処理（置き換え優先度: 高）

```typescript
import * as yaml from 'js-yaml';

function findTemplateDefinitionsViaYamlParser(document: vscode.TextDocument): TemplateDefinition[] {
    const text = document.getText();
    const definitions: TemplateDefinition[] = [];

    try {
        // 複数ドキュメント対応
        const docs = yaml.loadAll(text);

        for (const doc of docs) {
            if (!isArgoWorkflowType(doc)) {
                continue;
            }

            const kind = doc.kind;
            const workflowName = doc.metadata?.name;
            const templates = doc.spec?.templates || [];

            for (const template of templates) {
                if (template.name && typeof template.name === 'string') {
                    definitions.push({
                        name: template.name,
                        kind: kind,
                        workflowName: workflowName,
                        // 位置情報は別途取得（後述）
                    });
                }
            }
        }
    } catch (error) {
        // YAML パースエラー時はテキストベースパーサーにフォールバック
        return findTemplateDefinitionsByText(document);
    }

    return definitions;
}

function isArgoWorkflowType(doc: any): boolean {
    const apiVersion = doc.apiVersion || '';
    const kind = doc.kind || '';

    return apiVersion.includes('argoproj.io') &&
           ['Workflow', 'CronWorkflow', 'WorkflowTemplate', 'ClusterWorkflowTemplate'].includes(kind);
}
```

### Helmテンプレートの処理（置き換え優先度: 中）

```typescript
async function findTemplateDefinitionsViaHelmTemplate(
    document: vscode.TextDocument
): Promise<TemplateDefinition[]> {
    try {
        // helm template で変換
        const renderedYaml = await runHelmTemplate(document);

        // 変換後の YAML をパース
        const docs = yaml.loadAll(renderedYaml);

        const definitions: TemplateDefinition[] = [];

        for (const doc of docs) {
            if (!isArgoWorkflowType(doc)) {
                continue;
            }

            const templates = doc.spec?.templates || [];

            for (const template of templates) {
                if (template.name && typeof template.name === 'string') {
                    // 元のテンプレートファイル内での位置を検索
                    const position = findTemplateNamePosition(document, template.name);

                    definitions.push({
                        name: template.name,
                        kind: doc.kind,
                        workflowName: doc.metadata?.name,
                        position: position  // 元ファイル内の位置
                    });
                }
            }
        }

        return definitions;
    } catch (error) {
        // helm template 失敗時はテキストベースパーサーにフォールバック
        return findTemplateDefinitionsByText(document);
    }
}
```

### 位置情報の取得（課題）

YAMLパーサー（js-yaml）は位置情報を保持しないため、以下の2つのアプローチを検討：

#### アプローチ1: テキスト検索による位置特定

```typescript
function findTemplateNamePosition(
    document: vscode.TextDocument,
    templateName: string
): vscode.Position | undefined {
    const text = document.getText();
    const lines = text.split('\n');

    // templates セクション内で - name: <templateName> を検索
    let inTemplatesSection = false;

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];

        if (/^\s*templates:/.test(line)) {
            inTemplatesSection = true;
            continue;
        }

        if (inTemplatesSection) {
            const match = line.match(/^\s*-\s*name:\s*['"]?(\w[\w-]*)['"]?/);
            if (match && match[1] === templateName) {
                return new vscode.Position(i, match.index || 0);
            }

            // セクション終了判定（インデント減少）
            if (/^[^\s]/.test(line) && line.trim() !== '') {
                inTemplatesSection = false;
            }
        }
    }

    return undefined;
}
```

**問題点:**
- 同じ名前のテンプレートが複数ある場合、最初のものしか検出できない
- Helm 構文（`{{...}}`）を含む name の場合、マッチしない

#### アプローチ2: yaml-ast-parser の使用

```typescript
import * as yamlAst from 'yaml-ast-parser';

function findTemplateDefinitionsWithPosition(document: vscode.TextDocument): TemplateDefinition[] {
    const text = document.getText();
    const ast = yamlAst.load(text);

    const definitions: TemplateDefinition[] = [];

    // AST をトラバース
    function traverse(node: yamlAst.YAMLNode) {
        if (node.kind === yamlAst.Kind.MAP) {
            const mapNode = node as yamlAst.YamlMap;
            for (const mapping of mapNode.mappings) {
                if (mapping.key.value === 'name') {
                    // name フィールドの位置情報を取得
                    const position = new vscode.Position(
                        mapping.value.startPosition,
                        0
                    );

                    definitions.push({
                        name: mapping.value.value,
                        position: position
                    });
                }
            }
        }

        // 子ノードを再帰的にトラバース
        if (node.mappings) {
            node.mappings.forEach(m => {
                traverse(m.key);
                traverse(m.value);
            });
        }
    }

    traverse(ast);
    return definitions;
}
```

**メリット:**
- 位置情報が正確
- AST として扱えるため、構造的な処理が可能

**デメリット:**
- yaml-ast-parser は Helm 構文（`{{...}}`）に未対応（パースエラー）
- 型定義が不完全
- js-yaml より機能が少ない

## 推奨実装戦略

### Phase 1: 通常YAMLの置き換え（優先度: 高）

1. **通常YAMLファイルのみ対象**
   - Helm テンプレートは既存のテキストベースパーサーを維持
   - `isHelmTemplate()` で判定

2. **js-yaml + テキスト検索**
   - YAMLパーサーで構造解析
   - 位置情報はテキスト検索で取得

3. **フォールバック戦略**
   - YAML パースエラー時はテキストベースパーサー

### Phase 2: Helmテンプレート対応（優先度: 中）

1. **helm template 変換の統合**
   - キャッシング戦略の実装
   - バックグラウンド実行

2. **位置情報の解決**
   - レンダリング結果と元ファイルの対応付け
   - `# Source:` コメント情報の活用

### Phase 3: 最適化（優先度: 低）

1. **yaml-ast-parser の評価**
   - 通常 YAML での使用を検討
   - パフォーマンステスト

2. **増分解析**
   - ファイル変更時の差分検出
   - キャッシュの効率化

## メリット

1. **通常YAMLでの精度向上**: YAML パーサーによる正確な構造解析
2. **保守性向上**: 正規表現パターンの削減
3. **拡張性**: 新しい Argo フィールドへの対応が容易

## デメリット

1. **実装の複雑さ**: Helm/非Helmでの処理分岐
2. **位置情報の取得**: 追加のテキスト検索が必要
3. **helm template のオーバーヘッド**: Helm テンプレートでのパフォーマンス低下

## 影響範囲

- `argo-yaml-parser.ts` のテンプレート定義検出ロジック
- `argo-definition-provider.ts` の定義検索処理
- `argo-hover-provider.ts` のホバー情報取得
- テストケース（既存テストの更新 + 新規テスト追加）

## 実装ステップ

1. **Phase 1-1: YAMLベース抽出関数の実装**
   - `findTemplateDefinitionsViaYamlParser()` 実装
   - Helm判定ロジックの実装

2. **Phase 1-2: 位置情報取得の実装**
   - `findTemplateNamePosition()` 実装
   - テストケース追加

3. **Phase 1-3: 統合とテスト**
   - メインロジックへの統合
   - 既存テストがパスすることを確認

4. **Phase 2: Helm対応**
   - helm template 変換処理の実装
   - キャッシング戦略

## リスク評価

| リスク | 影響度 | 対策 |
|--------|--------|------|
| 位置情報が不正確 | 中 | テキスト検索ロジックの改善、yaml-ast-parser の評価 |
| Helm テンプレートのパフォーマンス低下 | 中 | キャッシング、バックグラウンド実行 |
| 既存機能の破壊 | 高 | フォールバック戦略、段階的実装 |
| 複数の同名テンプレート | 低 | コンテキスト情報（kind, workflowName）で区別 |

## 成功基準

- [x] 通常YAMLファイルでテンプレート定義を正確に検出できる
- [x] 位置情報が正確（"定義へ移動"が正しく動作）
- [x] Helm テンプレートは既存動作を維持
- [x] すべての既存テストがパスする (146 passing)
- [x] パフォーマンスが既存実装と同等以上（むしろ大幅に改善：10秒 → 0.8秒）

## 実施結果（2026-01-25）

### Phase 1: 既に完了済み

コード調査の結果、Phase 1で推奨されていた「通常YAMLのYAMLパーサーベース処理」は**既に実装済み**であることが判明：

- `findTemplateDefinitions()`: YAMLパーサー（js-yaml）を使用、Helmテンプレートにはテキストベースフォールバック
- `findTemplateReferenceAtPosition()`: YAMLパーサーベースで実装済み
- テスト: 146個全て成功

### 追加改善: テストパフォーマンス最適化

Phase 1が完了していたため、発見されたパフォーマンス問題を修正：

**問題**:
- テスト実行に10秒かかっていた
- `HelmChartIndexer.indexChartForFile()` が毎回3秒のタイムアウトを待機

**解決策** (`src/argo/helm-chart-indexer.ts`):
1. **ファイルパスキャッシュ**: `fileToChartMap` を追加し、同じファイルへの重複呼び出しを回避
2. **同期的Chart.yaml検索**: `findChartDirSync()` メソッドを実装し、ファイルパスから親ディレクトリを高速に遡って検索
3. 非同期の `pickChartForFile()` はフォールバックとして維持

**結果**:
- テスト実行時間: 10秒 → **803ms（約0.8秒）**
- **約12倍の高速化**を達成
- Helm Releaseホバーテスト: 各3秒 → 46ms以下

### Phase 2について

Phase 2（Helmテンプレートの動的名前対応）は、プラン自体が「Phase 1のみ実装を推奨」としているため、今回は対象外。将来的にパフォーマンスとメリットを評価した上で判断する。

## 備考

このカテゴリは **通常YAMLでは置き換え優先度が高い** が、Helmテンプレートでは複雑性が増すため、Phase 1（通常YAML）のみ実装を推奨。Phase 2（Helm対応）はパフォーマンスとメリットを評価してから判断。

**結論**: Phase 1の目標は既に達成されており、追加でテストパフォーマンスの大幅な改善も実施した。このプランは完了とする。
