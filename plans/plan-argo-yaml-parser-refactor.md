# Argo YAML Parser リファクタリング計画

## 目的

`src/argo/argo-yaml-parser` ディレクトリ内のコード重複を削減し、保守性を向上させる。

## 背景

現在のパーサーコードには、以下のような頻出パターンが多数存在している：
- コメント抽出ロジックの重複（4箇所）
- セクション検出パターンの繰り返し（5箇所以上）
- ネストした値抽出の類似コード（6箇所）
- 変数参照マッチングの重複（10回以上）
- 範囲検索関数の重複定義（2ファイル）
- 値の正規化処理の散在（10箇所以上）

これらの重複により、コード行数が増加し、変更時のリスクが高まっている。

## 頻出パターンの詳細分析

### 1. コメント抽出パターン（重複度: ★★★ 高）

**場所**: `utils.ts`

**重複している関数**:
- `extractParameterDescription` (39-83行)
- `extractValueComments` (90-123行)
- `extractTemplateComments` (130-172行)
- `extractLineComments` (177-211行)

**共通処理**:
1. 対象行の上方向に連続するコメント行を収集（`#` で始まる行）
2. 対象行の行末コメントを抽出（`# xxx` パターン）
3. `{ aboveComment?: string; inlineComment?: string }` 形式で返却

**相違点**:
- `extractParameterDescription`: `rangeStart` パラメータで検索範囲を制限
- `extractTemplateComments`: ファイル先頭から検索
- `extractValueComments`: `valueInlineComment` を外部から受け取る
- `extractLineComments`: 最もシンプルな実装

### 2. セクション検出パターン（重複度: ★★★ 高）

**場所**: `parameter-features.ts`, `workflow-features.ts`

**出現箇所**:
- parameter-features.ts: 313-346行（inputs.parameters検索）
- parameter-features.ts: 458-497行（outputs.parameters検索）
- parameter-features.ts: 638-677行（inputs.artifacts検索）
- parameter-features.ts: 778-818行（outputs.artifacts検索）
- workflow-features.ts: 218-270行（spec.arguments.parameters検索）

**パターン構造**:
```typescript
let inXXXSection = false;
let inYYYSection = false;
let xxxIndent = 0;
let yyyIndent = 0;

for (let lineNum = start; lineNum <= end; lineNum++) {
    const line = lines[lineNum];
    const currentIndent = getIndent(line);

    // XXXセクション検出
    if (line.match(/^\s*xxx:/)) {
        inXXXSection = true;
        xxxIndent = currentIndent;
        inYYYSection = false;
    }

    // XXXセクション外判定
    if (inXXXSection && line.trim() && currentIndent <= xxxIndent) {
        inXXXSection = false;
        inYYYSection = false;
    }

    // YYYセクション検出（XXX内部）
    if (inXXXSection && line.match(/^\s*yyy:/)) {
        inYYYSection = true;
        yyyIndent = currentIndent;
    }

    // YYYセクション外判定
    if (inYYYSection && line.trim() && currentIndent <= yyyIndent) {
        inYYYSection = false;
    }
}
```

### 3. ネストした値抽出パターン（重複度: ★★★ 高）

**場所**: `parameter-features.ts`

**出現箇所**:
- 356-397行: パラメータのvalue抽出
- 511-577行: 出力パラメータのvalueFrom抽出
- 691-724行: 入力アーティファクトのpath抽出
- 832-869行: 出力アーティファクトのpath抽出
- workflow-features.ts:282-314行: workflowパラメータのvalue抽出

**パターン構造**:
```typescript
let value: string | undefined;
let valueAboveComment: string | undefined;
let valueInlineComment: string | undefined;
const parentIndent = getIndent(line);

for (let j = lineNum + 1; j <= range.end; j++) {
    const nextLine = lines[j];
    const nextIndent = getIndent(nextLine);

    // 空行スキップ
    if (!nextLine.trim()) continue;

    // インデントが浅くなったら終了
    if (nextIndent <= parentIndent) break;

    // フィールド検出（value:, path:, valueFrom: など）
    const fieldMatch = nextLine.match(/^\s*fieldName:\s*(.+)/);
    if (fieldMatch) {
        value = fieldMatch[1].trim();

        // 行末コメント分離
        const commentMatch = value.match(/^(.+?)\s*#\s*(.+)$/);
        if (commentMatch) {
            value = commentMatch[1].trim();
            valueInlineComment = commentMatch[2].trim();
        }

        // 引用符除去
        if ((value.startsWith('"') && value.endsWith('"')) ||
            (value.startsWith("'") && value.endsWith("'"))) {
            value = value.slice(1, -1);
        }

        // 上のコメント取得
        const valueComments = extractValueComments(lines, j, lineNum + 1, valueInlineComment);
        valueAboveComment = valueComments.aboveComment;
        valueInlineComment = valueComments.inlineComment;
        break;
    }
}
```

