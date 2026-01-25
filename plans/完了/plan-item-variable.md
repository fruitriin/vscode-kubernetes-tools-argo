# Argo Workflows item 変数サポート実装計画

## 概要

Argo Workflows で使用される `{{item}}` および `{{item.xxx}}` 変数構文のホバー情報表示とジャンプ機能を追加する。これらは `withItems` や `withParam` によるループ処理で使用されるイテレーション変数。

## 対象構文

| 構文 | 説明 |
|------|------|
| `{{item}}` | withItems/withParam のループ変数（スカラー値） |
| `{{item.xxx}}` | ループ変数のプロパティアクセス（オブジェクト要素の場合） |

## 参照パターン例

### withItems (スカラー値)

```yaml
spec:
  templates:
    - name: loop-example
      steps:
        - - name: process
            template: process-item
            arguments:
              parameters:
                - name: message
                  value: "{{item}}"        # ← ここで F12 → withItems へジャンプ
            withItems:                     # ← ジャンプ先
              - "item1"
              - "item2"
              - "item3"
```

### withItems (オブジェクト値)

```yaml
spec:
  templates:
    - name: loop-objects
      steps:
        - - name: process
            template: process-item
            arguments:
              parameters:
                - name: name
                  value: "{{item.name}}"   # ← ここで F12 → withItems へジャンプ
                - name: count
                  value: "{{item.count}}"  # ← ここで F12 → withItems へジャンプ
            withItems:                     # ← ジャンプ先
              - { name: "item1", count: 1 }
              - { name: "item2", count: 2 }
```

### withParam (JSON配列)

```yaml
spec:
  templates:
    - name: loop-param
      inputs:
        parameters:
          - name: items
      steps:
        - - name: process
            template: process-item
            arguments:
              parameters:
                - name: data
                  value: "{{item}}"          # ← ここで F12 → withParam へジャンプ
            withParam: "{{inputs.parameters.items}}"  # ← ジャンプ先
```

### DAG tasks での使用

```yaml
spec:
  templates:
    - name: dag-loop
      dag:
        tasks:
          - name: process-items
            template: process-item
            arguments:
              parameters:
                - name: item-value
                  value: "{{item}}"        # ← DAG でも同様に動作
            withItems:
              - "a"
              - "b"
```

## 1. 必要な型定義の変更

### `argo-types.ts`

#### 新しい型: ItemVariableReference

```typescript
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
```

#### 新しい型: ItemSourceDefinition

```typescript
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
```

## 2. パーサーの変更内容

### `argo-yaml-parser.ts`

#### 2.1 新規関数: `findItemVariableReferenceAtPosition()`

カーソル位置の item 変数参照を検出:

```typescript
/**
 * カーソル位置が item 変数参照内にあるか検出
 */
export function findItemVariableReferenceAtPosition(
    document: vscode.TextDocument,
    position: vscode.Position
): ItemVariableReference | undefined {
    const line = document.lineAt(position.line).text;
    const offset = position.character;

    // パターン1: {{item.xxx}} (プロパティアクセス)
    // item.xxx の部分全体を range とする
    const itemPropertyRegex = /\{\{item\.([\w-]+)\}\}/g;
    let match;
    while ((match = itemPropertyRegex.exec(line)) !== null) {
        const propertyName = match[1];
        const itemStart = match.index + 2;  // '{{' の後
        const itemEnd = match.index + match[0].length - 2;  // '}}' の前

        if (offset >= itemStart && offset <= itemEnd) {
            return {
                type: 'item.property',
                propertyName,
                range: new vscode.Range(
                    position.line, itemStart,
                    position.line, itemEnd
                )
            };
        }
    }

    // パターン2: {{item}} (スカラー値)
    // ただし {{item.xxx}} にマッチしないようにする
    const itemRegex = /\{\{item\}\}/g;
    while ((match = itemRegex.exec(line)) !== null) {
        const itemStart = match.index + 2;  // '{{' の後
        const itemEnd = match.index + match[0].length - 2;  // '}}' の前

        if (offset >= itemStart && offset <= itemEnd) {
            return {
                type: 'item',
                range: new vscode.Range(
                    position.line, itemStart,
                    position.line, itemEnd
                )
            };
        }
    }

    return undefined;
}
```

#### 2.2 新規関数: `findItemSourceDefinition()`

