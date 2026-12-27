'use strict';

const fs = require('fs');
const path = require('path');
const Module = require('module');
const url = require('url');

const REGEX_PRECEDING_KEYWORDS = new Set([
  'return',
  'typeof',
  'void',
  'delete',
  'in',
  'of',
  'instanceof',
  'new',
  'case',
  'throw',
  'yield',
  'await',
  'else',
  'do',
]);

function isIdentStart(code) {
  return (
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    code === 95 ||
    code === 36
  );
}

function isIdentPart(code) {
  return isIdentStart(code) || (code >= 48 && code <= 57);
}

function isRegexPrecedingPunct(ch) {
  return (
    ch === '=' ||
    ch === '(' ||
    ch === '[' ||
    ch === '{' ||
    ch === ',' ||
    ch === ';' ||
    ch === ':' ||
    ch === '?' ||
    ch === '!' ||
    ch === '&' ||
    ch === '|' ||
    ch === '^' ||
    ch === '~' ||
    ch === '+' ||
    ch === '-' ||
    ch === '*' ||
    ch === '%' ||
    ch === '<' ||
    ch === '>'
  );
}

function skipQuotedString(src, start) {
  const quote = src[start];
  let i = start + 1;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === quote) {
      return i + 1;
    }
    i++;
  }
  return src.length;
}

function skipRegexLiteral(src, start) {
  let i = start + 1;
  let inClass = false;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '[') {
      inClass = true;
      i++;
      continue;
    }
    if (ch === ']') {
      inClass = false;
      i++;
      continue;
    }
    if (ch === '/' && !inClass) {
      i++;
      while (i < src.length && isIdentPart(src.charCodeAt(i))) {
        i++;
      }
      return i;
    }
    if (ch === '\n' || ch === '\r') {
      return i;
    }
    i++;
  }
  return src.length;
}

/**
 * Strips JS line (`//`) and block (`/* ... *\/`) comments while preserving
 * single-quoted, double-quoted, template (including nested `${...}`), and regex literals.
 */
function stripComments(src) {
  return stripCommentsRange(src, 0, false).text;
}

function stripCommentsRange(src, start, stopAtClosingBrace) {
  let out = '';
  let i = start;
  const n = src.length;
  let braceDepth = 0;
  let canBeRegex = true;

  while (i < n) {
    const ch = src[i];
    const nx = src[i + 1];

    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      out += ch;
      i++;
      continue;
    }

    // Line comment
    if (ch === '/' && nx === '/') {
      i += 2;
      while (i < n && src[i] !== '\n') {
        i++;
      }
      out += ' ';
      continue;
    }

    // Block comment
    if (ch === '/' && nx === '*') {
      i += 2;
      while (i + 1 < n && !(src[i] === '*' && src[i + 1] === '/')) {
        i++;
      }
      i = i + 1 < n ? i + 2 : n;
      out += ' ';
      continue;
    }

    // Single- or double-quoted string literal
    if (ch === "'" || ch === '"') {
      const end = skipQuotedString(src, i);
      out += src.slice(i, end);
      i = end;
      canBeRegex = false;
      continue;
    }

    // Template literal (with nested ${ ... } expressions)
    if (ch === '`') {
      out += '`';
      i++;
      while (i < n) {
        const tc = src[i];
        if (tc === '\\') {
          out += src.slice(i, Math.min(n, i + 2));
          i += 2;
          continue;
        }
        if (tc === '`') {
          out += '`';
          i++;
          break;
        }
        if (tc === '$' && src[i + 1] === '{') {
          out += '${';
          const expr = stripCommentsRange(src, i + 2, true);
          out += expr.text;
          i = expr.index;
          continue;
        }
        out += tc;
        i++;
      }
      canBeRegex = false;
      continue;
    }

    // Regex literal
    if (ch === '/' && canBeRegex) {
      const end = skipRegexLiteral(src, i);
      out += src.slice(i, end);
      i = end;
      canBeRegex = false;
      continue;
    }

    // Identifiers and keywords
    if (isIdentStart(src.charCodeAt(i))) {
      let j = i + 1;
      while (j < n && isIdentPart(src.charCodeAt(j))) {
        j++;
      }
      const word = src.slice(i, j);
      out += word;
      i = j;
      canBeRegex = REGEX_PRECEDING_KEYWORDS.has(word);
      continue;
    }

    // Numbers
    if (ch >= '0' && ch <= '9') {
      let j = i + 1;
      while (j < n && (isIdentPart(src.charCodeAt(j)) || src[j] === '.')) {
        j++;
      }
      out += src.slice(i, j);
      i = j;
      canBeRegex = false;
      continue;
    }

    if (ch === '{') {
      braceDepth++;
      out += ch;
      i++;
      canBeRegex = true;
      continue;
    }

    if (ch === '}') {
      out += ch;
      i++;
      if (stopAtClosingBrace && braceDepth === 0) {
        return { text: out, index: i };
      }
      if (braceDepth > 0) {
        braceDepth--;
      }
      canBeRegex = false;
      continue;
    }

    out += ch;
    i++;
    canBeRegex = isRegexPrecedingPunct(ch);
  }

  return { text: out, index: i };
}

