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
    findParameterDefinitionInTemplate,
    findArtifactDefinitionInTemplate,
    findStepOutputParameterDefinition,
    findStepOutputArtifactDefinition,
    findScriptResultDefinition,
    resolveStepOrTaskTemplate,
    findItemSourceDefinition,
    findOutputParameterDefinitionInTemplate,
    findOutputArtifactDefinitionInTemplate
} from '../argo-yaml-parser';
import { ParameterReference, ItemVariableReference } from '../argo-types';
import { buildYamlCodeblock, buildYamlCodeblockWithValueFrom, formatValueString } from './hover-utils';

/**
 * 入力パラメータ参照 ({{inputs.parameters.xxx}}) のホバー内容を生成
 */
export function createInputParameterHover(
    document: vscode.TextDocument,
    position: vscode.Position,
    paramRef: ParameterReference
): vscode.Hover {
    const definition = findParameterDefinitionInTemplate(
        document, position, paramRef.parameterName
    );

    const md = new vscode.MarkdownString();
    md.appendMarkdown(`**Argo Input Parameter**\n\n`);

    if (definition) {
        // パラメータ定義をYAML風に表示（コメント位置を保持）
        const yaml = buildYamlCodeblock(paramRef.parameterName, {
            aboveComment: definition.aboveComment,
            inlineComment: definition.inlineComment,
            value: definition.value,
            valueAboveComment: definition.valueAboveComment,
            valueInlineComment: definition.valueInlineComment,
            valueLabel: 'value'
        });
        md.appendCodeblock(yaml, 'yaml');

        const lineNumber = definition.range.start.line + 1;
        md.appendMarkdown(`\nDefined at line ${lineNumber} in this template`);
    } else {
        md.appendMarkdown(`\`${paramRef.parameterName}\`\n\n`);
        md.appendMarkdown(`Parameter not found in this template`);
    }

    return new vscode.Hover(md, paramRef.range);
}

/**
 * 入力アーティファクト参照 ({{inputs.artifacts.xxx}}) のホバー内容を生成
 */
export function createInputArtifactHover(
    document: vscode.TextDocument,
    position: vscode.Position,
    paramRef: ParameterReference
): vscode.Hover {
    const definition = findArtifactDefinitionInTemplate(
        document, position, paramRef.parameterName
    );

    const md = new vscode.MarkdownString();
    md.appendMarkdown(`**Argo Input Artifact**\n\n`);

    if (definition) {
        const yaml = buildYamlCodeblock(paramRef.parameterName, {
            aboveComment: definition.aboveComment,
            inlineComment: definition.inlineComment,
            value: definition.value,
            valueAboveComment: definition.valueAboveComment,
            valueInlineComment: definition.valueInlineComment,
            valueLabel: 'path'
        });
        md.appendCodeblock(yaml, 'yaml');

        const lineNumber = definition.range.start.line + 1;
        md.appendMarkdown(`\nDefined at line ${lineNumber} in this template`);
    } else {
        md.appendMarkdown(`\`${paramRef.parameterName}\`\n\n`);
        md.appendMarkdown(`Artifact not found in this template`);
    }

    return new vscode.Hover(md, paramRef.range);
}

/**
 * 出力パラメータ参照 ({{outputs.parameters.xxx}}) のホバー内容を生成
 */
export function createOutputParameterHover(
    document: vscode.TextDocument,
    position: vscode.Position,
    paramRef: ParameterReference
): vscode.Hover {
    const definition = findOutputParameterDefinitionInTemplate(
        document, position, paramRef.parameterName
    );

    const md = new vscode.MarkdownString();
    md.appendMarkdown(`**Argo Output Parameter**\n\n`);

    if (definition) {
        let yaml: string;

        // valueFrom がある場合は特殊な形式
        if (definition.value !== undefined) {
            yaml = buildYamlCodeblockWithValueFrom(
                paramRef.parameterName,
                definition.value,
                {
                    aboveComment: definition.aboveComment,
                    inlineComment: definition.inlineComment,
                    valueAboveComment: definition.valueAboveComment,
                    valueInlineComment: definition.valueInlineComment
                }
            );
        } else {
            yaml = buildYamlCodeblock(paramRef.parameterName, {
                aboveComment: definition.aboveComment,
                inlineComment: definition.inlineComment
            });
        }

        md.appendCodeblock(yaml, 'yaml');

        const lineNumber = definition.range.start.line + 1;
        md.appendMarkdown(`\nDefined at line ${lineNumber} in this template`);
    } else {
        md.appendMarkdown(`\`${paramRef.parameterName}\`\n\n`);
        md.appendMarkdown(`Parameter not found in this template`);
    }

    return new vscode.Hover(md, paramRef.range);
}

