'use strict';

const fs = require('fs');
const path = require('path');
const Module = require('module');

function mergeConfig(a, b) {
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.concat(b);
  }
  if (
    a &&
    b &&
    typeof a === 'object' &&
    typeof b === 'object' &&
    !Array.isArray(a) &&
    !Array.isArray(b)
  ) {
    const merged = Object.assign({}, a);
    for (const k of Object.keys(b)) {
      merged[k] = k in merged ? mergeConfig(merged[k], b[k]) : b[k];
    }
    return merged;
  }
  return b;
}

function tokenize(s) {
  const out = [];
  let i = 0;
  const n = s.length;
  const isIdStart = (c) =>
    (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 36;
  const isIdPart = (c) => isIdStart(c) || (c >= 48 && c <= 57);

  while (i < n) {
    const c = s[i];
    const nx = s[i + 1];

    if (c === ' ' || c === '\t' || c === '\r' || c === '\n') {
      let j = i + 1;
      while (j < n && (s[j] === ' ' || s[j] === '\t' || s[j] === '\r' || s[j] === '\n')) {
        j++;
      }
      out.push({ t: 'ws', v: s.slice(i, j) });
      i = j;
      continue;
    }

    if (c === '/' && nx === '/') {
      let j = i + 2;
      while (j < n && s[j] !== '\n') {
        j++;
      }
      out.push({ t: 'cmt', v: s.slice(i, j) });
      i = j;
      continue;
    }

    if (c === '/' && nx === '*') {
      let j = i + 2;
      while (j + 1 < n && !(s[j] === '*' && s[j + 1] === '/')) {
        j++;
      }
      j = j + 1 < n ? j + 2 : n;
      out.push({ t: 'cmt', v: s.slice(i, j) });
      i = j;
      continue;
    }

    if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < n && s[j] !== c) {
        if (s[j] === '\\') {
          j++;
        }
        j++;
      }
      j = j < n ? j + 1 : n;
      out.push({ t: 'str', v: s.slice(i, j) });
      i = j;
      continue;
    }

    if (c === '`') {
      let j = i + 1;
      let depth = 0;
      while (j < n) {
        const ch = s[j];
        if (ch === '\\') {
          j += 2;
          continue;
        }
        if (depth === 0 && ch === '`') {
          j++;
          break;
        }
        if (s.charCodeAt(j) === 36 && s[j + 1] === '{') {
          depth++;
          j += 2;
          continue;
        }
        if (depth > 0) {
          if (ch === '{') {
            depth++;
            j++;
            continue;
          }
          if (ch === '}') {
            depth--;
            j++;
            continue;
          }
          if (ch === "'" || ch === '"') {
            j++;
            while (j < n && s[j] !== ch) {
              if (s[j] === '\\') {
                j++;
              }
              j++;
            }
            if (j < n) {
              j++;
            }
            continue;
          }
        }
        j++;
      }
      out.push({ t: 'str', v: s.slice(i, j) });
      i = j;
      continue;
    }

    if (isIdStart(s.charCodeAt(i))) {
      let j = i + 1;
      while (j < n && isIdPart(s.charCodeAt(j))) {
        j++;
      }
      out.push({ t: 'id', v: s.slice(i, j) });
      i = j;
      continue;
    }

    if (c === '=' && nx === '>') {
      out.push({ t: 'punc', v: '=>' });
      i += 2;
      continue;
    }

    out.push({ t: 'punc', v: c });
    i++;
  }

  return out;
}