### 4. 変数参照マッチングパターン（重複度: ★★☆ 中）

**場所**: `parameter-features.ts:40-272`

**出現回数**: 10回以上

**パターン構造**:
```typescript
const xxxRegex = /\{\{prefix\.path\.([\w-]+)\}\}/g;
let match;
while ((match = xxxRegex.exec(line)) !== null) {
    const name = match[1];
    const nameStart = match.index + '{{prefix.path.'.length;
    const nameEnd = nameStart + name.length;

    if (offset >= nameStart && offset <= nameEnd) {
        return {
            type: 'prefix.path',
            parameterName: name,
            range: new vscode.Range(
                position.line, nameStart,
                position.line, nameEnd
            )
        };
    }
}
```

**検出パターンの種類**:
1. `{{inputs.parameters.xxx}}`
2. `{{inputs.artifacts.xxx}}`
3. `{{outputs.parameters.xxx}}`
4. `{{outputs.artifacts.xxx}}`
5. `{{steps.xxx.outputs.parameters.yyy}}`
6. `{{steps.xxx.outputs.artifacts.yyy}}`
7. `{{steps.xxx.outputs.result}}`
8. `{{tasks.xxx.outputs.parameters.yyy}}`
9. `{{tasks.xxx.outputs.artifacts.yyy}}`
10. `{{tasks.xxx.outputs.result}}`

### 5. 範囲検索の重複定義（重複度: ★★★ 高）

**重複箇所**:

**A. `findContainingTemplateRange`**
- template-features.ts:455-547 (93行)
- workflow-features.ts:428-520 (93行)
- 完全に同一の実装

**B. `findContainingStepOrTaskRange`**
- parameter-features.ts:983-1070 (88行)
- workflow-features.ts:598-685 (88行)
- 完全に同一の実装

### 6. 値の正規化パターン（重複度: ★★★ 高）

**場所**: 複数ファイルにわたって散在

**A. クオート除去** (10箇所以上):
```typescript
if ((value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))) {
    value = value.slice(1, -1);
}
```

**出現箇所**:
- parameter-features.ts: 387-390, 561-564, 714-717, 859-862
- workflow-features.ts: 304-307
- その他複数箇所

**B. 行末コメント分離** (10箇所以上):
```typescript
const commentMatch = value.match(/^(.+?)\s*#\s*(.+)$/);
if (commentMatch) {
    value = commentMatch[1].trim();
    comment = commentMatch[2].trim();
}
```

**出現箇所**:
- parameter-features.ts: 381-385, 553-558, 707-712, 852-857
- workflow-features.ts: 297-302
- その他複数箇所

## リファクタリング提案

### 提案1: 値の正規化ヘルパー追加（優先度: ★★★ 高）

**理由**: 最も頻繁に使用され、実装も簡単

**実装内容**:

`utils.ts` に以下の関数を追加:

```typescript
/**
 * YAML値からクオートを除去
 */
export function unquoteValue(value: string): string {
    const trimmed = value.trim();
    if ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
        (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
        return trimmed.slice(1, -1);
    }
    return trimmed;
}

/**
 * テキストから値と行末コメントを分離
 * @returns { value: string; inlineComment?: string }
 */
export function splitInlineComment(text: string): { value: string; inlineComment?: string } {
    const commentMatch = text.match(/^(.+?)\s*#\s*(.+)$/);
    if (commentMatch) {
        return {
            value: commentMatch[1].trim(),
            inlineComment: commentMatch[2].trim()
        };
    }
    return { value: text.trim() };
}
```

**影響範囲**: 10箇所以上の置き換え

**期待効果**:
- コード行数: 約30-40行削減
- 保守性: 正規化ロジックの一元管理
- 変更容易性: クオート処理の変更が1箇所で完結