/**
 * ステップ/タスク出力パラメータ参照のホバー内容を生成
 * {{steps.xxx.outputs.parameters.yyy}} または {{tasks.xxx.outputs.parameters.yyy}}
 */
export function createStepOutputParameterHover(
    document: vscode.TextDocument,
    position: vscode.Position,
    paramRef: ParameterReference
): vscode.Hover {
    const isTask = paramRef.type === 'tasks.outputs.parameters';
    const stepOrTaskName = paramRef.stepOrTaskName!;
    const stepOrTaskLabel = isTask ? 'Task' : 'Step';

    // テンプレート名を解決
    const templateName = resolveStepOrTaskTemplate(document, position, stepOrTaskName, isTask);

    // パラメータ定義を検索
    const definition = findStepOutputParameterDefinition(
        document, position, stepOrTaskName, paramRef.parameterName, isTask
    );

    const md = new vscode.MarkdownString();
    md.appendMarkdown(`**Argo ${stepOrTaskLabel} Output Parameter**\n\n`);
    md.appendMarkdown(`${stepOrTaskLabel}: \`${stepOrTaskName}\`\n\n`);

    if (templateName) {
        md.appendMarkdown(`Template: \`${templateName}\`\n\n`);
    }

    if (definition) {
        let yaml: string;

        if (definition.value !== undefined) {
            yaml = buildYamlCodeblockWithValueFrom(
                paramRef.parameterName,
                definition.value,
                {
                    aboveComment: definition.aboveComment,
                    inlineComment: definition.inlineComment,
                    valueAboveComment: definition.valueAboveComment,
                    valueInlineComment: definition.valueInlineComment
                }
            );
        } else {
            yaml = buildYamlCodeblock(paramRef.parameterName, {
                aboveComment: definition.aboveComment,
                inlineComment: definition.inlineComment
            });
        }

        md.appendCodeblock(yaml, 'yaml');

        const lineNumber = definition.range.start.line + 1;
        md.appendMarkdown(`\nDefined at line ${lineNumber} in template \`${templateName}\``);
    } else {
        md.appendMarkdown(`\`${paramRef.parameterName}\`\n\n`);
        if (templateName) {
            md.appendMarkdown(`Parameter not found in template \`${templateName}\``);
        } else {
            md.appendMarkdown(`Could not resolve template for ${stepOrTaskLabel.toLowerCase()} \`${stepOrTaskName}\``);
        }
    }

    return new vscode.Hover(md, paramRef.range);
}

/**
 * 出力アーティファクト参照 ({{outputs.artifacts.xxx}}) のホバー内容を生成
 */
export function createOutputArtifactHover(
    document: vscode.TextDocument,
    position: vscode.Position,
    paramRef: ParameterReference
): vscode.Hover {
    const definition = findOutputArtifactDefinitionInTemplate(
        document, position, paramRef.parameterName
    );

    const md = new vscode.MarkdownString();
    md.appendMarkdown(`**Argo Output Artifact**\n\n`);

    if (definition) {
        const yamlLines: string[] = [];

        if (definition.aboveComment) {
            for (const line of definition.aboveComment.split('\n')) {
                yamlLines.push(`# ${line}`);
            }
        }

        if (definition.inlineComment) {
            yamlLines.push(`- name: ${paramRef.parameterName}  # ${definition.inlineComment}`);
        } else {
            yamlLines.push(`- name: ${paramRef.parameterName}`);
        }

        if (definition.path !== undefined) {
            if (definition.pathAboveComment) {
                for (const line of definition.pathAboveComment.split('\n')) {
                    yamlLines.push(`  # ${line}`);
                }
            }

            const pathStr = formatValueString(definition.path);
            if (definition.pathInlineComment) {
                yamlLines.push(`  path: ${pathStr}  # ${definition.pathInlineComment}`);
            } else {
                yamlLines.push(`  path: ${pathStr}`);
            }
        }

        md.appendCodeblock(yamlLines.join('\n'), 'yaml');

        const lineNumber = definition.range.start.line + 1;
        md.appendMarkdown(`\nDefined at line ${lineNumber} in this template`);
    } else {
        md.appendMarkdown(`\`${paramRef.parameterName}\`\n\n`);
        md.appendMarkdown(`Artifact not found in this template`);
    }

    return new vscode.Hover(md, paramRef.range);
}

