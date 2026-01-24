# Helm テンプレートパーサー実装計画

## 背景

現在のArgo Workflows "定義へ移動"機能は、Helmテンプレート内のリテラル値のみ対応している。
`{{ .Values.xxx }}` や `{{ include "xxx" . }}` のような動的値を解決できれば、より多くのケースでジャンプが可能になる。

## 現状分析

### 現在のテキストベースパーサーの課題

[argo-yaml-parser.ts](src/argo/argo-yaml-parser.ts) の `findTemplateDefinitionsByText` 関数（約90行）:

```yaml
# 現在のパーサーが処理するソースファイル
{{- if .Values.workflowTemplate.enabled }}
apiVersion: argoproj.io/v1alpha1
kind: WorkflowTemplate
metadata:
  name: {{ include "argo-workflow-sample.fullname" . }}
spec:
  templates:
    - name: hello
{{- end }}
```

**問題点:**
1. `kind:` の検出 → 正規表現で対応 ✅
2. `metadata.name` が `{{ include ... }}` → 解決不可 ❌
3. Helm構文 `{{- if }}` がYAML文字列として扱われる
4. 標準YAMLパーサーが使えず、インデントベースの推測が必要
5. 正規表現の順序問題など、エッジケースが多い

### 既存のHelm関連実装

拡張機能には既にHelmサポートが存在する：

1. **HelmTemplateCompletionProvider** ([helm.completionProvider.ts](src/helm.completionProvider.ts))
   - `valuesCache` - values.yamlをYAMLとしてパース・キャッシュ
   - `.Values.xxx` パスの補完を提供

2. **pickChartForFile** ([helm.exec.ts](src/helm.exec.ts))
   - ファイルパスから所属するHelmチャートを特定

3. **helm template コマンド**
   - 外部バイナリを使用してテンプレートをレンダリング
   - `--show-only` で特定ファイルのみレンダリング可能

## 推奨アプローチ: helm template パイプライン

### アーキテクチャ

```
┌─────────────────┐    ┌─────────────────┐    ┌─────────────────┐
│ Helm Template   │ -> │ helm template   │ -> │ Argo Workflow   │
│ (ソースファイル)  │    │ (レンダリング)    │    │ Parser (YAML)   │
└─────────────────┘    └─────────────────┘    └─────────────────┘
        │                      │                      │
        │                      ▼                      ▼
        │              ┌─────────────────┐    ┌─────────────────┐
        │              │ クリーンなYAML   │    │ 標準YAMLパーサー │
        │              │ (Helm構文なし)   │    │ で解析可能      │
        │              └─────────────────┘    └─────────────────┘
        │                      │
        ▼                      ▼
┌─────────────────────────────────────────────────────────────────┐
│                    インデックス構築                              │
│  key: "WorkflowTemplate:my-release-chart"                       │
│  value: { sourceUri, renderedName, templates[] }                │
└─────────────────────────────────────────────────────────────────┘
```

### helm template 出力例

```yaml
---
# Source: my-chart/templates/workflow-template.yaml
apiVersion: argoproj.io/v1alpha1
kind: WorkflowTemplate
metadata:
  name: my-release-my-chart    # ← 解決済み！
  namespace: argo              # ← 解決済み！
spec:
  templates:
    - name: hello
      container:
        image: alpine          # ← 解決済み！
```

### テキストベース vs helm template 比較

| 処理 | テキストベース（現在） | helm template後 |
|------|----------------------|-----------------|
| YAMLパース | ❌ 正規表現/インデント推測 | ✅ 標準YAMLパーサー |
| kind検出 | ⚠️ 正規表現（順序問題あり） | ✅ `doc.kind` |
| metadata.name取得 | ❌ Helm構文で不可 | ✅ 解決済み値 |
| templates配列 | ⚠️ インデント計算（±2許容） | ✅ 配列として取得 |
| 条件分岐 | ⚠️ 全内容が見える | ✅ 評価後のみ |
| コード量 | 約90行（複雑） | 約30行（シンプル） |
| 信頼性 | ⚠️ エッジケース多い | ✅ 堅牢 |

### 実装方法

#### インデックス構築（helm template使用）

```typescript
interface RenderedTemplateInfo {
    sourceUri: vscode.Uri;           // 元のテンプレートファイル
    renderedName: string;            // レンダリング後の metadata.name
    kind: ArgoWorkflowKind;
    templates: Map<string, TemplateDefinition>;
}

class HelmAwareArgoIndex {
    private renderedIndex: Map<string, RenderedTemplateInfo> = new Map();

    async indexChart(chartDir: string): Promise<void> {
        // helm template を実行
        const result = await helmExecAsync(`template release "${chartDir}"`);
        if (!result || result.code !== 0) {
            return; // フォールバック: テキストベースパーサー使用
        }

        // レンダリング結果をパース（標準YAMLパーサー使用可能！）
        const docs = YAML.parseAllDocuments(result.stdout);

        for (const doc of docs) {
            const root = doc.toJSON();
            const sourceComment = extractSourceComment(doc);  // "# Source: ..."

            if (!ARGO_WORKFLOW_KINDS.includes(root.kind)) continue;
            if (root.kind !== 'WorkflowTemplate' && root.kind !== 'ClusterWorkflowTemplate') continue;

            const key = `${root.kind}:${root.metadata.name}`;
            const templates = new Map<string, TemplateDefinition>();

            for (const template of root.spec?.templates ?? []) {
                templates.set(template.name, {
                    name: template.name,
                    kind: root.kind,
                    workflowName: root.metadata.name,
                    uri: vscode.Uri.file(path.join(chartDir, sourceComment)),
                    range: findTemplateRangeInSource(sourceComment, template.name)
                });
            }

            this.renderedIndex.set(key, {
                sourceUri: vscode.Uri.file(path.join(chartDir, sourceComment)),
                renderedName: root.metadata.name,
                kind: root.kind,
                templates
            });
        }
    }
}
```

