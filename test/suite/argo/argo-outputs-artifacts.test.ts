import * as assert from 'assert';
import * as vscode from 'vscode';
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
});
