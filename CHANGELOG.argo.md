# Changelog (Argo Fork)

This changelog documents changes specific to the Argo Workflows fork.
For original extension changes, see the [upstream CHANGELOG](https://github.com/vscode-kubernetes-tools/vscode-kubernetes-tools/blob/master/CHANGELOG.md).

## [1.3.29-argo.10]
- ConfigMap/Secret参照のジャンプとホバー機能
- workflow.labels/annotationsへのコードジャンプ機能
- 改行コードとしてCRLFが混在していたのでLFに統一

## [1.3.29-argo.9]
- argo-hover-providerをモジュール構造に分割（6モジュール、1086行→最大450行/ファイル）

## [1.3.29-argo.8]
- argo-yaml-parserをモジュール構造に分割
- Helmサンプルファイルのhelm template互換性修正
- Fix: outputs を実装した前後で動作が非常に遅くなっていたのを修正

## [1.3.29-argo.7]
- inputs.artifacts、outputs.artifacts、outputs.resultのジャンプ・ホバー機能
- workflow変数（workflow.*、steps.*、tasks.*）のジャンプ・ホバー機能
- item変数（withItems/withParam）のジャンプ・ホバー機能
- Helm .Releaseホバー機能
- サンプルファイル再構成（機能別11ファイル）
- Apache License 2.0準拠対応

## [1.3.29-argo.6]
- outputs.parametersのジャンプ・ホバー機能

## [1.3.29-argo.5]
- Helm Values ({{ .Values.* }}) のジャンプ・ホバー機能
- Helm include/template ({{ include "name" . }}) のジャンプ機能

## [1.3.29-argo.4]
- inputs.parametersのジャンプ・ホバー機能

## [1.3.29-argo.1-3]
- テンプレート参照（template:、templateRef.template）のジャンプ機能
- テンプレート名のホバーヒント
- Helm templateレンダリング統合戦略

## Based On
- Upstream version: 1.3.29
- Repository: https://github.com/vscode-kubernetes-tools/vscode-kubernetes-tools

Contributors: 果物リン(FruitRiin), Claude Sonnet 4.5
