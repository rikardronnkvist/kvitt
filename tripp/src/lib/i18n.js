import svSe from '../i18n/sv-se.json';

function getValue(path) {
  return path.split('.').reduce((acc, part) => (acc && typeof acc === 'object' ? acc[part] : undefined), svSe);
}

export function t(key, variables = {}) {
  const template = getValue(key);
  if (typeof template !== 'string') {
    return key;
  }
  return template.replace(/\{(\w+)\}/g, (_, name) => (variables[name] == null ? `{${name}}` : String(variables[name])));
}