item 変数の定義元（withItems/withParam）を検索:

```typescript
/**
 * カーソル位置を含むステップ/タスクの withItems または withParam を検索
 */
export function findItemSourceDefinition(
    document: vscode.TextDocument,
    position: vscode.Position
): ItemSourceDefinition | undefined {
    const text = document.getText();
    const lines = text.split('\n');

    // 1. カーソル位置を含むステップ/タスクの範囲を特定
    const stepRange = findContainingStepOrTaskRange(lines, position.line);
    if (!stepRange) {
        return undefined;
    }

    // 2. そのステップ/タスク内で withItems または withParam を検索
    return findWithItemsOrParamInRange(document, lines, stepRange);
}
```

#### 2.3 新規関数: `findContainingStepOrTaskRange()`

カーソル位置を含むステップ/タスクの範囲を特定:

```typescript
/**
 * 指定行を含むステップ/タスクの範囲を返す
 */
function findContainingStepOrTaskRange(
    lines: string[],
    cursorLine: number
): { start: number; end: number } | undefined {
    // steps/dag の中のステップ/タスクを探す
    // ステップは "- - name:" または "- name:" パターン
    // タスクは dag.tasks 内の "- name:" パターン

    let stepStartLine = -1;
    let stepIndent = 0;
    let inStepsOrTasks = false;
    let stepsOrTasksIndent = 0;

    // カーソル位置から上方向に検索
    for (let i = cursorLine; i >= 0; i--) {
        const line = lines[i];

        // ドキュメント区切り
        if (line.trim() === '---') {
            break;
        }

        // steps: または tasks: セクションの検出
        const stepsMatch = line.match(/^(\s*)(steps|tasks):/);
        if (stepsMatch) {
            inStepsOrTasks = true;
            stepsOrTasksIndent = stepsMatch[1].length;
            // 既にステップを見つけていたらそこで終了
            if (stepStartLine !== -1) {
                break;
            }
            continue;
        }

        // ステップ/タスク名の検出
        // steps の場合: "- - name:" または "- name:"
        // tasks の場合: "- name:"
        const stepMatch = line.match(/^(\s*)-\s*(?:-\s*)?name:\s*([\w-]+)/);
        if (stepMatch) {
            const indent = stepMatch[1].length;
            // steps/tasks 直下のステップ/タスクのみマッチ
            if (inStepsOrTasks && indent > stepsOrTasksIndent) {
                stepStartLine = i;
                stepIndent = indent;
                break;
            }
            // まだ steps/tasks を見つけていない場合は候補として保持
            if (!inStepsOrTasks && stepStartLine === -1) {
                stepStartLine = i;
                stepIndent = indent;
            }
        }
    }

    if (stepStartLine === -1) {
        return undefined;
    }

    // ステップ終了行を探す（下方向に検索）
    let stepEndLine = lines.length - 1;
    for (let i = stepStartLine + 1; i < lines.length; i++) {
        const line = lines[i];

        if (!line.trim()) continue;

        if (line.trim() === '---') {
            stepEndLine = i - 1;
            break;
        }

        const currentIndent = getIndent(line);
        // 同じまたは浅いインデントで新しいステップが始まったら終了
        if (currentIndent <= stepIndent && line.match(/^\s*-/)) {
            stepEndLine = i - 1;
            break;
        }
    }

    return { start: stepStartLine, end: stepEndLine };
}
```

#### 2.4 新規関数: `findWithItemsOrParamInRange()`

ステップ/タスク範囲内の withItems/withParam を検索:

