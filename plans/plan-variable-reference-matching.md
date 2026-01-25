# Argo YAML Parser - 変数参照マッチングの統一

## 目的

`parameter-features.ts`の`findParameterReferenceAtPosition`関数内で10回以上繰り返されている変数参照マッチングパターンを、`findVariableAtOffset`ヘルパー関数を使って統一し、コードの可読性と保守性を向上させる。

## 背景

現在、`findParameterReferenceAtPosition`関数（parameter-features.ts:40-272）では、以下のような同一パターンが10回繰り返されている：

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

## 検出が必要な変数参照パターン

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

## 実装計画

### ステップ1: ヘルパー関数の追加（完了済み）

✅ `utils.ts`に`findVariableAtOffset`関数を追加済み（line 355-376）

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
): { name: string; nameStart: number; nameEnd: number } | undefined
```

✅ `parameter-features.ts`のimportに追加済み（line 34）

### ステップ2: パターン1の置き換え - {{inputs.parameters.xxx}}

**対象**: parameter-features.ts:55-75

**従来のコード**:
```typescript
// パターン1: {{inputs.parameters.パラメータ名}}
const inputsRegex = /\{\{inputs\.parameters\.([\w-]+)\}\}/g;
let match;
while ((match = inputsRegex.exec(line)) !== null) {
    const paramName = match[1];
    const paramStart = match.index + '{{inputs.parameters.'.length;
    const paramEnd = paramStart + paramName.length;

    debugLog('[findParameterReferenceAtPosition] inputs match:', paramName, 'range:', paramStart, '-', paramEnd, 'cursor:', offset);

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
```

**新しいコード**:
```typescript
// パターン1: {{inputs.parameters.パラメータ名}}
const inputsResult = findVariableAtOffset(
    line,
    offset,
    /\{\{inputs\.parameters\.([\w-]+)\}\}/g,
    '{{inputs.parameters.'.length
);
if (inputsResult) {
    debugLog('[findParameterReferenceAtPosition] inputs match:', inputsResult.name, 'range:', inputsResult.nameStart, '-', inputsResult.nameEnd, 'cursor:', offset);
    return {
        type: 'inputs.parameters',
        parameterName: inputsResult.name,
        range: new vscode.Range(
            position.line, inputsResult.nameStart,
            position.line, inputsResult.nameEnd
        )
    };
}
```

**削減**: 約10行 → 約6行（4行削減）

### ステップ3: パターン2の置き換え - {{inputs.artifacts.xxx}}

**対象**: parameter-features.ts:77-96

同様のパターンで約4行削減

### ステップ4: パターン3の置き換え - {{outputs.parameters.xxx}}

**対象**: parameter-features.ts:98-117

同様のパターンで約4行削減

### ステップ5: パターン4の置き換え - {{steps.xxx.outputs.parameters.yyy}}

**対象**: parameter-features.ts:119-140

**注意**: このパターンは2つのキャプチャグループを持つため、特別な処理が必要

**従来のコード**:
```typescript
const stepsRegex = /\{\{steps\.([\w-]+)\.outputs\.parameters\.([\w-]+)\}\}/g;
while ((match = stepsRegex.exec(line)) !== null) {
    const stepName = match[1];
    const paramName = match[2];
    const paramStart = match.index + '{{steps.'.length + stepName.length + '.outputs.parameters.'.length;
    const paramEnd = paramStart + paramName.length;
    // ...
}
```

**課題**: 現在の`findVariableAtOffset`は単一キャプチャグループのみ対応

**解決策の選択肢**:
1. **オプションA**: 2段階で検索（steps名を先に検索、次にparameter名）
2. **オプションB**: `findVariableAtOffset`を拡張して複数キャプチャグループに対応
3. **オプションC**: このパターンのみ従来のコードを維持

**推奨**: オプションC（単純なパターンのみ統一、複雑なパターンは保持）

### ステップ6-10: 残りのパターンの置き換え

- パターン5 (tasks.outputs.parameters): 複雑なため保持
- パターン6 (outputs.artifacts): 単純なため置き換え（約4行削減）
- パターン7 (steps.outputs.artifacts): 複雑なため保持
- パターン8 (steps.outputs.result): 複雑なため保持
- パターン9 (tasks.outputs.artifacts): 複雑なため保持
- パターン10 (tasks.outputs.result): 複雑なため保持

## 期待される削減効果

### 単純パターン（単一キャプチャグループ）の置き換え

対象パターン:
1. `{{inputs.parameters.xxx}}` - 4行削減
2. `{{inputs.artifacts.xxx}}` - 4行削減
3. `{{outputs.parameters.xxx}}` - 4行削減
4. `{{outputs.artifacts.xxx}}` - 4行削減

**小計**: 約16-20行削減

### 複雑パターンの扱い

複数キャプチャグループを持つパターン（6種類）は、現時点では置き換えを見送る。

理由:
- `findVariableAtOffset`の拡張が必要
- 複雑度が増し、可読性が低下する可能性
- 実装コストに対する削減効果が小さい

## 実装後のテスト計画

### 単体テスト

既存のテストスイート（test/suite/argo/argo-parameter-provider.test.ts）を実行:
- `findParameterReferenceAtPosition` の全パターンテスト
- カーソル位置検出の正確性テスト
- 複数パラメータ参照のテスト

### 統合テスト

サンプルファイルでの動作確認:
- `samples/argo/workflow-parameters.yaml`
- `samples/argo/workflow-artifacts.yaml`

### リグレッションテスト

全テストスイートの実行:
```bash
npm run test
```

## リスク評価

### 低リスク

- 単純なパターン（4種類）の置き換えは安全
- 既存のロジックを関数呼び出しに変更するのみ
- テストカバレッジが十分

### 制限事項

- 複雑なパターン（6種類）は未対応
- 全体の削減効果は当初の期待（80-100行）より小さい（16-20行）

## 実装順序

1. パターン1（inputs.parameters）の置き換え
2. パターン2（inputs.artifacts）の置き換え
3. パターン3（outputs.parameters）の置き換え
4. パターン6（outputs.artifacts）の置き換え
5. コンパイル確認（`npm run compile`）
6. テスト実行（`npm run test`）
7. 動作確認完了

## 次のステップ（オプション）

より大きな削減効果を得るには、以下の拡張を検討:

### オプション拡張: 複数キャプチャグループ対応

`findVariableAtOffset`を拡張して、複数キャプチャグループに対応:

```typescript
export function findVariableAtOffset(
    line: string,
    offset: number,
    pattern: RegExp,
    prefixLength: number | ((match: RegExpExecArray) => number)
): { name: string; nameStart: number; nameEnd: number; captures?: string[] } | undefined {
    let match;
    while ((match = pattern.exec(line)) !== null) {
        const name = match[match.length - 1]; // 最後のキャプチャグループ
        const actualPrefixLength = typeof prefixLength === 'function'
            ? prefixLength(match)
            : prefixLength;
        const nameStart = match.index + actualPrefixLength;
        const nameEnd = nameStart + name.length;

        if (offset >= nameStart && offset <= nameEnd) {
            return {
                name,
                nameStart,
                nameEnd,
                captures: match.slice(1) // 全キャプチャグループ
            };
        }
    }
    return undefined;
}
```

これにより、残り6パターンも統一可能になり、追加で60-80行の削減が見込める。

## まとめ

このリファクタリングにより:
- **現実的な削減**: 約16-20行（parameter-features.tsの約6-8%）
- **保守性向上**: 単純パターンのマッチングロジックが統一される
- **可読性向上**: ビジネスロジック（型やフィールド名）に集中できる
- **低リスク**: 既存のテストで十分カバーされている

段階的なアプローチにより、リスクを最小限に抑えつつ、コード品質を向上できる。
