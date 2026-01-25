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

/**
 * 値を文字列としてフォーマット（必要に応じてクオート）
 */
export function formatValueString(value: string): string {
    return value.includes(' ') || value === '' ? `"${value}"` : value;
}

/**
 * コメント付きYAMLコードブロックを生成
 */
export function buildYamlCodeblock(
    name: string,
    options?: {
        aboveComment?: string;
        inlineComment?: string;
        value?: string;
        valueAboveComment?: string;
        valueInlineComment?: string;
        valueLabel?: string; // "value", "path", "valueFrom" など
    }
): string {
    const yamlLines: string[] = [];

    // name の上のコメント
    if (options?.aboveComment) {
        for (const line of options.aboveComment.split('\n')) {
            yamlLines.push(`# ${line}`);
        }
    }

    // name 行（行末コメント付き）
    if (options?.inlineComment) {
        yamlLines.push(`- name: ${name}  # ${options.inlineComment}`);
    } else {
        yamlLines.push(`- name: ${name}`);
    }

    // value/path/valueFrom がある場合
    if (options?.value !== undefined) {
        // value の上のコメント
        if (options.valueAboveComment) {
            for (const line of options.valueAboveComment.split('\n')) {
                yamlLines.push(`  # ${line}`);
            }
        }

        // value 行（ラベルと行末コメント付き）
        const valueLabel = options.valueLabel || 'value';
        const valueStr = formatValueString(options.value);

        if (options.valueInlineComment) {
            yamlLines.push(`  ${valueLabel}: ${valueStr}  # ${options.valueInlineComment}`);
        } else {
            yamlLines.push(`  ${valueLabel}: ${valueStr}`);
        }
    }

    return yamlLines.join('\n');
}

/**
 * valueFrom 形式のYAMLコードブロックを生成
 * 出力パラメータなど、valueFromを使用する場合に使用
 */
export function buildYamlCodeblockWithValueFrom(
    name: string,
    valueFromContent: string,
    options?: {
        aboveComment?: string;
        inlineComment?: string;
        valueAboveComment?: string;
        valueInlineComment?: string;
    }
): string {
    const yamlLines: string[] = [];

    // name の上のコメント
    if (options?.aboveComment) {
        for (const line of options.aboveComment.split('\n')) {
            yamlLines.push(`# ${line}`);
        }
    }

    // name 行（行末コメント付き）
    if (options?.inlineComment) {
        yamlLines.push(`- name: ${name}  # ${options.inlineComment}`);
    } else {
        yamlLines.push(`- name: ${name}`);
    }

    // valueFrom の上のコメント
    if (options?.valueAboveComment) {
        for (const line of options.valueAboveComment.split('\n')) {
            yamlLines.push(`  # ${line}`);
        }
    }

    // valueFrom 行（行末コメント付き）
    if (options?.valueInlineComment) {
        yamlLines.push(`  valueFrom:`);
        yamlLines.push(`    ${valueFromContent}  # ${options.valueInlineComment}`);
    } else {
        yamlLines.push(`  valueFrom:`);
        yamlLines.push(`    ${valueFromContent}`);
    }

    return yamlLines.join('\n');
}

/**
 * テンプレート定義のYAMLコードブロックを生成
 */
export function buildTemplateYaml(
    templateName: string,
    aboveComment?: string,
    inlineComment?: string
): string {
    const yamlLines: string[] = [];

    // テンプレートの上のコメント
    if (aboveComment) {
        for (const line of aboveComment.split('\n')) {
            yamlLines.push(`# ${line}`);
        }
    }

    // テンプレート名（行末コメント付き）
    if (inlineComment) {
        yamlLines.push(`- name: ${templateName}  # ${inlineComment}`);
    } else {
        yamlLines.push(`- name: ${templateName}`);
    }

    return yamlLines.join('\n');
}
