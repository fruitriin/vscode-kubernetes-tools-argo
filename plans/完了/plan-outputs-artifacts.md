# Argo Workflows outputs 関連構文サポート実装計画

## 概要

Argo Workflows の outputs 関連構文に対する定義ジャンプ（Go to Definition）とホバー表示機能を追加する。

## 対象パターン

### 実装対象の構文

| 構文 | 説明 | 実装優先度 |
|------|------|:----------:|
| `{{outputs.artifacts.xxx}}` | 同テンプレート内の出力アーティファクト | 1 |
| `{{steps.xxx.outputs.artifacts.yyy}}` | ステップの出力アーティファクト | 2 |
| `{{steps.xxx.outputs.result}}` | ステップのスクリプト結果 | 3 |
| `{{tasks.xxx.outputs.artifacts.yyy}}` | タスクの出力アーティファクト | 2 |
| `{{tasks.xxx.outputs.result}}` | タスクのスクリプト結果 | 3 |

### 既存実装済み（参考）

| 構文 | ファイル | 関数名 |
|------|----------|--------|
| `{{outputs.parameters.xxx}}` | `argo-yaml-parser.ts` | `findOutputParameterDefinitionInTemplate()` |
| `{{steps.xxx.outputs.parameters.yyy}}` | `argo-yaml-parser.ts` | `findStepOutputParameterDefinition()` |
| `{{tasks.xxx.outputs.parameters.yyy}}` | `argo-yaml-parser.ts` | `findStepOutputParameterDefinition()` |

## サンプルYAML

```yaml
# outputs.artifacts の使用例
apiVersion: argoproj.io/v1alpha1
kind: Workflow
spec:
  templates:
    - name: main
      steps:
        - - name: generate-step
            template: generate-data
        - - name: consume-step
            template: consume-data
            arguments:
              artifacts:
                - name: input
                  from: "{{steps.generate-step.outputs.artifacts.result-file}}"

    - name: generate-data
      outputs:
        artifacts:
          # 生成した結果ファイル
          - name: result-file  # メインの出力アーティファクト
            path: /tmp/result.txt
      script:
        image: alpine:latest
        command: [sh]
        source: |
          echo "data" > /tmp/result.txt
          # 自テンプレート内の参照
          echo "Artifact path: {{outputs.artifacts.result-file}}"

    - name: dag-main
      dag:
        tasks:
          - name: task-generate
            template: generate-data
          - name: task-consume
            template: consume-data
            dependencies: [task-generate]
            arguments:
              artifacts:
                - name: input
                  from: "{{tasks.task-generate.outputs.artifacts.result-file}}"

    # outputs.result の使用例
    - name: script-result
      steps:
        - - name: run-script
            template: script-template
        - - name: use-result
            template: print-message
            arguments:
              parameters:
                - name: msg
                  value: "{{steps.run-script.outputs.result}}"

    - name: script-template
      script:
        image: python:3.9
        command: [python]
        source: |
          import json
          print(json.dumps({"status": "ok"}))
```

---

## 1. 必要な型定義の変更

### `argo-types.ts`

#### ParameterReference 型の拡張

```typescript
/**
 * パラメータ参照の情報
 */
export interface ParameterReference {
    /** 参照タイプ */
    type: 'inputs.parameters'
        | 'inputs.artifacts'
        | 'outputs.parameters'
        | 'outputs.artifacts'          // 新規追加
        | 'steps.outputs.parameters'
        | 'steps.outputs.artifacts'    // 新規追加
        | 'steps.outputs.result'       // 新規追加
        | 'tasks.outputs.parameters'
        | 'tasks.outputs.artifacts'    // 新規追加
        | 'tasks.outputs.result';      // 新規追加
    /** パラメータ名（アーティファクト名も含む） */
    parameterName: string;
    /** ステップ名またはタスク名 (steps/tasks タイプの場合) */
    stepOrTaskName?: string;
    /** 参照の位置 (パラメータ名部分) */
    range: vscode.Range;
}
```

**変更点**: `type` フィールドに以下を追加
- `'outputs.artifacts'`
- `'steps.outputs.artifacts'`
- `'steps.outputs.result'`
- `'tasks.outputs.artifacts'`
- `'tasks.outputs.result'`

#### ArtifactDefinition 型（新規）

`ParameterDefinition` と構造が異なるため、専用の型を定義:

```typescript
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
```

#### ScriptResultDefinition 型（新規）

`outputs.result` は暗黙的に存在するため、スクリプトテンプレートの情報を返す:

```typescript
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
```

---

## 2. パーサーの変更内容

### `argo-yaml-parser.ts`

#### 2.1 `findParameterReferenceAtPosition()` の拡張

新しいパターンを追加:

