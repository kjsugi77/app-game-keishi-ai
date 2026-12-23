/**
 * WebKC ランタイムローダー
 *
 * 1. ./pkg/webkc_rust.js（Rust / wasm-pack ビルド成果物）があれば優先して読み込みます。
 * 2. 未ビルドの場合は自動的に純 JavaScript 互換ランタイム (./webkc_js_runtime.js) へ切り替えます。
 */

let cachedRuntimePromise = null;

export function loadWebKCRuntime() {
  if (cachedRuntimePromise) return cachedRuntimePromise;

  cachedRuntimePromise = (async () => {
    try {
      const wasmMod = await import('./pkg/webkc_rust.js');
      await wasmMod.default();
      return {
        runtime: 'wasm',
        Position: wasmMod.Position,
        Move: wasmMod.Move,
        Board: wasmMod.Board,
        DaiPunch: wasmMod.DaiPunch,
        Engine: wasmMod.Engine
      };
    } catch (_err) {
      const jsMod = await import('./webkc_js_runtime.js');
      await jsMod.default();
      return {
        runtime: 'js',
        Position: jsMod.Position,
        Move: jsMod.Move,
        Board: jsMod.Board,
        DaiPunch: jsMod.DaiPunch,
        Engine: jsMod.Engine
      };
    }
  })();

  return cachedRuntimePromise;
}
