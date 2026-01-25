# CLAUDE.md

このファイルは、Claude Code (claude.ai/code) がこのリポジトリで作業する際のガイダンスを提供します。

## プロジェクト概要

Kubernetes開発用VSCode拡張機能（`vscode-kubernetes-tools-argo`）。MicrosoftのVSCode Kubernetes Toolsをベースに、Argo Workflows統合を追加。クラスターエクスプローラー、Helmチャート管理、kubectl統合、Argo Workflowsテンプレートナビゲーションを提供。

## ビルドコマンド

```bash
npm install                    # 依存関係のインストール
npm run compile               # 開発ビルド（拡張機能 + ログビューワーWebview）
npm run watch                 # ウォッチモード（自動再コンパイル）
npm run lint                  # TypeScriptファイルのESLint実行
npm run test                  # コンパイルしてテスト実行
npm run package               # 配布用VSIXを作成
npm run vscode:prepublish     # 本番ビルド
```

## テスト

```bash
npm run test-compile          # テストをout/にコンパイル
npm run test                  # VS Code Extension Test Hostで実行
```

- Mocha + Sinon + @vscode/test-electronを使用
- テストファイルは`test/suite/`に配置
- VS Codeの"Extension Tests"起動設定でデバッグ可能

**テスト実行**: `npm run test` はClaude CodeのBashツールから正常に実行可能（2026-01-25検証済み）。フォアグラウンド・バックグラウンド両方で動作する。一部警告（Keychain lookup、node binary path）が表示されるが、テスト自体は正常に完了する。

**プロセス競合の自動解決**: テスト実行前に`pretest`スクリプト（`scripts/cleanup-test-processes.sh`）が自動実行され、以下のコンフリクト可能性のあるプロセスをクリーンアップする：
- webpack watchプロセス（`npm run watch`）
- VS Code Extension Development Host
- 古いElectron Extension Hostプロセス
- 残留しているテストランナープロセス

手動でクリーンアップが必要な場合：
```bash
bash ./scripts/cleanup-test-processes.sh
```

## アーキテクチャ

**エントリポイント**: `src/extension.ts` → Webpackで`dist/extension.js`にバンドル

**コンポーネント構成** (`src/components/`):
- `clusterexplorer/` - K8sリソースのツリービュー
- `kubectl/` - kubectlコマンド実行ラッパー
- `clusterprovider/` - クラウドプロバイダー統合（Azure、Minikube）
- `logs/` - ログビューワーWebview（別Webpackエントリ）
- `cloudexplorer/` - クラウドプロバイダーエクスプローラー
- `helm/` - Helmチャートサポート

**Argo Workflows** (`src/argo/`):
- `argo-types.ts` - Argoリソースの型定義
- `argo-definition-provider.ts` - テンプレート参照の"定義へ移動"機能
- `argo-template-index.ts` - ファイル監視付きワークスペースインデックス
- `argo-yaml-parser.ts` - ArgoマニフェストのYAMLパース

**拡張ポイント**:
- クラスタープロバイダーは`clusterprovider/`レジストリで登録
- エクスプローラーノードはプロバイダーパターンで拡張可能
- コマンドはアクティベーション時に動的登録

## 主要パターン

- `onLanguage:helm`、`onLanguage:yaml`、`onFileSystem:k8smsx`でアクティベーション
- RxJSで非同期処理とファイル監視
- エクスプローラー（クラスター、Helmリポジトリ、クラウド）にツリービュー使用
- 複雑なUI（ログ、チャート）にWebviewパネル使用
- 設定は`vs-kubernetes`（レガシー）と`vscode-kubernetes`名前空間に分割

## デバッグ

F5キーで"Extension"起動設定を使用し、Extension Development Hostで実行。拡張機能は`dist/`ディレクトリにコンパイルされる。

## サンプルファイル

詳細は [`samples/README.md`](samples/README.md) を参照。

### Plain YAML版 (`samples/argo/`)

機能別に分割されたArgo Workflowsマニフェスト（11ファイル）：

**基本構文:**
- `workflow-basic.yaml` - ローカルテンプレート、steps構造
- `workflow-templateref.yaml` - WorkflowTemplate/ClusterWorkflowTemplate参照
- `workflow-dag.yaml` - DAG構造、並列実行

**データフロー:**
- `workflow-parameters.yaml` - inputs/outputs.parameters、クオートパターン
- `workflow-artifacts.yaml` - inputs/outputs.artifacts
- `workflow-result.yaml` - outputs.result（スクリプト結果）

**変数:**
- `workflow-variables.yaml` - workflow.*変数全種類
- `workflow-item.yaml` - item変数（withItems/withParam）

**リソース定義:**
- `workflow-template.yaml` - WorkflowTemplate定義
- `cluster-workflow-template.yaml` - ClusterWorkflowTemplate定義
- `cron-workflow.yaml` - CronWorkflow定義

### Helm版 (`samples/helm/templates/`)

Plain版と同じ構文を提供しつつ、Helm機能を追加（11ファイル）：

- Plain版と同名のファイル8種類（`.Values`参照、Argoエスケープ）
- `workflow-template.yaml` - WorkflowTemplate（Helm構文含む）
- `cron-workflow.yaml` - CronWorkflow（Helm構文含む）
- `configmap-helm.yaml` - Helm専用機能テスト（include/template、.Release.*）

各ファイルはヘッダーコメントで動作確認方法を明記。"定義へ移動"、ホバー、補完機能のテストに使用可能。

## 開発知見

### Helmテンプレートの処理

Helmテンプレートファイル（`/templates/`ディレクトリ内）は特別な処理が必要：

1. **languageId問題**: Helm拡張機能がない場合、`languageId`は`helm`ではなく`yaml`になる
2. **YAMLパーサーの制限**: `{{...}}`構文は有効なYAML文字列として解析されるため、Helm構文の抽出ができない
3. **検出方法**: languageId、ファイルパス（`/templates/`を含む）、コンテンツ（`{{`を含む）の3つを組み合わせて判定

### テキストベースパーサーの設計

YAMLパーサーが使えない場合のフォールバック：

1. **インデント追跡**: `templates:`セクションの開始インデントを記録し、テンプレート定義の期待インデントを計算
2. **複数ドキュメント対応**: `---`でパース状態（kind、workflowName、inTemplatesSection）をリセット
3. **テンプレート名の判別**: `- name:`パターンかつ正しいインデントレベルのみマッチ（ステップ名、パラメータ名を除外）

### templateRef解決

複数のtemplateRefブロックがある場合：
- カーソル位置から逆方向に最も近いtemplateRefブロックを検索（`lastIndexOf`使用）
- インデントでブロック範囲を特定し、その中からname/clusterScopeを抽出