```typescript
export function findParameterReferenceAtPosition(
    document: vscode.TextDocument,
    position: vscode.Position
): ParameterReference | undefined {
    const line = document.lineAt(position.line).text;
    const offset = position.character;

    // 既存パターン 1-4...

    // パターン5: {{outputs.artifacts.アーティファクト名}}
    const outputArtifactsRegex = /\{\{outputs\.artifacts\.([\w-]+)\}\}/g;
    let match;
    while ((match = outputArtifactsRegex.exec(line)) !== null) {
        const artifactName = match[1];
        const artifactStart = match.index + '{{outputs.artifacts.'.length;
        const artifactEnd = artifactStart + artifactName.length;

        if (offset >= artifactStart && offset <= artifactEnd) {
            return {
                type: 'outputs.artifacts',
                parameterName: artifactName,
                range: new vscode.Range(
                    position.line, artifactStart,
                    position.line, artifactEnd
                )
            };
        }
    }

    // パターン6: {{steps.ステップ名.outputs.artifacts.アーティファクト名}}
    const stepsArtifactsRegex = /\{\{steps\.([\w-]+)\.outputs\.artifacts\.([\w-]+)\}\}/g;
    while ((match = stepsArtifactsRegex.exec(line)) !== null) {
        const stepName = match[1];
        const artifactName = match[2];
        const artifactStart = match.index + '{{steps.'.length + stepName.length + '.outputs.artifacts.'.length;
        const artifactEnd = artifactStart + artifactName.length;

        if (offset >= artifactStart && offset <= artifactEnd) {
            return {
                type: 'steps.outputs.artifacts',
                parameterName: artifactName,
                stepOrTaskName: stepName,
                range: new vscode.Range(
                    position.line, artifactStart,
                    position.line, artifactEnd
                )
            };
        }
    }

    // パターン7: {{steps.ステップ名.outputs.result}}
    const stepsResultRegex = /\{\{steps\.([\w-]+)\.outputs\.result\}\}/g;
    while ((match = stepsResultRegex.exec(line)) !== null) {
        const stepName = match[1];
        const resultStart = match.index + '{{steps.'.length + stepName.length + '.outputs.'.length;
        const resultEnd = resultStart + 'result'.length;

        if (offset >= resultStart && offset <= resultEnd) {
            return {
                type: 'steps.outputs.result',
                parameterName: 'result',
                stepOrTaskName: stepName,
                range: new vscode.Range(
                    position.line, resultStart,
                    position.line, resultEnd
                )
            };
        }
    }

    // パターン8: {{tasks.タスク名.outputs.artifacts.アーティファクト名}}
    const tasksArtifactsRegex = /\{\{tasks\.([\w-]+)\.outputs\.artifacts\.([\w-]+)\}\}/g;
    while ((match = tasksArtifactsRegex.exec(line)) !== null) {
        const taskName = match[1];
        const artifactName = match[2];
        const artifactStart = match.index + '{{tasks.'.length + taskName.length + '.outputs.artifacts.'.length;
        const artifactEnd = artifactStart + artifactName.length;

        if (offset >= artifactStart && offset <= artifactEnd) {
            return {
                type: 'tasks.outputs.artifacts',
                parameterName: artifactName,
                stepOrTaskName: taskName,
                range: new vscode.Range(
                    position.line, artifactStart,
                    position.line, artifactEnd
                )
            };
        }
    }

    // パターン9: {{tasks.タスク名.outputs.result}}
    const tasksResultRegex = /\{\{tasks\.([\w-]+)\.outputs\.result\}\}/g;
    while ((match = tasksResultRegex.exec(line)) !== null) {
        const taskName = match[1];
        const resultStart = match.index + '{{tasks.'.length + taskName.length + '.outputs.'.length;
        const resultEnd = resultStart + 'result'.length;

        if (offset >= resultStart && offset <= resultEnd) {
            return {
                type: 'tasks.outputs.result',
                parameterName: 'result',
                stepOrTaskName: taskName,
                range: new vscode.Range(
                    position.line, resultStart,
                    position.line, resultEnd
                )
            };
        }
    }

    return undefined;
}
```

#### 2.2 新規関数: `findOutputArtifactDefinitionInTemplate()`

同テンプレート内の出力アーティファクト定義を検索:

```typescript
/**
 * カーソル位置を含むテンプレート内から、指定名の出力アーティファクト定義を検索
 */
export function findOutputArtifactDefinitionInTemplate(
    document: vscode.TextDocument,
    position: vscode.Position,
    artifactName: string
): ArtifactDefinition | undefined {
    const text = document.getText();
    const lines = text.split('\n');

    const templateRange = findContainingTemplateRange(lines, position.line);
    if (!templateRange) {
        return undefined;
    }

    return findOutputArtifactInRange(document, lines, templateRange, artifactName);
}
```

#### 2.3 新規関数: `findOutputArtifactInRange()`

```typescript
/**
 * 指定範囲内から出力アーティファクト定義を検索 (outputs.artifacts)
 */
function findOutputArtifactInRange(
    document: vscode.TextDocument,
    lines: string[],
    range: { start: number; end: number },
    artifactName: string
): ArtifactDefinition | undefined {
    let inOutputsSection = false;
    let inArtifactsSection = false;
    let outputsIndent = 0;
    let artifactsIndent = 0;

    for (let lineNum = range.start; lineNum <= range.end; lineNum++) {
        const line = lines[lineNum];
        const currentIndent = getIndent(line);

        // outputs: セクションの検出
        if (line.match(/^\s*outputs:/)) {
            inOutputsSection = true;
            outputsIndent = currentIndent;
            inArtifactsSection = false;
            continue;
        }

        // outputs セクション外に出た
        if (inOutputsSection && line.trim() && currentIndent <= outputsIndent && !line.match(/^\s*outputs:/)) {
            inOutputsSection = false;
            inArtifactsSection = false;
        }

        // artifacts: セクションの検出
        if (inOutputsSection && line.match(/^\s*artifacts:/)) {
            inArtifactsSection = true;
            artifactsIndent = currentIndent;
            continue;
        }

        // artifacts セクション外に出た
        if (inArtifactsSection && line.trim() && currentIndent <= artifactsIndent && !line.match(/^\s*artifacts:/)) {
            inArtifactsSection = false;
        }

        // アーティファクト定義の検出 (- name: xxx)
        if (inArtifactsSection) {
            const artifactMatch = line.match(/^\s*-\s*name:\s*([\w-]+)/);
            if (artifactMatch && artifactMatch[1] === artifactName) {
                const nameStart = line.indexOf(artifactName);

                // コメントを抽出
                const comments = extractParameterDescription(lines, lineNum, range.start);

                // path を探す
                let path: string | undefined;
                let pathAboveComment: string | undefined;
                let pathInlineComment: string | undefined;
                const artifactIndent = getIndent(line);

                for (let j = lineNum + 1; j <= range.end; j++) {
                    const nextLine = lines[j];
                    const nextIndent = getIndent(nextLine);

                    if (!nextLine.trim()) continue;
                    if (nextIndent <= artifactIndent) break;

                    const pathMatch = nextLine.match(/^\s*path:\s*(.+)/);
                    if (pathMatch) {
                        path = pathMatch[1].trim();
                        // 行末コメントを分離
                        const commentMatch = path.match(/^(.+?)\s*#\s*(.+)$/);
                        if (commentMatch) {
                            path = commentMatch[1].trim();
                            pathInlineComment = commentMatch[2].trim();
                        }
                        // 引用符を除去
                        if ((path.startsWith('"') && path.endsWith('"')) ||
                            (path.startsWith("'") && path.endsWith("'"))) {
                            path = path.slice(1, -1);
                        }
                        // path の上のコメントを取得
                        const pathComments = extractValueComments(lines, j, lineNum + 1, pathInlineComment);
                        pathAboveComment = pathComments.aboveComment;
                        pathInlineComment = pathComments.inlineComment;
                        break;
                    }
                }

                return {
                    name: artifactName,
                    path,
                    pathAboveComment,
                    pathInlineComment,
                    aboveComment: comments.aboveComment,
                    inlineComment: comments.inlineComment,
                    range: new vscode.Range(
                        lineNum, nameStart,
                        lineNum, nameStart + artifactName.length
                    ),
                    uri: document.uri
                };
            }
        }
    }

    return undefined;
}
```

