# マルチライン Helm Values 参照の検討

## 現状

現在の実装では、`{{ .Values.xxx }}` の検出は単一行内でのみ行われている。

```typescript
// helm-values-parser.ts:19
const regex = /\{\{[-\s]*\.Values\.([\w.\[\]0-9-]+)/g;
```

## 検討: マルチライン Values 参照は必要か？

### Helm テンプレートでの一般的なパターン

1. **単一行パターン（現在対応済み）**
   ```yaml
   image: {{ .Values.image.repository }}:{{ .Values.image.tag }}
   ```

2. **パイプ付きパターン（現在対応済み）**
   ```yaml
   replicas: {{ .Values.replicas | default 1 }}
   ```

3. **マルチライン制御構文**
   ```yaml
   {{- if .Values.ingress.enabled }}
   apiVersion: networking.k8s.io/v1
   kind: Ingress
   {{- end }}
   ```

4. **with ブロック内での参照**
   ```yaml
   {{- with .Values.nodeSelector }}
   nodeSelector:
     {{- toYaml . | nindent 8 }}
   {{- end }}
   ```

### 結論

**対応不要と判断**

理由:
1. `.Values.xxx` の参照自体は常に単一行で完結する
2. マルチラインになるのは制御構文 (`if`, `with`, `range`) であり、値参照部分ではない
3. `{{` と `}}` が別の行に分かれるケースは Helm の構文として不正
4. 実際のユースケースでマルチライン値参照は見られない

### 対応が必要になるケース（将来検討）

もしマルチライン対応が必要になった場合の実装案:

```typescript
// ドキュメント全体から {{ ... }} ブロックを抽出
function findAllHelmBlocks(document: vscode.TextDocument): HelmBlock[] {
    const text = document.getText();
    const regex = /\{\{[-\s]*(.*?)[-\s]*\}\}/gs; // s フラグでマルチライン対応
    // ...
}
```

ただし、この実装はパフォーマンスへの影響が大きいため、具体的なユースケースが出てきてから検討する。

## 関連

- [helm-values-parser.ts](../src/argo/helm-values-parser.ts)
