(function (root) {
  'use strict';

  function isFy27ProjectName(value) {
    return typeof value === 'string' && /^(?:#\s+)?FY27\b/i.test(value.normalize('NFKC').trim());
  }

  function fy27ProjectParts(value) {
    if (typeof value !== 'string') return null;
    const parts = value.trim().split(/\s+-\s+/);
    if (parts.length < 3 || !/^(?:#\s+)?FY27$/i.test(parts[0].normalize('NFKC'))) return null;
    const partner = parts[1].trim();
    const projectName = parts.slice(2).join(' - ').trim();
    return partner && projectName ? { partner, projectName } : null;
  }

  function requiredText(value, label) {
    if (typeof value !== 'string' || !value.trim() || /[\u0000-\u001f\u007f]/.test(value)) {
      throw new TypeError(`${label} must be nonempty, single-line text.`);
    }
    try { encodeURIComponent(value); }
    catch { throw new TypeError(`${label} must contain valid Unicode text.`); }
    return value.trim();
  }

  function pioneerProjectTitle(partner, projectName) {
    partner = requiredText(partner, 'Partner');
    projectName = requiredText(projectName, 'Project name');
    const parts = fy27ProjectParts(projectName);
    if (isFy27ProjectName(projectName) && !parts) {
      throw new TypeError('Enter the project name, or a complete FY27 - Partner - Project title.');
    }
    return `# FY27 - ${partner} - ${parts ? parts.projectName : projectName}`;
  }

  function pioneerChildTitle(deliverableType, completeProjectName) {
    const type = requiredText(deliverableType, 'Deliverable Type');
    requiredText(completeProjectName, 'Project name');
    return `${type} - ${completeProjectName}`;
  }

  const api = Object.freeze({ isFy27ProjectName, fy27ProjectParts, pioneerProjectTitle, pioneerChildTitle });
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.pmxPioneerProjectNames = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
