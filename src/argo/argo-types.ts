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
