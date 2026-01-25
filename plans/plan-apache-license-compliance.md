# Apache License 2.0 準拠: フォーク公開準備計画

## 目的
vscode-kubernetes-tools-argo フォークを Apache License 2.0 の要件に準拠して公開する

## 背景
- 本家: [vscode-kubernetes-tools](https://github.com/vscode-kubernetes-tools/vscode-kubernetes-tools)
- ライセンス: Apache License 2.0
- フォークとしての義務: 帰属表示、変更通知、ライセンス保持

---

## Apache License 2.0 要件

### 必須事項 (Section 4)
1. **ライセンスファイルの保持**: ✅ 既存の `LICENSE` ファイル保持
2. **変更通知**: ⚠️ 変更したファイルに目立つ通知が必要
3. **帰属表示の保持**: ⚠️ オリジナルの著作権・帰属表示を保持
4. **NOTICEファイル**: ⚠️ 新規作成が必要

### 参考文献
- [Apache License 2.0 本文](https://www.apache.org/licenses/LICENSE-2.0)
- [Apache License FAQ](https://apache.org/foundation/license-faq.html)

---

## 実装計画

### Phase 1: NOTICEファイルの作成

**ファイル**: `NOTICE`

```
vscode-kubernetes-tools-argo
Copyright 2026 果物リン(FruitRiin)

This product is a fork of and includes software developed by the
vscode-kubernetes-tools project:
  https://github.com/vscode-kubernetes-tools/vscode-kubernetes-tools

Copyright (c) Microsoft Corporation and contributors
Licensed under the Apache License 2.0

Modifications:
- Added Argo Workflows language support (template navigation, hover, completion)
- Added Helm template support for Argo Workflows
- Added variable reference support (inputs/outputs/workflow parameters)

For a complete list of changes, see README.argo.md
```

**要件**:
- オリジナルプロジェクトのクレジット
- 主要な変更内容の概要
- ライセンス情報

---

### Phase 2: 変更ファイルへの帰属表示追加

**対象ファイル**: Argo関連の新規追加ファイル

追加する帰属表示ヘッダー:
```typescript
/**
 * Argo Workflows Support Extension
 *
 * This file is part of vscode-kubernetes-tools-argo, a fork of:
 * https://github.com/vscode-kubernetes-tools/vscode-kubernetes-tools
 *
 * Original work Copyright (c) Microsoft Corporation and contributors
 * Modified work Copyright (c) 2026 果物リン(FruitRiin)
 *
 * Licensed under the Apache License, Version 2.0
 * See LICENSE file in the project root for full license information.
 */
```

**対象ファイル一覧**:
- `src/argo/argo-definition-provider.ts`
- `src/argo/argo-hover-provider.ts`
- `src/argo/argo-template-index.ts`
- `src/argo/argo-yaml-parser.ts`
- `src/argo/argo-types.ts`
- その他 Argo 関連ファイル

**既存ファイルの変更部分**:
- `src/extension.ts` - Argo プロバイダー登録部分にコメント追加
  ```typescript
  // Modified: Argo Workflows support added
  ```

---

### Phase 3: README更新

**ファイル**: `README.md`

#### 追加セクション

1. **プロジェクト説明の冒頭**:
```markdown
# vscode-kubernetes-tools-argo

This is a fork of [vscode-kubernetes-tools](https://github.com/vscode-kubernetes-tools/vscode-kubernetes-tools)
with added support for Argo Workflows.

**Original Project**: [vscode-kubernetes-tools](https://github.com/vscode-kubernetes-tools/vscode-kubernetes-tools)
**License**: Apache License 2.0
**Modifications**: Argo Workflows language support
```

2. **新規セクション: "Fork Information"**:
```markdown
## Fork Information

This extension is a fork of the official [Kubernetes extension for VS Code](https://github.com/vscode-kubernetes-tools/vscode-kubernetes-tools).

### Why a Fork?

- The original extension focuses on core Kubernetes resources
- This fork adds specialized support for Argo Workflows CRDs
- Follows the pattern of other CRD-specific extensions (Tekton, Knative)

### Modifications

- ✨ Template reference navigation (`template:`, `templateRef`)
- ✨ Parameter reference support (`{{inputs.parameters.*}}`)
- ✨ Artifact reference support (`{{inputs/outputs.artifacts.*}}`)
- ✨ Workflow variable support (`{{workflow.*}}`)
- ✨ Helm template integration for Argo Workflows
- 📝 Hover information for all Argo constructs

For detailed feature documentation, see [README.argo.md](README.argo.md)

### Contributing Back

While this fork is maintained independently, features applicable to the core
Kubernetes extension may be contributed back to the upstream project.
```

3. **著作権表示セクション**:
```markdown
## Copyright and License

### Original Work
Copyright (c) Microsoft Corporation and contributors
https://github.com/vscode-kubernetes-tools/vscode-kubernetes-tools

### Modifications
Copyright (c) 2026 果物リン(FruitRiin)

Both original and modified work are licensed under the Apache License 2.0.
See the [LICENSE](LICENSE) file for details.
```

---

### Phase 4: package.json更新

**ファイル**: `package.json`

#### 必須フィールドの更新

```json
{
  "name": "vscode-kubernetes-tools-argo",
  "displayName": "Kubernetes Tools (Argo Workflows Fork)",
  "description": "Fork of vscode-kubernetes-tools with Argo Workflows support - develop, deploy and debug Kubernetes applications",
  "version": "1.3.x-argo.1",
  "publisher": "FruitRiin",
  "license": "Apache-2.0",
  "repository": {
    "type": "git",
    "url": "https://github.com/fruitriin/vscode-kubernetes-tools-argo"
  },
  "bugs": {
    "url": "https://github.com/fruitriin/vscode-kubernetes-tools-argo/issues"
  },
  "homepage": "https://github.com/fruitriin/vscode-kubernetes-tools-argo#readme"
}
```

#### 追加推奨フィールド

```json
{
  "keywords": [
    "kubernetes",
    "k8s",
    "argo",
    "argo-workflows",
    "workflows",
    "helm",
    "yaml"
  ],
  "qna": "https://github.com/fruitriin/vscode-kubernetes-tools-argo/discussions"
}
```

**注意点**:
- `version`: 本家との区別のため `-argo.x` サフィックス推奨
- `displayName`: フォークであることを明示
- `publisher`: Marketplace用のpublisher ID必要

---

### Phase 5: CHANGELOG更新

**ファイル**: `CHANGELOG.md` または新規 `CHANGELOG.argo.md`

#### フォーク履歴セクション追加

```markdown
# Changelog (Argo Fork)

This changelog documents changes specific to the Argo Workflows fork.
For original extension changes, see the [upstream CHANGELOG](https://github.com/vscode-kubernetes-tools/vscode-kubernetes-tools/blob/master/CHANGELOG.md).

## [1.3.x-argo.1] - 2026-01-XX

### Added (Fork-specific features)
- ✨ Argo Workflows template reference navigation
- ✨ Parameter and artifact reference support
- ✨ Workflow variable hover and navigation
- ✨ Helm template support for Argo Workflows
- 📝 Comprehensive sample files for testing

### Based On
- Upstream version: 1.3.x
- Fork point: [commit-hash]
- Repository: https://github.com/vscode-kubernetes-tools/vscode-kubernetes-tools

### License Compliance
- ✅ Apache License 2.0 maintained
- ✅ NOTICE file added with proper attribution
- ✅ Modified files marked with copyright notices
```

---

### Phase 6: 追加ドキュメント整備

#### 6.1 CONTRIBUTING.md 更新

既存の `CONTRIBUTING.md` に追記:

```markdown
## Contributing to the Argo Fork

### Upstream Synchronization

This fork is based on vscode-kubernetes-tools. When contributing:

1. **Argo-specific features**: Submit PRs to this fork
2. **Core Kubernetes features**: Consider contributing to [upstream](https://github.com/vscode-kubernetes-tools/vscode-kubernetes-tools)

### License

All contributions must comply with Apache License 2.0.
See [LICENSE](LICENSE) for details.
```

#### 6.2 別途 LICENSE.NOTICE 検討（オプション）

より詳細な帰属情報が必要な場合:

```
This software includes the following third-party components:

1. vscode-kubernetes-tools
   License: Apache License 2.0
   Copyright: Microsoft Corporation and contributors
   Source: https://github.com/vscode-kubernetes-tools/vscode-kubernetes-tools

2. [その他の主要な依存ライブラリがあれば列挙]
```

---

### Phase 7: ブランディング・差別化戦略

本家 vscode-kubernetes-tools とは別のツールであることを明確にするための変更。

#### 7.1 言語モード表示の変更

**ファイル**: `package.json`

**目的**: ステータスバーで「Helm (Argo)」と表示することで、Argoサポート版であることを明示

**変更箇所**: `contributes.languages` セクション（1207-1223行目付近）

```json
{
  "id": "helm",
  "aliases": [
    "Helm (Argo)",      // ← ステータスバーに表示される（変更前: "helm-template"）
    "helm-template",
    "helm"
  ],
  "filenamePatterns": [
    "**/templates/*.yaml",
    "**/templates/*.yml",
    "**/templates/*.tpl",
    "**/templates/**/*.yaml",
    "**/templates/**/*.yml",
    "**/templates/**/*.tpl"
  ],
  "configuration": "./language-configuration.json"
}
```

**効果**:
- Helmテンプレートを開いたとき、ステータスバーに「Helm (Argo)」と表示される
- ユーザーはArgo拡張版を使っていることを一目で認識できる
- 本家との混同を防止

#### 7.2 拡張機能アイコンのカスタマイズ

**ファイル**: `images/icon.png`

**要件**:
- 本家 vscode-kubernetes-tools と区別できるアイコン
- Kubernetesロゴ + Argoの要素を組み合わせる（推奨）
- サイズ: 128x128px以上
- 形式: PNG（透過背景推奨）

**注意点**:
- Kubernetes、Argoの商標ガイドラインに準拠
- 公式ロゴの改変には注意が必要
- シンプルで視認性の高いデザイン

**package.json設定**:
```json
{
  "icon": "images/icon.png",
  "galleryBanner": {
    "color": "#326CE5",
    "theme": "dark"
  }
}
```

#### 7.3 拡張機能表示名の最終確認

**package.json**:
```json
{
  "name": "vscode-kubernetes-tools-argo",
  "displayName": "Kubernetes Tools (Argo Workflows Fork)",
  "description": "Fork of vscode-kubernetes-tools with Argo Workflows support - develop, deploy and debug Kubernetes applications"
}
```

**ポイント**:
- `displayName` に「Fork」を明記
- Marketplace検索で「Kubernetes Argo」で見つかるように
- 本家との違いを明確に説明

---

### Phase 8: Marketplace公開準備

#### 8.1 Publisher登録

1. [Visual Studio Marketplace](https://marketplace.visualstudio.com/manage) でpublisherアカウント作成
2. Publisher IDを `package.json` に設定

#### 8.2 アイコン・画像準備（追加素材）

```
images/
├── icon.png              # 拡張機能アイコン (128x128 推奨)
└── screenshots/          # Marketplace用スクリーンショット
    ├── feature1.png
    └── feature2.png
```

**package.json に追加**:
```json
{
  "icon": "images/icon.png",
  "galleryBanner": {
    "color": "#326CE5",
    "theme": "dark"
  }
}
```

**注意**: 本家と区別できるアイコン使用（商標権考慮）

#### 8.3 README.md のマーケットプレース対応

- スクリーンショット追加
- バッジ追加（ビルドステータス、バージョンなど）
- インストール手順明記

```markdown
## Installation

### From VS Code Marketplace

Search for "Kubernetes Tools Argo" in the Extensions view, or install directly:

```
code --install-extension FruitRiin.vscode-kubernetes-tools-argo
```

### From VSIX

Download the latest `.vsix` from [Releases](https://github.com/fruitriin/vscode-kubernetes-tools-argo/releases)

```
code --install-extension vscode-kubernetes-tools-argo-*.vsix
```
```

---

## チェックリスト

### ライセンス遵守
- [x] `NOTICE` ファイル作成 ✅ Phase 1完了
- [x] Argo関連ファイルに著作権ヘッダー追加 ✅ Phase 2完了
- [x] 既存ファイルの変更箇所にコメント追加 ✅ Phase 2完了
- [x] `LICENSE` ファイル保持（変更不要） ✅ 既存のまま

### ドキュメント
- [x] `README.md` にフォーク情報追加 ✅ Phase 3完了
- [ ] `README.argo.md` の内容確認・更新
- [x] `CHANGELOG.md` または `CHANGELOG.argo.md` 作成 ✅ Phase 5完了
- [x] `CONTRIBUTING.md` 更新 ✅ Phase 6完了

### ブランディング・差別化
- [x] 言語モード aliases を "Helm (Argo)" に変更 ✅ Phase 7完了
- [ ] 拡張機能アイコンをカスタマイズ ⏭️ plan-publish-last-onemile.md へ移動
- [x] `displayName` に "Fork" 明記確認 ✅ Phase 4完了
- [ ] ステータスバー表示のテスト確認 ⏭️ plan-publish-last-onemile.md へ移動

### package.json
- [x] `name`, `displayName` 更新 ✅ Phase 4完了
- [x] `version` にフォーク識別子追加 ✅ 既存で設定済み
- [x] `publisher` 設定 ✅ Phase 4完了
- [x] `repository`, `bugs`, `homepage` URL更新 ✅ Phase 4完了
- [x] `license` フィールド確認 ("Apache-2.0") ✅ 既存で設定済み
- [x] `keywords` 追加 ✅ 既存で設定済み

### Marketplace準備 ⏭️ plan-publish-last-onemile.md へ移動
- [ ] Publisher アカウント作成
- [ ] アイコン作成・設定
- [ ] スクリーンショット準備
- [ ] README のマーケットプレース対応

### 最終確認 ⏭️ plan-publish-last-onemile.md へ移動
- [ ] `npm install` が正常に動作
- [ ] `npm run compile` が正常に動作
- [ ] `npm run test` が成功
- [ ] `npm run package` でVSIX作成成功
- [ ] 作成したVSIXのインストールテスト

---

## 公開手順

### ステップ1: ローカルテスト
```bash
# ビルド
npm run compile

# テスト実行
npm run test

# VSIXパッケージ作成
npm run package
# → vscode-kubernetes-tools-argo-*.vsix が生成される

# ローカルインストールテスト
code --install-extension vscode-kubernetes-tools-argo-*.vsix
```

### ステップ2: GitHub公開
```bash
# リモートリポジトリ設定
git remote add origin https://github.com/fruitriin/vscode-kubernetes-tools-argo.git

# 全変更をコミット
git add .
git commit -m "chore: Apache License 2.0 compliance for fork publication"

# プッシュ
git push -u origin main

# タグ作成
git tag v1.3.x-argo.1
git push origin v1.3.x-argo.1
```

### ステップ3: Marketplace公開
```bash
# vsce（VS Code Extension Manager）インストール
npm install -g @vscode/vsce

# パッケージ作成
vsce package

# Marketplaceに公開
vsce publish
```

または、[Marketplace管理画面](https://marketplace.visualstudio.com/manage)から手動でVSIXアップロード

---

## トラブルシューティング

### ライセンス関連の警告が出る場合
- `package.json` の `license` フィールドが "Apache-2.0" になっているか確認
- `LICENSE` ファイルが存在するか確認

### Marketplace公開でリジェクトされる場合
- 拡張機能名が既存のものと重複していないか確認
- Publisher IDが正しく設定されているか確認
- アイコンが規定サイズ（128x128以上）を満たしているか確認

### 商標権の問題
- "Kubernetes" は CNCF の登録商標
- "Argo" は Argo Project の商標
- 使用する場合は適切なクレジット表示を行う
- 公式プロジェクトとの混同を避ける表現を使う

---

## 参考リンク

- [Apache License 2.0 全文](https://www.apache.org/licenses/LICENSE-2.0)
- [VS Code Extension Publishing](https://code.visualstudio.com/api/working-with-extensions/publishing-extension)
- [vscode-kubernetes-tools 本家](https://github.com/vscode-kubernetes-tools/vscode-kubernetes-tools)
- [CNCF Trademark Guidelines](https://www.cncf.io/brand-guidelines/)

---

## 次のステップ

1. このPlanに従ってファイルを準備
2. ローカルでビルド・テスト
3. GitHubに公開
4. VS Code Marketplaceに申請

または、独立した拡張機能として再構築することも検討可能
（[plan-independent-extension.md](plan-independent-extension.md) を参照）
