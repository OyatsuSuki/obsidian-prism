'use strict';

const vm = require('node:vm');
const { tokenizeJs } = require('./js-tokenizer.cjs');
const { flattenNestedCss, expandTopLevelIsCss } = require('./css-flatten.cjs');
const { minifyCss, serializeJsValue } = require('./css-pack.cjs');

// Evaluate only the named, self-contained CSS expression, never the client module.
// Flatten before injection so native nesting cannot send host mutations through
// unindexed parent selectors. The module string pool compresses the result once.
function compileStaticStylesheet(source, name) {
  const tokens = tokenizeJs(source);
  source = tokens.map((token) => token.val).join('');
  let offset = 0;
  const significant = [];
  for (const token of tokens) {
    if (token.type !== 'ws' && token.type !== 'nl') significant.push({ ...token, offset });
    offset += token.val.length;
  }
  for (let i = 0; i < significant.length - 3; i++) {
    if (!['const', 'let', 'var'].includes(significant[i].val)
      || significant[i + 1].val !== name || significant[i + 2].val !== '=') continue;
    const start = significant[i + 3].offset;
    let depth = 0;
    for (let j = i + 3; j < significant.length; j++) {
      const token = significant[j];
      if (token.type !== 'punc') continue;
      if ('([{'.includes(token.val)) depth++;
      else if (')]}'.includes(token.val)) depth--;
      else if (token.val === ';' && depth === 0) {
        const css = vm.runInNewContext('(' + source.slice(start, token.offset) + ')',
          Object.create(null), { timeout: 1000, contextCodeGeneration: { strings: false, wasm: false } });
        if (typeof css !== 'string') throw new Error(name + ' must be a static stylesheet');
        const flat = minifyCss(expandTopLevelIsCss(flattenNestedCss(css)));
        return source.slice(0, start) + serializeJsValue(flat) + source.slice(token.offset);
      }
    }
    throw new Error('Unterminated stylesheet constant: ' + name);
  }
  throw new Error('Missing stylesheet constant: ' + name);
}

module.exports = { compileStaticStylesheet };
