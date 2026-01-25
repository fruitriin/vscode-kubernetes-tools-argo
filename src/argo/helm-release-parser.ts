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
import { HelmReleaseReference, HelmReleaseProperty } from './argo-types';

/**
 * カーソル位置が {{ .Release.xxx }} 内にあるか検出
 */
export function findHelmReleaseReferenceAtPosition(
    document: vscode.TextDocument,
    position: vscode.Position
): HelmReleaseReference | undefined {
    const line = document.lineAt(position.line).text;
    const offset = position.character;

    // 正規表現: {{ .Release.Property }}
    // ハイフン付きも対応: {{- .Release.Property }}
    // パイプ付きも対応: {{ .Release.Name | quote }}
    // 条件文も対応: {{- if .Release.IsInstall }}
    const regex = /\{\{[^}]*\.Release\.(Name|Namespace|Service|IsUpgrade|IsInstall|Revision)\b/g;

    let match;
    while ((match = regex.exec(line)) !== null) {
        const property = match[1] as HelmReleaseProperty;

        // .Release.Property 部分の範囲を計算
        const dotReleaseStart = match.index + match[0].indexOf('.Release');
        const propertyEnd = dotReleaseStart + `.Release.${property}`.length;

        if (offset >= dotReleaseStart && offset <= propertyEnd) {
            return {
                property,
                range: new vscode.Range(
                    position.line, dotReleaseStart,
                    position.line, propertyEnd
                )
            };
        }
    }

    return undefined;
}

/**
 * .Release プロパティの説明を取得
 */
export function getReleasePropertyDescription(property: HelmReleaseProperty): {
    title: string;
    description: string;
    valueType: string;
    example?: string;
} {
    const descriptions: Record<HelmReleaseProperty, {
        title: string;
        description: string;
        valueType: string;
        example?: string;
    }> = {
        Name: {
            title: 'Release Name',
            description: 'The name of the release, specified with `helm install <name>` or auto-generated.',
            valueType: 'string',
            example: 'my-release'
        },
        Namespace: {
            title: 'Release Namespace',
            description: 'The namespace where the release is deployed. Specified with `helm install --namespace <ns>` or defaults to the current kubectl context namespace.',
            valueType: 'string',
            example: 'default'
        },
        Service: {
            title: 'Release Service',
            description: 'The service that is rendering the present template. Always "Helm" when using Helm.',
            valueType: 'string',
            example: 'Helm'
        },
        IsUpgrade: {
            title: 'Is Upgrade',
            description: 'Returns `true` if the current operation is an upgrade (`helm upgrade`). Useful for conditional logic during upgrades.',
            valueType: 'boolean',
            example: 'true'
        },
        IsInstall: {
            title: 'Is Install',
            description: 'Returns `true` if the current operation is an install (`helm install`). Useful for conditional logic during initial installation.',
            valueType: 'boolean',
            example: 'true'
        },
        Revision: {
            title: 'Release Revision',
            description: 'The revision number of the release. Starts at 1 for `helm install` and increments with each `helm upgrade`.',
            valueType: 'integer',
            example: '1'
        }
    };

    return descriptions[property];
}
