# Helm判定ロジック改善プラン

## 📊 現状分析

### 現在のHelm判定ロジック

**ファイル**: [argo-yaml-parser.ts:84-103](src/argo/argo-yaml-parser.ts#L84-L103)

```typescript
export function isHelmTemplate(document: vscode.TextDocument): boolean {
    const filePath = document.uri.fsPath;
    const languageId = document.languageId;

    // languageId での判定
    if (languageId === 'helm') {
        return true;
    }

    // ファイルパスでの判定（Helm チャートの templates ディレクトリ）
    if (filePath.includes('/templates/') || filePath.includes('\\templates\\')) {
        // templates ディレクトリ内で、かつ Helm 構文を含むファイル
        const text = document.getText();
        if (text.includes('{{')) {
            return true;
        }
    }

    return false;
}
```

### 問題点

1. **誤判定の可能性**
   - `/templates/` ディレクトリ内のすべてのファイルが Helm テンプレートとして扱われる
   - Helm チャートの構造（`Chart.yaml` の存在）を確認していない
   - `{{` を含むだけで Helm と判定するため、Argo Workflows の変数構文も誤判定される

2. **Helm以外のYAMLファイルへの対応不足**
   - `/templates/` 外の Argo Workflows マニフェストの扱いが不明確
   - `languageId === 'helm'` 以外の判定基準が曖昧

## 🎯 新しい判定ロジック

### 判定フロー

```
1. languageId === 'helm' → ✅ Helm モード

2. ファイルパスに /templates/ を含む？
   YES → Chart.yaml または Chart.yml が存在する？
         YES → languageId === 'yaml' または 'yaml' 系？
               YES → ✅ Helm モード
               NO  → ❌ 拡張対象外
         NO  → languageId === 'yaml' または 'yaml' 系？
               YES → ✅ Argo モード
               NO  → ❌ 拡張対象外

   NO  → languageId === 'yaml' または 'yaml' 系？
         YES → ✅ Argo モード
         NO  → ❌ 拡張対象外
```

### 判定基準の明確化

#### ✅ Helm モード（Helm テンプレート構文を使用）
- `languageId === 'helm'` 、**または**
- `/templates/` 内 **かつ** `Chart.yaml` or `Chart.yml` 存在 **かつ** YAML形式

#### ✅ Argo モード（標準的なArgo Workflows YAML）
- `/templates/` 外のYAMLファイル、**または**
- `/templates/` 内だが `Chart.yaml` が存在しないYAMLファイル

#### ❌ 拡張対象外
- YAML以外のファイル形式（`.json`, `.txt` など）
- Helmチャートでもなく、Argo Workflowsでもないファイル

## 📝 実装手順

### 1️⃣ Chart.yaml 検出ヘルパー関数の追加

**ファイル**: [argo-yaml-parser.ts](src/argo/argo-yaml-parser.ts)

新しい関数を追加（`isHelmTemplate()` の前に配置）:

```typescript
/**
 * ファイルの親ディレクトリ階層に Chart.yaml または Chart.yml が存在するかチェック
 * @param filePath 対象ファイルのパス
 * @returns Chart.yaml/Chart.yml が見つかった場合は true
 */
function hasChartYaml(filePath: string): boolean {
    const path = require('path');
    const fs = require('fs');

    let currentDir = path.dirname(filePath);
    const rootDir = path.parse(currentDir).root;

    // ルートディレクトリに到達するまで親ディレクトリを遡る
    while (currentDir !== rootDir) {
        const chartYamlPath = path.join(currentDir, 'Chart.yaml');
        const chartYmlPath = path.join(currentDir, 'Chart.yml');

        if (fs.existsSync(chartYamlPath) || fs.existsSync(chartYmlPath)) {
            return true;
        }

        const parentDir = path.dirname(currentDir);
        if (parentDir === currentDir) {
            break; // 無限ループ防止
        }
        currentDir = parentDir;
    }

    return false;
}
```

**注意点**:
- `/templates/` ディレクトリの**親階層**に `Chart.yaml` があることを確認
- `Chart.yaml` と `Chart.yml` の両方をチェック（大文字小文字は環境依存）
- ファイルシステムアクセスが発生するため、パフォーマンスに注意（後述のキャッシュ化を検討）

### 2️⃣ YAML形式判定ヘルパー関数の追加

**ファイル**: [argo-yaml-parser.ts](src/argo/argo-yaml-parser.ts)

```typescript
/**
 * ドキュメントがYAML形式かどうかを判定
 * @param document VSCodeドキュメント
 * @returns YAML形式の場合は true
 */
function isYamlDocument(document: vscode.TextDocument): boolean {
    const languageId = document.languageId;
    return languageId === 'yaml' || languageId === 'yml' || languageId === 'helm';
}
```

### 3️⃣ isHelmTemplate() 関数の書き換え

**ファイル**: [argo-yaml-parser.ts:84-103](src/argo/argo-yaml-parser.ts#L84-L103)

**変更前**:
```typescript
export function isHelmTemplate(document: vscode.TextDocument): boolean {
    const filePath = document.uri.fsPath;
    const languageId = document.languageId;

    // languageId での判定
    if (languageId === 'helm') {
        return true;
    }

    // ファイルパスでの判定（Helm チャートの templates ディレクトリ）
    if (filePath.includes('/templates/') || filePath.includes('\\templates\\')) {
        // templates ディレクトリ内で、かつ Helm 構文を含むファイル
        const text = document.getText();
        if (text.includes('{{')) {
            return true;
        }
    }

    return false;
}
```

**変更後**:
```typescript
/**
 * ドキュメントが Helm テンプレートかどうかを判定
 *
 * 判定基準:
 * 1. languageId が 'helm' → Helm モード
 * 2. /templates/ 内のファイルで、Chart.yaml が存在し、YAML形式 → Helm モード
 * 3. それ以外 → Argo モードまたは拡張対象外
 *
 * @param document VSCodeドキュメント
 * @returns Helm テンプレートの場合は true
 */
export function isHelmTemplate(document: vscode.TextDocument): boolean {
    const filePath = document.uri.fsPath;
    const languageId = document.languageId;

    // 1. languageId が 'helm' の場合は即座に true
    if (languageId === 'helm') {
        return true;
    }

    // 2. YAML形式でない場合は false（拡張対象外）
    if (!isYamlDocument(document)) {
        return false;
    }

    // 3. /templates/ ディレクトリ内のファイルかチェック
    const isInTemplatesDir = filePath.includes('/templates/') || filePath.includes('\\templates\\');

    if (isInTemplatesDir) {
        // /templates/ 内の場合、Chart.yaml の存在をチェック
        return hasChartYaml(filePath);
    }

    // 4. /templates/ 外のYAMLファイルは Helm ではない（Argo モード）
    return false;
}
```

### 4️⃣ パフォーマンス最適化（オプション）

`hasChartYaml()` はファイルシステムアクセスが発生するため、キャッシュを導入:

```typescript
// ファイルパスごとのChart.yaml存在チェック結果をキャッシュ
const chartYamlCache = new Map<string, boolean>();

function hasChartYaml(filePath: string): boolean {
    // キャッシュチェック
    if (chartYamlCache.has(filePath)) {
        return chartYamlCache.get(filePath)!;
    }

    const path = require('path');
    const fs = require('fs');

    let currentDir = path.dirname(filePath);
    const rootDir = path.parse(currentDir).root;

    while (currentDir !== rootDir) {
        const chartYamlPath = path.join(currentDir, 'Chart.yaml');
        const chartYmlPath = path.join(currentDir, 'Chart.yml');

        if (fs.existsSync(chartYamlPath) || fs.existsSync(chartYmlPath)) {
            chartYamlCache.set(filePath, true);
            return true;
        }

        const parentDir = path.dirname(currentDir);
        if (parentDir === currentDir) {
            break;
        }
        currentDir = parentDir;
    }

    chartYamlCache.set(filePath, false);
    return false;
}

// ワークスペースが変更された場合、キャッシュをクリア
export function clearChartYamlCache(): void {
    chartYamlCache.clear();
}
```

**注意**: キャッシュクリアのタイミングは以下を検討:
- ファイルシステムの監視（`vscode.workspace.createFileSystemWatcher` で `Chart.yaml` の追加/削除を検知）
- 拡張機能の再アクティベーション時

## 🧪 テスト方法

### テストケース一覧

#### 1. Helm モード判定

| # | ファイルパス | languageId | Chart.yaml | 期待結果 |
|---|-------------|-----------|-----------|---------|
| 1 | `any/path/file.yaml` | `helm` | ❌ | ✅ Helm |
| 2 | `chart/templates/workflow.yaml` | `yaml` | ✅ | ✅ Helm |
| 3 | `chart/templates/workflow.yml` | `yml` | ✅ | ✅ Helm |
| 4 | `chart/templates/subdir/workflow.yaml` | `yaml` | ✅ | ✅ Helm |

#### 2. Argo モード判定

| # | ファイルパス | languageId | Chart.yaml | 期待結果 |
|---|-------------|-----------|-----------|---------|
| 5 | `samples/argo/workflow.yaml` | `yaml` | ❌ | ✅ Argo |
| 6 | `chart/templates/workflow.yaml` | `yaml` | ❌ | ✅ Argo |
| 7 | `any/path/file.yaml` | `yaml` | ❌ | ✅ Argo |

#### 3. 拡張対象外

| # | ファイルパス | languageId | Chart.yaml | 期待結果 |
|---|-------------|-----------|-----------|---------|
| 8 | `chart/templates/workflow.json` | `json` | ✅ | ❌ 対象外 |
| 9 | `any/path/file.txt` | `plaintext` | ❌ | ❌ 対象外 |
| 10 | `chart/templates/README.md` | `markdown` | ✅ | ❌ 対象外 |

### 手動テスト手順

#### テスト環境準備

1. **Helmチャート構造**を作成:
```
test-helm/
├── Chart.yaml
└── templates/
    └── workflow.yaml
```

2. **Argo Workflows専用ディレクトリ**を作成:
```
test-argo/
└── workflow.yaml
```

#### テスト実行

1. `test-helm/templates/workflow.yaml` を開く
   - **確認**: Helm テンプレート構文のハイライトが適用される
   - **確認**: `{{` のパース処理がテキストベースになる

2. `test-argo/workflow.yaml` を開く
   - **確認**: 標準的なArgo Workflows YAMLとして認識される
   - **確認**: YAML パーサーが正常に動作する

3. `test-helm/templates/workflow.json` を開く
   - **確認**: 拡張機能が動作しない（対象外）

4. Chart.yamlを削除して `test-helm/templates/workflow.yaml` を再読み込み
   - **確認**: Helm モードから Argo モードに切り替わる

## 📁 変更ファイル一覧

### 必須変更

1. [argo-yaml-parser.ts](src/argo/argo-yaml-parser.ts)
   - 新規関数追加: `hasChartYaml(filePath: string): boolean`
   - 新規関数追加: `isYamlDocument(document: TextDocument): boolean`
   - 既存関数変更: `isHelmTemplate(document: TextDocument): boolean`
   - オプション: `clearChartYamlCache()` の追加

### オプション変更（キャッシュクリアが必要な場合）

2. [extension.ts](src/extension.ts)
   - ファイルシステム監視の追加（`vscode.workspace.createFileSystemWatcher`）
   - `Chart.yaml` の追加/削除時に `clearChartYamlCache()` を呼び出し

## ⚠️ 注意事項

### 1. パフォーマンスへの影響

- `hasChartYaml()` はファイルシステムにアクセスするため、初回呼び出し時にわずかな遅延が発生する可能性
- キャッシュ導入により、2回目以降は高速化
- ワークスペースが大規模な場合、親ディレクトリの遡りが深くなる可能性がある

### 2. エッジケース

- **シンボリックリンク**: `Chart.yaml` がシンボリックリンクの場合も考慮（`fs.existsSync` は自動的に解決）
- **大文字小文字**: Linux環境では `chart.yaml` と `Chart.yaml` が異なるファイルとして扱われるため、両方をチェック
- **ネストされたチャート**: サブチャート構造（`charts/` ディレクトリ内のチャート）も考慮

### 3. 既存コードへの影響

- `isHelmTemplate()` を呼び出している箇所:
  - [argo-yaml-parser.ts:108](src/argo/argo-yaml-parser.ts#L108) - `findTemplateDefinitions()`
  - [argo-definition-provider.ts](src/argo/argo-definition-provider.ts) - `provideDefinition()`（使用箇所を確認）
  - [argo-hover-provider.ts](src/argo/argo-hover-provider.ts) - `provideHover()`（使用箇所を確認）
- これらの箇所で新しい判定ロジックが正しく動作するか検証が必要

## ✅ 完了条件

- [ ] `hasChartYaml()` 実装完了
- [ ] `isYamlDocument()` 実装完了
- [ ] `isHelmTemplate()` リファクタリング完了
- [ ] オプション: キャッシュ機構の実装完了
- [ ] オプション: ファイルシステム監視の実装完了
- [ ] テストケース全通過（10ケース）
- [ ] コンパイルエラーなし
- [ ] 既存機能に影響なし（Helm、Argo両方の機能が正常動作）
- [ ] パフォーマンステスト（大規模ワークスペースでの動作確認）

## 📚 参考情報

### Helm チャート構造
- 公式ドキュメント: https://helm.sh/docs/topics/charts/
- `Chart.yaml` は必須ファイル（チャートのメタデータを定義）
- `templates/` ディレクトリにテンプレートファイルを配置

### VS Code API
- `vscode.TextDocument.languageId`: ファイルの言語識別子を取得
- `vscode.workspace.createFileSystemWatcher`: ファイルシステムの変更を監視
- `fs.existsSync()`: 同期的にファイルの存在を確認
