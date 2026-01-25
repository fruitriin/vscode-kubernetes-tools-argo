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
import {
    isArgoWorkflowDocument,
    isHelmTemplate,
    findTemplateDefinitions,
    findTemplateReferenceAtPosition,
    findParameterReferenceAtPosition,
    findParameterDefinitionInTemplate,
    findArtifactDefinitionInTemplate,
    findStepOutputParameterDefinition,
    findStepOutputArtifactDefinition,
    findScriptResultDefinition,
    findWorkflowVariableReferenceAtPosition,
    findWorkflowParameterDefinition,
    findWorkflowLabelDefinition,
    findWorkflowAnnotationDefinition,
    findOutputArtifactDefinitionInTemplate,
    findItemVariableReferenceAtPosition,
    findItemSourceDefinition,
    findOutputParameterDefinitionInTemplate,
    findConfigMapReferenceAtPosition,
    findConfigMapKeyDefinition
} from './argo-yaml-parser';
import {
    findHelmValuesReferenceAtPosition,
    findValuesYamlForTemplate,
    findValuesDefinition
} from './helm-values-parser';
import {
    findHelmIncludeReferenceAtPosition,
    findHelpersFilesForTemplate,
    findDefineDefinition
} from './helm-include-parser';
import { ArgoTemplateIndex } from './argo-template-index';
import { ConfigMapIndexer } from './configmap-indexer';
import { HelmValuesReference, HelmIncludeReference } from './argo-types';

/**
 * Argo Workflow の template/templateRef に対する Go to Definition を提供
 */
export class ArgoDefinitionProvider implements vscode.DefinitionProvider {
    constructor(
        private templateIndex: ArgoTemplateIndex,
        private configMapIndexer: ConfigMapIndexer
    ) {}