/**
 * ステップ/タスク出力アーティファクト参照のホバー内容を生成
 */
export function createStepOutputArtifactHover(
    document: vscode.TextDocument,
    position: vscode.Position,
    paramRef: ParameterReference
): vscode.Hover {
    const isTask = paramRef.type === 'tasks.outputs.artifacts';
    const stepOrTaskName = paramRef.stepOrTaskName!;
    const stepOrTaskLabel = isTask ? 'Task' : 'Step';

    const templateName = resolveStepOrTaskTemplate(document, position, stepOrTaskName, isTask);
    const definition = findStepOutputArtifactDefinition(
        document, position, stepOrTaskName, paramRef.parameterName, isTask
    );

    const md = new vscode.MarkdownString();
    md.appendMarkdown(`**Argo ${stepOrTaskLabel} Output Artifact**\n\n`);
    md.appendMarkdown(`${stepOrTaskLabel}: \`${stepOrTaskName}\`\n\n`);

    if (templateName) {
        md.appendMarkdown(`Template: \`${templateName}\`\n\n`);
    }

    if (definition) {
        const yamlLines: string[] = [];

        if (definition.aboveComment) {
            for (const line of definition.aboveComment.split('\n')) {
                yamlLines.push(`# ${line}`);
            }
        }

        if (definition.inlineComment) {
            yamlLines.push(`- name: ${paramRef.parameterName}  # ${definition.inlineComment}`);
        } else {
            yamlLines.push(`- name: ${paramRef.parameterName}`);
        }

        if (definition.path !== undefined) {
            if (definition.pathAboveComment) {
                for (const line of definition.pathAboveComment.split('\n')) {
                    yamlLines.push(`  # ${line}`);
                }
            }

            const pathStr = formatValueString(definition.path);
            if (definition.pathInlineComment) {
                yamlLines.push(`  path: ${pathStr}  # ${definition.pathInlineComment}`);
            } else {
                yamlLines.push(`  path: ${pathStr}`);
            }
        }

        md.appendCodeblock(yamlLines.join('\n'), 'yaml');

        const lineNumber = definition.range.start.line + 1;
        md.appendMarkdown(`\nDefined at line ${lineNumber} in template \`${templateName}\``);
    } else {
        md.appendMarkdown(`\`${paramRef.parameterName}\`\n\n`);
        if (templateName) {
            md.appendMarkdown(`Artifact not found in template \`${templateName}\``);
        } else {
            md.appendMarkdown(`Could not resolve template for ${stepOrTaskLabel.toLowerCase()} \`${stepOrTaskName}\``);
        }
    }

    return new vscode.Hover(md, paramRef.range);
}

/**
 * スクリプト結果参照 ({{steps.xxx.outputs.result}}) のホバー内容を生成
 */
