# Marketplace公開準備: ラストワンマイル

## 目的
Apache License準拠対応（Phase 1-7）完了後、VSCode Marketplaceへの公開に向けた最終準備を行う

## 前提条件
- ✅ Apache License 2.0準拠対応完了（plan-apache-license-compliance.md Phase 1-7）
- ✅ NOTICE、著作権ヘッダー、ドキュメント整備完了
- ✅ package.json基本設定完了

---

## Phase 1: アイコン・画像設定

### 1.1 拡張機能アイコン設定

**現状**: 画像ファイルは作成済みだが未追跡

**必要な作業**:

```bash
# 画像ファイルを追加
git add images/vscode-argo/logo.png
git add images/vscode-argo/readme-banner.jpg

# package.jsonのiconフィールドを更新
```

**package.json変更**:
```json
{
  "icon": "images/vscode-argo/logo.png",
  "galleryBanner": {
    "color": "#326CE5",
    "theme": "dark"
  }
}
```

**確認事項**:
- [ ] logo.png: 背景透過PNG、適切なサイズ（128x128px以上）
- [ ] readme-banner.jpg: READMEバナー用画像
- [ ] package.jsonのiconフィールド設定
- [ ] galleryBanner設定（色: #326CE5、テーマ: dark）

### 1.2 README.md バナー追加（オプション）

README.mdの冒頭にバナー画像を追加:

```markdown
![vscode-kubernetes-tools-argo](images/vscode-argo/readme-banner.jpg)
```

---

## Phase 2: スクリーンショット準備

### 2.1 機能デモ用スクリーンショット

以下の機能を実演したスクリーンショットを作成:

1. **template参照のGo to Definition**
   - `samples/argo/workflow-templateref.yaml` を開く
   - `template:` または `templateRef.template` にカーソル
   - F12でジャンプする様子

2. **パラメータ参照のホバー**
   - `samples/argo/workflow-parameters.yaml` を開く
   - `{{inputs.parameters.xxx}}` にホバー
   - 定義情報が表示される様子

3. **Helm統合機能**
   - `samples/helm/templates/workflow-basic.yaml` を開く
   - `{{ include "..." . }}` にカーソル
   - _helpers.tplへジャンプする様子

4. **workflow変数のホバー**
   - `samples/argo/workflow-variables.yaml` を開く
   - `{{workflow.name}}` にホバー
   - 説明が表示される様子

**保存先**: `images/screenshots/`

```
images/screenshots/
├── feature-template-jump.png
├── feature-parameter-hover.png
├── feature-helm-integration.png
└── feature-workflow-variables.png
```

### 2.2 README.mdにスクリーンショット追加

```markdown
## Features

### Template Reference Navigation
![Template Jump](images/screenshots/feature-template-jump.png)

### Parameter Hover Information
![Parameter Hover](images/screenshots/feature-parameter-hover.png)

...
```

---

## Phase 3: ビルド・テスト確認

### 3.1 依存関係インストール

```bash
npm install
```

**確認事項**:
- [ ] エラーなくインストール完了
- [ ] package-lock.json更新なし（または意図した更新のみ）

### 3.2 コンパイル確認

```bash
npm run compile
```

**確認事項**:
- [ ] TypeScriptエラーなし
- [ ] dist/ディレクトリ生成成功
- [ ] Webpackバンドル成功

### 3.3 テスト実行

```bash
npm run test
```

**確認事項**:
- [ ] 全テスト成功
- [ ] 新規追加したArgo機能のテストが含まれている
- [ ] カバレッジ確認（オプション）

### 3.4 VSIXパッケージ作成

```bash
npm run package
# または
vsce package
```

**確認事項**:
- [ ] vscode-kubernetes-tools-argo-*.vsix 生成成功
- [ ] ファイルサイズ確認（異常に大きくないか）
- [ ] vsixに含まれるファイルリスト確認

```bash
# VSIXの内容確認
unzip -l vscode-kubernetes-tools-argo-*.vsix | less
```

### 3.5 ローカルインストールテスト

```bash
code --install-extension vscode-kubernetes-tools-argo-*.vsix
```

**動作確認**:
1. 拡張機能がインストールされている
2. アイコンが正しく表示される
3. displayNameが"Kubernetes Tools (Argo Workflows Fork)"
4. samples/argo/workflow-templateref.yamlでGo to Definition動作
5. ステータスバーに"Helm (Argo)"と表示される

---

## Phase 4: Publisher登録・設定

### 4.1 Visual Studio Marketplace Publisher作成