function skipTemplateLiteral(src, start) {
  let i = start + 1;
  const n = src.length;
  while (i < n) {
    const ch = src[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '`') {
      return i + 1;
    }
    if (ch === '$' && src[i + 1] === '{') {
      i += 2;
      let depth = 1;
      let canBeRegex = true;
      while (i < n && depth > 0) {
        const ec = src[i];
        if (ec === "'" || ec === '"') {
          i = skipQuotedString(src, i);
          canBeRegex = false;
          continue;
        }
        if (ec === '`') {
          i = skipTemplateLiteral(src, i);
          canBeRegex = false;
          continue;
        }
        if (ec === '/' && canBeRegex) {
          i = skipRegexLiteral(src, i);
          canBeRegex = false;
          continue;
        }
        if (ec === '{') {
          depth++;
          canBeRegex = true;
        } else if (ec === '}') {
          depth--;
          canBeRegex = false;
        } else if (ec !== ' ' && ec !== '\t' && ec !== '\r' && ec !== '\n') {
          canBeRegex = isRegexPrecedingPunct(ec);
        }
        i++;
      }
      continue;
    }
    i++;
  }
  return n;
}

function splitTopLevel(src, delimiter) {
  const parts = [];
  let start = 0;
  let depth = 0;
  let canBeRegex = true;
  let i = 0;
  const n = src.length;

  while (i < n) {
    const ch = src[i];
    if (ch === "'" || ch === '"') {
      i = skipQuotedString(src, i);
      canBeRegex = false;
      continue;
    }
    if (ch === '`') {
      i = skipTemplateLiteral(src, i);
      canBeRegex = false;
      continue;
    }
    if (ch === '/' && canBeRegex) {
      i = skipRegexLiteral(src, i);
      canBeRegex = false;
      continue;
    }
    if (ch === '(' || ch === '{' || ch === '[') {
      depth++;
      canBeRegex = true;
      i++;
      continue;
    }
    if (ch === ')' || ch === '}' || ch === ']') {
      if (depth > 0) {
        depth--;
      }
      canBeRegex = false;
      i++;
      continue;
    }
    if (depth === 0 && ch === delimiter) {
      parts.push(src.slice(start, i));
      start = i + 1;
      canBeRegex = true;
      i++;
      continue;
    }
    if (ch !== ' ' && ch !== '\t' && ch !== '\r' && ch !== '\n') {
      canBeRegex = isRegexPrecedingPunct(ch);
    }
    i++;
  }

  parts.push(src.slice(start));
  return parts;
}

function findTopLevelAssign(src) {
  let depth = 0;
  let canBeRegex = true;
  let i = 0;
  const n = src.length;

  while (i < n) {
    const ch = src[i];
    if (ch === "'" || ch === '"') {
      i = skipQuotedString(src, i);
      canBeRegex = false;
      continue;
    }
    if (ch === '`') {
      i = skipTemplateLiteral(src, i);
      canBeRegex = false;
      continue;
    }
    if (ch === '/' && canBeRegex) {
      i = skipRegexLiteral(src, i);
      canBeRegex = false;
      continue;
    }
    if (ch === '(' || ch === '{' || ch === '[') {
      depth++;
      canBeRegex = true;
      i++;
      continue;
    }
    if (ch === ')' || ch === '}' || ch === ']') {
      if (depth > 0) {
        depth--;
      }
      canBeRegex = false;
      i++;
      continue;
    }
    if (
      depth === 0 &&
      ch === '=' &&
      src[i + 1] !== '=' &&
      src[i + 1] !== '>' &&
      src[i - 1] !== '=' &&
      src[i - 1] !== '!' &&
      src[i - 1] !== '<' &&
      src[i - 1] !== '>'
    ) {
      return i;
    }
    if (ch !== ' ' && ch !== '\t' && ch !== '\r' && ch !== '\n') {
      canBeRegex = isRegexPrecedingPunct(ch);
    }
    i++;
  }

  return -1;
}