#### 2.4 新規関数: `findStepOutputArtifactDefinition()`

ステップ/タスクの出力アーティファクト定義を検索:

```typescript
/**
 * ステップ/タスク参照の出力アーティファクト定義を検索
 */
export function findStepOutputArtifactDefinition(
    document: vscode.TextDocument,
    position: vscode.Position,
    stepOrTaskName: string,
    artifactName: string,
    isTask: boolean
): ArtifactDefinition | undefined {
    // 1. ステップ/タスクが参照するテンプレート名を解決 (既存関数を再利用)
    const templateName = resolveStepOrTaskTemplate(document, position, stepOrTaskName, isTask);
    if (!templateName) {
        return undefined;
    }

    // 2. そのテンプレートの outputs.artifacts を検索
    const text = document.getText();
    const lines = text.split('\n');

    const templateRange = findTemplateRangeByName(lines, templateName, position.line);
    if (!templateRange) {
        return undefined;
    }

    return findOutputArtifactInRange(document, lines, templateRange, artifactName);
}
```

#### 2.5 新規関数: `findScriptResultDefinition()`

ステップ/タスクのスクリプト結果定義を検索:

```typescript
/**
 * ステップ/タスクのスクリプト結果 (outputs.result) 定義を検索
 * 注: outputs.result はスクリプトテンプレートで暗黙的に存在する
 */
export function findScriptResultDefinition(
    document: vscode.TextDocument,
    position: vscode.Position,
    stepOrTaskName: string,
    isTask: boolean
): ScriptResultDefinition | undefined {
    // 1. ステップ/タスクが参照するテンプレート名を解決
    const templateName = resolveStepOrTaskTemplate(document, position, stepOrTaskName, isTask);
    if (!templateName) {
        return undefined;
    }

    // 2. そのテンプレートの script: セクションを検索
    const text = document.getText();
    const lines = text.split('\n');

    const templateRange = findTemplateRangeByName(lines, templateName, position.line);
    if (!templateRange) {
        return undefined;
    }

    return findScriptInRange(document, lines, templateRange, templateName);
}

/**
 * テンプレート範囲内から script: セクションを検索
 */
function findScriptInRange(
    document: vscode.TextDocument,
    lines: string[],
    range: { start: number; end: number },
    templateName: string
): ScriptResultDefinition | undefined {
    // テンプレートのコメントを取得
    const templateComments = extractTemplateComments(lines, range.start);

    for (let lineNum = range.start; lineNum <= range.end; lineNum++) {
        const line = lines[lineNum];

        // script: セクションの検出
        if (line.match(/^\s*script:/)) {
            // command を探して言語を推測
            let scriptLanguage: string | undefined;
            const scriptIndent = getIndent(line);

            for (let j = lineNum + 1; j <= range.end; j++) {
                const nextLine = lines[j];
                const nextIndent = getIndent(nextLine);

                if (!nextLine.trim()) continue;
                if (nextIndent <= scriptIndent) break;

                const commandMatch = nextLine.match(/^\s*command:\s*\[(.+)\]/);
                if (commandMatch) {
                    const commands = commandMatch[1].split(',').map(c => c.trim().replace(/['"]/g, ''));
                    // 最初のコマンドから言語を推測
                    scriptLanguage = commands[0];
                    break;
                }
            }

            return {
                templateName,
                scriptLanguage,
                aboveComment: templateComments.aboveComment,
                inlineComment: templateComments.inlineComment,
                range: new vscode.Range(
                    lineNum, getIndent(line),
                    lineNum, line.trimEnd().length
                ),
                uri: document.uri
            };
        }
    }

    return undefined;
}
```

---

## 3. 定義プロバイダーの変更

### `argo-definition-provider.ts`

`provideDefinition()` メソッドを拡張:

```typescript
async provideDefinition(
    document: vscode.TextDocument,
    position: vscode.Position,
    _token: vscode.CancellationToken
): Promise<vscode.Definition | undefined> {
    // ...既存コード...

    const paramRef = findParameterReferenceAtPosition(document, position);
    if (paramRef) {
        let definition;

        // 既存の処理...
        if (paramRef.type === 'inputs.parameters') {
            definition = findParameterDefinitionInTemplate(document, position, paramRef.parameterName);
        } else if (paramRef.type === 'outputs.parameters') {
            definition = findOutputParameterDefinitionInTemplate(document, position, paramRef.parameterName);
        }

        // 新規追加: outputs.artifacts
        else if (paramRef.type === 'outputs.artifacts') {
            const artifactDef = findOutputArtifactDefinitionInTemplate(document, position, paramRef.parameterName);
            if (artifactDef) {
                return new vscode.Location(artifactDef.uri, artifactDef.range);
            }
            return undefined;
        }

        // 新規追加: steps.outputs.artifacts
        else if (paramRef.type === 'steps.outputs.artifacts' && paramRef.stepOrTaskName) {
            const artifactDef = findStepOutputArtifactDefinition(
                document, position, paramRef.stepOrTaskName, paramRef.parameterName, false
            );
            if (artifactDef) {
                return new vscode.Location(artifactDef.uri, artifactDef.range);
            }
            return undefined;
        }

        // 新規追加: tasks.outputs.artifacts
        else if (paramRef.type === 'tasks.outputs.artifacts' && paramRef.stepOrTaskName) {
            const artifactDef = findStepOutputArtifactDefinition(
                document, position, paramRef.stepOrTaskName, paramRef.parameterName, true
            );
            if (artifactDef) {
                return new vscode.Location(artifactDef.uri, artifactDef.range);
            }
            return undefined;
        }

        // 新規追加: steps.outputs.result
        else if (paramRef.type === 'steps.outputs.result' && paramRef.stepOrTaskName) {
            const scriptDef = findScriptResultDefinition(document, position, paramRef.stepOrTaskName, false);
            if (scriptDef) {
                return new vscode.Location(scriptDef.uri, scriptDef.range);
            }
            return undefined;
        }

        // 新規追加: tasks.outputs.result
        else if (paramRef.type === 'tasks.outputs.result' && paramRef.stepOrTaskName) {
            const scriptDef = findScriptResultDefinition(document, position, paramRef.stepOrTaskName, true);
            if (scriptDef) {
                return new vscode.Location(scriptDef.uri, scriptDef.range);
            }
            return undefined;
        }

        // 既存の処理...
        else if (paramRef.type === 'steps.outputs.parameters' && paramRef.stepOrTaskName) {
            definition = findStepOutputParameterDefinition(document, position, paramRef.stepOrTaskName, paramRef.parameterName, false);
        } else if (paramRef.type === 'tasks.outputs.parameters' && paramRef.stepOrTaskName) {
            definition = findStepOutputParameterDefinition(document, position, paramRef.stepOrTaskName, paramRef.parameterName, true);
        }

        if (definition) {
            return new vscode.Location(definition.uri, definition.range);
        }
        return undefined;
    }

    // ...既存コード...
}
```

