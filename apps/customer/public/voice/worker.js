// Self-hosted on-device speech worker (whisper.cpp v1.9.6, MIT).
// Runs strictly under /voice/ isolated CSP (`connect-src 'self'`, `script-src 'self' 'wasm-unsafe-eval'`).
// Zero external fetches: fetches only same-origin /voice/* assets and verifies exact SHA-256 via crypto.subtle
// before caching in Cache API or loading into WebAssembly.

let mod = null;
let engineName = null;
let isGpu = false;
let initPromise = null;

async function sha256Hex(buffer) {
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  const bytes = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) hex += bytes[i].toString(16).padStart(2, '0');
  return hex;
}

async function openCache(cacheName) {
  try {
    if (typeof caches !== 'undefined') return await caches.open(cacheName);
  } catch {
    // Private browsing or restricted storage: continue without persistent Cache API.
  }
  return null;
}

async function fetchWithProgress(url, expectedBytes, onProgress) {
  const res = await fetch(url, { credentials: 'same-origin' });
  if (!res.ok) throw new Error(`Voice asset fetch failed (${res.status})`);
  const total = Number(res.headers.get('content-length')) || expectedBytes || 0;
  if (!res.body) {
    const buf = await res.arrayBuffer();
    if (onProgress) onProgress(buf.byteLength, total || buf.byteLength);
    return buf;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let loaded = 0;
  let lastEmit = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.byteLength;
    const now = performance.now();
    if (onProgress && (now - lastEmit >= 120 || (total > 0 && loaded >= total))) {
      lastEmit = now;
      onProgress(loaded, total);
    }
  }
  const merged = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  if (onProgress) onProgress(loaded, total || loaded);
  return merged.buffer;
}

async function loadVerifiedModel({ modelUrl, modelSha256, modelBytes, cacheName }) {
  const cache = await openCache(cacheName);
  if (cache) {
    try {
      const hit = await cache.match(modelUrl);
      if (hit) {
        const buf = await hit.arrayBuffer();
        if (buf.byteLength === modelBytes && (await sha256Hex(buf)) === modelSha256) {
          return { buf, cached: true };
        }
        await cache.delete(modelUrl);
      }
    } catch {
      // Fall through to fresh same-origin fetch.
    }
  }

  const buf = await fetchWithProgress(modelUrl, modelBytes, (loaded, total) => {
    self.postMessage({ type: 'progress', loaded, total });
  });
  if (buf.byteLength !== modelBytes) {
    throw new Error(`Voice model size mismatch (got ${buf.byteLength}, expected ${modelBytes})`);
  }
  const gotSha = await sha256Hex(buf);
  if (gotSha !== modelSha256) {
    throw new Error('Voice model checksum verification failed');
  }
  if (cache) {
    try {
      await cache.put(
        modelUrl,
        new Response(new Blob([buf], { type: 'application/octet-stream' }), {
          headers: { 'content-type': 'application/octet-stream' },
        }),
      );
    } catch {
      // Quota or private-mode cache failure is non-fatal; keep running in memory for this session.
    }
  }
  return { buf, cached: false };
}

async function loadWasmBytes(url, cacheName) {
  const cache = await openCache(cacheName);
  if (cache) {
    try {
      const hit = await cache.match(url);
      if (hit) return await hit.arrayBuffer();
    } catch {}
  }
  const res = await fetch(url, { credentials: 'same-origin' });
  if (!res.ok) throw new Error(`Voice runtime fetch failed (${res.status})`);
  const buf = await res.arrayBuffer();
  if (cache) {
    try {
      await cache.put(
        url,
        new Response(new Blob([buf], { type: 'application/wasm' }), {
          headers: { 'content-type': 'application/wasm' },
        }),
      );
    } catch {}
  }
  return buf;
}

async function supportsWebGpuF16Jspi() {
  if (typeof navigator === 'undefined' || !navigator.gpu) return false;
  if (typeof WebAssembly === 'undefined' || typeof WebAssembly.Suspending !== 'function') return false;
  try {
    const adapter = await navigator.gpu.requestAdapter();
    return Boolean(adapter && adapter.features && adapter.features.has('shader-f16'));
  } catch {
    return false;
  }
}