```typescript
/**
 * 指定範囲内から withItems または withParam を検索
 */
function findWithItemsOrParamInRange(
    document: vscode.TextDocument,
    lines: string[],
    range: { start: number; end: number }
): ItemSourceDefinition | undefined {
    for (let lineNum = range.start; lineNum <= range.end; lineNum++) {
        const line = lines[lineNum];

        // withItems: の検出
        const withItemsMatch = line.match(/^(\s*)withItems:/);
        if (withItemsMatch) {
            const items = parseWithItemsValues(lines, lineNum);
            const comments = extractLineComments(lines, lineNum);

            return {
                type: 'withItems',
                items,
                aboveComment: comments.aboveComment,
                inlineComment: comments.inlineComment,
                range: new vscode.Range(
                    lineNum, withItemsMatch[1].length,
                    lineNum, line.length
                ),
                uri: document.uri
            };
        }

        // withParam: の検出
        const withParamMatch = line.match(/^(\s*)withParam:\s*(.+)/);
        if (withParamMatch) {
            let paramExpression = withParamMatch[2].trim();
            // クオートを除去
            if ((paramExpression.startsWith('"') && paramExpression.endsWith('"')) ||
                (paramExpression.startsWith("'") && paramExpression.endsWith("'"))) {
                paramExpression = paramExpression.slice(1, -1);
            }
            const comments = extractLineComments(lines, lineNum);

            return {
                type: 'withParam',
                paramExpression,
                aboveComment: comments.aboveComment,
                inlineComment: comments.inlineComment,
                range: new vscode.Range(
                    lineNum, withParamMatch[1].length,
                    lineNum, line.length
                ),
                uri: document.uri
            };
        }
    }

    return undefined;
}
```

#### 2.5 新規関数: `parseWithItemsValues()`

withItems の値を解析:

```typescript
/**
 * withItems の値配列を解析
 */
function parseWithItemsValues(
    lines: string[],
    withItemsLine: number
): ItemValue[] {
    const items: ItemValue[] = [];
    const withItemsIndent = getIndent(lines[withItemsLine]);
    const expectedItemIndent = withItemsIndent + 2;

    // インライン配列の検出: withItems: [a, b, c]
    const inlineMatch = lines[withItemsLine].match(/withItems:\s*\[(.+)\]/);
    if (inlineMatch) {
        const inlineItems = inlineMatch[1].split(',').map(s => s.trim());
        for (const item of inlineItems) {
            items.push(parseItemValue(item));
        }
        return items;
    }

    // 複数行配列の解析
    for (let i = withItemsLine + 1; i < lines.length; i++) {
        const line = lines[i];

        if (!line.trim()) continue;

        const currentIndent = getIndent(line);
        // インデントが浅くなったら終了
        if (currentIndent <= withItemsIndent) {
            break;
        }

        // 配列要素の検出: "- xxx" または "- { key: value }"
        const itemMatch = line.match(/^\s*-\s*(.+)/);
        if (itemMatch) {
            const value = itemMatch[1].trim();
            items.push(parseItemValue(value));
        }
    }

    return items;
}

/**
 * 個別のアイテム値を解析
 */
function parseItemValue(value: string): ItemValue {
    // オブジェクト形式: { key: value, ... }
    if (value.startsWith('{') && value.endsWith('}')) {
        const properties = extractObjectProperties(value);
        return {
            value,
            valueType: 'object',
            properties
        };
    }

    // 数値
    if (/^-?\d+(\.\d+)?$/.test(value)) {
        return { value, valueType: 'number' };
    }

    // 真偽値
    if (value === 'true' || value === 'false') {
        return { value, valueType: 'boolean' };
    }

    // 文字列（クオート除去）
    let strValue = value;
    if ((strValue.startsWith('"') && strValue.endsWith('"')) ||
        (strValue.startsWith("'") && strValue.endsWith("'"))) {
        strValue = strValue.slice(1, -1);
    }

    return { value: strValue, valueType: 'string' };
}

/**
 * オブジェクト形式からプロパティ名を抽出
 */
function extractObjectProperties(objStr: string): string[] {
    const properties: string[] = [];
    // { key1: value1, key2: value2 } から key1, key2 を抽出
    const propRegex = /(\w+)\s*:/g;
    let match;
    while ((match = propRegex.exec(objStr)) !== null) {
        properties.push(match[1]);
    }
    return properties;
}
```

## 3. 定義プロバイダーの変更

### `argo-definition-provider.ts`

#### 3.1 provideDefinition() の変更

item 変数参照のチェックを追加:

```typescript
async provideDefinition(
    document: vscode.TextDocument,
    position: vscode.Position,
    _token: vscode.CancellationToken
): Promise<vscode.Definition | undefined> {
    if (!isArgoWorkflowDocument(document)) {
        return undefined;
    }

    // ... 既存の Helm テンプレート処理 ...

    // item 変数参照をチェック (パラメータ参照の前に追加)
    const itemRef = findItemVariableReferenceAtPosition(document, position);
    if (itemRef) {
        const definition = findItemSourceDefinition(document, position);
        if (definition) {
            return new vscode.Location(definition.uri, definition.range);
        }
        return undefined;
    }

    // ... 既存のパラメータ参照処理 ...
    // ... 既存のテンプレート参照処理 ...
}
```