---

## 4. ホバープロバイダーの変更

### `argo-hover-provider.ts`

#### 4.1 `provideHover()` メソッドの拡張

```typescript
async provideHover(
    document: vscode.TextDocument,
    position: vscode.Position,
    _token: vscode.CancellationToken
): Promise<vscode.Hover | undefined> {
    // ...既存コード...

    const paramRef = findParameterReferenceAtPosition(document, position);
    if (paramRef) {
        // 既存の処理...
        if (paramRef.type === 'inputs.parameters') {
            return this.createInputParameterHover(document, position, paramRef);
        } else if (paramRef.type === 'outputs.parameters') {
            return this.createOutputParameterHover(document, position, paramRef);
        }

        // 新規追加
        else if (paramRef.type === 'outputs.artifacts') {
            return this.createOutputArtifactHover(document, position, paramRef);
        } else if (paramRef.type === 'steps.outputs.artifacts' && paramRef.stepOrTaskName) {
            return this.createStepOutputArtifactHover(document, position, paramRef);
        } else if (paramRef.type === 'tasks.outputs.artifacts' && paramRef.stepOrTaskName) {
            return this.createStepOutputArtifactHover(document, position, paramRef);
        } else if (paramRef.type === 'steps.outputs.result' && paramRef.stepOrTaskName) {
            return this.createScriptResultHover(document, position, paramRef);
        } else if (paramRef.type === 'tasks.outputs.result' && paramRef.stepOrTaskName) {
            return this.createScriptResultHover(document, position, paramRef);
        }

        // 既存の処理...
        else if (paramRef.type === 'steps.outputs.parameters' && paramRef.stepOrTaskName) {
            return this.createStepOutputParameterHover(document, position, paramRef);
        } else if (paramRef.type === 'tasks.outputs.parameters' && paramRef.stepOrTaskName) {
            return this.createStepOutputParameterHover(document, position, paramRef);
        }
    }

    // ...既存コード...
}
```

#### 4.2 新規メソッド: `createOutputArtifactHover()`

```typescript
/**
 * 出力アーティファクト参照 ({{outputs.artifacts.xxx}}) のホバー内容を生成
 */
private createOutputArtifactHover(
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

            const pathStr = definition.path.includes(' ')
                ? `"${definition.path}"`
                : definition.path;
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
```

#### 4.3 新規メソッド: `createStepOutputArtifactHover()`

```typescript
/**
 * ステップ/タスク出力アーティファクト参照のホバー内容を生成
 */
private createStepOutputArtifactHover(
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

            const pathStr = definition.path.includes(' ')
                ? `"${definition.path}"`
                : definition.path;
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
```

#### 4.4 新規メソッド: `createScriptResultHover()`

```typescript
/**
 * スクリプト結果参照 ({{steps.xxx.outputs.result}}) のホバー内容を生成
 */
private createScriptResultHover(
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
```

---

## 5. テストケース

### 5.1 サンプルファイルの更新

`samples/argo/workflow.yaml` に追加:

```yaml
---
# outputs.artifacts テスト用ワークフロー
apiVersion: argoproj.io/v1alpha1
kind: Workflow
metadata:
  generateName: output-artifacts-test-
  namespace: argo
spec:
  entrypoint: main
  templates:
    - name: main
      steps:
        - - name: generate
            template: generate-artifact
        - - name: consume
            template: consume-artifact
            arguments:
              artifacts:
                - name: input
                  from: "{{steps.generate.outputs.artifacts.result-file}}"

    # 出力アーティファクトを持つテンプレート
    - name: generate-artifact
      outputs:
        artifacts:
          # 生成した結果ファイル
          - name: result-file  # メイン出力アーティファクト
            path: /tmp/result.txt
          - name: log-file
            path: /tmp/log.txt
      script:
        image: alpine:latest
        command: [sh]
        source: |
          echo "Data" > /tmp/result.txt
          echo "Log" > /tmp/log.txt
          # 自テンプレート内での参照
          echo "Result artifact: {{outputs.artifacts.result-file}}"
          echo "Log artifact: {{outputs.artifacts.log-file}}"

    - name: consume-artifact
      inputs:
        artifacts:
          - name: input
            path: /tmp/input
      container:
        image: alpine:latest
        command: [cat]
        args: [/tmp/input]

---
# outputs.result テスト用ワークフロー
apiVersion: argoproj.io/v1alpha1
kind: Workflow
metadata:
  generateName: output-result-test-
  namespace: argo
spec:
  entrypoint: main
  templates:
    - name: main
      steps:
        - - name: run-script
            template: script-runner
        - - name: use-result
            template: print-result
            arguments:
              parameters:
                - name: data
                  value: "{{steps.run-script.outputs.result}}"

    # スクリプト結果を出力するテンプレート
    - name: script-runner
      script:
        image: python:3.9
        command: [python]
        source: |
          import json
          result = {"status": "success", "count": 42}
          print(json.dumps(result))

    - name: print-result
      inputs:
        parameters:
          - name: data
      container:
        image: alpine:latest
        command: [echo]
        args: ["Result: {{inputs.parameters.data}}"]

---
# DAG での outputs.artifacts テスト
apiVersion: argoproj.io/v1alpha1
kind: Workflow
metadata:
  generateName: dag-artifacts-test-
  namespace: argo
spec:
  entrypoint: dag-main
  templates:
    - name: dag-main
      dag:
        tasks:
          - name: task-generate
            template: generate-artifact
          - name: task-consume
            template: consume-artifact
            dependencies: [task-generate]
            arguments:
              artifacts:
                - name: input
                  from: "{{tasks.task-generate.outputs.artifacts.result-file}}"
          - name: task-script
            template: script-runner
          - name: task-use-result
            template: print-result
            dependencies: [task-script]
            arguments:
              parameters:
                - name: data
                  value: "{{tasks.task-script.outputs.result}}"

    - name: generate-artifact
      outputs:
        artifacts:
          - name: result-file
            path: /tmp/result.txt
      script:
        image: alpine:latest
        command: [sh]
        source: echo "dag-data" > /tmp/result.txt

    - name: consume-artifact
      inputs:
        artifacts:
          - name: input
            path: /tmp/input
      container:
        image: alpine:latest
        command: [cat]
        args: [/tmp/input]

    - name: script-runner
      script:
        image: python:3.9
        command: [python]
        source: print("dag-result")

    - name: print-result
      inputs:
        parameters:
          - name: data
      container:
        image: alpine:latest
        command: [echo]
        args: ["{{inputs.parameters.data}}"]
```