#### 定義へ移動（ハイブリッド）

```typescript
async findTemplateRefDefinition(
    workflowTemplateName: string,
    templateName: string,
    clusterScope: boolean
): Promise<vscode.Location | undefined> {
    // 1. まずレンダリング済みインデックスから検索
    const kind = clusterScope ? 'ClusterWorkflowTemplate' : 'WorkflowTemplate';
    const key = `${kind}:${workflowTemplateName}`;
    const rendered = this.renderedIndex.get(key);

    if (rendered) {
        const template = rendered.templates.get(templateName);
        if (template) {
            return new vscode.Location(template.uri, template.range);
        }
        // テンプレートが見つからない場合、ソースファイルの templates セクションへ
        return new vscode.Location(rendered.sourceUri, findTemplatesSection(rendered.sourceUri));
    }

    // 2. フォールバック: 既存のテキストベースインデックス
    return this.templateIndex.findTemplate(workflowTemplateName, templateName, clusterScope);
}
```

### 行マッピングの課題と解決策

**課題**: helm template出力の行番号はソースファイルと一致しない

```yaml
# ソース (workflow-template.yaml)
{{- if .Values.enabled }}     # 1行目
kind: WorkflowTemplate        # 2行目
metadata:
  name: {{ include "x" . }}   # 4行目
spec:
  templates:
    - name: hello             # 7行目
{{- end }}

# レンダリング後
kind: WorkflowTemplate        # 1行目（ソース2行目）
metadata:
  name: my-release-chart      # 3行目（ソース4行目）
spec:
  templates:
    - name: hello             # 6行目（ソース7行目）
```

**解決策**: 完全な行マッピングは困難だが、以下で実用的な精度を実現

1. **ソースファイルでテンプレート名を検索**
   ```typescript
   function findTemplateRangeInSource(sourceFile: string, templateName: string): vscode.Range {
       const content = fs.readFileSync(sourceFile, 'utf-8');
       const lines = content.split('\n');

       for (let i = 0; i < lines.length; i++) {
           // "- name: hello" パターンを検索
           const match = lines[i].match(/^\s*-\s*name:\s*['"]?(\w+)['"]?/);
           if (match && match[1] === templateName) {
               return new vscode.Range(i, 0, i, lines[i].length);
           }
       }

       // 見つからない場合は templates: セクションの先頭
       return findTemplatesSection(sourceFile);
   }
   ```

2. **# Source: コメントでファイル特定**
   - helm template出力には `# Source: chart/templates/xxx.yaml` が含まれる
   - これでソースファイルを正確に特定可能

## 実装計画

### フェーズ1: helm template 統合（推奨スタート）

**目標**: helm template を使用したインデックス構築

1. **HelmChartIndexer クラス作成**
   - `helm template` 実行
   - レンダリング結果を標準YAMLパーサーで解析
   - ソースファイルへのマッピング

2. **ArgoTemplateIndex 拡張**
   - Helmチャート検出時は HelmChartIndexer を使用
   - 非Helmファイルは既存のパーサーを使用

3. **キャッシュ機構**
   - チャートディレクトリ単位でキャッシュ
   - ファイル変更時に無効化

**工数**: 3-5日

### フェーズ2: フォールバック強化

**目標**: helm がない環境でも動作

1. **helm 存在チェック**
   - 既存の `ensureHelm()` を再利用

2. **フォールバック処理**
   - helm がない → 既存テキストベースパーサー
   - helm template 失敗 → 既存テキストベースパーサー

**工数**: 1日

### フェーズ3: .Values.xxx 静的解決（オプション）

**目標**: helm なしでも .Values の単純なケースに対応

1. **HelmValuesResolver クラス**
   - values.yaml をパース
   - `{{ .Values.xxx }}` を静的に解決

2. **テキストベースパーサー拡張**
   - 値を解決してからパース

**工数**: 2日

## 設定項目

```json
{
  "vscode-kubernetes.argo.helm.enabled": true,
  "vscode-kubernetes.argo.helm.indexOnStartup": true,
  "vscode-kubernetes.argo.helm.watchForChanges": true
}
```

## 制限事項

1. **行ジャンプの精度**
   - テンプレート定義へのジャンプ: ✅ 正確
   - templateRef の name フィールドへのジャンプ: ⚠️ templates セクション先頭

