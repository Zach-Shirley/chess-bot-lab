// The five inner loops that nearly all the time goes into, written directly as WebAssembly so the
// processor can do four numbers at once. Each has a plain-JavaScript twin in test/ that must agree.
//
//   col(dst, src, a, b, c, n)        dst = src - a + b - c        (a piece moves: old square off, new square on, victim off)
//   add(dst, src, n)                 dst += src
//   dot(me, op, w, n)                sum of clamp(me)*w + clamp(op)*w[n...]
//   back(x, w, gw, out, n, err)      one step of the chain rule through the hidden layer
//   adam(w, g, m, v, n, lr, b1, b2)  nudge the weights, then clear the slopes
// Lengths n are in bytes and must be a multiple of 16. Clamp means "keep between 0 and 1".

const I = 0x7f, F = 0x7d, V = 0x7b;
const leb = n => { const o = []; do { let b = n & 127; n >>>= 7; if (n) b |= 128; o.push(b); } while (n); return o; };
const vec = items => [...leb(items.length), ...items.flat()];
const sec = (id, body) => [id, ...leb(body.length), ...body];
const f32 = x => [...new Uint8Array(new Float32Array([x]).buffer)];
const get = i => [0x20, i], set = i => [0x21, i], simd = op => [0xfd, ...leb(op)];
const ptr = (p, i) => [...get(p), ...get(i), 0x6a];
const load = (p, i) => [...ptr(p, i), ...simd(0), 4, 0];
const loadHi = (p, i, n) => [...ptr(p, i), ...get(n), 0x6a, ...simd(0), 4, 0];
const store = (p, i, val) => [...ptr(p, i), ...val, ...simd(11), 4, 0];
const op2 = code => (a, b) => [...a, ...b, ...simd(code)];
const add = op2(0xe4), sub = op2(0xe5), mul = op2(0xe6), div = op2(0xe7), min = op2(0xe8), max = op2(0xe9), lt = op2(0x43), gt = op2(0x44), and = op2(0x4e);
const sqrt = a => [...a, ...simd(0xe3)];
const splat = i => [...get(i), ...simd(0x13)];
const all = x => [...simd(12), ...f32(x), ...f32(x), ...f32(x), ...f32(x)];
const clamp = x => min(max(x, all(0)), all(1));
const loop = (i, n, body) => [0x03, 0x40, ...body, ...get(i), 0x41, 16, 0x6a, 0x22, i, ...get(n), 0x49, 0x0d, 0, 0x0b];
const lane = (v, k) => [...get(v), ...simd(0x1f), k];

const FUNCS = [
  { name: 'col', args: [I, I, I, I, I, I], ret: [], locals: [I], code: loop(6, 5, store(0, 6, sub(add(sub(load(1, 6), load(2, 6)), load(3, 6)), load(4, 6)))) },
  { name: 'add', args: [I, I, I], ret: [], locals: [I], code: loop(3, 2, store(0, 3, add(load(0, 3), load(1, 3)))) },
  { name: 'dot', args: [I, I, I, I], ret: [F], locals: [I, V], code: [
    ...loop(4, 3, [...add(get(5), add(mul(clamp(load(0, 4)), load(2, 4)), mul(clamp(load(1, 4)), loadHi(2, 4, 3)))), ...set(5)]),
    ...lane(5, 0), ...lane(5, 1), 0x92, ...lane(5, 2), 0x92, ...lane(5, 3), 0x92] },
  { name: 'back', args: [I, I, I, I, I, F], ret: [], locals: [I, V], code: loop(6, 4, [
    ...load(0, 6), ...set(7),
    ...store(2, 6, add(load(2, 6), mul(splat(5), clamp(get(7))))),
    ...store(3, 6, and(mul(splat(5), load(1, 6)), and(gt(get(7), all(0)), lt(get(7), all(1)))))]) },
  { name: 'adam', args: [I, I, I, I, I, F, F, F], ret: [], locals: [I, V, V, V], code: loop(8, 4, [
    ...load(1, 8), ...set(9),
    ...add(mul(splat(6), load(2, 8)), mul(sub(all(1), splat(6)), get(9))), ...set(10),
    ...add(mul(splat(7), load(3, 8)), mul(sub(all(1), splat(7)), mul(get(9), get(9)))), ...set(11),
    ...store(2, 8, get(10)), ...store(3, 8, get(11)),
    ...store(0, 8, sub(load(0, 8), div(mul(splat(5), get(10)), add(sqrt(get(11)), all(1e-8))))),
    ...store(1, 8, all(0))]) },
];

const BYTES = new Uint8Array([
  0, 0x61, 0x73, 0x6d, 1, 0, 0, 0,
  ...sec(1, vec(FUNCS.map(f => [0x60, ...leb(f.args.length), ...f.args, ...leb(f.ret.length), ...f.ret]))),
  ...sec(3, vec(FUNCS.map((_, i) => [i]))),
  ...sec(5, [1, 0, 1]),
  ...sec(7, vec([['mem', 2, 0], ...FUNCS.map((f, i) => [f.name, 0, i])].map(([n, k, i]) => [...leb(n.length), ...[...n].map(c => c.charCodeAt(0)), k, i]))),
  ...sec(10, vec(FUNCS.map(f => { const b = [...vec(f.locals.map(t => [1, t])), ...f.code, 0x0b]; return [...leb(b.length), ...b]; }))),
]);

let compiled;
/** A fresh copy of the loops with its own memory. floats(n) hands out aligned space inside it. */
export function kernels(totalFloats) {
  compiled ??= new WebAssembly.Module(BYTES);
  const k = new WebAssembly.Instance(compiled).exports;
  k.mem.grow(Math.ceil((totalFloats * 4 + 4096) / 65536));
  let at = 16;
  return { ...k, floats(n) { const a = new Float32Array(k.mem.buffer, at, n); at += (n * 4 + 63) & ~63; return a; } };
}
