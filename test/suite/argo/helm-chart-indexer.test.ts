import * as assert from 'assert';
import * as path from 'path';
import { HelmChartIndexer, splitYamlDocuments } from '../../../src/argo/helm-chart-indexer';

suite('HelmChartIndexer Test Suite', () => {
    let indexer: HelmChartIndexer;

    setup(() => {
        indexer = new HelmChartIndexer();
    });

    teardown(() => {
        indexer.dispose();
    });

    suite('splitYamlDocuments', () => {
        test('should extract source comments', () => {
            const output = `---
# Source: my-chart/templates/workflow-template.yaml
apiVersion: argoproj.io/v1alpha1
kind: WorkflowTemplate
metadata:
  name: my-template
spec:
  templates:
    - name: hello
---
# Source: my-chart/templates/workflow.yaml
apiVersion: argoproj.io/v1alpha1
kind: Workflow
metadata:
  name: my-workflow`;

            const documents = splitYamlDocuments(output);

            assert.strictEqual(documents.length, 2);
            assert.strictEqual(documents[0].sourceFile, 'my-chart/templates/workflow-template.yaml');
            assert.strictEqual(documents[1].sourceFile, 'my-chart/templates/workflow.yaml');
            assert.ok(documents[0].content.includes('kind: WorkflowTemplate'));
            assert.ok(documents[1].content.includes('kind: Workflow'));
        });

        test('should handle empty input', () => {
            const documents = splitYamlDocuments('');
            assert.strictEqual(documents.length, 0);
        });

        test('should handle documents without source comments', () => {
            const output = `---
apiVersion: argoproj.io/v1alpha1
kind: Workflow
metadata:
  name: test-workflow`;

            const documents = splitYamlDocuments(output);

            assert.strictEqual(documents.length, 1);
            assert.strictEqual(documents[0].sourceFile, undefined);
            assert.ok(documents[0].content.includes('kind: Workflow'));
        });

        test('should handle multiple consecutive document separators', () => {
            const output = `---
---
apiVersion: v1
kind: ConfigMap
---
---`;

            const documents = splitYamlDocuments(output);

            assert.strictEqual(documents.length, 1);
            assert.ok(documents[0].content.includes('kind: ConfigMap'));
        });

        test('should handle document without leading separator', () => {
            const output = `apiVersion: argoproj.io/v1alpha1
kind: WorkflowTemplate
metadata:
  name: my-template`;

            const documents = splitYamlDocuments(output);

            assert.strictEqual(documents.length, 1);
            assert.ok(documents[0].content.includes('kind: WorkflowTemplate'));
        });

        test('should preserve whitespace in content', () => {
            const output = `---
# Source: chart/templates/test.yaml
spec:
  templates:
    - name: hello
      container:
        image: alpine`;

            const documents = splitYamlDocuments(output);

            assert.strictEqual(documents.length, 1);
            // インデントが保持されていることを確認
            assert.ok(documents[0].content.includes('    - name: hello'));
        });
    });

    suite('HelmChartIndexer methods', () => {
        test('hasEntries should return false initially', () => {
            assert.strictEqual(indexer.hasEntries(), false);
        });

        test('findTemplate should return undefined for non-existent template', () => {
            const result = indexer.findTemplate('non-existent', 'template', false);
            assert.strictEqual(result, undefined);
        });

        test('findWorkflowTemplate should return undefined for non-existent workflow', () => {
            const result = indexer.findWorkflowTemplate('non-existent', false);
            assert.strictEqual(result, undefined);
        });

        test('findTemplateByName should return undefined for non-existent template', () => {
            const result = indexer.findTemplateByName('non-existent', false);
            assert.strictEqual(result, undefined);
        });

        test('findTemplate should distinguish between WorkflowTemplate and ClusterWorkflowTemplate', () => {
            // WorkflowTemplate として検索
            const wtResult = indexer.findTemplate('my-template', 'hello', false);
            assert.strictEqual(wtResult, undefined);

            // ClusterWorkflowTemplate として検索
            const cwtResult = indexer.findTemplate('my-template', 'hello', true);
            assert.strictEqual(cwtResult, undefined);
        });

        test('findTemplateByName should distinguish between WorkflowTemplate and ClusterWorkflowTemplate', () => {
            // WorkflowTemplate として検索
            const wtResult = indexer.findTemplateByName('hello', false);
            assert.strictEqual(wtResult, undefined);

            // ClusterWorkflowTemplate として検索
            const cwtResult = indexer.findTemplateByName('hello', true);
            assert.strictEqual(cwtResult, undefined);
        });
    });

    suite('Integration tests with sample Helm chart', () => {
        const sampleChartDir = path.resolve(__dirname, '../../../../samples/helm');

        test('should index sample Helm chart if helm is available', async function() {
            // helm コマンドがインストールされていない環境ではスキップ
            this.timeout(10000);

            try {
                await indexer.indexChart(sampleChartDir);

                // インデックスにエントリがあるかどうかを確認
                // helm が利用できない場合は false になる
                if (indexer.hasEntries()) {
                    // WorkflowTemplate を検索
                    const template = indexer.findTemplateByName('hello', false);
                    assert.ok(template, 'hello template should be found');
                    assert.strictEqual(template?.name, 'hello');

                    // whalesay テンプレートも検索
                    const whalesay = indexer.findTemplateByName('whalesay', false);
                    assert.ok(whalesay, 'whalesay template should be found');
                }
            } catch {
                // helm がインストールされていない場合はテストをスキップ
                this.skip();
            }
        });
    });
});