function findTopLevelColon(src) {
  let depth = 0;
  let i = 0;
  const n = src.length;
  while (i < n) {
    const ch = src[i];
    if (ch === "'" || ch === '"') {
      i = skipQuotedString(src, i);
      continue;
    }
    if (ch === '`') {
      i = skipTemplateLiteral(src, i);
      continue;
    }
    if (ch === '(' || ch === '{' || ch === '[') {
      depth++;
      i++;
      continue;
    }
    if (ch === ')' || ch === '}' || ch === ']') {
      if (depth > 0) {
        depth--;
      }
      i++;
      continue;
    }
    if (depth === 0 && ch === ':') {
      return i;
    }
    i++;
  }
  return -1;
}

function unquoteKey(rawKey) {
  const k = rawKey.trim();
  if (
    k.length >= 2 &&
    ((k[0] === "'" && k[k.length - 1] === "'") ||
      (k[0] === '"' && k[k.length - 1] === '"'))
  ) {
    return k.slice(1, -1);
  }
  return k;
}

function extractObjectPatternKeys(pattern) {
  const trimmed = pattern.trim();
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) {
    return [];
  }
  const inner = trimmed.slice(1, -1).trim();
  if (!inner) {
    return [];
  }
  const entries = splitTopLevel(inner, ',');
  const keys = [];
  for (const rawEntry of entries) {
    const entry = rawEntry.trim();
    if (!entry || entry.startsWith('...')) {
      continue;
    }
    const colonIdx = findTopLevelColon(entry);
    const assignIdx = findTopLevelAssign(entry);
    let cutIdx = -1;
    if (colonIdx !== -1 && assignIdx !== -1) {
      cutIdx = Math.min(colonIdx, assignIdx);
    } else if (colonIdx !== -1) {
      cutIdx = colonIdx;
    } else if (assignIdx !== -1) {
      cutIdx = assignIdx;
    }
    const keyPart = cutIdx === -1 ? entry : entry.slice(0, cutIdx);
    const key = unquoteKey(keyPart);
    if (key) {
      keys.push(key);
    }
  }
  return keys;
}

function parseParams(fn) {
  const cleaned = stripComments(Function.prototype.toString.call(fn)).trim();

  // Single unparenthesized arrow parameter: `x => ...` or `async x => ...`
  const singleArrow = cleaned.match(/^(?:async\s+)?([A-Za-z_$][\w$]*)\s*=>/);
  if (singleArrow) {
    return [{ kind: 'id', name: singleArrow[1], hasDefault: false, isRest: false }];
  }

  const open = cleaned.indexOf('(');
  if (open < 0) {
    return [];
  }

  let depth = 0;
  let close = -1;
  let canBeRegex = true;
  let i = open;
  while (i < cleaned.length) {
    const ch = cleaned[i];
    if (ch === "'" || ch === '"') {
      i = skipQuotedString(cleaned, i);
      canBeRegex = false;
      continue;
    }
    if (ch === '`') {
      i = skipTemplateLiteral(cleaned, i);
      canBeRegex = false;
      continue;
    }
    if (ch === '/' && canBeRegex) {
      i = skipRegexLiteral(cleaned, i);
      canBeRegex = false;
      continue;
    }
    if (ch === '(' || ch === '{' || ch === '[') {
      depth++;
      canBeRegex = true;
      i++;
      continue;
    }
    if (ch === ')' || ch === '}' || ch === ']') {
      depth--;
      canBeRegex = false;
      if (depth === 0 && ch === ')') {
        close = i;
        break;
      }
      i++;
      continue;
    }
    if (ch !== ' ' && ch !== '\t' && ch !== '\r' && ch !== '\n') {
      canBeRegex = isRegexPrecedingPunct(ch);
    }
    i++;
  }

  if (close < 0) {
    return [];
  }

  const inner = cleaned.slice(open + 1, close).trim();
  if (!inner) {
    return [];
  }

  const rawParts = splitTopLevel(inner, ',');
  const params = [];
  for (const raw of rawParts) {
    const seg = raw.trim();
    if (!seg) {
      continue;
    }
    const assignIdx = findTopLevelAssign(seg);
    const hasDefault = assignIdx !== -1;
    let lhs = (hasDefault ? seg.slice(0, assignIdx) : seg).trim();
    let isRest = false;
    if (lhs.startsWith('...')) {
      isRest = true;
      lhs = lhs.slice(3).trim();
    }
    if (lhs.startsWith('{') && lhs.endsWith('}')) {
      params.push({
        kind: 'object',
        keys: extractObjectPatternKeys(lhs),
        hasDefault,
        isRest,
      });
    } else if (lhs.startsWith('[') && lhs.endsWith(']')) {
      params.push({
        kind: 'array',
        keys: [],
        hasDefault,
        isRest,
      });
    } else {
      params.push({
        kind: 'id',
        name: lhs,
        hasDefault,
        isRest,
      });
    }
  }
  return params;
}

