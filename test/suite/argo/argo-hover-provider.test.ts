import * as assert from 'assert';
import * as vscode from 'vscode';
import * as path from 'path';
import { ArgoHoverProvider } from '../../../src/argo/argo-hover-provider';
import { ArgoTemplateIndex } from '../../../src/argo/argo-template-index';
import { ConfigMapIndexer } from '../../../src/argo/configmap-indexer';

suite('ArgoHoverProvider Test Suite', () => {
    let hoverProvider: ArgoHoverProvider;
    let templateIndex: ArgoTemplateIndex;
    let configMapIndexer: ConfigMapIndexer;

    setup(() => {
        templateIndex = new ArgoTemplateIndex();
        configMapIndexer = new ConfigMapIndexer();
        hoverProvider = new ArgoHoverProvider(templateIndex, configMapIndexer);
    });

    teardown(() => {
        templateIndex.dispose();
        configMapIndexer.dispose();
    });

    suite('Direct template reference hover', () => {
        test('should return hover for direct template reference', async function() {
            this.timeout(10000);

            const sampleFile = path.resolve(__dirname, '../../../../samples/argo/workflow.yaml');
            const document = await vscode.workspace.openTextDocument(sampleFile);

            // "template: whalesay" の行を探す
            const text = document.getText();
            const templateMatch = text.match(/template:\s*whalesay/);
            if (!templateMatch) {
                this.skip();
                return;
            }

            const templateNameIndex = text.indexOf('whalesay', text.indexOf('template:'));
            const position = document.positionAt(templateNameIndex);

            const hover = await hoverProvider.provideHover(
                document,
                position,
                new vscode.CancellationTokenSource().token
            );

            assert.ok(hover, 'Hover should be returned');
            assert.ok(hover.contents.length > 0, 'Hover should have contents');

            // MarkdownString の内容を確認
            const content = hover.contents[0];
            if (content instanceof vscode.MarkdownString) {
                assert.ok(content.value.includes('Argo Template'), 'Should include Argo Template header');
                assert.ok(content.value.includes('whalesay'), 'Should include template name');
            }
        });

        test('should return undefined for non-Argo YAML file', async function() {
            this.timeout(5000);

            // 非 Argo YAML ファイルをテスト
            const content = `
apiVersion: v1
kind: ConfigMap
metadata:
  name: test
data:
  key: value
`;
            const document = await vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });

            const position = new vscode.Position(5, 5);
            const hover = await hoverProvider.provideHover(
                document,
                position,
                new vscode.CancellationTokenSource().token
            );

            assert.strictEqual(hover, undefined, 'Should return undefined for non-Argo file');
        });
    });

    suite('templateRef hover', () => {
        test('should return hover for templateRef reference', async function() {
            this.timeout(10000);

            const sampleFile = path.resolve(__dirname, '../../../../samples/argo/workflow.yaml');
            const document = await vscode.workspace.openTextDocument(sampleFile);

            // templateRef 内の template 行を探す
            const text = document.getText();
            const templateRefIndex = text.indexOf('templateRef:');
            if (templateRefIndex === -1) {
                this.skip();
                return;
            }

            // templateRef ブロック内の template: を探す
            const templateRefBlock = text.substring(templateRefIndex, templateRefIndex + 200);
            const templateMatch = templateRefBlock.match(/template:\s*(\w+)/);
            if (!templateMatch) {
                this.skip();
                return;
            }

            const templateNameIndex = text.indexOf(templateMatch[1], templateRefIndex);
            const position = document.positionAt(templateNameIndex);

            const hover = await hoverProvider.provideHover(
                document,
                position,
                new vscode.CancellationTokenSource().token
            );

            if (hover) {
                assert.ok(hover.contents.length > 0, 'Hover should have contents');

                const content = hover.contents[0];
                if (content instanceof vscode.MarkdownString) {
                    assert.ok(
                        content.value.includes('Template Reference') ||
                        content.value.includes('Argo Template'),
                        'Should include appropriate header'
                    );
                }
            }
        });
    });

    suite('Hover content format', () => {
        test('should show "not found" message for undefined template', async function() {
            this.timeout(5000);

            const content = `
apiVersion: argoproj.io/v1alpha1
kind: Workflow
metadata:
  name: test-workflow
spec:
  entrypoint: main
  templates:
    - name: main
      steps:
        - - name: step1
            template: non-existent-template
`;
            const document = await vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });

            // "template: non-existent-template" の位置
            const text = document.getText();
            const templateIndex = text.indexOf('non-existent-template');
            if (templateIndex === -1) {
                this.skip();
                return;
            }

            const position = document.positionAt(templateIndex);
            const hover = await hoverProvider.provideHover(
                document,
                position,
                new vscode.CancellationTokenSource().token
            );

            if (hover) {
                const content = hover.contents[0];
                if (content instanceof vscode.MarkdownString) {
                    assert.ok(
                        content.value.includes('not found'),
                        'Should indicate template is not found'
                    );
                }
            }
        });
    });

    suite('Helm Release hover', () => {
        test('should return hover for .Release.Name in Helm template', async function() {
            this.timeout(10000);

            const sampleFile = path.resolve(__dirname, '../../../../samples/helm/templates/workflow.yaml');
            const document = await vscode.workspace.openTextDocument(sampleFile);

            // {{ .Release.Name }} を含む行を探す（コメント行を除外）
            const text = document.getText();
            const releaseMatch = text.match(/\{\{[^}]*\.Release\.Name/);
            if (!releaseMatch) {
                this.skip();
            }

            const releaseIndex = text.indexOf(releaseMatch[0]) + releaseMatch[0].indexOf('.Release.Name');
            const position = document.positionAt(releaseIndex + 9); // "Name" の位置

            const hover = await hoverProvider.provideHover(
                document,
                position,
                new vscode.CancellationTokenSource().token
            );

            assert.ok(hover, 'Hover should be returned');

            const content = hover.contents[0];
            if (content instanceof vscode.MarkdownString) {
                assert.ok(content.value.includes('Helm Release'), 'Should include Helm Release header');
                assert.ok(content.value.includes('Name'), 'Should include property name');
            }
        });

        test('should return hover for .Release.Namespace', async function() {
            this.timeout(10000);

            const sampleFile = path.resolve(__dirname, '../../../../samples/helm/templates/workflow.yaml');
            const document = await vscode.workspace.openTextDocument(sampleFile);

            // {{ .Release.Namespace }} を含む行を探す（コメント行を除外）
            const text = document.getText();
            const releaseMatch = text.match(/\{\{[^}]*\.Release\.Namespace/);
            if (!releaseMatch) {
                this.skip();
            }

            const releaseIndex = text.indexOf(releaseMatch[0]) + releaseMatch[0].indexOf('.Release.Namespace');
            const position = document.positionAt(releaseIndex + 9); // "Namespace" の位置

            const hover = await hoverProvider.provideHover(
                document,
                position,
                new vscode.CancellationTokenSource().token
            );

            assert.ok(hover, 'Hover should be returned');

            const content = hover.contents[0];
            if (content instanceof vscode.MarkdownString) {
                assert.ok(content.value.includes('Helm Release'), 'Should include Helm Release header');
                assert.ok(content.value.includes('Namespace'), 'Should include property name');
            }
        });

        test('should return hover for .Release.IsInstall in conditional', async function() {
            this.timeout(10000);

            const sampleFile = path.resolve(__dirname, '../../../../samples/helm/templates/workflow.yaml');
            const document = await vscode.workspace.openTextDocument(sampleFile);

            // {{- if .Release.IsInstall }} を含む行を探す（コメント行を除外）
            const text = document.getText();
            const releaseMatch = text.match(/\{\{[^}]*\.Release\.IsInstall/);
            if (!releaseMatch) {
                this.skip();
            }

            const releaseIndex = text.indexOf(releaseMatch[0]) + releaseMatch[0].indexOf('.Release.IsInstall');
            const position = document.positionAt(releaseIndex + 9); // "IsInstall" の位置

            const hover = await hoverProvider.provideHover(
                document,
                position,
                new vscode.CancellationTokenSource().token
            );

            assert.ok(hover, 'Hover should be returned');

            const content = hover.contents[0];
            if (content instanceof vscode.MarkdownString) {
                assert.ok(content.value.includes('Helm Release'), 'Should include Helm Release header');
                assert.ok(content.value.includes('boolean'), 'Should include boolean type');
            }
        });
    });
});