1. [Visual Studio Marketplace](https://marketplace.visualstudio.com/manage)にアクセス
2. Microsoftアカウントでサインイン
3. "Create publisher"をクリック
4. Publisher情報入力:
   - **Publisher ID**: `FruitRiin` (package.jsonと一致)
   - **Display Name**: `果物リン (FruitRiin)`
   - **Description**: Argo Workflows拡張機能の開発者
   - **Email**: 連絡先メールアドレス

### 4.2 Personal Access Token (PAT)作成

1. [Azure DevOps](https://dev.azure.com/)にアクセス
2. User settings → Personal access tokens
3. "New Token"をクリック
4. 設定:
   - **Name**: `vscode-marketplace`
   - **Organization**: All accessible organizations
   - **Scopes**: Marketplace → **Manage**
5. トークンをコピーして安全に保存

### 4.3 vsce認証設定

```bash
# vsceインストール（未インストールの場合）
npm install -g @vscode/vsce

# PAT認証
vsce login FruitRiin
# → Personal Access Tokenを入力
```

---

## Phase 5: Marketplace公開

### 5.1 公開前最終確認

**チェックリスト**:
- [ ] package.json の全フィールド確認
  - name, displayName, description, version
  - publisher, repository, bugs, homepage
  - icon, keywords, license
- [ ] README.md の内容確認
  - フォーク情報明記
  - 機能説明
  - インストール手順
  - スクリーンショット（オプション）
- [ ] CHANGELOG.argo.md の内容確認
- [ ] LICENSE, NOTICE ファイル存在確認
- [ ] .vscodeignore 確認（不要ファイル除外）

### 5.2 初回公開

```bash
# パッケージ作成＋公開
vsce publish

# または、バージョン指定で公開
vsce publish 1.3.29-argo.7
```

**公開後の確認**:
1. [Marketplace](https://marketplace.visualstudio.com/)で検索
2. 拡張機能ページの表示確認
   - アイコン表示
   - スクリーンショット表示
   - README表示
3. インストールテスト
   ```bash
   code --install-extension FruitRiin.vscode-kubernetes-tools-argo
   ```

### 5.3 公開情報の更新（必要に応じて）

公開後にREADMEやスクリーンショットを更新する場合:

```bash
# package.jsonのバージョンは変更せず、メタデータのみ更新
vsce publish --no-update-package-json
```

---

## Phase 6: GitHubリポジトリ公開（オプション）

### 6.1 リモートリポジトリ設定

```bash
# リモートリポジトリ追加（未設定の場合）
git remote add origin https://github.com/fruitriin/vscode-kubernetes-tools-argo.git

# ブランチをプッシュ
git push -u origin argo-workflow-support

# または、mainブランチとして公開する場合
git checkout -b main
git push -u origin main
```

### 6.2 GitHubリリース作成

1. GitHubリポジトリページで"Releases"タブ
2. "Create a new release"をクリック
3. タグ作成: `v1.3.29-argo.7`
4. リリースタイトル: `v1.3.29-argo.7 - Argo Workflows Support`
5. リリースノート記載（CHANGELOG.argo.mdから引用）
6. VSIXファイルを添付
7. "Publish release"

### 6.3 README.md バッジ追加（オプション）

```markdown
[![Version](https://img.shields.io/visual-studio-marketplace/v/FruitRiin.vscode-kubernetes-tools-argo)](https://marketplace.visualstudio.com/items?itemName=FruitRiin.vscode-kubernetes-tools-argo)
[![Installs](https://img.shields.io/visual-studio-marketplace/i/FruitRiin.vscode-kubernetes-tools-argo)](https://marketplace.visualstudio.com/items?itemName=FruitRiin.vscode-kubernetes-tools-argo)
[![Rating](https://img.shields.io/visual-studio-marketplace/r/FruitRiin.vscode-kubernetes-tools-argo)](https://marketplace.visualstudio.com/items?itemName=FruitRiin.vscode-kubernetes-tools-argo)
```

---

## チェックリスト

### Phase 1: アイコン・画像設定
- [ ] logo.png を git add
- [ ] readme-banner.jpg を git add（オプション）
- [ ] package.json の icon フィールド設定
- [ ] galleryBanner 設定
- [ ] README.md にバナー追加（オプション）

### Phase 2: スクリーンショット準備
- [ ] Template Jump のスクリーンショット作成
- [ ] Parameter Hover のスクリーンショット作成
- [ ] Helm Integration のスクリーンショット作成
- [ ] Workflow Variables のスクリーンショット作成
- [ ] README.md にスクリーンショット追加

### Phase 3: ビルド・テスト確認
- [ ] npm install 成功
- [ ] npm run compile 成功
- [ ] npm run test 成功
- [ ] npm run package 成功
- [ ] VSIXローカルインストールテスト成功

### Phase 4: Publisher登録・設定
- [ ] Marketplace Publisher作成
- [ ] Personal Access Token取得
- [ ] vsce認証設定

### Phase 5: Marketplace公開
- [ ] 公開前最終確認
- [ ] vsce publish 実行
- [ ] Marketplaceで表示確認
- [ ] インストールテスト

### Phase 6: GitHubリポジトリ公開（オプション）
- [ ] リモートリポジトリ設定
- [ ] ブランチプッシュ
- [ ] GitHubリリース作成
- [ ] README.md バッジ追加

---

## トラブルシューティング

### vsce publishでエラーが出る場合

**エラー**: `ERROR  Missing publisher name`
→ package.jsonのpublisherフィールドを確認

**エラー**: `ERROR  Extension size exceeds 50MB`
→ .vscodeignoreで不要ファイルを除外

**エラー**: `ERROR  License is missing`
→ LICENSEファイルが存在するか確認

### アイコンが表示されない場合

- package.jsonのiconパスが正しいか確認
- 画像ファイルがVSIXに含まれているか確認
- 画像フォーマット・サイズが規定内か確認

### Marketplaceに反映されない場合

- 公開直後は数分かかることがある
- キャッシュクリアしてブラウザをリロード
- vsce show コマンドで確認
  ```bash
  vsce show FruitRiin.vscode-kubernetes-tools-argo
  ```

---

## 参考リンク

- [VS Code Extension Publishing](https://code.visualstudio.com/api/working-with-extensions/publishing-extension)
- [vsce CLI Reference](https://github.com/microsoft/vscode-vsce)
- [Marketplace Publishing FAQ](https://code.visualstudio.com/api/working-with-extensions/publishing-extension#common-questions)
- [Extension Manifest Reference](https://code.visualstudio.com/api/references/extension-manifest)

---

## 次のステップ

1. **Phase 1-2**: アイコン・スクリーンショット準備
2. **Phase 3**: ローカルビルド・テスト確認
3. **Phase 4**: Publisher登録（初回のみ）
4. **Phase 5**: Marketplace公開
5. **Phase 6**: GitHub公開（オプション）
6. フィードバック収集・改善

または、Phase 1-3まで実施後、ローカル配布（VSIX）のみで運用することも可能