function hasOwn(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function resolveParamValue(param, services, hookArgs, isSingleParam) {
  if (param.kind === 'object') {
    const usesServices = param.keys.some((k) => hasOwn(services, k));
    return usesServices ? Object.assign({}, hookArgs, services) : hookArgs;
  }
  if (param.kind === 'array') {
    return Array.isArray(hookArgs) ? hookArgs : [hookArgs];
  }

  const name = param.name;
  if (isSingleParam) {
    if (name.startsWith('$')) {
      return hasOwn(services, name) ? services[name] : undefined;
    }
    if (param.hasDefault) {
      return hasOwn(services, name) ? services[name] : undefined;
    }
    return hookArgs;
  }

  if (hasOwn(services, name)) {
    return services[name];
  }
  if (name.startsWith('$')) {
    return undefined;
  }
  if (param.hasDefault) {
    return undefined;
  }
  return hookArgs;
}

function createInjector(services) {
  const injector = {
    resolve(name) {
      if (hasOwn(services, name)) {
        return services[name];
      }
      if (name === '$injector' || name === 'injector') {
        return injector;
      }
      return undefined;
    },
  };
  return injector;
}

async function runHookMain() {
  const origLoad = Module._load;
  Module._load = function (req, parent, isMain) {
    try {
      return origLoad.apply(this, arguments);
    } catch (e) {
      if (
        e &&
        e.code === 'MODULE_NOT_FOUND' &&
        (req === 'nativescript' || req === '@nativescript/core/hooks')
      ) {
        return { defineHook: (x) => x };
      }
      throw e;
    }
  };
  globalThis.defineHook = (x) => x;

  const hookPath = path.resolve(process.argv[1]);
  const projectDir = path.resolve(process.env.NS_PROJECT_DIR || process.cwd());
  const hookArgs = JSON.parse(process.env.NS_HOOK_ARGS || '{}');

  const logger = {
    info: (...a) => console.log(...a),
    out: (...a) => console.log(...a),
    printMarkdown: (...a) => console.log(...a),
    printInfoMessageOnSameLine: (...a) => console.log(...a),
    warn: (...a) => console.warn(...a),
    error: (...a) => console.error(...a),
    trace: () => {},
    debug: () => {},
  };

  const pkgPath = path.join(projectDir, 'package.json');
  let pkg = {};
  try {
    if (fs.existsSync(pkgPath)) {
      pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    }
  } catch (_) {}

  const nsCfg =
    pkg && typeof pkg.nativescript === 'object' && pkg.nativescript ? pkg.nativescript : {};
  const projId = process.env.NS_APP_ID || nsCfg.id || pkg.id || hookArgs.projectId || '';
  const rawAppPath = String(process.env.NS_APP_PATH || nsCfg.appPath || 'src').trim() || 'src';
  const appDirectoryPath = path.isAbsolute(rawAppPath)
    ? rawAppPath
    : path.join(projectDir, rawAppPath);
  const projectData = {
    projectDir,
    projectFilePath: pkgPath,
    projectName: pkg.name || path.basename(projectDir),
    projectId: projId,
    projectIdentifiers: { ios: projId, android: projId },
    appDirectoryPath,
    appResourcesDirectoryPath: path.join(projectDir, 'App_Resources'),
    platformsDir: path.join(projectDir, 'platforms'),
    dependencies: pkg.dependencies || {},
    devDependencies: pkg.devDependencies || {},
    packageJsonData: pkg,
    nsConfig: nsCfg,
    initializeProjectData: () => {},
  };

  const options = Object.assign({}, hookArgs, { path: projectDir });
  const toErr = (m) =>
    m instanceof Error
      ? m
      : new Error(typeof m === 'string' ? m : (m && (m.formatStr || m.message)) || String(m));
  const errors = {
    fail: (m) => {
      throw toErr(m);
    },
    failWithHelp: (m) => {
      throw toErr(m);
    },
    failWithoutHelp: (m) => {
      throw toErr(m);
    },
  };

  const fsCompat = Object.assign({}, fs, {
    exists: (p) => fs.existsSync(p),
    readText: (p, enc) => fs.readFileSync(p, enc || 'utf8'),
    readJson: (p) => JSON.parse(fs.readFileSync(p, 'utf8')),
    writeFile: (p, data, enc) => {
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, data, enc || 'utf8');
    },
    writeJson: (p, data, sp) => {
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, JSON.stringify(data, null, sp === undefined ? 2 : sp));
    },
    createDirectory: (p) => fs.mkdirSync(p, { recursive: true }),
    ensureDirectoryExists: (p) => fs.mkdirSync(p, { recursive: true }),
    deleteFile: (p) => {
      if (fs.existsSync(p)) {
        fs.unlinkSync(p);
      }
    },
    deleteDirectory: (p) => fs.rmSync(p, { recursive: true, force: true }),
    readDirectory: (p) => fs.readdirSync(p),
    copyFile: (s, d) => {
      fs.mkdirSync(path.dirname(d), { recursive: true });
      fs.copyFileSync(s, d);
    },
    getFsStats: (p) => fs.statSync(p),
  });

  const services = {
    $logger: logger,
    logger,
    $projectData: projectData,
    projectData,
    $options: options,
    options,
    $errors: errors,
    errors,
    $fs: fsCompat,
    fs: fsCompat,
    hookArgs,
    $hookArgs: hookArgs,
    projectDir,
    $projectDir: projectDir,
  };
  const injector = createInjector(services);
  services.$injector = injector;
  services.injector = injector;

  let rawMod;
  try {
    rawMod = require(hookPath);
  } catch (e) {
    if (e && (e.code === 'ERR_REQUIRE_ESM' || e.code === 'ERR_REQUIRE_ASYNC_MODULE')) {
      rawMod = await import(url.pathToFileURL(hookPath).href);
    } else {
      throw e;
    }
  }

  const mod =
    rawMod && rawMod.default !== undefined && typeof rawMod.run !== 'function'
      ? rawMod.default
      : rawMod;
  if (!mod) {
    return;
  }

  let res;
  if (typeof mod === 'object' && typeof mod.run === 'function') {
    res = mod.run({ hookArgs, projectDir, logger, wrap: (fn) => fn });
  } else if (typeof mod === 'function') {
    const params = parseParams(mod);
    if (params.length === 0) {
      res = mod.length <= 1 ? mod(hookArgs) : mod(logger, hookArgs, injector);
    } else if (params.length === 1) {
      res = mod(resolveParamValue(params[0], services, hookArgs, true));
    } else {
      const args = params.map((p) => resolveParamValue(p, services, hookArgs, false));
      res = mod.apply(null, args);
    }
  }

  if (res && typeof res.then === 'function') {
    res = await res;
  }

  emitDirectiveIfPresent(res);
}

