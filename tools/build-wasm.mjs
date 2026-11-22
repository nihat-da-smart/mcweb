// Compiles src/gen/wasm/noise.c to WebAssembly and writes it, as base64, into src/gen/wasm/noise.wasm.ts.
// Only needed after changing noise.c (the built module is part of the source tree). Needs clang with the wasm32
// target and wasm-ld (LLVM 15 or newer; Apple's clang does not have them, `brew install llvm lld` does).
//   node tools/build-wasm.mjs
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const src = path.join(root, 'src/gen/wasm/noise.c'), out = path.join(os.tmpdir(), 'mcweb-noise.wasm');
// no fast-math, no contraction into fused multiply-adds: the results have to be the bits the TypeScript produces
const flags = ['--target=wasm32', '-O3', '-ffp-contract=off', '-fno-builtin', '-nostdlib', '-Wl,--no-entry', '-Wl,--strip-all', '-Wl,-z,stack-size=16384'];
execFileSync(process.env.CLANG ?? 'clang', [...flags, '-o', out, src], { stdio: 'inherit' });
const bin = fs.readFileSync(out);
fs.writeFileSync(path.join(root, 'src/gen/wasm/noise.wasm.ts'),
  `// Built from noise.c by tools/build-wasm.mjs: do not edit.\nexport const NOISE_WASM =\n  '${bin.toString('base64')}';\n`);
console.log(`noise.wasm: ${bin.length} bytes`);