### 5.2 テストファイル: `test/suite/argo/argo-outputs-artifacts.test.ts`

```typescript
import * as assert from 'assert';
import * as vscode from 'vscode';
import * as path from 'path';
import {
    findParameterReferenceAtPosition,
    findOutputArtifactDefinitionInTemplate,
    findStepOutputArtifactDefinition,
    findScriptResultDefinition
} from '../../../src/argo/argo-yaml-parser';

suite('Argo Outputs Artifacts Test Suite', () => {

    suite('findParameterReferenceAtPosition for outputs.artifacts', () => {
        test('should detect {{outputs.artifacts.xxx}} reference', async function() {
            this.timeout(5000);

            const content = `
apiVersion: argoproj.io/v1alpha1
kind: Workflow
spec:
  templates:
    - name: generate
      outputs:
        artifacts:
          - name: result-file
            path: /tmp/result.txt
      script:
        source: |
          echo "Artifact: {{outputs.artifacts.result-file}}"
`;
            const document = await vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });

            const text = document.getText();
            const refStart = text.indexOf('{{outputs.artifacts.result-file}}');
            const nameStart = refStart + '{{outputs.artifacts.'.length;
            const position = document.positionAt(nameStart + 3);

            const ref = findParameterReferenceAtPosition(document, position);

            assert.ok(ref, 'Should detect output artifact reference');
            assert.strictEqual(ref.type, 'outputs.artifacts');
            assert.strictEqual(ref.parameterName, 'result-file');
        });

        test('should detect {{steps.xxx.outputs.artifacts.yyy}} reference', async function() {
            this.timeout(5000);

            const content = `
apiVersion: argoproj.io/v1alpha1
kind: Workflow
spec:
  templates:
    - name: main
      steps:
        - - name: step1
            template: generate
        - - name: step2
            template: consume
            arguments:
              artifacts:
                - name: input
                  from: "{{steps.step1.outputs.artifacts.result}}"
`;
            const document = await vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });

            const text = document.getText();
            const refStart = text.indexOf('{{steps.step1.outputs.artifacts.result}}');
            const nameStart = refStart + '{{steps.step1.outputs.artifacts.'.length;
            const position = document.positionAt(nameStart + 2);

            const ref = findParameterReferenceAtPosition(document, position);

            assert.ok(ref, 'Should detect step output artifact reference');
            assert.strictEqual(ref.type, 'steps.outputs.artifacts');
            assert.strictEqual(ref.stepOrTaskName, 'step1');
            assert.strictEqual(ref.parameterName, 'result');
        });

        test('should detect {{steps.xxx.outputs.result}} reference', async function() {
            this.timeout(5000);

            const content = `
apiVersion: argoproj.io/v1alpha1
kind: Workflow
spec:
  templates:
    - name: main
      steps:
        - - name: run-script
            template: script-template
        - - name: use-result
            template: consumer
            arguments:
              parameters:
                - name: data
                  value: "{{steps.run-script.outputs.result}}"
`;
            const document = await vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });

            const text = document.getText();
            const refStart = text.indexOf('{{steps.run-script.outputs.result}}');
            const resultStart = refStart + '{{steps.run-script.outputs.'.length;
            const position = document.positionAt(resultStart + 2);

            const ref = findParameterReferenceAtPosition(document, position);

            assert.ok(ref, 'Should detect step output result reference');
            assert.strictEqual(ref.type, 'steps.outputs.result');
            assert.strictEqual(ref.stepOrTaskName, 'run-script');
            assert.strictEqual(ref.parameterName, 'result');
        });

        test('should detect {{tasks.xxx.outputs.artifacts.yyy}} reference', async function() {
            this.timeout(5000);

            const content = `
apiVersion: argoproj.io/v1alpha1
kind: Workflow
spec:
  templates:
    - name: dag-main
      dag:
        tasks:
          - name: task-gen
            template: generate
          - name: task-consume
            dependencies: [task-gen]
            template: consume
            arguments:
              artifacts:
                - name: input
                  from: "{{tasks.task-gen.outputs.artifacts.output}}"
`;
            const document = await vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });

            const text = document.getText();
            const refStart = text.indexOf('{{tasks.task-gen.outputs.artifacts.output}}');
            const nameStart = refStart + '{{tasks.task-gen.outputs.artifacts.'.length;
            const position = document.positionAt(nameStart + 2);

            const ref = findParameterReferenceAtPosition(document, position);

            assert.ok(ref, 'Should detect task output artifact reference');
            assert.strictEqual(ref.type, 'tasks.outputs.artifacts');
            assert.strictEqual(ref.stepOrTaskName, 'task-gen');
            assert.strictEqual(ref.parameterName, 'output');
        });

        test('should detect {{tasks.xxx.outputs.result}} reference', async function() {
            this.timeout(5000);

            const content = `
apiVersion: argoproj.io/v1alpha1
kind: Workflow
spec:
  templates:
    - name: dag-main
      dag:
        tasks:
          - name: task-script
            template: script-runner
          - name: task-use
            dependencies: [task-script]
            template: consumer
            arguments:
              parameters:
                - name: data
                  value: "{{tasks.task-script.outputs.result}}"
