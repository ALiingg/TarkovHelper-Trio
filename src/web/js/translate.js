// The tarkov.dev data files store translation keys (e.g. "5a68663e86f774501078f78a name") at the places
// listed in their "translations" array (JSONPath). This resolves those keys to Chinese, falling back to English.
// Only the small JSONPath subset those lists use is supported: .name  .*  [*]  ['a','b']  ..name

function tokenize(path) {
  const tokens = [];
  let i = 1; // skip "$"
  const readName = () => {
    let j = i;
    while (j < path.length && /[A-Za-z0-9_$*]/.test(path[j])) j++;
    const name = path.slice(i, j);
    i = j;
    return name;
  };
  while (i < path.length) {
    if (path.startsWith('..', i)) {
      i += 2;
      const name = readName();
      tokens.push({ recursive: true, names: name ? [name] : null });
    } else if (path[i] === '.') {
      i++;
      tokens.push({ names: [readName()] });
    } else if (path[i] === '[') {
      const end = path.indexOf(']', i);
      const inner = path.slice(i + 1, end);
      i = end + 1;
      const names = inner === '*' ? ['*'] : inner.split(',').map((s) => s.trim().replace(/^'|'$/g, ''));
      const last = tokens[tokens.length - 1];
      if (last && last.recursive && !last.names) last.names = names;
      else tokens.push({ names });
    } else {
      i++;
    }
  }
  return tokens;
}

function select(value, names, out) {
  if (value === null || typeof value !== 'object') return;
  if (names.length === 1 && names[0] === '*') {
    for (const key of Object.keys(value)) out.push({ parent: value, key });
    return;
  }
  for (const name of names) {
    if (Object.prototype.hasOwnProperty.call(value, name)) out.push({ parent: value, key: name });
  }
}

function descendants(value, out) {
  if (value === null || typeof value !== 'object') return;
  out.push(value);
  for (const key of Object.keys(value)) descendants(value[key], out);
}

function evaluate(root, tokens) {
  let nodes = [{ parent: null, key: null, value: root }];
  for (const token of tokens) {
    const next = [];
    for (const node of nodes) {
      const value = node.parent ? node.parent[node.key] : node.value;
      if (token.recursive) {
        const all = [];
        descendants(value, all);
        for (const d of all) select(d, token.names, next);
      } else {
        select(value, token.names, next);
      }
    }
    nodes = next;
  }
  return nodes.filter((n) => n.parent);
}

export function translate(file, primary, fallback) {
  if (!file?.translations) return;
  for (const path of file.translations) {
    for (const { parent, key } of evaluate(file, tokenize(path))) {
      const k = parent[key];
      if (typeof k !== 'string') continue;
      parent[key] = primary?.[k] ?? fallback?.[k] ?? k;
    }
  }
}
