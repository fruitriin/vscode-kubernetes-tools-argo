# カテゴリD: Helm固有構文検出（置き換え不可）

## 概要

Helm テンプレート内の固有構文（`.Values.*`, `include/template/define`, `.Release.*`）を検出する機能は、**helm template 変換では情報が失われるため、正規表現ベースの実装を維持する**。

## 対象ファイル

- `src/argo/helm-values-parser.ts`
- `src/argo/helm-include-parser.ts`
- `src/argo/helm-release-parser.ts`

## 前提条件

**Helm Template 互換性ポリシー**

実装は、`helm template` コマンドでコンパイル可能な構文のみをサポートします。非互換な構文（コメント内のHelm構文、誤ったバッククォート、シングルクォートのincludeなど）は将来のlint機能で検出予定です。詳細は [src/argo/argo-yaml-parser.ts](../src/argo/argo-yaml-parser.ts) の冒頭コメントを参照してください。

## 置き換え不可能な理由

### 情報の喪失

helm template 変換では、Helm 固有構文が解決されて具体的な値に置き換えられる：

```yaml
# 変換前（Helmテンプレート）
apiVersion: v1
kind: ConfigMap
metadata:
  name: {{ .Release.Name }}-config
  namespace: {{ .Release.Namespace }}
data:
  prefix: {{ .Values.app.prefix }}
  template: |
    {{- include "myapp.helper" . }}

# 変換後（helm template 実行結果）
apiVersion: v1
kind: ConfigMap
metadata:
  name: my-release-config  # .Release.Name が解決済み
  namespace: default       # .Release.Namespace が解決済み
data:
  prefix: app-prod         # .Values.app.prefix が解決済み
  template: |
    # helper template result  # include が展開済み
```

変換後は以下の情報が失われる：
- `.Release.*` プロパティの参照位置
- `.Values.*` キーパスの参照位置
- `include/template` 関数呼び出しとテンプレート名
- `define` ブロックの定義位置

### 機能要件

これらの機能は **Helm テンプレート編集時のサポート** が目的：
- `.Values.*` 参照から values.yaml の定義へジャンプ
- `include "xxx"` から `{{ define "xxx" }}` ブロックへジャンプ
- `.Release.*` プロパティのホバー情報表示

helm template 変換後では、これらの参照情報が失われるため、元のテンプレートファイルに対して直接処理する必要がある。

## 現在の実装（維持）

### 1. helm-values-parser.ts

#### 使用している正規表現

| 正規表現 | 検出対象 | 目的 |
|---------|---------|------|
| `/\{\{[-\s]*\.Values\.([\w.\[\]0-9-]+)/g` | `{{.Values.path.to.key}}` | Values キーパスの抽出 |
| `/^values-.*\.yaml$/` | values-*.yaml ファイル | Chart ディレクトリ内で values ファイルを検索 |
| `/^(\s*)([\w-]+):\s*(.*)/` | YAML キー: 値パターン | values.yaml 内のキー定義を解析 |
| `/^(.+?)\s*#\s*(.+)$/` | 値と行末コメントの分離 | 値とそのコメントを分離 |
| `/^-?\d+(\.\d+)?$/` | 数値判定 | YAML 値の型判定 |
| `/^(\s*)/` | インデント抽出 | YAML のネストレベル判定 |

#### 機能

1. **`.Values.*` 参照の検出**
   - テンプレートファイル内の `.Values.xxx` を検出
   - キーパスを抽出（ドット記法、配列インデックス対応）

2. **values.yaml の解析**
   - Chart ディレクトリから values.yaml を検索
   - インデント追跡でネスト構造を解析
   - キー定義位置を記録

3. **"定義へ移動" 機能**
   - `.Values.xxx` から対応する values.yaml のキー定義へジャンプ

#### 維持理由

- Helm 構文の検出は正規表現が最適
- values.yaml のインデントベース解析は行単位処理が必要
- helm template 変換では `.Values.*` が値に置き換えられる

### 2. helm-include-parser.ts

#### 使用している正規表現

| 正規表現 | 検出対象 | 目的 |
|---------|---------|------|
| `/\{\{[-\s]*(include\|template)\s+["']([^"']+)["']/g` | `{{include "xxx" .}}` | include/template 関数呼び出しの検出 |
| `/new RegExp(\\\{\\{[-\\s]*define...` | `{{- define "template-name" -}}` | define ブロック開始の検出 |
| `/^\{\{\/\*(.*)\*\/\}\}$/` | `{{/* Comment */}}` | Helm コメント（1行形式）の検出 |
| `/\{\{[-\s]*(define\|if\|range\|with\|block)\s/g` | 制御構造の開始 | ネストレベルのカウント |
| `/\{\{[-\s]*end(?:\s+[-}]\|[-\s]*\}\})/g` | 制御構造の終了 | define/if/range の終了をカウント |

#### 機能

1. **`include/template` 関数の検出**
   - `{{include "mytemplate" .}}` を検出
   - テンプレート名を抽出

2. **`define` ブロックの検出**
   - `{{- define "mytemplate" -}}` を検出
   - ネストした define/if/range/with/block の対応を解析

3. **"定義へ移動" 機能**
   - `include "xxx"` から対応する `{{ define "xxx" }}` ブロックへジャンプ

#### 維持理由

- `include/define` は Helm 固有の制御構造
- ネストしたブロックの対応検出には行単位処理が必要
- helm template 変換では include が展開され、define が消える

### 3. helm-release-parser.ts

#### 使用している正規表現

