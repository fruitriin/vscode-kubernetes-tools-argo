import * as assert from 'assert';
import * as vscode from 'vscode';
import * as path from 'path';
import {
    findParameterReferenceAtPosition,
    findOutputParameterDefinitionInTemplate
} from '../../../src/argo/argo-yaml-parser';

suite('Argo Output Parameter Provider Test Suite', () => {

    suite('findParameterReferenceAtPosition for outputs', () => {
        test('should detect output parameter reference at cursor position', async function() {
            this.timeout(5000);

            const content = `
apiVersion: argoproj.io/v1alpha1
kind: Workflow
spec:
  templates:
    - name: generate-output
      outputs:
        parameters:
          - name: result
            valueFrom:
              path: /tmp/result.txt
      script:
        source: |
          echo "Result: {{outputs.parameters.result}}"
`;
            const document = await vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });

            // "{{outputs.parameters.result}}" の "result" 部分の位置
            const text = document.getText();
            const paramRefStart = text.indexOf('{{outputs.parameters.result}}');
            const resultStart = paramRefStart + '{{outputs.parameters.'.length;
            const position = document.positionAt(resultStart + 3); // "result" の中間位置

            const ref = findParameterReferenceAtPosition(document, position);

            assert.ok(ref, 'Should detect output parameter reference');
            assert.strictEqual(ref.type, 'outputs.parameters');
            assert.strictEqual(ref.parameterName, 'result');
        });

        test('should return undefined when cursor is outside parameter name', async function() {
            this.timeout(5000);

            const content = `
apiVersion: argoproj.io/v1alpha1
kind: Workflow
spec:
  templates:
    - name: generate-output
      script:
        source: |
          echo "{{outputs.parameters.result}}"
`;
            const document = await vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });

            // "{{" の位置（パラメータ名の外）
            const text = document.getText();
            const paramRefStart = text.indexOf('{{outputs.parameters.result}}');
            const position = document.positionAt(paramRefStart + 1);

            const ref = findParameterReferenceAtPosition(document, position);

            assert.strictEqual(ref, undefined, 'Should return undefined when outside parameter name');
        });

        test('should detect output parameter reference at start of parameter name', async function() {
            this.timeout(5000);

            const content = `
apiVersion: argoproj.io/v1alpha1
kind: Workflow
spec:
  templates:
    - name: generate-output
      script:
        source: |
          echo "{{outputs.parameters.status}}"
`;
            const document = await vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });

            // "status" の先頭位置
            const text = document.getText();
            const paramRefStart = text.indexOf('{{outputs.parameters.status}}');
            const statusStart = paramRefStart + '{{outputs.parameters.'.length;
            const position = document.positionAt(statusStart);

            const ref = findParameterReferenceAtPosition(document, position);

            assert.ok(ref, 'Should detect at start of parameter name');
            assert.strictEqual(ref.parameterName, 'status');
        });

        test('should detect output parameter reference at end of parameter name', async function() {
            this.timeout(5000);

            const content = `
apiVersion: argoproj.io/v1alpha1
kind: Workflow
spec:
  templates:
    - name: generate-output
      script:
        source: |
          echo "{{outputs.parameters.status}}"
`;
            const document = await vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });

            // "status" の末尾位置
            const text = document.getText();
            const paramRefStart = text.indexOf('{{outputs.parameters.status}}');
            const statusStart = paramRefStart + '{{outputs.parameters.'.length;
            const position = document.positionAt(statusStart + 'status'.length);

            const ref = findParameterReferenceAtPosition(document, position);

            assert.ok(ref, 'Should detect at end of parameter name');
            assert.strictEqual(ref.parameterName, 'status');
        });

        test('should handle multiple output parameter references on same line', async function() {
            this.timeout(5000);

            const content = `
apiVersion: argoproj.io/v1alpha1
kind: Workflow
spec:
  templates:
    - name: generate-output
      script:
        source: |
          echo "{{outputs.parameters.first}} and {{outputs.parameters.second}}"
`;
            const document = await vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });

            const text = document.getText();

            // 最初のパラメータ "first"
            const firstStart = text.indexOf('{{outputs.parameters.first}}') + '{{outputs.parameters.'.length;
            const firstPos = document.positionAt(firstStart + 2);
            const firstRef = findParameterReferenceAtPosition(document, firstPos);

            assert.ok(firstRef, 'Should detect first parameter');
            assert.strictEqual(firstRef.parameterName, 'first');

            // 2番目のパラメータ "second"
            const secondStart = text.indexOf('{{outputs.parameters.second}}') + '{{outputs.parameters.'.length;
            const secondPos = document.positionAt(secondStart + 2);
            const secondRef = findParameterReferenceAtPosition(document, secondPos);

            assert.ok(secondRef, 'Should detect second parameter');
            assert.strictEqual(secondRef.parameterName, 'second');
        });
    });

    suite('findOutputParameterDefinitionInTemplate', () => {
        test('should find output parameter definition in same template', async function() {
            this.timeout(5000);

            const content = `
apiVersion: argoproj.io/v1alpha1
kind: Workflow
spec:
  templates:
    - name: generate-output
      outputs:
        parameters:
          - name: result
            valueFrom:
              path: /tmp/result.txt
      script:
        source: |
          echo "Result: {{outputs.parameters.result}}"
`;
            const document = await vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });

            // パラメータ参照の位置
            const text = document.getText();
            const paramRefStart = text.indexOf('{{outputs.parameters.result}}');
            const position = document.positionAt(paramRefStart);

            const definition = findOutputParameterDefinitionInTemplate(document, position, 'result');

            assert.ok(definition, 'Should find output parameter definition');
            assert.strictEqual(definition.name, 'result');
            assert.ok(definition.value?.includes('path'), 'Should include valueFrom path');
        });

        test('should return undefined when output parameter is not defined', async function() {
            this.timeout(5000);

            const content = `
apiVersion: argoproj.io/v1alpha1
kind: Workflow
spec:
  templates:
    - name: generate-output
      outputs:
        parameters:
          - name: result
            valueFrom:
              path: /tmp/result.txt
      script:
        source: |
          echo "{{outputs.parameters.undefined_param}}"
`;
            const document = await vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });

            // パラメータ参照の位置
            const text = document.getText();
            const paramRefStart = text.indexOf('{{outputs.parameters.undefined_param}}');
            const position = document.positionAt(paramRefStart);

            const definition = findOutputParameterDefinitionInTemplate(document, position, 'undefined_param');

            assert.strictEqual(definition, undefined, 'Should return undefined for non-existent parameter');
        });

        test('should not find output parameter from different template', async function() {
            this.timeout(5000);

            const content = `
apiVersion: argoproj.io/v1alpha1
kind: Workflow
spec:
  templates:
    - name: template-a
      outputs:
        parameters:
          - name: output-a
            valueFrom:
              path: /tmp/a.txt
      script:
        source: echo "a"
    - name: template-b
      outputs:
        parameters:
          - name: output-b
            valueFrom:
              path: /tmp/b.txt
      script:
        source: |
          echo "{{outputs.parameters.output-a}}"
`;
            const document = await vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });

            // template-b 内のパラメータ参照位置
            const text = document.getText();
            const templateBStart = text.indexOf('- name: template-b');
            const paramRefStart = text.indexOf('{{outputs.parameters.output-a}}', templateBStart);
            const position = document.positionAt(paramRefStart);

            // template-b 内で output-a を探す（template-b には output-b しかない）
            const definition = findOutputParameterDefinitionInTemplate(document, position, 'output-a');

            assert.strictEqual(definition, undefined, 'Should not find output parameter from different template');
        });

        test('should extract above and inline comments from output parameter', async function() {
            this.timeout(5000);

            const content = `
apiVersion: argoproj.io/v1alpha1
kind: Workflow
spec:
  templates:
    - name: generate-output
      outputs:
        parameters:
          # 計算結果を出力
          - name: result  # メイン出力パラメータ
            valueFrom:
              path: /tmp/result.txt
      script:
        source: |
          echo "{{outputs.parameters.result}}"
`;
            const document = await vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });

            const text = document.getText();
            const paramRefStart = text.indexOf('{{outputs.parameters.result}}');
            const position = document.positionAt(paramRefStart);

            const definition = findOutputParameterDefinitionInTemplate(document, position, 'result');

            assert.ok(definition, 'Should find output parameter definition');
            assert.strictEqual(definition.aboveComment, '計算結果を出力');
            assert.strictEqual(definition.inlineComment, 'メイン出力パラメータ');
        });

        test('should extract valueFrom with path', async function() {
            this.timeout(5000);

            const content = `
apiVersion: argoproj.io/v1alpha1
kind: Workflow
spec:
  templates:
    - name: generate-output
      outputs:
        parameters:
          - name: result
            valueFrom:
              path: /tmp/result.txt
      script:
        source: |
          echo "{{outputs.parameters.result}}"
`;
            const document = await vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });

            const text = document.getText();
            const paramRefStart = text.indexOf('{{outputs.parameters.result}}');
            const position = document.positionAt(paramRefStart);

            const definition = findOutputParameterDefinitionInTemplate(document, position, 'result');

            assert.ok(definition, 'Should find output parameter definition');
            assert.strictEqual(definition.value, 'path: /tmp/result.txt');
        });

        test('should extract valueFrom with expression', async function() {
            this.timeout(5000);

            const content = `
apiVersion: argoproj.io/v1alpha1
kind: Workflow
spec:
  templates:
    - name: generate-output
      outputs:
        parameters:
          - name: result
            valueFrom:
              expression: "steps.previous.outputs.result"
      script:
        source: |
          echo "{{outputs.parameters.result}}"
`;
            const document = await vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });

            const text = document.getText();
            const paramRefStart = text.indexOf('{{outputs.parameters.result}}');
            const position = document.positionAt(paramRefStart);

            const definition = findOutputParameterDefinitionInTemplate(document, position, 'result');

            assert.ok(definition, 'Should find output parameter definition');
            assert.ok(definition.value?.includes('expression'), 'Should include valueFrom expression');
        });

        test('should extract valueFrom with default', async function() {
            this.timeout(5000);

            const content = `
apiVersion: argoproj.io/v1alpha1
kind: Workflow
spec:
  templates:
    - name: generate-output
      outputs:
        parameters:
          - name: result
            valueFrom:
              default: "default-value"
      script:
        source: |
          echo "{{outputs.parameters.result}}"
`;
            const document = await vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });

            const text = document.getText();
            const paramRefStart = text.indexOf('{{outputs.parameters.result}}');
            const position = document.positionAt(paramRefStart);

            const definition = findOutputParameterDefinitionInTemplate(document, position, 'result');

            assert.ok(definition, 'Should find output parameter definition');
            assert.strictEqual(definition.value, 'default: default-value');
        });
    });

    suite('Integration with sample file', () => {
        test('should work with workflow.yaml sample for outputs.parameters', async function() {
            this.timeout(10000);

            const sampleFile = path.resolve(__dirname, '../../../../samples/argo/workflow.yaml');
            const document = await vscode.workspace.openTextDocument(sampleFile);

            // "{{outputs.parameters.result}}" の位置を探す
            const text = document.getText();
            const paramRefMatch = text.indexOf('{{outputs.parameters.result}}');

            if (paramRefMatch === -1) {
                this.skip();
                return;
            }

            // パラメータ参照を検出
            const resultStart = paramRefMatch + '{{outputs.parameters.'.length;
            const position = document.positionAt(resultStart + 3);
            const ref = findParameterReferenceAtPosition(document, position);

            assert.ok(ref, 'Should detect output parameter reference in sample file');
            assert.strictEqual(ref.type, 'outputs.parameters');
            assert.strictEqual(ref.parameterName, 'result');

            // パラメータ定義を検索
            const definition = findOutputParameterDefinitionInTemplate(document, position, 'result');

            assert.ok(definition, 'Should find output parameter definition in sample file');
            assert.strictEqual(definition.name, 'result');
            assert.ok(definition.value?.includes('path'), 'Should have valueFrom path');
            // コメントも確認
            assert.ok(definition.aboveComment?.includes('計算結果'), 'Should have above comment');
            assert.ok(definition.inlineComment?.includes('メイン出力'), 'Should have inline comment');
        });

        test('should find status output parameter in sample file', async function() {
            this.timeout(10000);

            const sampleFile = path.resolve(__dirname, '../../../../samples/argo/workflow.yaml');
            const document = await vscode.workspace.openTextDocument(sampleFile);

            const text = document.getText();
            const paramRefMatch = text.indexOf('{{outputs.parameters.status}}');

            if (paramRefMatch === -1) {
                this.skip();
                return;
            }

            const statusStart = paramRefMatch + '{{outputs.parameters.'.length;
            const position = document.positionAt(statusStart);
            const ref = findParameterReferenceAtPosition(document, position);

            assert.ok(ref, 'Should detect status output parameter reference');
            assert.strictEqual(ref.parameterName, 'status');

            const definition = findOutputParameterDefinitionInTemplate(document, position, 'status');

            assert.ok(definition, 'Should find status output parameter definition');
            assert.strictEqual(definition.name, 'status');
        });
    });

    suite('Edge cases', () => {
        test('should handle output parameter name with hyphens', async function() {
            this.timeout(5000);

            const content = `
apiVersion: argoproj.io/v1alpha1
kind: Workflow
spec:
  templates:
    - name: generate-output
      outputs:
        parameters:
          - name: my-output-result
            valueFrom:
              path: /tmp/result.txt
      script:
        source: |
          echo "{{outputs.parameters.my-output-result}}"
`;
            const document = await vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });

            const text = document.getText();
            const paramRefStart = text.indexOf('{{outputs.parameters.my-output-result}}');
            const nameStart = paramRefStart + '{{outputs.parameters.'.length;
            const position = document.positionAt(nameStart + 5);

            const ref = findParameterReferenceAtPosition(document, position);

            assert.ok(ref, 'Should detect output parameter with hyphens');
            assert.strictEqual(ref.parameterName, 'my-output-result');
        });

        test('should handle multi-document YAML for outputs', async function() {
            this.timeout(5000);

            const content = `
apiVersion: argoproj.io/v1alpha1
kind: Workflow
spec:
  templates:
    - name: template-doc1
      outputs:
        parameters:
          - name: doc1-output
            valueFrom:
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
        parameters:
          - name: doc2-output
            valueFrom:
              path: /tmp/doc2.txt
      script:
        source: |
          echo "{{outputs.parameters.doc2-output}}"
`;
            const document = await vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });

            const text = document.getText();

            // 2番目のドキュメント内のパラメータ
            const doc2Start = text.indexOf('---');
            const paramRefStart = text.indexOf('{{outputs.parameters.doc2-output}}', doc2Start);
            const nameStart = paramRefStart + '{{outputs.parameters.'.length;
            const position = document.positionAt(nameStart);

            const ref = findParameterReferenceAtPosition(document, position);

            assert.ok(ref, 'Should detect output parameter in second document');
            assert.strictEqual(ref.parameterName, 'doc2-output');

            const definition = findOutputParameterDefinitionInTemplate(document, position, 'doc2-output');

            assert.ok(definition, 'Should find definition in second document');
            assert.strictEqual(definition.name, 'doc2-output');
        });

        test('should not confuse inputs.parameters with outputs.parameters', async function() {
            this.timeout(5000);

            const content = `
apiVersion: argoproj.io/v1alpha1
kind: Workflow
spec:
  templates:
    - name: mixed-template
      inputs:
        parameters:
          - name: input-param
            value: "input-default"
      outputs:
        parameters:
          - name: output-param
            valueFrom:
              path: /tmp/output.txt
      script:
        source: |
          echo "Input: {{inputs.parameters.input-param}}"
          echo "Output: {{outputs.parameters.output-param}}"
`;
            const document = await vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });

            const text = document.getText();

            // inputs.parameters の位置
            const inputRefStart = text.indexOf('{{inputs.parameters.input-param}}');
            const inputNameStart = inputRefStart + '{{inputs.parameters.'.length;
            const inputPos = document.positionAt(inputNameStart + 3);
            const inputRef = findParameterReferenceAtPosition(document, inputPos);

            assert.ok(inputRef, 'Should detect input parameter');
            assert.strictEqual(inputRef.type, 'inputs.parameters');
            assert.strictEqual(inputRef.parameterName, 'input-param');

            // outputs.parameters の位置
            const outputRefStart = text.indexOf('{{outputs.parameters.output-param}}');
            const outputNameStart = outputRefStart + '{{outputs.parameters.'.length;
            const outputPos = document.positionAt(outputNameStart + 3);
            const outputRef = findParameterReferenceAtPosition(document, outputPos);

            assert.ok(outputRef, 'Should detect output parameter');
            assert.strictEqual(outputRef.type, 'outputs.parameters');
            assert.strictEqual(outputRef.parameterName, 'output-param');
        });
    });
});