function transformTs(src) {
  const toks = tokenize(src.replace(/^\uFEFF/, ''));
  const n = toks.length;
  const nextSig = (idx) => {
    let k = idx + 1;
    while (k < n && (toks[k].t === 'ws' || toks[k].t === 'cmt')) {
      k++;
    }
    return k;
  };
  const prevSig = (idx) => {
    let k = idx - 1;
    while (k >= 0 && (toks[k].t === 'ws' || toks[k].t === 'cmt')) {
      k--;
    }
    return k;
  };
  const isEnd = (idx) =>
    (toks[idx].t === 'punc' && toks[idx].v === ';') ||
    (toks[idx].t === 'ws' && toks[idx].v.indexOf('\n') !== -1);
  const skipBal = (start, op, cl) => {
    let d = 1;
    let k = start + 1;
    while (k < n && d > 0) {
      if (toks[k].t === 'punc') {
        if (toks[k].v === op) {
          d++;
        } else if (toks[k].v === cl) {
          d--;
        }
      }
      k++;
    }
    return d === 0 ? k : -1;
  };

  let out = '';
  let i = 0;
  let bd = 0;

  while (i < n) {
    const tk = toks[i];
    if (tk.t === 'ws' || tk.t === 'cmt' || tk.t === 'str') {
      out += tk.v;
      i++;
      continue;
    }

    if (tk.t === 'id' && tk.v === 'export') {
      const p = prevSig(i);
      const ns = nextSig(i);
      if (!(p >= 0 && toks[p].v === '.') && ns < n && toks[ns].t === 'id') {
        if (toks[ns].v === 'default') {
          out += 'module.exports=';
          i = ns + 1;
          continue;
        }
        if (bd === 0 && (toks[ns].v === 'interface' || toks[ns].v === 'type')) {
          i = ns;
          continue;
        }
      }
    }

    if (bd === 0 && tk.t === 'id' && tk.v === 'interface') {
      const p = prevSig(i);
      const ns = nextSig(i);
      if (!(p >= 0 && toks[p].v === '.') && ns < n && toks[ns].t === 'id') {
        let j = ns + 1;
        while (
          j < n &&
          !(toks[j].t === 'punc' && toks[j].v === '{') &&
          !(toks[j].t === 'punc' && toks[j].v === ';')
        ) {
          j++;
        }
        if (j < n && toks[j].v === '{') {
          const end = skipBal(j, '{', '}');
          if (end !== -1) {
            const af = nextSig(end - 1);
            i = af < n && toks[af].v === ';' ? af + 1 : end;
            continue;
          }
        }
      }
    }

    if (bd === 0 && tk.t === 'id' && tk.v === 'type') {
      const p = prevSig(i);
      const ns = nextSig(i);
      if (
        !(
          p >= 0 &&
          (toks[p].v === '.' ||
            toks[p].v === ':' ||
            toks[p].v === 'const' ||
            toks[p].v === 'let' ||
            toks[p].v === 'var')
        ) &&
        ns < n &&
        toks[ns].t === 'id'
      ) {
        let j = nextSig(ns);
        if (j < n && toks[j].v === '<') {
          const eg = skipBal(j, '<', '>');
          if (eg !== -1) {
            j = nextSig(eg - 1);
          }
        }
        if (j < n && toks[j].v === '=') {
          let k = j + 1;
          let td = 0;
          let ea = true;
          while (k < n) {
            const kt = toks[k];
            if (kt.t === 'cmt') {
              k++;
              continue;
            }
            if (kt.t === 'ws') {
              if (td === 0 && kt.v.indexOf('\n') !== -1) {
                const nx = nextSig(k);
                if (!ea && !(nx < n && (toks[nx].v === '|' || toks[nx].v === '&'))) {
                  break;
                }
              }
              k++;
              continue;
            }
            if (kt.t === 'punc') {
              const v = kt.v;
              if (v === '<' || v === '(' || v === '[' || v === '{') {
                td++;
                k++;
                ea = true;
                continue;
              }
              if (v === '>' || v === ')' || v === ']' || v === '}') {
                if (td > 0) {
                  td--;
                }
                k++;
                ea = false;
                continue;
              }
              if (v === '|' || v === '&') {
                k++;
                ea = true;
                continue;
              }
              if (td === 0 && v === ';') {
                k++;
                break;
              }
            }
            if (kt.t === 'id') {
              ea =
                kt.v === 'keyof' ||
                kt.v === 'typeof' ||
                kt.v === 'readonly' ||
                kt.v === 'infer' ||
                kt.v === 'extends' ||
                kt.v === 'is';
            } else {
              ea = false;
            }
            k++;
          }
          i = k;
          continue;
        }
      }
    }

    if (tk.t === 'id' && (tk.v === 'const' || tk.v === 'let' || tk.v === 'var')) {
      const p = prevSig(i);
      const ns = nextSig(i);
      if (!(p >= 0 && toks[p].v === '.') && ns < n) {
        let pe = -1;
        if (toks[ns].t === 'id') {
          pe = ns + 1;
        } else if (toks[ns].v === '{' || toks[ns].v === '[') {
          pe = skipBal(ns, toks[ns].v, toks[ns].v === '{' ? '}' : ']');
        }
        if (pe !== -1) {
          const cl = nextSig(pe - 1);
          if (cl < n && toks[cl].v === ':') {
            let j = cl + 1;
            let td = 0;
            while (j < n) {
              const jt = toks[j];
              if (jt.t === 'punc') {
                const v = jt.v;
                if (v === '<' || v === '(' || v === '[' || v === '{') {
                  td++;
                } else if (v === '>' || v === ')' || v === ']' || v === '}') {
                  td = Math.max(0, td - 1);
                } else if (td === 0 && (v === '=' || v === ';')) {
                  break;
                }
              }
              j++;
            }
            if (j < n && td === 0) {
              for (let k = i; k < cl; k++) {
                out += toks[k].v;
              }
              i = j;
              continue;
            }
          }
        }
      }
    }

    if (tk.t === 'id' && tk.v === 'import') {
      const p = prevSig(i);
      const ns = nextSig(i);
      const atDot = p >= 0 && toks[p].v === '.';
      const isCall = ns < n && toks[ns].t === 'punc' && (toks[ns].v === '(' || toks[ns].v === '.');
      if (!atDot && !isCall) {
        let j = i + 1;
        let ibd = 0;
        while (j < n) {
          if (toks[j].t === 'punc' && toks[j].v === '{') {
            ibd++;
          } else if (toks[j].t === 'punc' && toks[j].v === '}') {
            ibd = Math.max(0, ibd - 1);
          } else if (ibd === 0 && isEnd(j)) {
            if (toks[j].v === ';') {
              j++;
            }
            break;
          }
          j++;
        }
        const sigs = [];
        for (let k = i + 1; k < j; k++) {
          if (
            toks[k].t !== 'ws' &&
            toks[k].t !== 'cmt' &&
            !(toks[k].t === 'punc' && toks[k].v === ';')
          ) {
            sigs.push(toks[k]);
          }
        }
        if (
          sigs.length > 0 &&
          !(sigs[0].t === 'id' && sigs[0].v === 'type' && (sigs.length < 2 || sigs[1].v !== 'from'))
        ) {
          if (sigs[0].t === 'str') {
            out += 'require(' + sigs[0].v + ');';
          } else {
            let fi = -1;
            for (let k = 0; k < sigs.length; k++) {
              if (sigs[k].t === 'id' && sigs[k].v === 'from') {
                fi = k;
              }
            }
            if (fi > 0 && fi + 1 < sigs.length && sigs[fi + 1].t === 'str') {
              const ml = sigs[fi + 1].v;
              const hd = sigs.slice(0, fi);
              const ps = [];
              let h = 0;
              if (h < hd.length && hd[h].t === 'id') {
                ps.push('const ' + hd[h].v + '=require(' + ml + ');');
                h++;
                if (h < hd.length && hd[h].v === ',') {
                  h++;
                }
              }
              if (h < hd.length && hd[h].v === '*' && h + 2 < hd.length && hd[h + 1].v === 'as') {
                ps.push('const ' + hd[h + 2].v + '=require(' + ml + ');');
              } else if (h < hd.length && hd[h].v === '{') {
                const its = [];
                let cur = [];
                for (let k = h + 1; k < hd.length && hd[k].v !== '}'; k++) {
                  if (hd[k].v === ',') {
                    if (cur.length) {
                      its.push(cur);
                    }
                    cur = [];
                  } else {
                    cur.push(hd[k]);
                  }
                }
                if (cur.length) {
                  its.push(cur);
                }
                const mp = [];
                for (const it of its) {
                  if (it[0].t === 'id' && it[0].v === 'type' && it.length >= 2) {
                    continue;
                  }
                  if (it.length >= 3 && it[1].t === 'id' && it[1].v === 'as') {
                    mp.push(it[0].v + ':' + it[2].v);
                  } else {
                    mp.push(it[0].v);
                  }
                }
                if (mp.length) {
                  ps.push('const {' + mp.join(',') + '}=require(' + ml + ');');
                }
              }
              out += ps.join(' ');
            }
          }
        }
        i = j;
        continue;
      }
    }

    if (tk.t === 'punc' && tk.v === '(') {
      let d = 1;
      let cl = i + 1;
      while (cl < n && d > 0) {
        if (toks[cl].t === 'punc') {
          if (toks[cl].v === '(') {
            d++;
          } else if (toks[cl].v === ')') {
            d--;
          }
        }
        if (d > 0) {
          cl++;
        }
      }
      if (d === 0) {
        const af = nextSig(cl);
        let ai = -1;
        if (af < n && toks[af].v === '=>') {
          ai = af;
        } else if (af < n && toks[af].v === ':') {
          let k = af + 1;
          let td = 0;
          while (k < n) {
            if (toks[k].t === 'punc') {
              const v = toks[k].v;
              if (v === '(' || v === '[' || v === '{' || v === '<') {
                td++;
              } else if (v === ')' || v === ']' || v === '}' || v === '>') {
                td = Math.max(0, td - 1);
              } else if (td === 0 && v === '=>') {
                ai = k;
                break;
              } else if (td === 0 && (v === ';' || v === '=')) {
                break;
              }
            }
            k++;
          }
        }
        if (ai !== -1) {
          out += '(';
          let k = i + 1;
          let inn = 0;
          let sk = false;
          while (k < cl) {
            const ct = toks[k];
            if (sk) {
              if (ct.t === 'punc') {
                const v = ct.v;
                if (v === '(' || v === '[' || v === '{' || v === '<') {
                  inn++;
                } else if (v === ')' || v === ']' || v === '}' || v === '>') {
                  inn = Math.max(0, inn - 1);
                } else if (inn === 0 && (v === ',' || v === '=')) {
                  sk = false;
                  out += v;
                }
              }
            } else if (ct.t === 'punc' && inn === 0 && ct.v === ':') {
              sk = true;
            } else if (ct.t === 'punc' && inn === 0 && ct.v === '?') {
              const nx = nextSig(k);
              if (!(nx < cl && (toks[nx].v === ':' || toks[nx].v === ',')) && nx !== cl) {
                out += ct.v;
              }
            } else {
              if (ct.t === 'punc') {
                if (ct.v === '(' || ct.v === '[' || ct.v === '{') {
                  inn++;
                } else if (ct.v === ')' || ct.v === ']' || ct.v === '}') {
                  inn = Math.max(0, inn - 1);
                }
              }
              out += ct.v;
            }
            k++;
          }
          out += ')=>';
          i = ai + 1;
          continue;
        }
      }
    }

    if (tk.t === 'id' && (tk.v === 'as' || tk.v === 'satisfies')) {
      const p = prevSig(i);
      const ns = nextSig(i);
      if (!(p >= 0 && toks[p].v === '.') && !(ns < n && toks[ns].v === ':')) {
        let j = ns;
        let td = 0;
        while (j < n) {
          const jt = toks[j];
          if (jt.t === 'ws') {
            if (td === 0 && jt.v.indexOf('\n') !== -1) {
              break;
            }
            j++;
            continue;
          }
          if (jt.t === 'cmt') {
            break;
          }
          if (jt.t === 'punc') {
            const v = jt.v;
            if (v === '<' || v === '[' || v === '(' || v === '{') {
              td++;
              j++;
              continue;
            }
            if (v === '>' || v === ']' || v === ')' || v === '}') {
              if (td === 0) {
                break;
              }
              td--;
              j++;
              continue;
            }
            if (
              td === 0 &&
              (v === ';' ||
                v === ',' ||
                v === '=' ||
                v === '=>' ||
                v === '?' ||
                v === ':' ||
                v === '+' ||
                v === '-' ||
                v === '*' ||
                v === '/' ||
                v === '%' ||
                v === '!')
            ) {
              break;
            }
          }
          j++;
        }
        i = j;
        continue;
      }
    }

    if (tk.t === 'punc') {
      if (tk.v === '{') {
        bd++;
      } else if (tk.v === '}') {
        bd = Math.max(0, bd - 1);
      }
    }
    out += tk.v;
    i++;
  }

  return out;
}