## 4. ホバープロバイダーの変更

### `argo-hover-provider.ts`

#### 4.1 provideHover() の変更

item 変数参照のチェックを追加:

```typescript
async provideHover(
    document: vscode.TextDocument,
    position: vscode.Position,
    _token: vscode.CancellationToken
): Promise<vscode.Hover | undefined> {
    if (!isArgoWorkflowDocument(document)) {
        return undefined;
    }

    // ... 既存の Helm テンプレート処理 ...

    // item 変数参照をチェック (パラメータ参照の前に追加)
    const itemRef = findItemVariableReferenceAtPosition(document, position);
    if (itemRef) {
        return this.createItemVariableHover(document, position, itemRef);
    }

    // ... 既存のパラメータ参照処理 ...
    // ... 既存のテンプレート参照処理 ...
}
```

#### 4.2 新規メソッド: `createItemVariableHover()`

```typescript
/**
 * item 変数参照のホバー内容を生成
 */
private createItemVariableHover(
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
```

## 5. テストケース

### `test/suite/argo-item-variable.test.ts`

```typescript
import * as assert from 'assert';
import * as vscode from 'vscode';
import {
    findItemVariableReferenceAtPosition,
    findItemSourceDefinition
} from '../../src/argo/argo-yaml-parser';

suite('Argo Item Variable Tests', () => {

    suite('findItemVariableReferenceAtPosition', () => {

        test('should detect {{item}} reference', async () => {
            const content = `
spec:
  templates:
    - name: test
      steps:
        - - name: step1
            template: process
            arguments:
              parameters:
                - name: msg
                  value: "{{item}}"
            withItems:
              - "a"
              - "b"
`;
            const doc = await createDocument(content);
            // {{item}} の位置
            const position = new vscode.Position(10, 28);
            const ref = findItemVariableReferenceAtPosition(doc, position);

            assert.ok(ref);
            assert.strictEqual(ref.type, 'item');
            assert.strictEqual(ref.propertyName, undefined);
        });

        test('should detect {{item.property}} reference', async () => {
            const content = `
spec:
  templates:
    - name: test
      steps:
        - - name: step1
            template: process
            arguments:
              parameters:
                - name: msg
                  value: "{{item.name}}"
            withItems:
              - { name: "a", count: 1 }
`;
            const doc = await createDocument(content);
            // {{item.name}} の位置
            const position = new vscode.Position(10, 30);
            const ref = findItemVariableReferenceAtPosition(doc, position);

            assert.ok(ref);
            assert.strictEqual(ref.type, 'item.property');
            assert.strictEqual(ref.propertyName, 'name');
        });

        test('should not detect when cursor is outside {{item}}', async () => {
            const content = `
spec:
  templates:
    - name: test
      steps:
        - - name: step1
            value: "prefix {{item}} suffix"
`;
            const doc = await createDocument(content);
            // "prefix" の位置
            const position = new vscode.Position(6, 22);
            const ref = findItemVariableReferenceAtPosition(doc, position);

            assert.strictEqual(ref, undefined);
        });
    });

    suite('findItemSourceDefinition', () => {

        test('should find withItems scalar values', async () => {
            const content = `
spec:
  templates:
    - name: test
      steps:
        - - name: step1
            template: process
            arguments:
              parameters:
                - name: msg
                  value: "{{item}}"
            withItems:
              - "item1"
              - "item2"
              - "item3"
`;
            const doc = await createDocument(content);
            const position = new vscode.Position(10, 28);
            const def = findItemSourceDefinition(doc, position);

            assert.ok(def);
            assert.strictEqual(def.type, 'withItems');
            assert.ok(def.items);
            assert.strictEqual(def.items.length, 3);
            assert.strictEqual(def.items[0].value, 'item1');
            assert.strictEqual(def.items[0].valueType, 'string');
        });

        test('should find withItems object values with properties', async () => {
            const content = `
spec:
  templates:
    - name: test
      steps:
        - - name: step1
            template: process
            arguments:
              parameters:
                - name: msg
                  value: "{{item.name}}"
            withItems:
              - { name: "a", count: 1 }
              - { name: "b", count: 2 }
