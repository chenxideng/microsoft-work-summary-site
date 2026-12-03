import { lstatSync, readFileSync } from 'node:fs';
import { controlError } from './control-store.js';

// Deliberately not a directory walk: state, caches, tfvars, certificates,
// tokens and unrelated files can never become customer workstation assets.
export const COMPANY_DEPLOYMENT_ASSETS = [
  'backend.tf', 'main.tf', 'outputs.tf', 'variables.tf', 'versions.tf',
  '.terraform.lock.hcl', '.gitignore', 'Deploy-Fabric.ps1', 'README.md',
  'RUNTIME-SQL.md', 'runtime-grants.sql', 'Connect-FabricRuntime.ps1',
  'Connect-FabricRuntime.sh', 'fabric-runtime.schema.json'
].map(name => ({
  source: `deployment/fabric/${name}`, name: `fabric-deployment/${name}`
})).concat([{
  source: 'deployment/fabric-postprovision.schema.json',
  name: 'fabric-deployment/fabric-postprovision.schema.json'
}, {
  source: 'deployment/MIRROR-READINESS.md',
  name: 'fabric-deployment/MIRROR-READINESS.md'
}, {
  source: 'fabric/alerts.sql',
  name: 'fabric-deployment/alerts.sql'
}, {
  source: 'fabric/consumption-analysis.py',
  name: 'fabric-deployment/consumption-analysis.py'
}, {
  source: 'fabric/business-configuration.sql',
  name: 'fabric-deployment/business-configuration.sql'
}]);

export function readCompanyDeploymentAssets(base = new URL('./', import.meta.url)) {
  try {
    return COMPANY_DEPLOYMENT_ASSETS.map(item => {
      const location = new URL(item.source, base);
      const stat = lstatSync(location);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1024 * 1024) {
        throw new Error('Unapproved public deployment file.');
      }
      const bytes = readFileSync(location);
      const text = bytes.toString('utf8');
      if (/-----BEGIN (?:[A-Z ]+)?PRIVATE KEY-----|eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]+\./.test(text)) {
        throw new Error('Credential material is not a public deployment asset.');
      }
      return { ...item, bytes };
    });
  } catch {
    throw controlError('The public Fabric deployment files are unavailable. No partial company package was issued.', 503);
  }
}
