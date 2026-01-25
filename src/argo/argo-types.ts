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

import * as vscode from 'vscode';

/**
 * Argo Workflow リソースの種類
 */
export type ArgoWorkflowKind =
    | 'Workflow'
    | 'CronWorkflow'
    | 'WorkflowTemplate'
    | 'ClusterWorkflowTemplate';

/**
 * template 定義の情報
 */
export interface TemplateDefinition {
    /** テンプレート名 (spec.templates[].name) */
    name: string;
    /** テンプレート名の位置 */
    range: vscode.Range;
    /** ファイルURI */
    uri: vscode.Uri;
    /** リソースの種類 */
    kind: ArgoWorkflowKind;
    /** WorkflowTemplate/ClusterWorkflowTemplate の metadata.name */
    workflowName?: string;
    /** テンプレートの上のコメント (あれば) */
    aboveComment?: string;
    /** テンプレートの行末コメント (あれば) */
    inlineComment?: string;
}

/**
 * template 参照の情報
 */
export interface TemplateReference {
    /** 参照タイプ: 'direct' = template: xxx, 'templateRef' = templateRef: {...} */
    type: 'direct' | 'templateRef';
    /** テンプレート名 */
    templateName: string;
    /** templateRef の場合: WorkflowTemplate/ClusterWorkflowTemplate の名前 */
    workflowTemplateName?: string;
    /** templateRef の場合: クラスタスコープかどうか */
    clusterScope?: boolean;
    /** 参照の位置 */
    range: vscode.Range;
}

/**
 * パラメータ参照の情報
 */
export interface ParameterReference {
    /** 参照タイプ */
    type: 'inputs.parameters'
        | 'inputs.artifacts'
        | 'outputs.parameters'
        | 'outputs.artifacts'
        | 'steps.outputs.parameters'
        | 'steps.outputs.artifacts'
        | 'steps.outputs.result'
        | 'tasks.outputs.parameters'
        | 'tasks.outputs.artifacts'
        | 'tasks.outputs.result';
    /** パラメータ名（アーティファクト名も含む） */
    parameterName: string;
    /** ステップ名またはタスク名 (steps/tasks タイプの場合) */
    stepOrTaskName?: string;
    /** 参照の位置 (パラメータ名部分) */
    range: vscode.Range;
}

/**
 * パラメータ定義の情報
 */
export interface ParameterDefinition {
    /** パラメータ名 */
    name: string;
    /** デフォルト値 (あれば) */
    value?: string;
    /** デフォルト値の上のコメント (あれば) */
    valueAboveComment?: string;
    /** デフォルト値の行末コメント (あれば) */
    valueInlineComment?: string;
    /** パラメータの上のコメント (あれば) */
    aboveComment?: string;
    /** パラメータの行末コメント (あれば) */
    inlineComment?: string;
    /** 定義の位置 */
    range: vscode.Range;
    /** ファイルURI */
    uri: vscode.Uri;
}

/**
 * アーティファクト定義の情報
 */
export interface ArtifactDefinition {
    /** アーティファクト名 */
    name: string;
    /** パス (outputs.artifacts の場合) */
    path?: string;
    /** パスの上のコメント */
    pathAboveComment?: string;
    /** パスの行末コメント */
    pathInlineComment?: string;
    /** アーティファクトの上のコメント */
    aboveComment?: string;
    /** アーティファクトの行末コメント */
    inlineComment?: string;
    /** 定義の位置 */
    range: vscode.Range;
    /** ファイルURI */
    uri: vscode.Uri;
}

/**
 * スクリプト結果定義の情報
 */
export interface ScriptResultDefinition {
    /** テンプレート名 */
    templateName: string;
    /** スクリプト言語 (python, sh, など) */
    scriptLanguage?: string;
    /** テンプレートの上のコメント */
    aboveComment?: string;
    /** テンプレートの行末コメント */
    inlineComment?: string;
    /** script: セクションの位置 */
    range: vscode.Range;
    /** ファイルURI */
    uri: vscode.Uri;
}

/**
 * インデックス済み WorkflowTemplate の情報
 */
export interface IndexedWorkflowTemplate {
    /** metadata.name */
    name: string;
    /** リソースの種類 */
    kind: ArgoWorkflowKind;
    /** ファイルURI */
    uri: vscode.Uri;
    /** テンプレート名 → 定義 のマップ */
    templates: Map<string, TemplateDefinition>;
}

/**
 * Helm Values 参照の情報
 */
export interface HelmValuesReference {
    /** 参照パス (例: "workflow.image.repository") */
    path: string;
    /** パス配列 (例: ["workflow", "image", "repository"]) */
    pathParts: string[];
    /** 参照の位置 (パス部分) */
    range: vscode.Range;
}

/**
 * Helm Values 定義の情報
 */
export interface HelmValuesDefinition {
    /** キー名 */
    key: string;
    /** 完全パス */
    fullPath: string;
    /** 値 (YAML 表現) */
    value: string;
    /** 値の型 (string, number, boolean, object, array) */
    valueType: 'string' | 'number' | 'boolean' | 'object' | 'array' | 'null';
    /** 上のコメント */
    aboveComment?: string;
    /** 行末コメント */
    inlineComment?: string;
    /** 定義の位置 */
    range: vscode.Range;
    /** ファイルURI */
    uri: vscode.Uri;
}

/**
 * Helm include/template 参照の情報
 */
export interface HelmIncludeReference {
    /** 関数名 ('include' または 'template') */
    functionName: 'include' | 'template';
    /** テンプレート名 (例: "argo-workflow-sample.fullname") */
    templateName: string;
    /** 参照の位置 (テンプレート名部分) */
    range: vscode.Range;
}