2. **Helm バイナリ依存**
   - helm がインストールされていない場合はフォールバック

3. **パフォーマンス**
   - 初回インデックス構築に数秒かかる可能性
   - キャッシュにより2回目以降は高速

4. **条件分岐の扱い**
   - `{{- if .Values.enabled }}` で囲まれた内容は、values.yaml の値次第で見えない可能性

## 結論

**推奨**: フェーズ1（helm template 統合）から開始

理由:
1. **コード品質の大幅改善** - 複雑なテキストベースパーサー（90行）を標準YAMLパーサー使用のシンプルな実装（30行）に置き換え
2. **完全なHelm構文対応** - `.Values.xxx`、`include`、条件分岐すべて解決
3. **既存インフラ活用** - `helmExecAsync`、`pickChartForFile` を再利用
4. **堅牢性向上** - 正規表現の順序問題などのエッジケースが解消

helm template アプローチにより、現在の「リテラル名のみ対応」から「すべてのHelm構文に対応」へ大幅に改善される。

---

## 実装進捗

### フェーズ1: helm template 統合 ✅ 完了

**実装日**: 2026-01-24

#### 作成したファイル

| ファイル | 行数 | 説明 |
|---------|------|------|
| [helm-chart-indexer.ts](src/argo/helm-chart-indexer.ts) | ~380行 | HelmChartIndexer クラス |
| [helm-chart-indexer.test.ts](test/suite/argo/helm-chart-indexer.test.ts) | ~50行 | ユニットテスト |

#### 変更したファイル

| ファイル | 変更内容 |
|---------|---------|
| [argo-template-index.ts](src/argo/argo-template-index.ts) | HelmChartIndexer 統合、`findTemplateByName` 追加 |
| [argo-definition-provider.ts](src/argo/argo-definition-provider.ts) | Helm テンプレート検出、`workflowTemplateName` undefined 対応 |
| [argo-yaml-parser.ts](src/argo/argo-yaml-parser.ts) | Helm 構文を含む templateRef.name でも参照を返すよう修正 |

#### 実装した機能

1. **HelmChartIndexer クラス**
   - `helm template` 実行 ✅
   - `js-yaml` で標準 YAML パース ✅
   - `# Source:` コメントからソースファイル特定 ✅
   - ソースファイル内でテンプレート定義行を検索 ✅
   - ファイル変更時の自動再インデックス ✅
   - デバッグログ出力 ✅

2. **ArgoTemplateIndex 拡張**
   - `findTemplate`: Helm インデックス優先 → 通常インデックス ✅
   - `findWorkflowTemplate`: 同上 ✅
   - `findTemplateByName`: テンプレート名だけで検索（Helm 構文対応） ✅
   - `indexHelmChartForFile`: オンデマンドインデックス ✅

3. **検索フロー**
   ```
   templateRef 検出
        ↓
   workflowTemplateName が Helm 構文？
        ├─ No → findTemplate(name, template, scope)
        └─ Yes → findTemplateByName(template, scope)
                      ↓
              全 WorkflowTemplate を走査して template 名で検索
   ```

### フェーズ2: フォールバック強化 ✅ 完了

1. **helm 存在チェック**: `ensureHelm(EnsureMode.Silent)` で確認 ✅
2. **フォールバック処理**:
   - helm がない → 既存テキストベースパーサー ✅
   - helm template 失敗 → 既存テキストベースパーサー ✅

### フェーズ3: .Values.xxx 静的解決 ⏸️ 未実装

helm template アプローチで十分なため、現時点では不要。

---

## 動作確認

### テスト用サンプル

[samples/helm/templates/workflow.yaml](samples/helm/templates/workflow.yaml) にテストケースを記載:

| テストケース | 期待動作 | 状態 |
|-------------|---------|------|
| `template: local-task` (直接参照) | 同一ファイル内ジャンプ | ⚠️ テキストベース |
| `templateRef.name: {{ include ... }}` + `template: hello` | `workflow-template.yaml:29` へジャンプ | ✅ helm template |
| `templateRef.name: shared-templates` + `template: echo-message` | `workflow-template.yaml:77` へジャンプ | ⚠️ テキストベース |

### デバッグログ

Developer Tools (Help > Toggle Developer Tools) で確認:

```
[HelmChartIndexer] indexChartForFile called with: /path/to/workflow.yaml
[HelmChartIndexer] pickChartForFile found chart: /path/to/samples/helm
[HelmChartIndexer] helm template succeeded, output length: 3456
[HelmChartIndexer] Indexing WorkflowTemplate: release-argo-workflow-sample
[HelmChartIndexer] Indexing WorkflowTemplate: shared-templates
[HelmChartIndexer] findTemplateByName: { templateName: 'hello', clusterScope: false }
[HelmChartIndexer] Found template by name: { key: 'WorkflowTemplate:release-argo-workflow-sample' }
```

---

## 残課題

1. **デバッグログの無効化**: リリース前に `DEBUG = false` に設定
2. **設定項目の追加**: 計画書の設定項目は未実装
3. **パフォーマンス測定**: 大規模チャートでの動作確認