const DIRECTIVE_KEYS = [
  'extraWatchPatterns',
  'extra_watch_patterns',
  'extraEnv',
  'extra_env',
  'extraArgs',
  'extra_args',
  'skip',
  'notes',
];

function isStringArray(v) {
  return Array.isArray(v) && v.every((item) => typeof item === 'string');
}

function isPlainStringMap(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) {
    return false;
  }
  const proto = Object.getPrototypeOf(v);
  if (proto !== Object.prototype && proto !== null) {
    return false;
  }
  for (const k of Object.keys(v)) {
    if (typeof v[k] !== 'string') {
      return false;
    }
  }
  return true;
}

function emitDirectiveIfPresent(val) {
  if (!val || typeof val !== 'object' || Array.isArray(val)) {
    return;
  }
  const out = {};
  let hasDirective = false;
  for (const key of DIRECTIVE_KEYS) {
    if (!hasOwn(val, key) || val[key] === undefined) {
      continue;
    }
    const fieldVal = val[key];
    if (key === 'skip') {
      if (typeof fieldVal !== 'boolean') {
        continue;
      }
    } else if (key === 'extraEnv' || key === 'extra_env') {
      if (!isPlainStringMap(fieldVal)) {
        continue;
      }
    } else if (!isStringArray(fieldVal)) {
      continue;
    }
    out[key] = fieldVal;
    hasDirective = true;
  }
  if (hasDirective) {
    const payload = JSON.stringify(out);
    const resultFile = process.env.NS_HOOK_RESULT_FILE;
    if (resultFile) {
      fs.writeFileSync(resultFile, payload, 'utf8');
    } else {
      process.stdout.write(`\n__NS_HOOK_RESULT__:${payload}\n`);
    }
  }
}

const isDirectRun =
  typeof module === 'undefined' ||
  module.id === '[eval]' ||
  require.main === module;

if (!isDirectRun) {
  module.exports = {
    stripComments,
    parseParams,
    extractObjectPatternKeys,
    resolveParamValue,
    createInjector,
    emitDirectiveIfPresent,
  };
} else {
  runHookMain().catch((e) => {
    process.stderr.write(String((e && e.stack) || e));
    process.exit(1);
  });
}