async function initEngine(engine, useGpu, modelBuf, cacheName) {
  const [{ default: createWhisper }, wasmBuf] = await Promise.all([
    import(`/voice/${engine}.js`),
    loadWasmBytes(`/voice/${engine}.wasm`, cacheName),
  ]);
  const instance = await createWhisper({ wasmBinary: new Uint8Array(wasmBuf) });
  const modelU8 = new Uint8Array(modelBuf);
  const ptr = instance._malloc(modelU8.length);
  if (!ptr) throw new Error('Out of WASM memory while loading voice model');
  instance.HEAPU8.set(modelU8, ptr);
  let ok = 0;
  try {
    ok = await instance.ccall(
      'intafaced_init',
      'number',
      ['number', 'number', 'number', 'number'],
      [ptr, modelU8.length, useGpu ? 1 : 0, useGpu ? 1 : 0],
      { async: useGpu },
    );
  } finally {
    instance._free(ptr);
  }
  if (!ok) {
    const log = instance.UTF8ToString(instance._intafaced_init_log()).slice(0, 400);
    throw new Error(`Voice engine init failed (${engine}): ${log}`);
  }
  if (useGpu) {
    // Precompile WGSL Metal compute shaders with a short silent frame so the first spoken trade is sub-second.
    const silentSamples = 8000;
    const sPtr = instance._malloc(silentSamples * 4);
    if (sPtr) {
      try {
        instance.HEAPF32.fill(0, sPtr >> 2, (sPtr >> 2) + silentSamples);
        await instance.ccall(
          'intafaced_transcribe',
          'string',
          ['number', 'number', 'string', 'string', 'number'],
          [sPtr, silentSamples, 'en', '', 256],
          { async: true },
        );
      } finally {
        instance._free(sPtr);
      }
    }
  }
  return instance;
}

function cleanTranscript(raw) {
  const trimmed = String(raw || '')
    .replace(/\[(?:BLANK_AUDIO|Silence|Music|Noise|inaudible|Musik|Stille)[^\]]*\]/gi, '')
    .replace(/\((?:silence|music|noise|inaudible|musik|stille)[^)]*\)/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  return trimmed;
}

function trimSilence(pcm, sampleRate = 16000) {
  const frame = 320; // 20 ms
  const pad = Math.floor(sampleRate * 0.25);
  const thresh = 0.008;
  let first = -1;
  let last = -1;
  for (let i = 0; i < pcm.length; i += frame) {
    let peak = 0;
    const end = Math.min(pcm.length, i + frame);
    for (let j = i; j < end; j++) {
      const a = Math.abs(pcm[j]);
      if (a > peak) peak = a;
    }
    if (peak >= thresh) {
      if (first === -1) first = i;
      last = end;
    }
  }
  if (first === -1) return pcm;
  const start = Math.max(0, first - pad);
  const stop = Math.min(pcm.length, last + pad);
  return pcm.subarray(start, stop);
}

async function ensureInitialized(cfg) {
  if (mod) return { engine: engineName, cached: true };
  if (!initPromise) {
    initPromise = (async () => {
      const { buf, cached } = await loadVerifiedModel(cfg);
      const wantGpu = await supportsWebGpuF16Jspi();
      if (wantGpu) {
        try {
          mod = await initEngine('whisper-webgpu', true, buf, cfg.cacheName);
          engineName = 'whisper-webgpu';
          isGpu = true;
          return { engine: engineName, cached };
        } catch {
          // Fall back cleanly to pure WASM SIMD128 if WebGPU device creation fails on this GPU.
        }
      }
      mod = await initEngine('whisper-cpu', false, buf, cfg.cacheName);
      engineName = 'whisper-cpu';
      isGpu = false;
      return { engine: engineName, cached };
    })().catch((err) => {
      initPromise = null;
      throw err;
    });
  }
  return initPromise;
}

self.onmessage = async (event) => {
  const msg = event.data;
  try {
    if (msg.type === 'init') {
      const info = await ensureInitialized(msg);
      self.postMessage({ type: 'ready', engine: info.engine, cached: info.cached });
      return;
    }
    if (msg.type === 'transcribe') {
      if (!mod) throw new Error('Voice engine is not initialized');
      const rawPcm = new Float32Array(msg.pcm);
      const pcm = trimSilence(rawPcm);
      const dur = pcm.length / 16000;
      const audioCtx = Math.min(1500, Math.max(256, Math.ceil((((dur + 1.2) / 30) * 1500) / 64) * 64));
      const ptr = mod._malloc(pcm.length * 4);
      if (!ptr) throw new Error('Out of WASM memory during transcription');
      let text = '';
      const t0 = performance.now();
      try {
        mod.HEAPF32.set(pcm, ptr >> 2);
        const lang = typeof msg.lang === 'string' && msg.lang.toLowerCase().startsWith('de') ? 'de' : 'en';
        const prompt = typeof msg.prompt === 'string' ? msg.prompt : '';
        text = cleanTranscript(
          await mod.ccall(
            'intafaced_transcribe',
            'string',
            ['number', 'number', 'string', 'string', 'number'],
            [ptr, pcm.length, lang, prompt, audioCtx],
            { async: isGpu },
          ),
        );
      } finally {
        mod._free(ptr);
      }
      const ms = Math.round(performance.now() - t0);
      self.postMessage({ type: 'result', id: msg.id, text, ms, engine: engineName });
      return;
    }
    if (msg.type === 'dispose') {
      if (mod) {
        try {
          await mod.ccall('intafaced_free', null, [], [], { async: isGpu });
        } catch {}
        mod = null;
        engineName = null;
        isGpu = false;
        initPromise = null;
      }
      self.postMessage({ type: 'disposed' });
    }
  } catch (err) {
    self.postMessage({
      type: 'error',
      id: msg.id ?? null,
      error: err instanceof Error ? err.message : String(err),
    });
  }
};
