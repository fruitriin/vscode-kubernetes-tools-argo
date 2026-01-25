# Changelog (Argo Fork)

This changelog documents changes specific to the Argo Workflows fork.
For original extension changes, see the [upstream CHANGELOG](https://github.com/vscode-kubernetes-tools/vscode-kubernetes-tools/blob/master/CHANGELOG.md).

## [1.3.29-argo.7] - 2026-01-25

### Added (Fork-specific features)
- ✨ Argo Workflows template reference navigation
  - Go to Definition for `template:` and `templateRef.template`
  - Support for local templates, WorkflowTemplate, and ClusterWorkflowTemplate
- ✨ Parameter and artifact reference support
  - `{{inputs.parameters.*}}` navigation and hover
  - `{{outputs.parameters.*}}` navigation and hover
  - `{{inputs.artifacts.*}}` and `{{outputs.artifacts.*}}` support
  - `{{outputs.result}}` support for script templates
- ✨ Workflow variable hover and navigation
  - `{{workflow.*}}` variables (name, namespace, uid, parameters, etc.)
  - `{{steps.*}}` and `{{tasks.*}}` output references
  - `{{item}}` variable support for withItems/withParam
- ✨ Helm template support for Argo Workflows
  - `{{ include "template-name" . }}` navigation to _helpers.tpl
  - `{{ .Values.* }}` navigation to values.yaml
  - `{{ .Release.* }}` hover with documentation
  - Integration with helm template rendering
- 📝 Comprehensive sample files for testing
  - 11 Plain YAML samples (basic, templateRef, DAG, parameters, artifacts, variables, etc.)
  - 11 Helm template samples with equivalent functionality

### Based On
- Upstream version: 1.3.29
- Fork point: Initial fork from vscode-kubernetes-tools
- Repository: https://github.com/vscode-kubernetes-tools/vscode-kubernetes-tools

### License Compliance
- ✅ Apache License 2.0 maintained
- ✅ NOTICE file added with proper attribution
- ✅ Modified files marked with copyright notices
- ✅ README updated with fork information
- ✅ CONTRIBUTING updated for fork workflow

### Technical Details
- Added `src/argo/` directory with 10 new TypeScript files
- Integrated with existing YAML and Helm support
- Real-time file watching for WorkflowTemplate changes
- Helm chart rendering integration for template resolution
