// learn/lib/core.js for the build's ES modules. core.js is a UMD file the
// browser and the Netlify functions load as CommonJS; a package.json with
// "type": "module" above a checkout would make Node's own require parse it
// as an ES module, so it is run here as CommonJS by hand.

import fs from 'node:fs';

const source = fs.readFileSync(new URL('./core.js', import.meta.url), 'utf8');
const mod = { exports: {} };
// eslint-disable-next-line no-new-func
new Function('module', 'exports', source)(mod, mod.exports);

export default mod.exports;