`;
            const document = await vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });

            const text = document.getText();
            const refStart = text.indexOf('{{tasks.task-script.outputs.result}}');
            const resultStart = refStart + '{{tasks.task-script.outputs.'.length;
            const position = document.positionAt(resultStart + 2);

            const ref = findParameterReferenceAtPosition(document, position);

            assert.ok(ref, 'Should detect task output result reference');
            assert.strictEqual(ref.type, 'tasks.outputs.result');
            assert.strictEqual(ref.stepOrTaskName, 'task-script');
            assert.strictEqual(ref.parameterName, 'result');
        });
    });

    suite('findOutputArtifactDefinitionInTemplate', () => {
        test('should find output artifact definition in same template', async function() {
            this.timeout(5000);

            const content = `
apiVersion: argoproj.io/v1alpha1
kind: Workflow
spec:
  templates:
    - name: generate
      outputs:
        artifacts:
          # 結果ファイル
          - name: result-file  # メイン出力
            path: /tmp/result.txt
      script:
        source: |
          echo "{{outputs.artifacts.result-file}}"
`;
            const document = await vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });

            const text = document.getText();
            const refStart = text.indexOf('{{outputs.artifacts.result-file}}');
            const position = document.positionAt(refStart);

            const definition = findOutputArtifactDefinitionInTemplate(document, position, 'result-file');

            assert.ok(definition, 'Should find output artifact definition');
            assert.strictEqual(definition.name, 'result-file');
            assert.strictEqual(definition.path, '/tmp/result.txt');
            assert.strictEqual(definition.aboveComment, '結果ファイル');
            assert.strictEqual(definition.inlineComment, 'メイン出力');
        });

        test('should return undefined when artifact is not defined', async function() {
            this.timeout(5000);

            const content = `
apiVersion: argoproj.io/v1alpha1
kind: Workflow
spec:
  templates:
    - name: generate
      outputs:
        artifacts:
          - name: result-file
            path: /tmp/result.txt
      script:
        source: |
          echo "{{outputs.artifacts.undefined-artifact}}"
`;
            const document = await vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });

            const text = document.getText();
            const refStart = text.indexOf('{{outputs.artifacts.undefined-artifact}}');
            const position = document.positionAt(refStart);

            const definition = findOutputArtifactDefinitionInTemplate(document, position, 'undefined-artifact');

            assert.strictEqual(definition, undefined, 'Should return undefined for non-existent artifact');
        });
    });

    suite('findStepOutputArtifactDefinition', () => {
        test('should find step output artifact definition', async function() {
            this.timeout(5000);

            const content = `
apiVersion: argoproj.io/v1alpha1
kind: Workflow
spec:
  templates:
    - name: main
      steps:
        - - name: gen-step
            template: generate
        - - name: consume-step
            template: consume
            arguments:
              artifacts:
                - name: input
                  from: "{{steps.gen-step.outputs.artifacts.result-file}}"

    - name: generate
      outputs:
        artifacts:
          - name: result-file
            path: /tmp/result.txt
      script:
        source: echo "data"
`;
            const document = await vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });

            const text = document.getText();
            const refStart = text.indexOf('{{steps.gen-step.outputs.artifacts.result-file}}');
            const position = document.positionAt(refStart);

            const definition = findStepOutputArtifactDefinition(
                document, position, 'gen-step', 'result-file', false
            );

            assert.ok(definition, 'Should find step output artifact definition');
            assert.strictEqual(definition.name, 'result-file');
            assert.strictEqual(definition.path, '/tmp/result.txt');
        });
    });

    suite('findScriptResultDefinition', () => {
        test('should find script result definition', async function() {
            this.timeout(5000);

            const content = `
apiVersion: argoproj.io/v1alpha1
kind: Workflow
spec:
  templates:
    - name: main
      steps:
        - - name: run-script
            template: script-runner
        - - name: use-result
            template: consumer
            arguments:
              parameters:
                - name: data
                  value: "{{steps.run-script.outputs.result}}"

    # スクリプトテンプレート
    - name: script-runner  # スクリプト実行用
      script:
        image: python:3.9
        command: [python]
        source: print("hello")
`;
            const document = await vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });

            const text = document.getText();
            const refStart = text.indexOf('{{steps.run-script.outputs.result}}');
            const position = document.positionAt(refStart);

            const definition = findScriptResultDefinition(document, position, 'run-script', false);

            assert.ok(definition, 'Should find script result definition');
            assert.strictEqual(definition.templateName, 'script-runner');
            assert.strictEqual(definition.scriptLanguage, 'python');
            assert.strictEqual(definition.aboveComment, 'スクリプトテンプレート');
            assert.strictEqual(definition.inlineComment, 'スクリプト実行用');
        });

        test('should return undefined for non-script template', async function() {
            this.timeout(5000);

            const content = `
apiVersion: argoproj.io/v1alpha1
kind: Workflow
spec:
  templates:
    - name: main
      steps:
        - - name: run-container
            template: container-runner
        - - name: use-result
            template: consumer
            arguments:
              parameters:
                - name: data
                  value: "{{steps.run-container.outputs.result}}"

    - name: container-runner
      container:
        image: alpine:latest
        command: [echo]
        args: ["hello"]
`;
            const document = await vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });

            const text = document.getText();
            const refStart = text.indexOf('{{steps.run-container.outputs.result}}');
            const position = document.positionAt(refStart);

            const definition = findScriptResultDefinition(document, position, 'run-container', false);

            assert.strictEqual(definition, undefined, 'Should return undefined for non-script template');
        });
    });

    suite('Edge cases', () => {
        test('should handle artifact name with hyphens', async function() {
            this.timeout(5000);

            const content = `
apiVersion: argoproj.io/v1alpha1
kind: Workflow
spec:
  templates:
    - name: generate
      outputs:
        artifacts:
          - name: my-output-artifact
            path: /tmp/result.txt
      script:
        source: |
          echo "{{outputs.artifacts.my-output-artifact}}"
`;
            const document = await vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });

            const text = document.getText();
            const refStart = text.indexOf('{{outputs.artifacts.my-output-artifact}}');
            const nameStart = refStart + '{{outputs.artifacts.'.length;
            const position = document.positionAt(nameStart + 5);

            const ref = findParameterReferenceAtPosition(document, position);

            assert.ok(ref, 'Should detect artifact with hyphens');
            assert.strictEqual(ref.parameterName, 'my-output-artifact');
        });

        test('should distinguish outputs.artifacts from outputs.parameters', async function() {
            this.timeout(5000);

            const content = `
