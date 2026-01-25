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
    findTemplateReferenceAtPosition,
    findParameterReferenceAtPosition,
    findWorkflowVariableReferenceAtPosition,
    findItemVariableReferenceAtPosition,
    findConfigMapReferenceAtPosition
} from '../argo-yaml-parser';
import {
    findHelmValuesReferenceAtPosition
} from '../helm-values-parser';
import {
    findHelmIncludeReferenceAtPosition
} from '../helm-include-parser';
import {
    findHelmReleaseReferenceAtPosition
} from '../helm-release-parser';
import { ArgoTemplateIndex } from '../argo-template-index';
import { ConfigMapIndexer } from '../configmap-indexer';
import { createDirectReferenceHover, createTemplateRefHover } from './template-hovers';
import {
    createInputParameterHover,
    createInputArtifactHover,
    createOutputParameterHover,
    createOutputArtifactHover,
    createStepOutputParameterHover,
    createStepOutputArtifactHover,
    createScriptResultHover,
    createItemVariableHover
} from './parameter-hovers';
import { createWorkflowVariableHover } from './workflow-variable-hovers';
import { createValuesHover, createIncludeHover, createReleaseHover } from './helm-hovers';
import { createConfigMapHover } from './configmap-hovers';

/**
 * Argo Workflow の template/templateRef に対するホバー情報を提供
 */
export class ArgoHoverProvider implements vscode.HoverProvider {
    constructor(
        private templateIndex: ArgoTemplateIndex,
        private configMapIndexer: ConfigMapIndexer
    ) {}

    async provideHover(
        document: vscode.TextDocument,
        position: vscode.Position,
        _token: vscode.CancellationToken
    ): Promise<vscode.Hover | undefined> {
        // Helm テンプレートファイルの場合（Argo 以外のリソースでも Helm 機能をサポート）
        if (isHelmTemplate(document)) {
            // チャートをインデックス
            await this.templateIndex.indexHelmChartForFile(document.uri.fsPath);

            // 0. Helm Values 参照をチェック ({{ .Values.xxx }})
            const valuesRef = findHelmValuesReferenceAtPosition(document, position);
            if (valuesRef) {
                return await createValuesHover(document, valuesRef);
            }

            // 0.5. Helm Release 参照をチェック ({{ .Release.xxx }})
            const releaseRef = findHelmReleaseReferenceAtPosition(document, position);
            if (releaseRef) {
                return createReleaseHover(releaseRef);
            }

            // 1. Helm include/template 参照をチェック ({{ include "xxx" . }})
            const includeRef = findHelmIncludeReferenceAtPosition(document, position);
            if (includeRef) {
                return await createIncludeHover(document, includeRef);
            }
        }

        // Argo Workflow YAML でなければ以降の Argo 固有機能をスキップ
        if (!isArgoWorkflowDocument(document)) {
            return undefined;
        }

        // 0. Workflow 変数参照をチェック ({{workflow.*}})
        const workflowRef = findWorkflowVariableReferenceAtPosition(document, position);
        if (workflowRef) {
            return createWorkflowVariableHover(document, workflowRef);
        }

        // 1. item 変数参照をチェック ({{item}} または {{item.xxx}})
        const itemRef = findItemVariableReferenceAtPosition(document, position);
        if (itemRef) {
            return createItemVariableHover(document, position, itemRef);
        }

        // 1.5. ConfigMap/Secret 参照をチェック
        const configMapRef = findConfigMapReferenceAtPosition(document, position);
        if (configMapRef) {
            return await createConfigMapHover(configMapRef, this.configMapIndexer);
        }

        // 2. パラメータ参照をチェック
        const paramRef = findParameterReferenceAtPosition(document, position);
        if (paramRef) {
            if (paramRef.type === 'inputs.parameters') {
                return createInputParameterHover(document, position, paramRef);
            } else if (paramRef.type === 'inputs.artifacts') {
                return createInputArtifactHover(document, position, paramRef);
            } else if (paramRef.type === 'outputs.parameters') {
                return createOutputParameterHover(document, position, paramRef);
            } else if (paramRef.type === 'outputs.artifacts') {
                return createOutputArtifactHover(document, position, paramRef);
            } else if (paramRef.type === 'steps.outputs.parameters' && paramRef.stepOrTaskName) {
                return createStepOutputParameterHover(document, position, paramRef);
            } else if (paramRef.type === 'steps.outputs.artifacts' && paramRef.stepOrTaskName) {
                return createStepOutputArtifactHover(document, position, paramRef);
            } else if (paramRef.type === 'steps.outputs.result' && paramRef.stepOrTaskName) {
                return createScriptResultHover(document, position, paramRef);
            } else if (paramRef.type === 'tasks.outputs.parameters' && paramRef.stepOrTaskName) {
                return createStepOutputParameterHover(document, position, paramRef);
            } else if (paramRef.type === 'tasks.outputs.artifacts' && paramRef.stepOrTaskName) {
                return createStepOutputArtifactHover(document, position, paramRef);
            } else if (paramRef.type === 'tasks.outputs.result' && paramRef.stepOrTaskName) {
                return createScriptResultHover(document, position, paramRef);
            }
        }

        // 3. テンプレート参照をチェック
        const reference = findTemplateReferenceAtPosition(document, position);
        if (!reference) {
            return undefined;
        }

        // 参照タイプに応じたホバー内容を生成
        if (reference.type === 'direct') {
            return createDirectReferenceHover(document, reference);
        }

        if (reference.type === 'templateRef') {
            return await createTemplateRefHover(reference, this.templateIndex);
        }

        return undefined;
    }
}