    async provideDefinition(
        document: vscode.TextDocument,
        position: vscode.Position,
        _token: vscode.CancellationToken
    ): Promise<vscode.Definition | undefined> {
        // Argo Workflow YAML でなければスキップ
        if (!isArgoWorkflowDocument(document)) {
            return undefined;
        }

        // Helm テンプレートファイルの場合
        if (isHelmTemplate(document)) {
            // チャートをインデックス
            await this.templateIndex.indexHelmChartForFile(document.uri.fsPath);

            // 0. Helm Values 参照をチェック ({{ .Values.xxx }})
            const valuesRef = findHelmValuesReferenceAtPosition(document, position);
            if (valuesRef) {
                return await this.findHelmValuesDefinition(document, valuesRef);
            }

            // 1. Helm include/template 参照をチェック ({{ include "xxx" . }})
            const includeRef = findHelmIncludeReferenceAtPosition(document, position);
            if (includeRef) {
                return await this.findDefineDefinitionForReference(document, includeRef);
            }
        }

        // 0. Workflow 変数参照をチェック ({{workflow.*}})
        const workflowRef = findWorkflowVariableReferenceAtPosition(document, position);
        if (workflowRef) {
            // workflow.parameters へのジャンプ
            if (workflowRef.type === 'workflow.parameters' && workflowRef.subKey) {
                const definition = findWorkflowParameterDefinition(
                    document, workflowRef.subKey
                );
                if (definition) {
                    return new vscode.Location(definition.uri, definition.range);
                }
            }

            // workflow.labels へのジャンプ
            if (workflowRef.type === 'workflow.labels' && workflowRef.subKey && workflowRef.subKey !== 'json') {
                const definition = findWorkflowLabelDefinition(
                    document, workflowRef.subKey
                );
                if (definition) {
                    return new vscode.Location(definition.uri, definition.range);
                }
            }

            // workflow.annotations へのジャンプ
            if (workflowRef.type === 'workflow.annotations' && workflowRef.subKey && workflowRef.subKey !== 'json') {
                const definition = findWorkflowAnnotationDefinition(
                    document, workflowRef.subKey
                );
                if (definition) {
                    return new vscode.Location(definition.uri, definition.range);
                }
            }

            // 他の workflow.* 変数はジャンプ非対応（undefined を返す）
            return undefined;
        }

        // 1. item 変数参照をチェック ({{item}} または {{item.xxx}})
        const itemRef = findItemVariableReferenceAtPosition(document, position);
        if (itemRef) {
            const definition = findItemSourceDefinition(document, position);
            if (definition) {
                return new vscode.Location(definition.uri, definition.range);
            }
            return undefined;
        }

        // 1.5. ConfigMap/Secret 参照をチェック
        const configMapRef = findConfigMapReferenceAtPosition(document, position);
        if (configMapRef) {
            if (configMapRef.referenceType === 'name') {
                // リソース名からリソース定義へジャンプ
                const definition = await this.configMapIndexer.findConfigMap(
                    configMapRef.resourceName!,
                    configMapRef.kind
                );
                if (definition) {
                    return new vscode.Location(definition.uri, definition.nameRange);
                }
            } else if (configMapRef.referenceType === 'key' && configMapRef.resourceName) {
                // キー名からデータ定義へジャンプ
                const configMapDef = await this.configMapIndexer.findConfigMap(
                    configMapRef.resourceName,
                    configMapRef.kind
                );
                if (configMapDef) {
                    const doc = await vscode.workspace.openTextDocument(configMapDef.uri);
                    const keyDef = findConfigMapKeyDefinition(doc, configMapRef.keyName!);
                    if (keyDef) {
                        return new vscode.Location(keyDef.uri, keyDef.range);
                    }
                }
            }
            return undefined;
        }

        // 2. パラメータ参照をチェック
        const paramRef = findParameterReferenceAtPosition(document, position);
        if (paramRef) {
            let definition;
            if (paramRef.type === 'inputs.parameters') {
                // {{inputs.parameters.xxx}}
                definition = findParameterDefinitionInTemplate(
                    document, position, paramRef.parameterName
                );
            } else if (paramRef.type === 'inputs.artifacts') {
                // {{inputs.artifacts.xxx}}
                definition = findArtifactDefinitionInTemplate(
                    document, position, paramRef.parameterName
                );
            }

            // inputs.parameters と inputs.artifacts の場合、ここで結果を返す
            if (definition) {
                return new vscode.Location(definition.uri, definition.range);
            }

            if (paramRef.type === 'outputs.parameters') {
                // {{outputs.parameters.xxx}}
                const outputDef = findOutputParameterDefinitionInTemplate(
                    document, position, paramRef.parameterName
                );
                if (outputDef) {
                    return new vscode.Location(outputDef.uri, outputDef.range);
                }
                return undefined;
            } else if (paramRef.type === 'outputs.artifacts') {
                // {{outputs.artifacts.xxx}}
                const artifactDef = findOutputArtifactDefinitionInTemplate(
                    document, position, paramRef.parameterName
                );
                if (artifactDef) {
                    return new vscode.Location(artifactDef.uri, artifactDef.range);
                }
                return undefined;
            } else if (paramRef.type === 'steps.outputs.parameters' && paramRef.stepOrTaskName) {
                // {{steps.xxx.outputs.parameters.yyy}}
                const definition = findStepOutputParameterDefinition(
                    document, position, paramRef.stepOrTaskName, paramRef.parameterName, false
                );
                if (definition) {
                    return new vscode.Location(definition.uri, definition.range);
                }
                return undefined;
            } else if (paramRef.type === 'steps.outputs.artifacts' && paramRef.stepOrTaskName) {
                // {{steps.xxx.outputs.artifacts.yyy}}
                const artifactDef = findStepOutputArtifactDefinition(
                    document, position, paramRef.stepOrTaskName, paramRef.parameterName, false
                );
                if (artifactDef) {
                    return new vscode.Location(artifactDef.uri, artifactDef.range);
                }
                return undefined;
            } else if (paramRef.type === 'steps.outputs.result' && paramRef.stepOrTaskName) {
                // {{steps.xxx.outputs.result}}
                const scriptDef = findScriptResultDefinition(
                    document, position, paramRef.stepOrTaskName, false
                );
                if (scriptDef) {
                    return new vscode.Location(scriptDef.uri, scriptDef.range);
                }
                return undefined;
            } else if (paramRef.type === 'tasks.outputs.parameters' && paramRef.stepOrTaskName) {
                // {{tasks.xxx.outputs.parameters.yyy}}
                const definition = findStepOutputParameterDefinition(
                    document, position, paramRef.stepOrTaskName, paramRef.parameterName, true
                );
                if (definition) {
                    return new vscode.Location(definition.uri, definition.range);
                }
                return undefined;
            } else if (paramRef.type === 'tasks.outputs.artifacts' && paramRef.stepOrTaskName) {
                // {{tasks.xxx.outputs.artifacts.yyy}}
                const artifactDef = findStepOutputArtifactDefinition(
                    document, position, paramRef.stepOrTaskName, paramRef.parameterName, true
                );
                if (artifactDef) {
                    return new vscode.Location(artifactDef.uri, artifactDef.range);
                }
                return undefined;
            } else if (paramRef.type === 'tasks.outputs.result' && paramRef.stepOrTaskName) {
                // {{tasks.xxx.outputs.result}}
                const scriptDef = findScriptResultDefinition(
                    document, position, paramRef.stepOrTaskName, true
                );
                if (scriptDef) {
                    return new vscode.Location(scriptDef.uri, scriptDef.range);
                }
                return undefined;
            }
        }

        // 3. テンプレート参照をチェック
        const reference = findTemplateReferenceAtPosition(document, position);
        if (!reference) {
            return undefined;
        }

        // 直接参照 (template: xxx): 同一ファイル内のテンプレートを検索
        if (reference.type === 'direct') {
            return this.findDirectTemplateDefinition(document, reference.templateName);
        }

        // templateRef: ワークスペース内の WorkflowTemplate を検索
        if (reference.type === 'templateRef') {
            return await this.findTemplateRefDefinition(
                reference.workflowTemplateName,  // undefined の場合は template 名だけで検索
                reference.templateName,
                reference.clusterScope ?? false
            );
        }

        return undefined;
    }