`;
            const doc = await createDocument(content);
            const position = new vscode.Position(10, 30);
            const def = findItemSourceDefinition(doc, position);

            assert.ok(def);
            assert.strictEqual(def.type, 'withItems');
            assert.ok(def.items);
            assert.strictEqual(def.items[0].valueType, 'object');
            assert.ok(def.items[0].properties);
            assert.ok(def.items[0].properties.includes('name'));
            assert.ok(def.items[0].properties.includes('count'));
        });

        test('should find withParam expression', async () => {
            const content = `
spec:
  templates:
    - name: test
      inputs:
        parameters:
          - name: items
      steps:
        - - name: step1
            template: process
            arguments:
              parameters:
                - name: msg
                  value: "{{item}}"
            withParam: "{{inputs.parameters.items}}"
`;
            const doc = await createDocument(content);
            const position = new vscode.Position(13, 28);
            const def = findItemSourceDefinition(doc, position);

            assert.ok(def);
            assert.strictEqual(def.type, 'withParam');
            assert.strictEqual(def.paramExpression, '{{inputs.parameters.items}}');
        });

        test('should find withItems in DAG task', async () => {
            const content = `
spec:
  templates:
    - name: test
      dag:
        tasks:
          - name: task1
            template: process
            arguments:
              parameters:
                - name: msg
                  value: "{{item}}"
            withItems:
              - "x"
              - "y"
`;
            const doc = await createDocument(content);
            const position = new vscode.Position(11, 28);
            const def = findItemSourceDefinition(doc, position);

            assert.ok(def);
            assert.strictEqual(def.type, 'withItems');
        });
    });

    // Helper function
    async function createDocument(content: string): Promise<vscode.TextDocument> {
        return await vscode.workspace.openTextDocument({
            language: 'yaml',
            content: content.trim()
        });
    }
});
```

## 6. 動作確認用サンプル

### `samples/argo/item-variables.yaml`

```yaml
# item 変数のテスト用ワークフロー
apiVersion: argoproj.io/v1alpha1
kind: Workflow
metadata:
  generateName: item-test-
  namespace: argo
spec:
  entrypoint: main
  templates:
    - name: main
      steps:
        # withItems - スカラー値
        - - name: process-strings
            template: echo-item
            arguments:
              parameters:
                - name: message
                  value: "{{item}}"
            # 処理対象の文字列リスト
            withItems:
              - "apple"
              - "banana"
              - "cherry"

        # withItems - オブジェクト値
        - - name: process-objects
            template: echo-props
            arguments:
              parameters:
                - name: name
                  value: "{{item.name}}"
                - name: count
                  value: "{{item.count}}"
            withItems:
              - { name: "item-a", count: 1 }
              - { name: "item-b", count: 2 }
              - { name: "item-c", count: 3 }

        # withItems - 数値
        - - name: process-numbers
            template: echo-item
            arguments:
              parameters:
                - name: message
                  value: "Number: {{item}}"
            withItems:
              - 10
              - 20
              - 30

    # シンプルな echo テンプレート
    - name: echo-item
      inputs:
        parameters:
          - name: message
      container:
        image: alpine:latest
        command: [echo]
        args: ["{{inputs.parameters.message}}"]

    # プロパティを表示するテンプレート
    - name: echo-props
      inputs:
        parameters:
          - name: name
          - name: count
      container:
        image: alpine:latest
        command: [sh, -c]
        args:
          - |
            echo "Name: {{inputs.parameters.name}}"
            echo "Count: {{inputs.parameters.count}}"

---
# withParam のテスト用ワークフロー
apiVersion: argoproj.io/v1alpha1
kind: Workflow
metadata:
  generateName: withparam-test-
  namespace: argo
spec:
  entrypoint: main
  arguments:
    parameters:
      - name: items-json
        value: '["red", "green", "blue"]'
  templates:
    - name: main
      steps:
        # withParam - パラメータから配列を取得
        - - name: process-from-param
            template: echo-item
            arguments:
              parameters:
                - name: message
                  value: "Color: {{item}}"
            # ワークフローパラメータから取得
            withParam: "{{workflow.parameters.items-json}}"

        # withParam - ステップ出力から配列を取得
        - - name: generate-list
            template: generate-items

        - - name: process-generated
            template: echo-item
            arguments:
              parameters:
                - name: message
                  value: "Generated: {{item}}"
            withParam: "{{steps.generate-list.outputs.parameters.items}}"

    - name: echo-item
      inputs:
        parameters:
          - name: message
      container:
        image: alpine:latest
        command: [echo]
        args: ["{{inputs.parameters.message}}"]

    - name: generate-items
      outputs:
        parameters:
          - name: items
            valueFrom:
              path: /tmp/items.json
      script:
        image: alpine:latest
        command: [sh]
        source: |
          echo '["one", "two", "three"]' > /tmp/items.json

---
# DAG での item 変数テスト
apiVersion: argoproj.io/v1alpha1
kind: Workflow
metadata:
  generateName: dag-item-test-
  namespace: argo
spec:
  entrypoint: dag-main
  templates:
    - name: dag-main
      dag:
        tasks:
          # DAG task での withItems
          - name: parallel-process
            template: echo-item
            arguments:
              parameters:
                - name: message
                  value: "DAG item: {{item}}"
            withItems:
              - "task-a"
              - "task-b"
              - "task-c"

          # オブジェクト形式の withItems
          - name: parallel-objects
            template: echo-props
            dependencies: [parallel-process]
            arguments:
              parameters:
                - name: name
                  value: "{{item.name}}"
                - name: count
                  value: "{{item.count}}"
            withItems:
              - { name: "obj-1", count: 100 }
              - { name: "obj-2", count: 200 }

    - name: echo-item
      inputs:
        parameters:
          - name: message
      container:
        image: alpine:latest
        command: [echo]
        args: ["{{inputs.parameters.message}}"]

    - name: echo-props
      inputs:
        parameters:
          - name: name
          - name: count
      container:
        image: alpine:latest
        command: [echo]
        args: ["Name={{inputs.parameters.name}}, Count={{inputs.parameters.count}}"]
```