| 正規表現 | 検出対象 |
|---------|---------|
| `/\{\{[^}]*\.Release\.(Name\|Namespace\|Service\|IsUpgrade\|IsInstall\|Revision)\b/g` | `{{.Release.Property}}` |

#### 機能

1. **`.Release.*` プロパティの検出**
   - `.Release.Name`, `.Release.Namespace` など6つのプロパティ
   - パイプ演算子やif文内の参照にも対応

2. **ホバー情報の提供**
   - 各プロパティの説明を表示
   - 例: `.Release.Name` → "The release name"

#### 維持理由

- `.Release.*` は Helm ビルトインオブジェクト
- helm template 変換では具体的な値（"my-release" など）に置き換えられる
- 参照位置の情報が失われる

## 改善の余地（正規表現の最適化）

置き換えはできないが、以下の改善は可能：

### 1. 正規表現パターンの整理

#### 現在の問題

```typescript
// 複数の似たパターンが散在
/\{\{[-\s]*(include|template)\s+["']([^"']+)["']/g
/new RegExp(\`\\{\\{[-\\s]*define\\s+"${escapeRegex(templateName)}"`, 'g')
```

#### 改善案

```typescript
// 共通パターンを定数化
const HELM_DELIMITERS = {
    OPEN: /\{\{[-\s]*/,
    CLOSE: /[-\s]*\}\}/
};

const HELM_PATTERNS = {
    INCLUDE: /\{\{[-\s]*(include|template)\s+["']([^"']+)["']/g,
    DEFINE: (name: string) => new RegExp(
        `\\{\\{[-\\s]*define\\s+"${escapeRegex(name)}"`,
        'g'
    ),
    VALUES: /\{\{[-\s]*\.Values\.([\w.\[\]0-9-]+)/g,
    RELEASE: /\{\{[^}]*\.Release\.(Name|Namespace|Service|IsUpgrade|IsInstall|Revision)\b/g
};
```

### 2. テストカバレッジの向上

#### 追加すべきテストケース

- ハイフン（`{{-`, `-}}`）の有無のバリエーション
- パイプ演算子を含む参照（`{{ .Values.foo | quote }}`）
- if/range 内の参照
- 複数行にまたがる構文
- エッジケース（空白、特殊文字）

### 3. パフォーマンス最適化

#### 現在の問題

```typescript
// 毎回ファイルシステムをスキャン
const valuesFiles = findValuesFiles(chartDir);
```

#### 改善案

```typescript
// キャッシング戦略
const valuesFileCache = new Map<string, ValuesFile[]>();

function findValuesFilesWithCache(chartDir: string): ValuesFile[] {
    if (valuesFileCache.has(chartDir)) {
        return valuesFileCache.get(chartDir)!;
    }

    const files = findValuesFiles(chartDir);
    valuesFileCache.set(chartDir, files);

    // ファイル監視でキャッシュを無効化
    watchValuesFiles(chartDir, () => {
        valuesFileCache.delete(chartDir);
    });

    return files;
}
```

### 4. エラーハンドリングの強化

#### 現在の問題

- 正規表現マッチ失敗時の処理が不明確
- ファイルが見つからない場合のフォールバックがない

#### 改善案

```typescript
function findValuesDefinition(keyPath: string, chartDir: string): vscode.Location | undefined {
    try {
        const valuesFiles = findValuesFilesWithCache(chartDir);

        if (valuesFiles.length === 0) {
            // values.yaml が見つからない場合、デフォルトパスを試行
            const defaultPath = path.join(chartDir, 'values.yaml');
            if (fs.existsSync(defaultPath)) {
                valuesFiles.push({ path: defaultPath });
            } else {
                console.warn(`No values.yaml found in ${chartDir}`);
                return undefined;
            }
        }

        // 定義検索ロジック...

    } catch (error) {
        console.error('Error finding values definition:', error);
        return undefined;
    }
}
```

## 推奨する改善ステップ

### Phase 1: コードの整理

1. **正規表現パターンの定数化**
   - 共通パターンを抽出
   - コメントで各パターンの目的を明記

2. **関数の分割**
   - 大きな関数を小さな関数に分割
   - 単一責任の原則を適用

### Phase 2: テストの強化

1. **単体テストの追加**
   - 各正規表現パターンのテスト
   - エッジケースのカバレッジ向上

2. **統合テストの追加**
   - 実際の Helm チャートでの動作確認
   - サンプルファイルの活用

### Phase 3: パフォーマンス改善

1. **キャッシング戦略の実装**
   - values.yaml のキャッシング
   - define ブロックのインデックス化

2. **ファイル監視の実装**
   - キャッシュの自動無効化
   - 増分更新

### Phase 4: ドキュメント整備

1. **コメントの充実**
   - 正規表現パターンの説明
   - アルゴリズムの説明

2. **設計ドキュメント**
   - なぜ正規表現を使うのか
   - 各機能の仕組み

## まとめ

| ファイル | 機能 | 置き換え可能性 | 推奨アクション |
|---------|------|-------------|-------------|
| `helm-values-parser.ts` | `.Values.*` 参照検出 | ❌ 不可 | 正規表現の最適化、テスト強化 |
| `helm-include-parser.ts` | `include/define` 検出 | ❌ 不可 | ネスト処理の改善、キャッシング |
| `helm-release-parser.ts` | `.Release.*` 検出 | ❌ 不可 | ホバー情報の充実 |

## 備考

これらのファイルは **Helm テンプレート編集体験の核となる機能** を提供しており、正規表現ベースの実装が最適な選択。置き換えではなく、**既存実装の最適化とテスト強化** に注力すべき。