    /**
     * 同一ファイル内のテンプレート定義を検索
     */
    private findDirectTemplateDefinition(
        document: vscode.TextDocument,
        templateName: string
    ): vscode.Location | undefined {
        const definitions = findTemplateDefinitions(document);
        const target = definitions.find(d => d.name === templateName);

        if (target) {
            return new vscode.Location(target.uri, target.range);
        }

        return undefined;
    }

    /**
     * ワークスペース内の WorkflowTemplate のテンプレート定義を検索
     * @param workflowTemplateName WorkflowTemplate 名。undefined の場合はテンプレート名だけで検索
     */
    private async findTemplateRefDefinition(
        workflowTemplateName: string | undefined,
        templateName: string,
        clusterScope: boolean
    ): Promise<vscode.Location | undefined> {
        // workflowTemplateName が undefined の場合（Helm 構文で名前が確定しない場合）
        // HelmChartIndexer からテンプレート名だけで検索
        if (!workflowTemplateName) {
            const template = await this.templateIndex.findTemplateByName(templateName, clusterScope);
            if (template) {
                return new vscode.Location(template.uri, template.range);
            }
            return undefined;
        }

        const template = await this.templateIndex.findTemplate(
            workflowTemplateName,
            templateName,
            clusterScope
        );

        if (template) {
            return new vscode.Location(template.uri, template.range);
        }

        // テンプレートが見つからない場合、WorkflowTemplate 自体にジャンプを試みる
        const workflowTemplate = await this.templateIndex.findWorkflowTemplate(
            workflowTemplateName,
            clusterScope
        );

        if (workflowTemplate && workflowTemplate.templates.size > 0) {
            // 最初のテンプレートの位置を返す（WorkflowTemplate のおおよその位置として）
            const firstTemplate = workflowTemplate.templates.values().next().value;
            if (firstTemplate) {
                return new vscode.Location(firstTemplate.uri, firstTemplate.range);
            }
        }

        return undefined;
    }

    /**
     * Helm Values 参照から values.yaml 内の定義を検索
     */
    private async findHelmValuesDefinition(
        document: vscode.TextDocument,
        valuesRef: HelmValuesReference
    ): Promise<vscode.Location | undefined> {
        // 対応する values.yaml を見つける
        const valuesUri = await findValuesYamlForTemplate(document.uri.fsPath);
        if (!valuesUri) {
            return undefined;
        }

        // values.yaml を読み込んで定義を検索
        try {
            const valuesDoc = await vscode.workspace.openTextDocument(valuesUri);
            const definition = findValuesDefinition(valuesDoc, valuesRef.pathParts);

            if (definition) {
                return new vscode.Location(definition.uri, definition.range);
            }
        } catch {
            // ファイル読み込み失敗時は無視
        }

        return undefined;
    }

    /**
     * Helm include/template 参照から .tpl ファイル内の define 定義を検索
     */
    private async findDefineDefinitionForReference(
        document: vscode.TextDocument,
        includeRef: HelmIncludeReference
    ): Promise<vscode.Location | undefined> {
        // .tpl ファイルを取得
        const helpersFiles = await findHelpersFilesForTemplate(document.uri.fsPath);

        for (const helperUri of helpersFiles) {
            try {
                const helperDoc = await vscode.workspace.openTextDocument(helperUri);
                const definition = findDefineDefinition(helperDoc, includeRef.templateName);

                if (definition) {
                    return new vscode.Location(definition.uri, definition.range);
                }
            } catch {
                // ファイル読み込み失敗時は次のファイルへ
                continue;
            }
        }

        // 同一ファイル内も検索 (テンプレートが同じファイルで定義される場合)
        const localDefinition = findDefineDefinition(document, includeRef.templateName);
        if (localDefinition) {
            return new vscode.Location(localDefinition.uri, localDefinition.range);
        }

        return undefined;
    }
}