apiVersion: argoproj.io/v1alpha1
kind: Workflow
spec:
  templates:
    - name: generate
      outputs:
        parameters:
          - name: result-param
            valueFrom:
              path: /tmp/param.txt
        artifacts:
          - name: result-artifact
            path: /tmp/artifact.txt
      script:
        source: |
          echo "Param: {{outputs.parameters.result-param}}"
          echo "Artifact: {{outputs.artifacts.result-artifact}}"
`;
            const document = await vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });

            const text = document.getText();

            // outputs.parameters の検出
            const paramRefStart = text.indexOf('{{outputs.parameters.result-param}}');
            const paramNameStart = paramRefStart + '{{outputs.parameters.'.length;
            const paramPos = document.positionAt(paramNameStart + 3);
            const paramRef = findParameterReferenceAtPosition(document, paramPos);

            assert.ok(paramRef, 'Should detect output parameter');
            assert.strictEqual(paramRef.type, 'outputs.parameters');

            // outputs.artifacts の検出
            const artifactRefStart = text.indexOf('{{outputs.artifacts.result-artifact}}');
            const artifactNameStart = artifactRefStart + '{{outputs.artifacts.'.length;
            const artifactPos = document.positionAt(artifactNameStart + 3);
            const artifactRef = findParameterReferenceAtPosition(document, artifactPos);

            assert.ok(artifactRef, 'Should detect output artifact');
            assert.strictEqual(artifactRef.type, 'outputs.artifacts');
        });

        test('should handle multi-document YAML', async function() {
            this.timeout(5000);

            const content = `
apiVersion: argoproj.io/v1alpha1
kind: Workflow
spec:
  templates:
    - name: template-doc1
      outputs:
        artifacts:
          - name: doc1-artifact
            path: /tmp/doc1.txt
      script:
        source: echo "doc1"
---
apiVersion: argoproj.io/v1alpha1
kind: Workflow
spec:
  templates:
    - name: template-doc2
      outputs:
        artifacts:
          - name: doc2-artifact
            path: /tmp/doc2.txt
      script:
        source: |
          echo "{{outputs.artifacts.doc2-artifact}}"
`;
            const document = await vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });

            const text = document.getText();

            const doc2Start = text.indexOf('---');
            const refStart = text.indexOf('{{outputs.artifacts.doc2-artifact}}', doc2Start);
            const nameStart = refStart + '{{outputs.artifacts.'.length;
            const position = document.positionAt(nameStart);

            const ref = findParameterReferenceAtPosition(document, position);

            assert.ok(ref, 'Should detect artifact in second document');
            assert.strictEqual(ref.parameterName, 'doc2-artifact');

            const definition = findOutputArtifactDefinitionInTemplate(document, position, 'doc2-artifact');

            assert.ok(definition, 'Should find definition in second document');
            assert.strictEqual(definition.name, 'doc2-artifact');
        });
    });
});
```

### 5.3 テストケース一覧

#### Go to Definition (F12)

| テストケース | 期待動作 |
|-------------|---------|
| `{{outputs.artifacts.xxx}}` でジャンプ | 同テンプレート内の `outputs.artifacts[].name` へ |
| `{{steps.xxx.outputs.artifacts.yyy}}` でジャンプ | 参照先テンプレートの `outputs.artifacts[].name` へ |
| `{{steps.xxx.outputs.result}}` でジャンプ | 参照先テンプレートの `script:` セクションへ |
| `{{tasks.xxx.outputs.artifacts.yyy}}` でジャンプ | 参照先テンプレートの `outputs.artifacts[].name` へ |
| `{{tasks.xxx.outputs.result}}` でジャンプ | 参照先テンプレートの `script:` セクションへ |
| アーティファクト定義がない場合 | undefined を返す |
| スクリプトテンプレートでない場合 | undefined を返す |

#### Hover

| テストケース | 期待動作 |
|-------------|---------|
| `{{outputs.artifacts.xxx}}` でホバー | アーティファクト名、path、コメントを表示 |
| `{{steps.xxx.outputs.artifacts.yyy}}` でホバー | ステップ名、テンプレート名、アーティファクト情報を表示 |
| `{{steps.xxx.outputs.result}}` でホバー | ステップ名、テンプレート名、スクリプト言語を表示 |
| `{{tasks.xxx.outputs.artifacts.yyy}}` でホバー | タスク名、テンプレート名、アーティファクト情報を表示 |
| `{{tasks.xxx.outputs.result}}` でホバー | タスク名、テンプレート名、スクリプト言語を表示 |
| 定義が見つからない場合 | 「not found」メッセージを表示 |

---

## 実装順序

1. [x] `argo-types.ts`: `ParameterReference` 型の拡張 (新しい type 追加)
2. [x] `argo-types.ts`: `ArtifactDefinition` 型の追加
3. [x] `argo-types.ts`: `ScriptResultDefinition` 型の追加
4. [x] `argo-yaml-parser.ts`: `findParameterReferenceAtPosition()` に新しいパターンを追加
5. [x] `argo-yaml-parser.ts`: `findOutputArtifactDefinitionInTemplate()` の実装
6. [x] `argo-yaml-parser.ts`: `findOutputArtifactInRange()` の実装
7. [x] `argo-yaml-parser.ts`: `findStepOutputArtifactDefinition()` の実装
8. [x] `argo-yaml-parser.ts`: `findScriptResultDefinition()` の実装
9. [x] `argo-yaml-parser.ts`: `findScriptInRange()` の実装
10. [x] `argo-definition-provider.ts`: 新しい参照タイプの処理を追加
11. [x] `argo-hover-provider.ts`: `createOutputArtifactHover()` の追加
12. [x] `argo-hover-provider.ts`: `createStepOutputArtifactHover()` の追加
13. [x] `argo-hover-provider.ts`: `createScriptResultHover()` の追加
14. [x] `samples/argo/workflow.yaml`: テスト用 YAML の追加
15. [x] `test/suite/argo/argo-outputs-artifacts.test.ts`: テストファイルの作成
16. [x] 動作確認

---