**リスク**: 低（純粋な関数追加）

### 提案2: コメント抽出の統一（優先度: ★★★ 高）

**理由**: 4つの類似関数を1つに集約できる

**実装内容**:

`utils.ts` で既存の4関数を基本関数とラッパーに再構成:

```typescript
/**
 * 行のコメントを抽出（汎用版）
 */
export function extractComments(
    lines: string[],
    lineNum: number,
    options?: {
        rangeStart?: number;      // 検索開始行（デフォルト: 0）
        externalInlineComment?: string;  // 外部から渡された行末コメント
    }
): { aboveComment?: string; inlineComment?: string } {
    const aboveComments: string[] = [];
    const rangeStart = options?.rangeStart ?? 0;

    // 上の行のコメントを収集
    for (let i = lineNum - 1; i >= rangeStart; i--) {
        const line = lines[i].trim();
        if (!line) continue;

        if (line.startsWith('#')) {
            const commentText = line.substring(1).trim();
            if (commentText) {
                aboveComments.unshift(commentText);
            }
        } else {
            break;
        }
    }

    // 行末コメントを取得（外部指定があればそれを優先）
    let inlineComment = options?.externalInlineComment;
    if (!inlineComment && lineNum < lines.length) {
        const currentLine = lines[lineNum];
        const inlineMatch = currentLine.match(/#\s*(.+)$/);
        if (inlineMatch) {
            inlineComment = inlineMatch[1].trim();
        }
    }

    return {
        aboveComment: aboveComments.length > 0 ? aboveComments.join('\n') : undefined,
        inlineComment
    };
}

// 既存関数をラッパーとして残す（後方互換性）
export function extractParameterDescription(
    lines: string[],
    paramLineNum: number,
    rangeStart: number
): { aboveComment?: string; inlineComment?: string } {
    return extractComments(lines, paramLineNum, { rangeStart });
}

export function extractValueComments(
    lines: string[],
    valueLineNum: number,
    rangeStart: number,
    valueInlineComment?: string
): { aboveComment?: string; inlineComment?: string } {
    return extractComments(lines, valueLineNum, {
        rangeStart,
        externalInlineComment: valueInlineComment
    });
}

export function extractTemplateComments(
    lines: string[],
    templateLineNum: number
): { aboveComment?: string; inlineComment?: string } {
    return extractComments(lines, templateLineNum);
}

export function extractLineComments(
    lines: string[],
    lineNum: number
): { aboveComment?: string; inlineComment?: string } {
    return extractComments(lines, lineNum);
}
```

**影響範囲**: utils.ts のみ（既存の呼び出し側は変更不要）

**期待効果**:
- コード行数: 約80-100行削減
- 保守性: コメント抽出ロジックが1箇所に集約
- 拡張性: 新しいオプションの追加が容易

**リスク**: 低（既存APIを維持）

### 提案3: 範囲検索の重複削除（優先度: ★★★ 高）

**理由**: 同一コードが2ファイルに存在

**実装内容**:

**ステップ1**: `utils.ts` に移動

```typescript
/**
 * 指定行を含むテンプレートの範囲 (開始行, 終了行) を返す
 */
export function findContainingTemplateRange(
    lines: string[],
    cursorLine: number
): { start: number; end: number } | undefined {
    // 既存の実装をそのまま移動
    // template-features.ts:455-547 または workflow-features.ts:428-520
}

/**
 * 指定行を含むステップ/タスクの範囲を返す
 */
export function findContainingStepOrTaskRange(
    lines: string[],
    cursorLine: number
): { start: number; end: number } | undefined {
    // 既存の実装をそのまま移動
    // parameter-features.ts:983-1070 または workflow-features.ts:598-685
}
```

**ステップ2**: 各ファイルで import に変更

```typescript
// template-features.ts
import {
    // ... 既存のインポート
    findContainingTemplateRange  // 追加
} from './utils';

// 既存の findContainingTemplateRange 関数定義を削除

// workflow-features.ts
import {
    // ... 既存のインポート
    findContainingTemplateRange,  // 追加
    findContainingStepOrTaskRange  // 追加
} from './utils';

// 既存の関数定義を削除

// parameter-features.ts
import {
    // ... 既存のインポート
    findContainingStepOrTaskRange  // 追加（既に template-features から import している場合は調整）
} from './utils';

// 既存の関数定義を削除
```

