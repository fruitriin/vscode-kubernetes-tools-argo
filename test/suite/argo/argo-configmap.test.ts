/**
 * Argo Workflows Support Extension - ConfigMap/Secret Test Suite
 */

import * as assert from 'assert';
import * as vscode from 'vscode';
import * as path from 'path';
import {
    findConfigMapReferenceAtPosition,
    findConfigMapKeyDefinition
} from '../../../src/argo/argo-yaml-parser';

suite('Argo ConfigMap/Secret Test Suite', () => {
    const workspaceRoot = path.join(__dirname, '..', '..', '..', '..');
    const workflowPath = path.join(workspaceRoot, 'samples', 'argo', 'workflow-configmap.yaml');
    const configMapPath = path.join(workspaceRoot, 'samples', 'argo', 'configmap-data.yaml');

    suite('findConfigMapReferenceAtPosition', () => {
        test('should detect configMapKeyRef.name reference', async () => {
            const document = await vscode.workspace.openTextDocument(workflowPath);
            // Line 38: "                name: app-config      # → ConfigMap定義へジャンプ"
            const position = new vscode.Position(37, 22); // カーソルを "app-config" の上に

            const result = findConfigMapReferenceAtPosition(document, position);

            assert.ok(result, 'Should detect configMapKeyRef.name reference');
            assert.strictEqual(result?.type, 'configMapKeyRef');
            assert.strictEqual(result?.referenceType, 'name');
            assert.strictEqual(result?.resourceName, 'app-config');
            assert.strictEqual(result?.kind, 'ConfigMap');
        });

        test('should detect configMapKeyRef.key reference', async () => {
            const document = await vscode.workspace.openTextDocument(workflowPath);
            // Line 39: "                key: database-url     # → data.database-url へジャンプ"
            const position = new vscode.Position(38, 22); // カーソルを "database-url" の上に

            const result = findConfigMapReferenceAtPosition(document, position);

            console.log('[TEST] Result:', JSON.stringify(result, null, 2));

            assert.ok(result, 'Should detect configMapKeyRef.key reference');
            assert.strictEqual(result?.type, 'configMapKeyRef', 'Type should be configMapKeyRef');
            assert.strictEqual(result?.referenceType, 'key', 'Reference type should be key');
            assert.strictEqual(result?.keyName, 'database-url', 'Key name should be database-url');
            assert.strictEqual(result?.resourceName, 'app-config', 'Resource name should be app-config');
            assert.strictEqual(result?.kind, 'ConfigMap', 'Kind should be ConfigMap');
        });

        test('should detect secretKeyRef.name reference', async () => {
            const document = await vscode.workspace.openTextDocument(workflowPath);
            // Line 51: "                name: app-secrets     # → Secret定義へジャンプ"
            const position = new vscode.Position(50, 22);

            const result = findConfigMapReferenceAtPosition(document, position);

            assert.ok(result);
            assert.strictEqual(result?.type, 'secretKeyRef');
            assert.strictEqual(result?.referenceType, 'name');
            assert.strictEqual(result?.resourceName, 'app-secrets');
            assert.strictEqual(result?.kind, 'Secret');
        });

        test('should detect secretKeyRef.key reference', async () => {
            const document = await vscode.workspace.openTextDocument(workflowPath);
            // Line 52: "                key: db-password      # → data.db-password へジャンプ"
            const position = new vscode.Position(51, 22);

            const result = findConfigMapReferenceAtPosition(document, position);

            assert.ok(result);
            assert.strictEqual(result?.type, 'secretKeyRef');
            assert.strictEqual(result?.referenceType, 'key');
            assert.strictEqual(result?.keyName, 'db-password');
            assert.strictEqual(result?.resourceName, 'app-secrets');
            assert.strictEqual(result?.kind, 'Secret');
        });

        test('should detect envFrom.configMapRef.name reference', async () => {
            const document = await vscode.workspace.openTextDocument(workflowPath);
            // Line 57: "              name: app-config        # → ConfigMap定義へジャンプ"
            const position = new vscode.Position(56, 22);

            const result = findConfigMapReferenceAtPosition(document, position);

            assert.ok(result, 'Should detect envFrom.configMapRef.name reference');
            assert.strictEqual(result?.type, 'configMapRef');
            assert.strictEqual(result?.referenceType, 'name');
            assert.strictEqual(result?.resourceName, 'app-config');
            assert.strictEqual(result?.kind, 'ConfigMap');
        });

        test('should detect envFrom.secretRef.name reference', async () => {
            const document = await vscode.workspace.openTextDocument(workflowPath);
            // Line 59: "              name: app-secrets       # → Secret定義へジャンプ"
            const position = new vscode.Position(58, 22);

            const result = findConfigMapReferenceAtPosition(document, position);

            assert.ok(result, 'Should detect envFrom.secretRef.name reference');
            assert.strictEqual(result?.type, 'secretRef');
            assert.strictEqual(result?.referenceType, 'name');
            assert.strictEqual(result?.resourceName, 'app-secrets');
            assert.strictEqual(result?.kind, 'Secret');
        });

        test('should detect volumes[].configMap.name reference', async () => {
            const document = await vscode.workspace.openTextDocument(workflowPath);
            // Line 71: "            name: app-config          # → ConfigMap定義へジャンプ"
            const position = new vscode.Position(70, 20);

            const result = findConfigMapReferenceAtPosition(document, position);

            assert.ok(result);
            assert.strictEqual(result?.type, 'volumeConfigMap');
            assert.strictEqual(result?.referenceType, 'name');
            assert.strictEqual(result?.resourceName, 'app-config');
        });

        test('should detect volumes[].configMap.items[].key reference', async () => {
            const document = await vscode.workspace.openTextDocument(workflowPath);
            // Line 73: "              - key: config.yaml      # → data.config.yaml へジャンプ"
            const position = new vscode.Position(72, 22);

            const result = findConfigMapReferenceAtPosition(document, position);

            assert.ok(result);
            assert.strictEqual(result?.type, 'volumeConfigMap');
            assert.strictEqual(result?.referenceType, 'key');
            assert.strictEqual(result?.keyName, 'config.yaml');
            assert.strictEqual(result?.resourceName, 'app-config');
        });

        test('should detect volumes[].secret.secretName reference', async () => {
            const document = await vscode.workspace.openTextDocument(workflowPath);
            // Line 77: "            secretName: app-secrets   # → Secret定義へジャンプ"
            const position = new vscode.Position(76, 26);

            const result = findConfigMapReferenceAtPosition(document, position);

            assert.ok(result, 'Should detect volumes[].secret.secretName reference');
            assert.strictEqual(result?.type, 'volumeSecret');
            assert.strictEqual(result?.referenceType, 'name');
            assert.strictEqual(result?.resourceName, 'app-secrets');
            assert.strictEqual(result?.kind, 'Secret');
        });

        test('should detect volumes[].secret.items[].key reference', async () => {
            const document = await vscode.workspace.openTextDocument(workflowPath);
            // Line 79: "              - key: db-password      # → data.db-password へジャンプ"
            const position = new vscode.Position(78, 22);

            const result = findConfigMapReferenceAtPosition(document, position);

            assert.ok(result, 'Should detect volumes[].secret.items[].key reference');
            assert.strictEqual(result?.type, 'volumeSecret');
            assert.strictEqual(result?.referenceType, 'key');
            assert.strictEqual(result?.keyName, 'db-password');
            assert.strictEqual(result?.resourceName, 'app-secrets');
            assert.strictEqual(result?.kind, 'Secret');
        });
    });

    suite('findConfigMapKeyDefinition', () => {
        test('should find ConfigMap key definition', async () => {
            const document = await vscode.workspace.openTextDocument(configMapPath);

            const result = findConfigMapKeyDefinition(document, 'database-url');

            console.log('[TEST] findConfigMapKeyDefinition result:', JSON.stringify(result, null, 2));

            assert.ok(result, 'Should find database-url key');
            assert.strictEqual(result?.keyName, 'database-url');
            assert.ok(result?.value.includes('postgresql://localhost:5432/mydb'));
        });

        test('should find Secret key definition and mask value', async () => {
            const document = await vscode.workspace.openTextDocument(configMapPath);

            const result = findConfigMapKeyDefinition(document, 'db-password');

            assert.ok(result, 'Should find db-password key');
            assert.strictEqual(result?.keyName, 'db-password');
            assert.strictEqual(result?.value, '***', 'Secret value should be masked');
        });

        test('should return undefined for non-existent key', async () => {
            const document = await vscode.workspace.openTextDocument(configMapPath);

            const result = findConfigMapKeyDefinition(document, 'non-existent-key');

            assert.strictEqual(result, undefined);
        });

        test('should find multi-line ConfigMap key', async () => {
            const document = await vscode.workspace.openTextDocument(configMapPath);

            const result = findConfigMapKeyDefinition(document, 'config.yaml');

            assert.ok(result, 'Should find config.yaml key');
            assert.strictEqual(result?.keyName, 'config.yaml');
        });
    });
});