## 実装順序

1. **型定義の追加** (`argo-types.ts`)
   - `ItemVariableReference` 型
   - `ItemSourceDefinition` 型
   - `ItemValue` 型

2. **パーサー関数の実装** (`argo-yaml-parser.ts`)
   - `findItemVariableReferenceAtPosition()`
   - `findContainingStepOrTaskRange()`
   - `findWithItemsOrParamInRange()`
   - `parseWithItemsValues()`
   - `parseItemValue()`
   - `extractObjectProperties()`
   - `findItemSourceDefinition()`

3. **定義プロバイダーの更新** (`argo-definition-provider.ts`)
   - `provideDefinition()` に item 参照の分岐を追加

4. **ホバープロバイダーの更新** (`argo-hover-provider.ts`)
   - `provideHover()` に item 参照の分岐を追加
   - `createItemVariableHover()` メソッド追加

5. **テストの作成** (`test/suite/argo-item-variable.test.ts`)

6. **サンプルファイルの追加** (`samples/argo/item-variables.yaml`)

## 考慮事項

### エッジケース

1. **ネストされた withItems**
   - Argo Workflows では直接サポートされていないため、最も近い withItems/withParam を使用

2. **withSequence との組み合わせ**
   - `withSequence` も item 変数を使用するが、今回のスコープ外
   - 将来的に対応する場合は `ItemSourceDefinition.type` に追加

3. **retry 内での item**
   - retry 設定内でも item は使用可能
   - 同じ検索ロジックで対応可能

4. **Helm テンプレート内**
   - `{{ .Values.items }}` と `{{item}}` の混在
   - Helm 構文は既存の処理で除外されるため影響なし

### パフォーマンス

- ステップ/タスクの範囲検索はカーソル位置から上下に走査
- 大きなファイルでも局所的な検索なので影響は軽微

---

## 実装結果 (2026-01-25)

### ステータス: ✅ 完了

### 実装したファイル

| ファイル | 変更内容 | 行数 |
|----------|----------|------|
| `src/argo/argo-types.ts` | 3つの新しい型を追加 | +44 |
| `src/argo/argo-yaml-parser.ts` | 7つの新しい関数を追加 | +377 |
| `src/argo/argo-definition-provider.ts` | item変数参照のジャンプ機能を追加 | +12 |
| `src/argo/argo-hover-provider.ts` | item変数参照のホバー機能を追加 | +84 |
| `test/suite/argo/argo-item-variable.test.ts` | ユニットテスト（新規） | +340 |
| `samples/argo/item-variables.yaml` | 動作確認用サンプル（新規） | +208 |

