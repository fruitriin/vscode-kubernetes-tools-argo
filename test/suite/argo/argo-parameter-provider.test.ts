import * as assert from 'assert';
import * as vscode from 'vscode';
import * as path from 'path';
import {
    findParameterReferenceAtPosition,
    findParameterDefinitionInTemplate
} from '../../../src/argo/argo-yaml-parser';

suite('Argo Parameter Provider Test Suite', () => {

    suite('findParameterReferenceAtPosition', () => {
        test('should detect parameter reference at cursor position', async function() {
            this.timeout(5000);

            const content = `
apiVersion: argoproj.io/v1alpha1
kind: Workflow
spec:
  templates:
    - name: echo-task
      inputs:
        parameters:
          - name: message
      container:
        args: ["{{inputs.parameters.message}}"]
`;
            const document = await vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });

            // "{{inputs.parameters.message}}" の "message" 部分の位置
            const text = document.getText();
            const paramRefStart = text.indexOf('{{inputs.parameters.message}}');
            const messageStart = paramRefStart + '{{inputs.parameters.'.length;
            const position = document.positionAt(messageStart + 3); // "message" の中間位置

            const ref = findParameterReferenceAtPosition(document, position);

            assert.ok(ref, 'Should detect parameter reference');
            assert.strictEqual(ref.type, 'inputs.parameters');
            assert.strictEqual(ref.parameterName, 'message');
        });

        test('should return undefined when cursor is outside parameter name', async function() {
            this.timeout(5000);

            const content = `
apiVersion: argoproj.io/v1alpha1
kind: Workflow
spec:
  templates:
    - name: echo-task
      container:
        args: ["{{inputs.parameters.message}}"]
`;
            const document = await vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });

            // "{{" の位置（パラメータ名の外）
            const text = document.getText();
            const paramRefStart = text.indexOf('{{inputs.parameters.message}}');
            const position = document.positionAt(paramRefStart + 1);

            const ref = findParameterReferenceAtPosition(document, position);

            assert.strictEqual(ref, undefined, 'Should return undefined when outside parameter name');
        });

        test('should detect parameter reference at start of parameter name', async function() {
            this.timeout(5000);

            const content = `
apiVersion: argoproj.io/v1alpha1
kind: Workflow
spec:
  templates:
    - name: echo-task
      container:
        args: ["{{inputs.parameters.count}}"]
`;
            const document = await vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });

            // "count" の先頭位置
            const text = document.getText();
            const paramRefStart = text.indexOf('{{inputs.parameters.count}}');
            const countStart = paramRefStart + '{{inputs.parameters.'.length;
            const position = document.positionAt(countStart);

            const ref = findParameterReferenceAtPosition(document, position);

            assert.ok(ref, 'Should detect at start of parameter name');
            assert.strictEqual(ref.parameterName, 'count');
        });

        test('should detect parameter reference at end of parameter name', async function() {
            this.timeout(5000);

            const content = `
apiVersion: argoproj.io/v1alpha1
kind: Workflow
spec:
  templates:
    - name: echo-task
      container:
        args: ["{{inputs.parameters.count}}"]
`;
            const document = await vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });

            // "count" の末尾位置
            const text = document.getText();
            const paramRefStart = text.indexOf('{{inputs.parameters.count}}');
            const countStart = paramRefStart + '{{inputs.parameters.'.length;
            const position = document.positionAt(countStart + 'count'.length);

            const ref = findParameterReferenceAtPosition(document, position);

            assert.ok(ref, 'Should detect at end of parameter name');
            assert.strictEqual(ref.parameterName, 'count');
        });

        test('should handle multiple parameter references on same line', async function() {
            this.timeout(5000);

            const content = `
apiVersion: argoproj.io/v1alpha1
kind: Workflow
spec:
  templates:
    - name: echo-task
      container:
        args: ["{{inputs.parameters.first}} and {{inputs.parameters.second}}"]
`;
            const document = await vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });

            const text = document.getText();

            // 最初のパラメータ "first"
            const firstStart = text.indexOf('{{inputs.parameters.first}}') + '{{inputs.parameters.'.length;
            const firstPos = document.positionAt(firstStart + 2);
            const firstRef = findParameterReferenceAtPosition(document, firstPos);

            assert.ok(firstRef, 'Should detect first parameter');
            assert.strictEqual(firstRef.parameterName, 'first');

            // 2番目のパラメータ "second"
            const secondStart = text.indexOf('{{inputs.parameters.second}}') + '{{inputs.parameters.'.length;
            const secondPos = document.positionAt(secondStart + 2);
            const secondRef = findParameterReferenceAtPosition(document, secondPos);

            assert.ok(secondRef, 'Should detect second parameter');
            assert.strictEqual(secondRef.parameterName, 'second');
        });
    });

    suite('findParameterDefinitionInTemplate', () => {
        test('should find parameter definition in same template', async function() {
            this.timeout(5000);

            const content = `
apiVersion: argoproj.io/v1alpha1
kind: Workflow
spec:
  templates:
    - name: echo-task
      inputs:
        parameters:
          - name: message
            value: "default"
      container:
        args: ["{{inputs.parameters.message}}"]
`;
            const document = await vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });

            // パラメータ参照の位置
            const text = document.getText();
            const paramRefStart = text.indexOf('{{inputs.parameters.message}}');
            const position = document.positionAt(paramRefStart);

            const definition = findParameterDefinitionInTemplate(document, position, 'message');

            assert.ok(definition, 'Should find parameter definition');
            assert.strictEqual(definition.name, 'message');
            assert.strictEqual(definition.value, 'default');
        });

        test('should return undefined when parameter is not defined', async function() {
            this.timeout(5000);

            const content = `
apiVersion: argoproj.io/v1alpha1
kind: Workflow
spec:
  templates:
    - name: echo-task
      inputs:
        parameters:
          - name: message
      container:
        args: ["{{inputs.parameters.undefined_param}}"]
`;
            const document = await vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });

            // パラメータ参照の位置
            const text = document.getText();
            const paramRefStart = text.indexOf('{{inputs.parameters.undefined_param}}');
            const position = document.positionAt(paramRefStart);

            const definition = findParameterDefinitionInTemplate(document, position, 'undefined_param');

            assert.strictEqual(definition, undefined, 'Should return undefined for non-existent parameter');
        });

        test('should not find parameter from different template', async function() {
            this.timeout(5000);

            const content = `
apiVersion: argoproj.io/v1alpha1
kind: Workflow
spec:
  templates:
    - name: template-a
      inputs:
        parameters:
          - name: param-a
      container:
        args: ["{{inputs.parameters.param-a}}"]
    - name: template-b
      inputs:
        parameters:
          - name: param-b
      container:
        args: ["{{inputs.parameters.param-a}}"]
`;
            const document = await vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });

            // template-b 内のパラメータ参照位置
            const text = document.getText();
            const templateBStart = text.indexOf('- name: template-b');
            const paramRefStart = text.indexOf('{{inputs.parameters.param-a}}', templateBStart);
            const position = document.positionAt(paramRefStart);

            // template-b 内で param-a を探す（template-b には param-b しかない）
            const definition = findParameterDefinitionInTemplate(document, position, 'param-a');

            assert.strictEqual(definition, undefined, 'Should not find parameter from different template');
        });

        test('should extract above and inline comments', async function() {
            this.timeout(5000);

            const content = `
apiVersion: argoproj.io/v1alpha1
kind: Workflow
spec:
  templates:
    - name: echo-task
      inputs:
        parameters:
          # This is the message parameter
          - name: message  # inline comment
            value: "Hello"
      container:
        args: ["{{inputs.parameters.message}}"]
`;
            const document = await vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });

            const text = document.getText();
            const paramRefStart = text.indexOf('{{inputs.parameters.message}}');
            const position = document.positionAt(paramRefStart);

            const definition = findParameterDefinitionInTemplate(document, position, 'message');

            assert.ok(definition, 'Should find parameter definition');
            assert.strictEqual(definition.aboveComment, 'This is the message parameter');
            assert.strictEqual(definition.inlineComment, 'inline comment');
        });

        test('should extract value comments', async function() {
            this.timeout(5000);

            const content = `
apiVersion: argoproj.io/v1alpha1
kind: Workflow
spec:
  templates:
    - name: echo-task
      inputs:
        parameters:
          - name: message
            # default greeting
            value: "Hello World"  # greeting value
      container:
        args: ["{{inputs.parameters.message}}"]
`;
            const document = await vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });

            const text = document.getText();
            const paramRefStart = text.indexOf('{{inputs.parameters.message}}');
            const position = document.positionAt(paramRefStart);

            const definition = findParameterDefinitionInTemplate(document, position, 'message');

            assert.ok(definition, 'Should find parameter definition');
            assert.strictEqual(definition.value, 'Hello World');
            assert.strictEqual(definition.valueAboveComment, 'default greeting');
            assert.strictEqual(definition.valueInlineComment, 'greeting value');
        });
    });

    suite('Integration with sample file', () => {
        test('should work with workflow.yaml sample', async function() {
            this.timeout(10000);

            const sampleFile = path.resolve(__dirname, '../../../../samples/argo/workflow.yaml');
            const document = await vscode.workspace.openTextDocument(sampleFile);

            // "{{inputs.parameters.message}}" の位置を探す
            const text = document.getText();
            const paramRefMatch = text.indexOf('{{inputs.parameters.message}}');

            if (paramRefMatch === -1) {
                this.skip();
                return;
            }

            // パラメータ参照を検出
            const messageStart = paramRefMatch + '{{inputs.parameters.'.length;
            const position = document.positionAt(messageStart + 3);
            const ref = findParameterReferenceAtPosition(document, position);

            assert.ok(ref, 'Should detect parameter reference in sample file');
            assert.strictEqual(ref.parameterName, 'message');

            // パラメータ定義を検索
            const definition = findParameterDefinitionInTemplate(document, position, 'message');

            assert.ok(definition, 'Should find parameter definition in sample file');
            assert.strictEqual(definition.name, 'message');
            assert.strictEqual(definition.value, 'Hello World');
            // コメントも確認
            assert.ok(definition.aboveComment?.includes('表示するメッセージ'), 'Should have above comment');
            assert.ok(definition.inlineComment?.includes('メッセージパラメータ'), 'Should have inline comment');
        });

        test('should find count parameter in sample file', async function() {
            this.timeout(10000);

            const sampleFile = path.resolve(__dirname, '../../../../samples/argo/workflow.yaml');
            const document = await vscode.workspace.openTextDocument(sampleFile);

            const text = document.getText();
            const paramRefMatch = text.indexOf('{{inputs.parameters.count}}');

            if (paramRefMatch === -1) {
                this.skip();
                return;
            }

            const countStart = paramRefMatch + '{{inputs.parameters.'.length;
            const position = document.positionAt(countStart);
            const ref = findParameterReferenceAtPosition(document, position);

            assert.ok(ref, 'Should detect count parameter reference');
            assert.strictEqual(ref.parameterName, 'count');

            const definition = findParameterDefinitionInTemplate(document, position, 'count');

            assert.ok(definition, 'Should find count parameter definition');
            assert.strictEqual(definition.name, 'count');
            assert.strictEqual(definition.value, '10');
        });
    });

    suite('Edge cases', () => {
        test('should handle parameter name with underscores', async function() {
            this.timeout(5000);

            const content = `
apiVersion: argoproj.io/v1alpha1
kind: Workflow
spec:
  templates:
    - name: echo-task
      inputs:
        parameters:
          - name: my_param_name
      container:
        args: ["{{inputs.parameters.my_param_name}}"]
`;
            const document = await vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });

            const text = document.getText();
            const paramRefStart = text.indexOf('{{inputs.parameters.my_param_name}}');
            const nameStart = paramRefStart + '{{inputs.parameters.'.length;
            const position = document.positionAt(nameStart + 5);

            const ref = findParameterReferenceAtPosition(document, position);

            assert.ok(ref, 'Should detect parameter with underscores');
            assert.strictEqual(ref.parameterName, 'my_param_name');
        });

        test('should handle quoted parameter references', async function() {
            this.timeout(5000);

            const content = `
apiVersion: argoproj.io/v1alpha1
kind: Workflow
spec:
  templates:
    - name: echo-task
      inputs:
        parameters:
          - name: message
      container:
        args:
          - "Message: {{inputs.parameters.message}}"
`;
            const document = await vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });

            const text = document.getText();
            const paramRefStart = text.indexOf('{{inputs.parameters.message}}');
            const nameStart = paramRefStart + '{{inputs.parameters.'.length;
            const position = document.positionAt(nameStart);

            const ref = findParameterReferenceAtPosition(document, position);

            assert.ok(ref, 'Should detect parameter in quoted string');
            assert.strictEqual(ref.parameterName, 'message');
        });

        test('should return undefined for non-Argo parameter syntax', async function() {
            this.timeout(5000);

            const content = `
apiVersion: argoproj.io/v1alpha1
kind: Workflow
spec:
  templates:
    - name: echo-task
      container:
        args: ["{{ .Values.message }}"]
`;
            const document = await vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });

            // Helm 構文の位置
            const text = document.getText();
            const helmSyntaxStart = text.indexOf('{{ .Values.message }}');
            const position = document.positionAt(helmSyntaxStart + 5);

            const ref = findParameterReferenceAtPosition(document, position);

            assert.strictEqual(ref, undefined, 'Should not match Helm syntax');
        });

        test('should handle multi-document YAML', async function() {
            this.timeout(5000);

            const content = `
apiVersion: argoproj.io/v1alpha1
kind: Workflow
spec:
  templates:
    - name: template-doc1
      inputs:
        parameters:
          - name: doc1_param
      container:
        args: ["{{inputs.parameters.doc1_param}}"]
---
apiVersion: argoproj.io/v1alpha1
kind: Workflow
spec:
  templates:
    - name: template-doc2
      inputs:
        parameters:
          - name: doc2_param
      container:
        args: ["{{inputs.parameters.doc2_param}}"]
`;
            const document = await vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });

            const text = document.getText();

            // 2番目のドキュメント内のパラメータ
            const doc2Start = text.indexOf('---');
            const paramRefStart = text.indexOf('{{inputs.parameters.doc2_param}}', doc2Start);
            const nameStart = paramRefStart + '{{inputs.parameters.'.length;
            const position = document.positionAt(nameStart);

            const ref = findParameterReferenceAtPosition(document, position);

            assert.ok(ref, 'Should detect parameter in second document');
            assert.strictEqual(ref.parameterName, 'doc2_param');

            const definition = findParameterDefinitionInTemplate(document, position, 'doc2_param');

            assert.ok(definition, 'Should find definition in second document');
            assert.strictEqual(definition.name, 'doc2_param');
        });
    });
});