/**
 * Helm define 定義の情報
 */
export interface HelmDefineDefinition {
    /** テンプレート名 */
    name: string;
    /** テンプレート本体 */
    body: string;
    /** 上のコメント (Helm コメント形式) */
    comment?: string;
    /** 定義の位置 (define 行) */
    range: vscode.Range;
    /** ファイルURI */
    uri: vscode.Uri;
}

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

/**
 * item 変数参照の情報
 */
export interface ItemVariableReference {
    /** 参照タイプ */
    type: 'item' | 'item.property';
    /** プロパティ名 (item.xxx の場合) */
    propertyName?: string;
    /** 参照の位置 (item または item.xxx 部分) */
    range: vscode.Range;
}

/**
 * item のソース定義の情報 (withItems または withParam)
 */
export interface ItemSourceDefinition {
    /** ソースタイプ */
    type: 'withItems' | 'withParam';
    /** 値の配列 (withItems の場合) */
    items?: ItemValue[];
    /** パラメータ参照式 (withParam の場合) */
    paramExpression?: string;
    /** 上のコメント */
    aboveComment?: string;
    /** 行末コメント */
    inlineComment?: string;
    /** 定義の位置 (withItems: または withParam: の行) */
    range: vscode.Range;
    /** ファイルURI */
    uri: vscode.Uri;
}

/**
 * withItems の要素の値
 */
export interface ItemValue {
    /** 値の文字列表現 */
    value: string;
    /** 値の型 */
    valueType: 'string' | 'number' | 'boolean' | 'object';
    /** オブジェクトの場合のプロパティ名リスト */
    properties?: string[];
}

/**
 * Workflow 変数参照の情報
 */
export interface WorkflowVariableReference {
    /** 参照タイプ */
    type:
        | 'workflow.name'
        | 'workflow.namespace'
        | 'workflow.uid'
        | 'workflow.serviceAccountName'
        | 'workflow.creationTimestamp'
        | 'workflow.duration'
        | 'workflow.priority'
        | 'workflow.status'
        | 'workflow.mainEntrypoint'
        | 'workflow.scheduledTime'
        | 'workflow.parameters'          // サブキーあり
        | 'workflow.outputs.parameters'   // サブキーあり
        | 'workflow.outputs.artifacts'    // サブキーあり
        | 'workflow.annotations'          // サブキーあり
        | 'workflow.labels';              // サブキーあり
    /** サブキー名 (parameters, annotations, labels の場合) */
    subKey?: string;
    /** strftime フォーマット (creationTimestamp の場合) */
    format?: string;
    /** 参照の位置 */
    range: vscode.Range;
}

/**
 * Workflow パラメータ定義の情報 (spec.arguments.parameters)
 */
export interface WorkflowParameterDefinition {
    /** パラメータ名 */
    name: string;
    /** デフォルト値 */
    value?: string;
    /** 上のコメント */
    aboveComment?: string;
    /** 行末コメント */
    inlineComment?: string;
    /** value の上のコメント */
    valueAboveComment?: string;
    /** value の行末コメント */
    valueInlineComment?: string;
    /** 定義の位置 */
    range: vscode.Range;
    /** ファイルURI */
    uri: vscode.Uri;
}

/**
 * Workflow ラベル定義の情報 (metadata.labels)
 */
export interface WorkflowLabelDefinition {
    /** ラベルキー */
    key: string;
    /** ラベル値 */
    value?: string;
    /** 上のコメント */
    aboveComment?: string;
    /** 行末コメント */
    inlineComment?: string;
    /** 定義の位置 */
    range: vscode.Range;
    /** ファイルURI */
    uri: vscode.Uri;
}

/**
 * Workflow アノテーション定義の情報 (metadata.annotations)
 */
export interface WorkflowAnnotationDefinition {
    /** アノテーションキー */
    key: string;
    /** アノテーション値 */
    value?: string;
    /** 上のコメント */
    aboveComment?: string;
    /** 行末コメント */
    inlineComment?: string;
    /** 定義の位置 */
    range: vscode.Range;
    /** ファイルURI */
    uri: vscode.Uri;
}

/**
 * ConfigMap/Secret 参照の情報
 */
export interface ConfigMapReference {
    /** 参照タイプ */
    type: 'configMapKeyRef' | 'secretKeyRef' | 'configMapRef' | 'secretRef' | 'volumeConfigMap' | 'volumeSecret';
    /** 参照しているのは名前かキーか */
    referenceType: 'name' | 'key';
    /** リソース名 (keyの場合は同じブロックから抽出) */
    resourceName?: string;
    /** キー名 (keyの場合のみ) */
    keyName?: string;
    /** リソース種類 */
    kind: 'ConfigMap' | 'Secret';
    /** 参照の位置 */
    range: vscode.Range;
}

/**
 * ConfigMap/Secret 定義の情報
 */
export interface ConfigMapDefinition {
    /** リソース名 (metadata.name) */
    name: string;
    /** リソース種類 */
    kind: 'ConfigMap' | 'Secret';
    /** ファイルURI */
    uri: vscode.Uri;
    /** metadata.name の位置 */
    nameRange: vscode.Range;
    /** data内のキー一覧 */
    keys: string[];
}

/**
 * ConfigMap/Secret のキー定義の情報
 */
export interface KeyDefinition {
    /** キー名 */
    keyName: string;
    /** 値 (Secretの場合はマスクする) */
    value: string;
    /** ファイルURI */
    uri: vscode.Uri;
    /** キー定義の位置 */
    range: vscode.Range;
    /** 上のコメント */
    aboveComment?: string;
    /** 行末コメント */
    inlineComment?: string;
}