### 追加した型定義

```typescript
// ItemVariableReference - item変数参照の情報
export interface ItemVariableReference {
    type: 'item' | 'item.property';
    propertyName?: string;
    range: vscode.Range;
}

// ItemSourceDefinition - withItems/withParamの定義情報
export interface ItemSourceDefinition {
    type: 'withItems' | 'withParam';
    items?: ItemValue[];
    paramExpression?: string;
    aboveComment?: string;
    inlineComment?: string;
    range: vscode.Range;
    uri: vscode.Uri;
}

// ItemValue - withItemsの要素値
export interface ItemValue {
    value: string;
    valueType: 'string' | 'number' | 'boolean' | 'object';
    properties?: string[];
}
```

### 実装した主要関数

1. **findItemVariableReferenceAtPosition()** - カーソル位置の`{{item}}`/`{{item.xxx}}`を検出
2. **findItemSourceDefinition()** - 対応する`withItems`/`withParam`を検索
3. **findContainingStepOrTaskRange()** - カーソル位置を含むステップ/タスクの範囲を特定
4. **findWithItemsOrParamInRange()** - 指定範囲内から`withItems`/`withParam`を検索
5. **parseWithItemsValues()** - `withItems`の値を解析（インライン配列にも対応）
6. **parseItemValue()** - 個別のアイテム値を解析（型判定付き）
7. **extractObjectProperties()** - オブジェクト形式からプロパティ名を抽出
8. **createItemVariableHover()** - ホバー情報のMarkdownを生成

### 動作確認結果

| テストケース | 結果 |
|-------------|------|
| スカラー値 `{{item}}` | ✅ OK |
| オブジェクト `{{item.name}}` | ✅ OK |
| オブジェクト `{{item.count}}` | ✅ OK |
| 数値配列 `{{item}}` | ✅ OK |
| `withParam` パターン | ✅ OK |
| DAG tasks での `{{item.name}}` | ✅ OK |
| DAG tasks での `{{item.count}}` | ✅ OK |
| インライン配列 `[a, b, c]` | ✅ OK |

### 技術的課題と解決策

**課題1**: parameters内の`- name:`がステップとして誤認識される

**解決策**:
- ステップ候補を一時保存する方式に変更
- より浅いインデントの候補が見つかったら更新
- `steps:`セクション検出時に候補を検証
- ステップ（浅いindent）とparameters（深いindent）を正しく区別

**課題2**: 上方向検索でステップより先に`steps:`を見つけてしまう

**解決策**:
- 候補保持方式により、`steps:`検出後に候補のインデントを検証
- `stepCandidateIndent > stepsOrTasksIndent` の条件で正しいステップを判定

### テストカバレッジ

- ✅ `{{item}}` スカラー値の検出
- ✅ `{{item.property}}` プロパティアクセスの検出
- ✅ `withItems` スカラー値配列の解析
- ✅ `withItems` オブジェクト配列の解析
- ✅ `withParam` パラメータ式の解析
- ✅ DAG tasks での動作
- ✅ インライン配列 `[a, b, c]` の解析
- ✅ カーソル位置が範囲外の場合の処理

### ホバー表示内容

- **タイトル**: "Argo Loop Variable"
- **変数説明**: `{{item}}` または `{{item.xxx}}`
- **ソース情報**: `withItems` または `withParam`
- **上コメント**: 定義の上のコメント行
- **値一覧**: withItemsの場合、最大5件の値を表示
- **利用可能プロパティ**: オブジェクト型の場合、プロパティ名のリスト
- **行末コメント**: 定義行の行末コメント
- **定義位置**: 行番号の表示

### サンプルファイル構成

`samples/argo/item-variables.yaml` に3つのワークフロー例を追加:

1. **withItems テスト** - スカラー値、オブジェクト、数値配列
2. **withParam テスト** - ワークフローパラメータ、ステップ出力からの取得
3. **DAG テスト** - DAG tasks での withItems 使用例

### 備考

- デバッグログは本番環境では無効化済み（`DEBUG_ARGO_PARSER = false`）
- すべてのテストケースが正常に動作することを確認
- コンパイルエラーなし、ESLintは競合のためスキップ（worktree特有の問題）