export function createScriptResultHover(
    document: vscode.TextDocument,
    position: vscode.Position,
    paramRef: ParameterReference
): vscode.Hover {
    const isTask = paramRef.type === 'tasks.outputs.result';
    const stepOrTaskName = paramRef.stepOrTaskName!;
    const stepOrTaskLabel = isTask ? 'Task' : 'Step';

    const definition = findScriptResultDefinition(document, position, stepOrTaskName, isTask);

    const md = new vscode.MarkdownString();
    md.appendMarkdown(`**Argo ${stepOrTaskLabel} Script Result**\n\n`);
    md.appendMarkdown(`${stepOrTaskLabel}: \`${stepOrTaskName}\`\n\n`);

    if (definition) {
        md.appendMarkdown(`Template: \`${definition.templateName}\`\n\n`);

        if (definition.scriptLanguage) {
            md.appendMarkdown(`Script Language: \`${definition.scriptLanguage}\`\n\n`);
        }

        // script テンプレートの説明
        if (definition.aboveComment || definition.inlineComment) {
            if (definition.aboveComment) {
                md.appendMarkdown(`${definition.aboveComment}\n\n`);
            }
            if (definition.inlineComment) {
                md.appendMarkdown(`*${definition.inlineComment}*\n\n`);
            }
        }

        md.appendMarkdown(`\n*The \`result\` output captures the last line of stdout from the script.*\n`);

        const lineNumber = definition.range.start.line + 1;
        md.appendMarkdown(`\nScript defined at line ${lineNumber}`);
    } else {
        md.appendMarkdown(`Could not find script template for ${stepOrTaskLabel.toLowerCase()} \`${stepOrTaskName}\`\n\n`);
        md.appendMarkdown(`*Note: \`outputs.result\` is only available for script templates.*`);
    }

    return new vscode.Hover(md, paramRef.range);
}

/**
 * item 変数参照のホバー内容を生成
 */
export function createItemVariableHover(
    document: vscode.TextDocument,
    position: vscode.Position,
    itemRef: ItemVariableReference
): vscode.Hover {
    const definition = findItemSourceDefinition(document, position);

    const md = new vscode.MarkdownString();
    md.appendMarkdown(`**Argo Loop Variable**\n\n`);

    if (itemRef.type === 'item') {
        md.appendMarkdown(`\`{{item}}\` - Current iteration value\n\n`);
    } else {
        md.appendMarkdown(`\`{{item.${itemRef.propertyName}}}\` - Property of current iteration value\n\n`);
    }

    if (definition) {
        if (definition.type === 'withItems') {
            md.appendMarkdown(`**Source**: \`withItems\`\n\n`);

            // 上コメント
            if (definition.aboveComment) {
                md.appendMarkdown(`${definition.aboveComment}\n\n`);
            }

            // アイテム一覧
            if (definition.items && definition.items.length > 0) {
                const yamlLines: string[] = ['withItems:'];
                for (const item of definition.items.slice(0, 5)) {  // 最大5件
                    yamlLines.push(`  - ${item.value}`);
                }
                if (definition.items.length > 5) {
                    yamlLines.push(`  # ... and ${definition.items.length - 5} more`);
                }
                md.appendCodeblock(yamlLines.join('\n'), 'yaml');

                // オブジェクト型の場合、利用可能なプロパティを表示
                const firstObjectItem = definition.items.find(i => i.valueType === 'object');
                if (firstObjectItem?.properties && firstObjectItem.properties.length > 0) {
                    md.appendMarkdown(`\n**Available properties**: `);
                    md.appendMarkdown(firstObjectItem.properties.map(p => `\`${p}\``).join(', '));
                    md.appendMarkdown(`\n`);
                }
            }

            // 行末コメント
            if (definition.inlineComment) {
                md.appendMarkdown(`\n*${definition.inlineComment}*\n`);
            }

        } else if (definition.type === 'withParam') {
            md.appendMarkdown(`**Source**: \`withParam\`\n\n`);

            // 上コメント
            if (definition.aboveComment) {
                md.appendMarkdown(`${definition.aboveComment}\n\n`);
            }

            md.appendCodeblock(`withParam: "${definition.paramExpression}"`, 'yaml');

            // 行末コメント
            if (definition.inlineComment) {
                md.appendMarkdown(`\n*${definition.inlineComment}*\n`);
            }
        }

        const lineNumber = definition.range.start.line + 1;
        md.appendMarkdown(`\nDefined at line ${lineNumber}`);
    } else {
        md.appendMarkdown(`*Source not found in this step/task*`);
    }

    return new vscode.Hover(md, itemRef.range);
}