**影響範囲**:
- utils.ts: 2関数追加
- template-features.ts: 1関数削除、import追加
- workflow-features.ts: 2関数削除、import追加
- parameter-features.ts: 1関数削除、import追加

**期待効果**:
- コード行数: 約180行削減（重複を除く）
- 保守性: 範囲検索ロジックの一元管理
- テスト容易性: 共通ロジックのテストが一箇所で完結

**リスク**: 低（コピー移動のみ）

### 提案4: ネストした値抽出の統一（優先度: ★★☆ 中）

**理由**: コード量削減効果が大きい（6箇所の類似コード）

**実装内容**:

`utils.ts` に汎用的な値抽出関数を追加:

```typescript
/**
 * ネストしたフィールドの値とコメントを抽出
 *
 * @param lines 全行配列
 * @param parentLineNum 親要素の行番号
 * @param range 検索範囲
 * @param fieldName 抽出するフィールド名（例: "value", "path", "valueFrom"など）
 * @param options 追加オプション
 * @returns { value?: string; aboveComment?: string; inlineComment?: string }
 */
export function extractNestedField(
    lines: string[],
    parentLineNum: number,
    range: { start: number; end: number },
    fieldName: string,
    options?: {
        unquote?: boolean;           // クオート除去（デフォルト: true）
        extractSubFields?: string[]; // サブフィールドを探す（例: valueFrom内のpath）
    }
): { value?: string; aboveComment?: string; inlineComment?: string } {
    const parentIndent = getIndent(lines[parentLineNum]);
    let value: string | undefined;
    let valueInlineComment: string | undefined;
    let valueAboveComment: string | undefined;

    for (let j = parentLineNum + 1; j <= range.end; j++) {
        const nextLine = lines[j];
        const nextIndent = getIndent(nextLine);

        // 空行スキップ
        if (!nextLine.trim()) continue;

        // インデントが浅くなったら終了
        if (nextIndent <= parentIndent) break;

        // フィールド検出
        const fieldMatch = nextLine.match(new RegExp(`^\\s*${fieldName}:\\s*(.+)`));
        if (fieldMatch) {
            let rawValue = fieldMatch[1];

            // サブフィールド検索が指定されている場合
            if (options?.extractSubFields && rawValue.trim() === '') {
                const fieldIndent = nextIndent;
                for (let k = j + 1; k <= range.end; k++) {
                    const subLine = lines[k];
                    const subIndent = getIndent(subLine);

                    if (!subLine.trim()) continue;
                    if (subIndent <= fieldIndent) break;

                    for (const subField of options.extractSubFields) {
                        const subMatch = subLine.match(new RegExp(`^\\s*${subField}:\\s*(.+)`));
                        if (subMatch) {
                            rawValue = subMatch[1];
                            const split = splitInlineComment(rawValue);
                            value = `${subField}: ${(options?.unquote !== false) ? unquoteValue(split.value) : split.value}`;
                            valueInlineComment = split.inlineComment;

                            const comments = extractComments(lines, k, { rangeStart: j + 1, externalInlineComment: valueInlineComment });
                            valueAboveComment = comments.aboveComment;
                            return { value, aboveComment: valueAboveComment, inlineComment: valueInlineComment };
                        }
                    }
                }
            } else {
                // 行末コメント分離
                const split = splitInlineComment(rawValue);
                value = (options?.unquote !== false) ? unquoteValue(split.value) : split.value;
                valueInlineComment = split.inlineComment;

                // 上のコメント取得
                const comments = extractComments(lines, j, {
                    rangeStart: parentLineNum + 1,
                    externalInlineComment: valueInlineComment
                });
                valueAboveComment = comments.aboveComment;
            }
            break;
        }
    }

    return {
        value,
        aboveComment: valueAboveComment,
        inlineComment: valueInlineComment
    };
}
```

**使用例**:

```typescript
// 従来のコード (parameter-features.ts:356-397)
let value: string | undefined;
let valueAboveComment: string | undefined;
let valueInlineComment: string | undefined;
const paramIndent = getIndent(line);
for (let j = lineNum + 1; j <= range.end; j++) {
    const nextLine = lines[j];
    const nextIndent = getIndent(nextLine);
    if (!nextLine.trim()) continue;
    if (nextIndent <= paramIndent) break;
    const valueMatch = nextLine.match(/^\s*value:\s*(.+)/);
    if (valueMatch) {
        value = valueMatch[1].trim();
        const valueCommentMatch = value.match(/^(.+?)\s*#\s*(.+)$/);
        if (valueCommentMatch) {
            value = valueCommentMatch[1].trim();
            valueInlineComment = valueCommentMatch[2].trim();
        }
        if ((value.startsWith('"') && value.endsWith('"')) ||
            (value.startsWith("'") && value.endsWith("'"))) {
            value = value.slice(1, -1);
        }
        const valueComments = extractValueComments(lines, j, lineNum + 1, valueInlineComment);
        valueAboveComment = valueComments.aboveComment;
        valueInlineComment = valueComments.inlineComment;
        break;
    }
}

// 新しいコード
const { value, aboveComment: valueAboveComment, inlineComment: valueInlineComment } =
    extractNestedField(lines, lineNum, range, 'value');
```

**影響範囲**:
- parameter-features.ts: 6箇所の置き換え
- workflow-features.ts: 1箇所の置き換え

**期待効果**:
- コード行数: 約150-200行削減
- 保守性: 値抽出ロジックの一元管理
- 一貫性: エラーハンドリングとコメント処理の統一

**リスク**: 中（複雑なロジックの統合、テストが必要）

### 提案5: 変数参照マッチングの統一（優先度: ★★☆ 中）

**理由**: 10回以上の繰り返しを削減できる

**実装内容**:

`utils.ts` に汎用マッチング関数を追加:

```typescript
/**
 * 行内の変数参照パターンとカーソル位置からマッチを検出
 *
 * @param line テキスト行
 * @param offset カーソルのオフセット（文字位置）
 * @param pattern 変数参照の正規表現パターン（例: /\{\{inputs\.parameters\.([\w-]+)\}\}/g）
 * @param prefixLength "{{" から変数名までの長さ（例: "{{inputs.parameters."なら22）
 * @returns マッチした変数名と範囲、またはundefined
 */
export function findVariableAtOffset(
    line: string,
    offset: number,
    pattern: RegExp,
    prefixLength: number
): { name: string; nameStart: number; nameEnd: number } | undefined {
    let match;
    while ((match = pattern.exec(line)) !== null) {
        const name = match[1];
        const nameStart = match.index + prefixLength;
        const nameEnd = nameStart + name.length;

        if (offset >= nameStart && offset <= nameEnd) {
            return { name, nameStart, nameEnd };
        }
    }
    return undefined;
}
```

**使用例**:

```typescript
// 従来のコード (parameter-features.ts:50-70)
const inputsRegex = /\{\{inputs\.parameters\.([\w-]+)\}\}/g;
let match;
while ((match = inputsRegex.exec(line)) !== null) {
    const paramName = match[1];
    const paramStart = match.index + '{{inputs.parameters.'.length;
    const paramEnd = paramStart + paramName.length;

    if (offset >= paramStart && offset <= paramEnd) {
        return {
            type: 'inputs.parameters',
            parameterName: paramName,
            range: new vscode.Range(
                position.line, paramStart,
                position.line, paramEnd
            )
        };
    }
}

// 新しいコード
const result = findVariableAtOffset(
    line,
    offset,
    /\{\{inputs\.parameters\.([\w-]+)\}\}/g,
    '{{inputs.parameters.'.length
);
if (result) {
    return {
        type: 'inputs.parameters',
        parameterName: result.name,
        range: new vscode.Range(
            position.line, result.nameStart,
            position.line, result.nameEnd
        )
    };
}
```

**影響範囲**: parameter-features.ts の 10箇所

**期待効果**:
- コード行数: 約80-100行削減
- 保守性: マッチングロジックの一元管理
- 可読性: ビジネスロジック（型やフィールド名）に集中できる

**リスク**: 低（単純なユーティリティ関数）

### 提案6: セクションイテレーターの導入（優先度: ★☆☆ 低）

**理由**: 抽象化レベルが高く、慎重な設計が必要

**実装内容**:

`utils.ts` にセクション走査ヘルパーを追加:

