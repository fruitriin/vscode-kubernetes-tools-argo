/**
 * Argo Workflows Support Extension - ConfigMap/Secret Hovers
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
import { ConfigMapReference } from '../argo-types';
import { ConfigMapIndexer } from '../configmap-indexer';
import { findConfigMapKeyDefinition } from '../argo-yaml-parser';

/**
 * ConfigMap/Secret 参照のホバー内容を生成
 */
export async function createConfigMapHover(
    configMapRef: ConfigMapReference,
    configMapIndexer: ConfigMapIndexer
): Promise<vscode.Hover> {
    const md = new vscode.MarkdownString();

    if (configMapRef.referenceType === 'name') {
        // リソース名のホバー
        md.appendMarkdown(`**${configMapRef.kind} Reference**\n\n`);
        md.appendMarkdown(`\`${configMapRef.resourceName}\`\n\n`);

        const definition = await configMapIndexer.findConfigMap(
            configMapRef.resourceName!,
            configMapRef.kind
        );

        if (definition) {
            md.appendMarkdown(`**Available keys**:\n`);
            const keys = definition.keys.slice(0, 5);
            keys.forEach(key => md.appendMarkdown(`- \`${key}\`\n`));
            if (definition.keys.length > 5) {
                md.appendMarkdown(`- *... and ${definition.keys.length - 5} more*\n`);
            }

            const relativePath = vscode.workspace.asRelativePath(definition.uri);
            md.appendMarkdown(`\n[${relativePath}](${definition.uri.toString()})`);
        } else {
            md.appendMarkdown(`*${configMapRef.kind} not found in workspace*`);
        }
    } else if (configMapRef.referenceType === 'key') {
        // キーのホバー
        md.appendMarkdown(`**${configMapRef.kind} Key**\n\n`);
        md.appendMarkdown(`\`${configMapRef.keyName}\`\n\n`);

        if (configMapRef.resourceName) {
            const definition = await configMapIndexer.findConfigMap(
                configMapRef.resourceName,
                configMapRef.kind
            );

            if (definition) {
                const doc = await vscode.workspace.openTextDocument(definition.uri);
                const keyDef = findConfigMapKeyDefinition(doc, configMapRef.keyName!);

                if (keyDef) {
                    md.appendMarkdown(`**Value**:\n`);
                    md.appendCodeblock(keyDef.value, 'yaml');

                    const relativePath = vscode.workspace.asRelativePath(keyDef.uri);
                    md.appendMarkdown(`\n[${relativePath}](${keyDef.uri.toString()})`);
                } else {
                    md.appendMarkdown(`*Key not found in ${configMapRef.kind} \`${configMapRef.resourceName}\`*`);
                }
            } else {
                md.appendMarkdown(`*${configMapRef.kind} \`${configMapRef.resourceName}\` not found in workspace*`);
            }
        } else {
            md.appendMarkdown(`*Resource name not found in this block*`);
        }
    }

    return new vscode.Hover(md, configMapRef.range);
}
