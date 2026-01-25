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
import { findWorkflowParameterDefinition } from '../argo-yaml-parser';
import { WorkflowVariableReference } from '../argo-types';
import { buildYamlCodeblock } from './hover-utils';

/**
 * Workflow 変数参照のホバー内容を生成
 */
export function createWorkflowVariableHover(
    document: vscode.TextDocument,
    workflowRef: WorkflowVariableReference
): vscode.Hover {
    const md = new vscode.MarkdownString();

    switch (workflowRef.type) {
        case 'workflow.parameters': {
            md.appendMarkdown(`**Argo Workflow Parameter**\n\n`);
            if (workflowRef.subKey) {
                const definition = findWorkflowParameterDefinition(
                    document, workflowRef.subKey
                );
                if (definition) {
                    const yaml = buildYamlCodeblock(workflowRef.subKey, {
                        aboveComment: definition.aboveComment,
                        inlineComment: definition.inlineComment,
                        value: definition.value,
                        valueAboveComment: definition.valueAboveComment,
                        valueInlineComment: definition.valueInlineComment,
                        valueLabel: 'value'
                    });
                    md.appendCodeblock(yaml, 'yaml');
                    md.appendMarkdown(`\nDefined in \`spec.arguments.parameters\` at line ${definition.range.start.line + 1}`);
                } else {
                    md.appendMarkdown(`\`${workflowRef.subKey}\`\n\n`);
                    md.appendMarkdown(`*Parameter not found in spec.arguments.parameters*`);
                }
            }
            break;
        }

        case 'workflow.name':
            md.appendMarkdown(`**Argo Workflow Variable**\n\n`);
            md.appendMarkdown(`\`workflow.name\`\n\n`);
            md.appendMarkdown(`The name of the Workflow.\n\n`);
            md.appendMarkdown(`*Derived from \`metadata.name\` or \`metadata.generateName\`*`);
            break;

        case 'workflow.namespace':
            md.appendMarkdown(`**Argo Workflow Variable**\n\n`);
            md.appendMarkdown(`\`workflow.namespace\`\n\n`);
            md.appendMarkdown(`The namespace of the Workflow.`);
            break;

        case 'workflow.uid':
            md.appendMarkdown(`**Argo Workflow Variable**\n\n`);
            md.appendMarkdown(`\`workflow.uid\`\n\n`);
            md.appendMarkdown(`The unique ID of the Workflow (assigned by Kubernetes at runtime).\n\n`);
            md.appendMarkdown(`Useful for setting ownership references.`);
            break;

        case 'workflow.serviceAccountName':
            md.appendMarkdown(`**Argo Workflow Variable**\n\n`);
            md.appendMarkdown(`\`workflow.serviceAccountName\`\n\n`);
            md.appendMarkdown(`The service account name associated with the Workflow.`);
            break;

        case 'workflow.creationTimestamp':
            md.appendMarkdown(`**Argo Workflow Variable**\n\n`);
            if (workflowRef.format) {
                md.appendMarkdown(`\`workflow.creationTimestamp.${workflowRef.format}\`\n\n`);
                if (workflowRef.format === 'RFC3339') {
                    md.appendMarkdown(`Creation timestamp in RFC 3339 format.`);
                } else {
                    md.appendMarkdown(`Creation timestamp formatted with strftime character \`${workflowRef.format}\`.\n\n`);
                    md.appendMarkdown(`Common strftime codes:\n`);
                    md.appendMarkdown(`- \`Y\`: 4-digit year\n`);
                    md.appendMarkdown(`- \`m\`: Month (01-12)\n`);
                    md.appendMarkdown(`- \`d\`: Day (01-31)\n`);
                    md.appendMarkdown(`- \`H\`: Hour (00-23)\n`);
                    md.appendMarkdown(`- \`M\`: Minute (00-59)\n`);
                    md.appendMarkdown(`- \`S\`: Second (00-59)`);
                }
            } else {
                md.appendMarkdown(`\`workflow.creationTimestamp\`\n\n`);
                md.appendMarkdown(`Workflow creation timestamp (RFC 3339 format).`);
            }
            break;

        case 'workflow.duration':
            md.appendMarkdown(`**Argo Workflow Variable**\n\n`);
            md.appendMarkdown(`\`workflow.duration\`\n\n`);
            md.appendMarkdown(`Estimated duration of the Workflow in seconds.\n\n`);
            md.appendMarkdown(`*Available during Workflow execution.*`);
            break;

        case 'workflow.priority':
            md.appendMarkdown(`**Argo Workflow Variable**\n\n`);
            md.appendMarkdown(`\`workflow.priority\`\n\n`);
            md.appendMarkdown(`The priority of the Workflow.`);
            break;

        case 'workflow.status':
            md.appendMarkdown(`**Argo Workflow Variable**\n\n`);
            md.appendMarkdown(`\`workflow.status\`\n\n`);
            md.appendMarkdown(`The status of the Workflow: \`Succeeded\`, \`Failed\`, or \`Error\`.\n\n`);
            md.appendMarkdown(`*Only available in exit handlers.*`);
            break;

        case 'workflow.mainEntrypoint':
            md.appendMarkdown(`**Argo Workflow Variable**\n\n`);
            md.appendMarkdown(`\`workflow.mainEntrypoint\`\n\n`);
            md.appendMarkdown(`The name of the main entrypoint template.`);
            break;

        case 'workflow.scheduledTime':
            md.appendMarkdown(`**Argo Workflow Variable**\n\n`);
            md.appendMarkdown(`\`workflow.scheduledTime\`\n\n`);
            md.appendMarkdown(`The scheduled run time when started by CronWorkflow.\n\n`);
            md.appendMarkdown(`*Only available in CronWorkflow.*`);
            break;

        case 'workflow.annotations':
            md.appendMarkdown(`**Argo Workflow Variable**\n\n`);
            if (workflowRef.subKey === 'json') {
                md.appendMarkdown(`\`workflow.annotations.json\`\n\n`);
                md.appendMarkdown(`All Workflow annotations as a JSON string.`);
            } else {
                md.appendMarkdown(`\`workflow.annotations.${workflowRef.subKey}\`\n\n`);
                md.appendMarkdown(`Value of the annotation \`${workflowRef.subKey}\` on the Workflow.`);
            }
            break;

        case 'workflow.labels':
            md.appendMarkdown(`**Argo Workflow Variable**\n\n`);
            if (workflowRef.subKey === 'json') {
                md.appendMarkdown(`\`workflow.labels.json\`\n\n`);
                md.appendMarkdown(`All Workflow labels as a JSON string.`);
            } else {
                md.appendMarkdown(`\`workflow.labels.${workflowRef.subKey}\`\n\n`);
                md.appendMarkdown(`Value of the label \`${workflowRef.subKey}\` on the Workflow.`);
            }
            break;

        case 'workflow.outputs.parameters':
            md.appendMarkdown(`**Argo Workflow Global Output Parameter**\n\n`);
            md.appendMarkdown(`\`workflow.outputs.parameters.${workflowRef.subKey}\`\n\n`);
            md.appendMarkdown(`A global output parameter exposed by the Workflow.\n\n`);
            md.appendMarkdown(`*Defined via exit handler or exported from templates.*`);
            break;

        case 'workflow.outputs.artifacts':
            md.appendMarkdown(`**Argo Workflow Global Output Artifact**\n\n`);
            md.appendMarkdown(`\`workflow.outputs.artifacts.${workflowRef.subKey}\`\n\n`);
            md.appendMarkdown(`A global output artifact exposed by the Workflow.\n\n`);
            md.appendMarkdown(`*Defined via exit handler or exported from templates.*`);
            break;

        default:
            md.appendMarkdown(`**Argo Workflow Variable**\n\n`);
            md.appendMarkdown(`\`${workflowRef.type}\``);
    }

    return new vscode.Hover(md, workflowRef.range);
}