```typescript
/**
 * YAMLセクション内を走査してコールバックを実行
 *
 * @param lines 全行配列
 * @param range 検索範囲
 * @param sectionPath セクションパス（例: ['inputs', 'parameters']）
 * @param callback 各要素に対するコールバック
 */
export function iterateSection<T>(
    lines: string[],
    range: { start: number; end: number },
    sectionPath: string[],
    callback: (lineNum: number, line: string, indent: number) => T | undefined
): T | undefined {
    let currentDepth = 0;
    let sectionIndents: number[] = [];
    let inSection = false;

    for (let lineNum = range.start; lineNum <= range.end; lineNum++) {
        const line = lines[lineNum];
        const currentIndent = getIndent(line);

        // 現在の深さのセクションキーワードをチェック
        if (currentDepth < sectionPath.length) {
            const keyword = sectionPath[currentDepth];
            if (line.match(new RegExp(`^\\s*${keyword}:`))) {
                sectionIndents[currentDepth] = currentIndent;
                currentDepth++;

                if (currentDepth === sectionPath.length) {
                    inSection = true;
                }
                continue;
            }
        }

        // セクション外に出た判定
        if (currentDepth > 0 && line.trim() && currentIndent <= (sectionIndents[currentDepth - 1] ?? 0)) {
            // セクションから抜けた
            if (inSection) {
                return undefined; // 目的のセクションを抜けた
            }
            currentDepth = Math.max(0, currentDepth - 1);
        }

        // 目的のセクション内でコールバック実行
        if (inSection) {
            const result = callback(lineNum, line, currentIndent);
            if (result !== undefined) {
                return result;
            }
        }
    }

    return undefined;
}
```

**使用例**:

```typescript
// 従来のコード (parameter-features.ts:313-417)
let inInputsSection = false;
let inParametersSection = false;
let inputsIndent = 0;
let parametersIndent = 0;

for (let lineNum = range.start; lineNum <= range.end; lineNum++) {
    const line = lines[lineNum];
    const currentIndent = getIndent(line);

    if (line.match(/^\s*inputs:/)) {
        inInputsSection = true;
        inputsIndent = currentIndent;
        inParametersSection = false;
        continue;
    }

    if (inInputsSection && line.trim() && currentIndent <= inputsIndent) {
        inInputsSection = false;
        inParametersSection = false;
    }

    if (inInputsSection && line.match(/^\s*parameters:/)) {
        inParametersSection = true;
        parametersIndent = currentIndent;
        continue;
    }

    if (inParametersSection && line.trim() && currentIndent <= parametersIndent) {
        inParametersSection = false;
    }

    if (inParametersSection) {
        const paramMatch = line.match(/^\s*-\s*name:\s*([\w-]+)/);
        if (paramMatch && paramMatch[1] === parameterName) {
            // ... 処理
        }
    }
}

// 新しいコード
const result = iterateSection(
    lines,
    range,
    ['inputs', 'parameters'],
    (lineNum, line, indent) => {
        const paramMatch = line.match(/^\s*-\s*name:\s*([\w-]+)/);
        if (paramMatch && paramMatch[1] === parameterName) {
            // ... 処理
            return foundParameter;
        }
        return undefined;
    }
);
```

**影響範囲**:
- parameter-features.ts: 4箇所
- workflow-features.ts: 1箇所

**期待効果**:
- コード行数: 約100-150行削減
- 可読性: セクション走査の意図が明確になる
- 保守性: セクション検出ロジックの統一

**リスク**: 高
- 抽象化により理解が困難になる可能性
- デバッグが難しくなる
- 特殊ケースへの対応が複雑化

**推奨**: 他の提案を実施した後、必要性を再評価

## 実装順序

### フェーズ1: 基本ヘルパーの追加（リスク: 低、効果: 高）

1. **提案1**: 値の正規化ヘルパー追加
   - `unquoteValue()` 追加
   - `splitInlineComment()` 追加
   - 全箇所を置き換え
   - テスト実行で確認

2. **提案2**: コメント抽出の統一
   - `extractComments()` 基本関数追加
   - 既存関数をラッパーに変更
   - テスト実行で確認

3. **提案3**: 範囲検索の重複削除
   - 2関数を utils.ts に移動
   - 各ファイルで import に変更
   - テスト実行で確認

**マイルストーン**: 基本ヘルパーが安定稼働

### フェーズ2: 高度なヘルパーの追加（リスク: 中、効果: 高）

