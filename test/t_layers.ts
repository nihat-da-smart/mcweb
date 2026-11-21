import fs from 'node:fs';
import { RandomState } from '../src/gen/state';
const data = JSON.parse(fs.readFileSync('public/worldgen.json', 'utf8'));
const rs = new RandomState(data, 12345n);
const n: any = rs.noise('surface');
const bits = (v: number) => new Int32Array(new Float32Array([v]).buffer)[0];
console.log(n.noises.map((p: any, i: number) => [n.freqs[i], bits(n.amps[i]), p.ox, p.p[0], p.p[255], bits(p.get(1.5, 2.25, -3.125))].join(',')).join(' '));
console.log(bits(n.get(1.5, 2.25, -3.125)));
