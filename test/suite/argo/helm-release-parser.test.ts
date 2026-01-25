import * as assert from 'assert';
import * as vscode from 'vscode';
import {
    findHelmReleaseReferenceAtPosition,
    getReleasePropertyDescription
} from '../../../src/argo/helm-release-parser';

suite('Helm Release Parser Test Suite', () => {

    suite('findHelmReleaseReferenceAtPosition', () => {

        async function createDocument(content: string): Promise<vscode.TextDocument> {
            return vscode.workspace.openTextDocument({
                language: 'yaml',
                content
            });
        }

        test('should detect .Release.Name', async () => {
            const doc = await createDocument('name: {{ .Release.Name }}');
            const ref = findHelmReleaseReferenceAtPosition(doc, new vscode.Position(0, 15));

            assert.ok(ref);
            assert.strictEqual(ref.property, 'Name');
        });

        test('should detect .Release.Namespace', async () => {
            const doc = await createDocument('namespace: {{ .Release.Namespace }}');
            const ref = findHelmReleaseReferenceAtPosition(doc, new vscode.Position(0, 20));

            assert.ok(ref);
            assert.strictEqual(ref.property, 'Namespace');
        });

        test('should detect .Release.Service', async () => {
            const doc = await createDocument('service: {{ .Release.Service }}');
            const ref = findHelmReleaseReferenceAtPosition(doc, new vscode.Position(0, 18));

            assert.ok(ref);
            assert.strictEqual(ref.property, 'Service');
        });

        test('should detect .Release.IsUpgrade', async () => {
            const doc = await createDocument('{{- if .Release.IsUpgrade }}');
            const ref = findHelmReleaseReferenceAtPosition(doc, new vscode.Position(0, 15));

            assert.ok(ref, 'Reference should be found');
            assert.strictEqual(ref.property, 'IsUpgrade');
        });

        test('should detect .Release.IsInstall', async () => {
            const doc = await createDocument('{{- if .Release.IsInstall }}');
            const ref = findHelmReleaseReferenceAtPosition(doc, new vscode.Position(0, 15));

            assert.ok(ref, 'Reference should be found');
            assert.strictEqual(ref.property, 'IsInstall');
        });

        test('should detect .Release.Revision', async () => {
            const doc = await createDocument('revision: {{ .Release.Revision }}');
            const ref = findHelmReleaseReferenceAtPosition(doc, new vscode.Position(0, 20));

            assert.ok(ref);
            assert.strictEqual(ref.property, 'Revision');
        });

        test('should detect with hyphen prefix', async () => {
            const doc = await createDocument('{{- .Release.Name -}}');
            const ref = findHelmReleaseReferenceAtPosition(doc, new vscode.Position(0, 10));

            assert.ok(ref);
            assert.strictEqual(ref.property, 'Name');
        });

        test('should detect with pipe', async () => {
            const doc = await createDocument('name: {{ .Release.Name | quote }}');
            const ref = findHelmReleaseReferenceAtPosition(doc, new vscode.Position(0, 15));

            assert.ok(ref);
            assert.strictEqual(ref.property, 'Name');
        });

        test('should return undefined for .Values', async () => {
            const doc = await createDocument('{{ .Values.name }}');
            const ref = findHelmReleaseReferenceAtPosition(doc, new vscode.Position(0, 10));

            assert.strictEqual(ref, undefined);
        });

        test('should return undefined when cursor outside range', async () => {
            const doc = await createDocument('name: {{ .Release.Name }}');
            const ref = findHelmReleaseReferenceAtPosition(doc, new vscode.Position(0, 0));

            assert.strictEqual(ref, undefined);
        });

        test('should return undefined for unsupported property', async () => {
            const doc = await createDocument('{{ .Release.Unknown }}');
            const ref = findHelmReleaseReferenceAtPosition(doc, new vscode.Position(0, 15));

            assert.strictEqual(ref, undefined);
        });

        test('should detect correct range', async () => {
            const doc = await createDocument('name: {{ .Release.Name }}');
            const ref = findHelmReleaseReferenceAtPosition(doc, new vscode.Position(0, 15));

            assert.ok(ref);
            assert.strictEqual(ref.range.start.character, 9); // .Release starts at 9
            assert.strictEqual(ref.range.end.character, 22); // .Release.Name ends at 22
        });
    });

    suite('getReleasePropertyDescription', () => {

        test('should return description for Name', () => {
            const desc = getReleasePropertyDescription('Name');
            assert.strictEqual(desc.title, 'Release Name');
            assert.strictEqual(desc.valueType, 'string');
            assert.ok(desc.description.includes('helm install'));
        });

        test('should return description for Namespace', () => {
            const desc = getReleasePropertyDescription('Namespace');
            assert.strictEqual(desc.title, 'Release Namespace');
            assert.strictEqual(desc.valueType, 'string');
            assert.ok(desc.description.includes('namespace'));
        });

        test('should return description for Service', () => {
            const desc = getReleasePropertyDescription('Service');
            assert.strictEqual(desc.title, 'Release Service');
            assert.strictEqual(desc.valueType, 'string');
            assert.strictEqual(desc.example, 'Helm');
        });

        test('should return description for IsUpgrade', () => {
            const desc = getReleasePropertyDescription('IsUpgrade');
            assert.strictEqual(desc.title, 'Is Upgrade');
            assert.strictEqual(desc.valueType, 'boolean');
            assert.ok(desc.description.includes('upgrade'));
        });

        test('should return description for IsInstall', () => {
            const desc = getReleasePropertyDescription('IsInstall');
            assert.strictEqual(desc.title, 'Is Install');
            assert.strictEqual(desc.valueType, 'boolean');
            assert.ok(desc.description.includes('install'));
        });

        test('should return description for Revision', () => {
            const desc = getReleasePropertyDescription('Revision');
            assert.strictEqual(desc.title, 'Release Revision');
            assert.strictEqual(desc.valueType, 'integer');
            assert.strictEqual(desc.example, '1');
        });

        test('should return description for all properties', () => {
            const properties = ['Name', 'Namespace', 'Service', 'IsUpgrade', 'IsInstall', 'Revision'] as const;

            for (const prop of properties) {
                const desc = getReleasePropertyDescription(prop);
                assert.ok(desc.title, `${prop} should have title`);
                assert.ok(desc.description, `${prop} should have description`);
                assert.ok(desc.valueType, `${prop} should have valueType`);
            }
        });
    });
});