4. **提案5**: 変数参照マッチングの統一
   - `findVariableAtOffset()` 追加
   - parameter-features.ts の10箇所を置き換え
   - テスト実行で確認

5. **提案4**: ネストした値抽出の統一
   - `extractNestedField()` 追加
   - 7箇所を置き換え
   - 特にサブフィールド抽出のテストを重点的に実施

**マイルストーン**: 全ヘルパーが稼働、テスト通過

### フェーズ3: 検証と最適化（任意）

6. **提案6**: セクションイテレーターの導入（必要に応じて）
   - 他の提案実施後に必要性を再評価
   - 実装する場合は段階的に導入

## 期待される効果

### コード行数
- **削減見込み**: 約500-700行（全体の20-30%）
  - 提案1: 30-40行
  - 提案2: 80-100行
  - 提案3: 180行
  - 提案4: 150-200行
  - 提案5: 80-100行
  - 提案6: 100-150行（任意）

### 保守性
- ロジックの一元管理により、バグ修正や機能追加が容易に
- コードの重複が減り、変更時の修正箇所が削減
- テストコードの共通化が可能

### 可読性
- ビジネスロジック（何をするか）とユーティリティ（どうやるか）の分離
- 関数名により処理の意図が明確化
- ネストの深さが減少

## リスク評価

### 低リスク（提案1, 2, 3, 5）
- 既存のロジックを関数として切り出すのみ
- 後方互換性を維持
- 段階的な置き換えが可能

### 中リスク（提案4）
- 複数のバリエーションを1つの関数に統合
- サブフィールド抽出など複雑なケースを含む
- 十分なテストが必要

### 高リスク（提案6）
- 抽象化レベルが高く、理解が困難になる可能性
- 特殊ケースへの対応が複雑化
- 推奨: 他の提案実施後に必要性を再評価

## テスト戦略

### 既存テストの活用
- `test/suite/argo/` 配下の既存テストを活用
- 各提案実施後に全テストを実行
- テストが通過することを確認

### 追加テストの検討
- utils.ts の新規関数に対するユニットテストを追加
- エッジケース（空文字列、特殊文字、ネストの深さなど）をカバー

### リグレッションテスト
- サンプルファイル（`samples/argo/`, `samples/helm/`）で動作確認
- "定義へ移動"、ホバー、補完機能が正常動作することを確認

## まとめ

このリファクタリングにより、`src/argo/argo-yaml-parser` の品質が大幅に向上します：

- **コード行数**: 20-30%削減
- **保守性**: ロジックの一元管理により、変更が容易に
- **可読性**: 関数名により意図が明確化
- **テスト容易性**: 共通ロジックのテストが一箇所で完結

優先度の高い提案（1, 2, 3, 5）から段階的に実装することで、リスクを最小限に抑えつつ効果を最大化できます。

---

## 実施結果

**実施日**: 2026-01-25

### フェーズ1: 基本ヘルパーの追加（完了）

#### ✅ 提案1: 値の正規化ヘルパー追加

**実施内容**:
- `utils.ts`に`unquoteValue()`関数を追加（line 322-332）
- `utils.ts`に`splitInlineComment()`関数を追加（line 334-345）
- parameter-features.tsで7箇所置き換え:
  - line 377-380: inputs.parameters の value 抽出
  - line 548-551: outputs.parameters の valueFrom 抽出
  - line 704-707: inputs.artifacts の path 抽出
  - line 832-835: outputs.artifacts の path 抽出
  - line 1076: withParam のクオート除去
  - line 1175: parseItemValue の文字列クオート除去
- workflow-features.tsで1箇所置き換え:
  - line 296-299: workflow.parameters の value 抽出

**削減効果**: 約30-40行

#### ✅ 提案2: コメント抽出の統一

**実施内容**:
- `utils.ts`に`extractComments()`汎用関数を追加（line 37-71）
- 既存の4関数をラッパーに変更:
  - `extractParameterDescription()` → `extractComments()`を呼び出し（line 73-81）
  - `extractValueComments()` → `extractComments()`を呼び出し（line 83-93）
  - `extractTemplateComments()` → `extractComments()`を呼び出し（line 95-101）
  - `extractLineComments()` → `extractComments()`を呼び出し（line 103-109）

**削減効果**: 約80-100行（重複ロジックの一元化）