## 実装完了記録

**実装日**: 2026-01-25

### 実装内容

Argo Workflows の outputs 関連構文（artifacts と result）に対する定義ジャンプ（F12）とホバー表示機能を実装しました。

#### サポートした構文

| 構文 | 説明 | 実装状態 |
|------|------|:--------:|
| `{{outputs.artifacts.xxx}}` | 同テンプレート内の出力アーティファクト | ✅ |
| `{{steps.xxx.outputs.artifacts.yyy}}` | ステップの出力アーティファクト | ✅ |
| `{{steps.xxx.outputs.result}}` | ステップのスクリプト結果 | ✅ |
| `{{tasks.xxx.outputs.artifacts.yyy}}` | タスクの出力アーティファクト | ✅ |
| `{{tasks.xxx.outputs.result}}` | タスクのスクリプト結果 | ✅ |

### 実装ファイル

#### 型定義（src/argo/argo-types.ts）
- ✅ `ParameterReference` 型に新しい type を追加
  - `'outputs.artifacts'`
  - `'steps.outputs.artifacts'`
  - `'steps.outputs.result'`
  - `'tasks.outputs.artifacts'`
  - `'tasks.outputs.result'`
- ✅ `ArtifactDefinition` 型を追加（name, path, コメント情報）
- ✅ `ScriptResultDefinition` 型を追加（templateName, scriptLanguage, コメント情報）

#### パーサー（src/argo/argo-yaml-parser.ts）
- ✅ `findParameterReferenceAtPosition()` に5つの新しいパターンを追加
- ✅ `findOutputArtifactDefinitionInTemplate()` - 同テンプレート内のアーティファクト定義検索
- ✅ `findOutputArtifactInRange()` - 範囲内のアーティファクト定義検索
- ✅ `findStepOutputArtifactDefinition()` - ステップ/タスクのアーティファクト定義検索
- ✅ `findScriptResultDefinition()` - スクリプト結果定義検索
- ✅ `findScriptInRange()` - script: セクション検索

#### プロバイダー（src/argo/argo-definition-provider.ts）
- ✅ 新しい参照タイプの処理を追加
  - `outputs.artifacts`
  - `steps.outputs.artifacts`
  - `steps.outputs.result`
  - `tasks.outputs.artifacts`
  - `tasks.outputs.result`

#### ホバープロバイダー（src/argo/argo-hover-provider.ts）
- ✅ `createOutputArtifactHover()` - 出力アーティファクトのホバー情報生成
- ✅ `createStepOutputArtifactHover()` - ステップ/タスクアーティファクトのホバー情報生成
- ✅ `createScriptResultHover()` - スクリプト結果のホバー情報生成

#### サンプル（samples/argo/workflow.yaml）
- ✅ outputs.artifacts テスト用ワークフロー（steps）を追加
- ✅ outputs.result テスト用ワークフロー（steps）を追加
- ✅ DAG での outputs.artifacts/result テストを追加

#### テスト（test/suite/argo/argo-outputs-artifacts.test.ts）
- ✅ findParameterReferenceAtPosition のテスト（5パターン）
- ✅ findOutputArtifactDefinitionInTemplate のテスト
- ✅ findStepOutputArtifactDefinition のテスト
- ✅ findScriptResultDefinition のテスト
- ✅ エッジケースのテスト（未定義、非スクリプトテンプレート）

### テスト結果

```
✓ 148 passing (10s)
```

すべてのテストが成功し、既存機能にも影響がないことを確認しました。

### Go to Definition（F12）の動作

| 参照構文 | ジャンプ先 |
|----------|-----------|
| `{{outputs.artifacts.result-file}}` | 同テンプレートの `outputs.artifacts[].name` |
| `{{steps.gen-step.outputs.artifacts.result-file}}` | 参照先テンプレートの `outputs.artifacts[].name` |
| `{{steps.run-script.outputs.result}}` | 参照先テンプレートの `script:` セクション |
| `{{tasks.task-gen.outputs.artifacts.result-file}}` | 参照先テンプレートの `outputs.artifacts[].name` |
| `{{tasks.task-script.outputs.result}}` | 参照先テンプレートの `script:` セクション |

### ホバー表示内容

#### outputs.artifacts
- **タイトル**: "Argo Output Artifact"
- **アーティファクト名**: 定義された名前
- **パス**: `path` の値
- **コメント**: 上コメント、行末コメント、パスのコメント
- **定義位置**: 行番号

#### steps/tasks.outputs.artifacts
- **タイトル**: "Argo Step/Task Output Artifact"
- **ステップ/タスク名**: 参照元の名前
- **テンプレート名**: 解決されたテンプレート名
- **アーティファクト情報**: name, path, コメント
- **定義位置**: 行番号とテンプレート名

#### steps/tasks.outputs.result
- **タイトル**: "Argo Step/Task Script Result"
- **ステップ/タスク名**: 参照元の名前
- **テンプレート名**: 解決されたテンプレート名
- **スクリプト言語**: command から推測（python, sh等）
- **コメント**: テンプレートの説明コメント
- **説明**: "The `result` output captures the last line of stdout from the script."
- **定義位置**: script: セクションの行番号

### サンプルファイルでの確認方法

`samples/argo/workflow.yaml` を VS Code で開き、以下の行で動作を確認：

1. **行295**: `{{steps.generate.outputs.artifacts.result-file}}` - F12 でジャンプ、ホバー表示
2. **行313**: `{{outputs.artifacts.result-file}}` - F12 でジャンプ、ホバー表示
3. **行345**: `{{steps.run-script.outputs.result}}` - F12 でジャンプ、ホバー表示
4. **行387**: `{{tasks.task-generate.outputs.artifacts.result-file}}` - F12 でジャンプ、ホバー表示
5. **行396**: `{{tasks.task-script.outputs.result}}` - F12 でジャンプ、ホバー表示

---

## 備考

- 既存の `outputs.parameters` 実装パターンを踏襲
- `outputs.result` はスクリプトテンプレートでのみ有効なため、`script:` セクションの有無を確認
- Helm テンプレートでも動作する設計（テキストベースパーサー使用）
- ハイフンを含む名前に対応 (`[\w-]+` パターン)
- デバッグログは本番環境では無効化済み（`DEBUG_ARGO_PARSER = false`）
- コンパイルエラーなし、すべてのテストが成功
