import * as assert from 'assert';
import * as vscode from 'vscode';
import {
    findItemVariableReferenceAtPosition,
    findItemSourceDefinition
} from '../../../src/argo/argo-yaml-parser';

suite('Argo Item Variable Test Suite', () => {

    suite('findItemVariableReferenceAtPosition', () => {

        test('should detect {{item}} reference', async function() {
            this.timeout(5000);

            const content = `
apiVersion: argoproj.io/v1alpha1
kind: Workflow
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
            const document = await vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });

            // {{item}} の位置を検索
            const text = document.getText();
            const itemRefStart = text.indexOf('{{item}}');
            const itemStart = itemRefStart + 2;  // '{{' の後
            const position = document.positionAt(itemStart + 2);  // "item" の中間位置

            const ref = findItemVariableReferenceAtPosition(document, position);

            assert.ok(ref, 'Should detect item reference');
            assert.strictEqual(ref.type, 'item');
            assert.strictEqual(ref.propertyName, undefined);
        });

        test('should detect {{item.property}} reference', async function() {
            this.timeout(5000);

            const content = `
apiVersion: argoproj.io/v1alpha1
kind: Workflow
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
            const document = await vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });

            // {{item.name}} の位置を検索
            const text = document.getText();
            const itemRefStart = text.indexOf('{{item.name}}');
            const itemStart = itemRefStart + 2;  // '{{' の後
            const position = document.positionAt(itemStart + 5);  // "item.name" の中間位置

            const ref = findItemVariableReferenceAtPosition(document, position);

            assert.ok(ref, 'Should detect item.property reference');
            assert.strictEqual(ref.type, 'item.property');
            assert.strictEqual(ref.propertyName, 'name');
        });

        test('should not detect when cursor is outside {{item}}', async function() {
            this.timeout(5000);

            const content = `
apiVersion: argoproj.io/v1alpha1
kind: Workflow
spec:
  templates:
    - name: test
      steps:
        - - name: step1
            value: "prefix {{item}} suffix"
`;
            const document = await vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });

            // "prefix" の位置
            const text = document.getText();
            const prefixStart = text.indexOf('prefix');
            const position = document.positionAt(prefixStart + 2);

            const ref = findItemVariableReferenceAtPosition(document, position);

            assert.strictEqual(ref, undefined, 'Should return undefined when outside {{item}}');
        });
    });

    suite('findItemSourceDefinition', () => {

        test('should find withItems scalar values', async function() {
            this.timeout(5000);

            const content = `
apiVersion: argoproj.io/v1alpha1
kind: Workflow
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
            const document = await vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });

            // {{item}} の行の位置
            const text = document.getText();
            const itemRefStart = text.indexOf('{{item}}');
            const position = document.positionAt(itemRefStart + 4);

            const def = findItemSourceDefinition(document, position);

            assert.ok(def, 'Should find withItems definition');
            assert.strictEqual(def.type, 'withItems');
            assert.ok(def.items, 'Should have items');
            assert.strictEqual(def.items.length, 3);
            assert.strictEqual(def.items[0].value, 'item1');
            assert.strictEqual(def.items[0].valueType, 'string');
        });

        test('should find withItems object values with properties', async function() {
            this.timeout(5000);

            const content = `
apiVersion: argoproj.io/v1alpha1
kind: Workflow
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
            const document = await vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });

            // {{item.name}} の行の位置
            const text = document.getText();
            const itemRefStart = text.indexOf('{{item.name}}');
            const position = document.positionAt(itemRefStart + 4);

            const def = findItemSourceDefinition(document, position);

            assert.ok(def, 'Should find withItems definition');
            assert.strictEqual(def.type, 'withItems');
            assert.ok(def.items, 'Should have items');
            assert.strictEqual(def.items[0].valueType, 'object');
            assert.ok(def.items[0].properties, 'Should have properties');
            assert.ok(def.items[0].properties.includes('name'), 'Should include name property');
            assert.ok(def.items[0].properties.includes('count'), 'Should include count property');
        });

        test('should find withParam expression', async function() {
            this.timeout(5000);

            const content = `
apiVersion: argoproj.io/v1alpha1
kind: Workflow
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
            const document = await vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });

            // {{item}} の行の位置
            const text = document.getText();
            const itemRefStart = text.indexOf('"{{item}}"');
            const position = document.positionAt(itemRefStart + 4);

            const def = findItemSourceDefinition(document, position);

            assert.ok(def, 'Should find withParam definition');
            assert.strictEqual(def.type, 'withParam');
            assert.strictEqual(def.paramExpression, '{{inputs.parameters.items}}');
        });

        test('should find withItems in DAG task', async function() {
            this.timeout(5000);

            const content = `
apiVersion: argoproj.io/v1alpha1
kind: Workflow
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
            const document = await vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });

            // {{item}} の行の位置
            const text = document.getText();
            const itemRefStart = text.indexOf('{{item}}');
            const position = document.positionAt(itemRefStart + 4);

            const def = findItemSourceDefinition(document, position);

            assert.ok(def, 'Should find withItems definition in DAG');
            assert.strictEqual(def.type, 'withItems');
        });

        test('should find withItems with inline array', async function() {
            this.timeout(5000);

            const content = `
apiVersion: argoproj.io/v1alpha1
kind: Workflow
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
            withItems: ["one", "two", "three"]
`;
            const document = await vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });

            // {{item}} の行の位置
            const text = document.getText();
            const itemRefStart = text.indexOf('{{item}}');
            const position = document.positionAt(itemRefStart + 4);

            const def = findItemSourceDefinition(document, position);

            assert.ok(def, 'Should find withItems definition with inline array');
            assert.strictEqual(def.type, 'withItems');
            assert.ok(def.items, 'Should have items');
            assert.strictEqual(def.items.length, 3);
        });

        test('should return undefined when no withItems/withParam found', async function() {
            this.timeout(5000);

            const content = `
apiVersion: argoproj.io/v1alpha1
kind: Workflow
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
`;
            const document = await vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });

            // {{item}} の行の位置
            const text = document.getText();
            const itemRefStart = text.indexOf('{{item}}');
            const position = document.positionAt(itemRefStart + 4);

            const def = findItemSourceDefinition(document, position);

            assert.strictEqual(def, undefined, 'Should return undefined when no withItems/withParam');
        });
    });
});