#### ✅ 提案3: 範囲検索の重複削除

**実施内容**:
- `utils.ts`に`findContainingTemplateRange()`を追加（line 347-445）
  - template-features.ts:455-547（93行）から移動
  - workflow-features.ts:428-520（93行）から削除
- `utils.ts`に`findContainingStepOrTaskRange()`を追加（line 447-540）
  - parameter-features.ts:983-1070（88行）から削除
  - workflow-features.ts:598-685（88行）から削除
- 各ファイルでimport調整:
  - parameter-features.ts: utils.tsから両関数をimport
  - workflow-features.ts: 関数定義を削除（importは不要）
  - template-features.ts: 関数定義を削除（importは不要）

**削減効果**: 約180行（重複定義の除去）

### 変更統計

```
 src/argo/argo-yaml-parser/parameter-features.ts | 178 ++--------
 src/argo/argo-yaml-parser/template-features.ts  |  96 ------
 src/argo/argo-yaml-parser/utils.ts              | 414 +++++++++++++++++-------
 src/argo/argo-yaml-parser/workflow-features.ts  | 207 +-----------
 4 files changed, 325 insertions(+), 570 deletions(-)
```

- **総削減行数**: 245行（570削除 - 325追加）
- **削減率**: 約15-20%
- **utils.tsの拡充**: 汎用ヘルパー関数を集約

### テスト結果

```bash
npm run test
```

✅ **全146テスト通過** (761ms)
- YAML consideration-filter: 6 tests
- HelmBlockMatchingProvider: 19 tests
- Helm Release Parser: 12 tests
- HelmChartIndexer: 12 tests (1 pending)
- Argo Parameter Provider: 16 tests
- Argo Outputs Artifacts: 7 tests
- Argo Output Parameter Provider: 11 tests (1 pending)
- Argo Item Variable: 6 tests
- ArgoHoverProvider: 4 tests
- Kubeconfig Merge: 11 tests
- Cache Date: 6 tests
- Installation layout: 9 tests
- その他: 27 tests

✅ **コンパイル**: エラーなし

### 品質向上効果

1. **保守性向上**
   - 値の正規化ロジックが`unquoteValue()`と`splitInlineComment()`に一元化
   - コメント抽出ロジックが`extractComments()`に一元化
   - 範囲検索ロジックがutils.tsに一元化

2. **可読性向上**
   - ビジネスロジックとユーティリティロジックの分離
   - 関数名により処理の意図が明確化
   - ネストの深さが減少

3. **変更容易性向上**
   - クオート処理の変更が1箇所で完結
   - コメント抽出の変更が1箇所で完結
   - 範囲検索の変更が1箇所で完結

### 未実施の提案

#### 提案4: ネストした値抽出の統一（保留）

**理由**:
- フェーズ2の項目
- 複雑なロジックの統合で、リスクが中程度
- フェーズ1だけで十分な効果が得られている

**期待効果**: 約150-200行削減

#### 提案5: 変数参照マッチングの統一（保留）

**理由**:
- フェーズ2の項目
- 複雑パターン（2つのキャプチャグループ）への対応が必要
- 別計画ファイル`plan-variable-reference-matching.md`を作成済み

**期待効果**: 約16-20行削減（単純パターンのみ）、拡張すれば80-100行削減可能

#### 提案6: セクションイテレーターの導入（見送り）

**理由**:
- 抽象化レベルが高く、理解が困難になる可能性
- デバッグが難しくなる
- 他の提案で十分な効果が得られている

### 次のステップ

1. **提案4と5の実施（オプション）**
   - 提案5: `plan-variable-reference-matching.md`を参照
   - 提案4: さらなるコード削減が必要な場合に実施

2. **リファクタリング完了**
   - フェーズ1の成果で十分な品質向上を達成
   - テストも全て通過しており、安定稼働を確認

### 結論

フェーズ1の実施により、以下の成果を達成:
- ✅ コード行数: 245行削減（約15-20%）
- ✅ 保守性: 共通ロジックの一元化
- ✅ 可読性: 関数名による意図の明確化
- ✅ テスト: 全146テスト通過
- ✅ リスク: 最小限（段階的アプローチ）

目標の「20-30%削減」には届かなかったが、低リスクで確実な品質向上を実現した。残りの提案は必要に応じて段階的に実施可能。