const shim = { defineConfig: (x) => x, mergeConfig };
const origLoad = Module._load;
Module._load = function (req, parent, isMain) {
  if (req === 'nativescript' || req === '@nativescript/core/config') {
    return shim;
  }
  return origLoad.apply(this, arguments);
};
globalThis.defineConfig = shim.defineConfig;
globalThis.mergeConfig = shim.mergeConfig;

(async () => {
  const cfgPath = path.resolve(process.argv[1]);
  const env = JSON.parse(process.env.NATIVESCRIPT_CONFIG_ENV || '{}');
  const baseReq = Module.createRequire(cfgPath);
  const customReq = (id) =>
    id === 'nativescript' || id === '@nativescript/core/config' ? shim : baseReq(id);

  let mod;
  try {
    mod = require(cfgPath);
  } catch (_) {
    const src = transformTs(fs.readFileSync(cfgPath, 'utf8'));
    const m = { exports: {} };
    const fn = new Function('require', 'module', 'exports', '__filename', '__dirname', src);
    fn(customReq, m, m.exports, cfgPath, path.dirname(cfgPath));
    mod = m.exports;
  }

  let val = mod && mod.__esModule && 'default' in mod ? mod.default : mod;
  if (typeof val === 'function') {
    val = await val(env);
  }
  process.stdout.write('\n__NS_CFG_JSON__:' + JSON.stringify(val || {}) + '\n');
})().catch((e) => {
  process.stderr.write(String((e && e.stack) || e));
  process.exit(1);
});
