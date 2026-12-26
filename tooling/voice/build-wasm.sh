#!/usr/bin/env bash
# Reproducible builder for INTAFACED's self-hosted on-device speech WASM runtimes.
# Compiles whisper.cpp v1.9.6 (MIT) into two single-threaded WASM engines:
#   - whisper-webgpu.{js,wasm}: WebGPU (Apple Metal / Dawn JSPI) + WASM SIMD128
#   - whisper-cpu.{js,wasm}:    Pure WASM SIMD128 fallback (no WebGPU / no SharedArrayBuffer / no COEP)
# Zero pthreads, zero dynamic code generation (-sDYNAMIC_EXECUTION=0).
set -euo pipefail

WHISPER_TAG="v1.9.6"
WHISPER_COMMIT="96ec4d9823e9d0211944172da35f9f29134af990"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OUT_DIR="${1:?Usage: build-wasm.sh <output-dir>}"
WORK_DIR="$(mktemp -d)"
trap 'rm -rf "$WORK_DIR"' EXIT

mkdir -p "$OUT_DIR"

git clone --depth 1 --branch "$WHISPER_TAG" https://github.com/ggml-org/whisper.cpp.git "$WORK_DIR/whisper.cpp"
cd "$WORK_DIR/whisper.cpp"
GOT_COMMIT="$(git rev-parse HEAD)"
if [ "$GOT_COMMIT" != "$WHISPER_COMMIT" ]; then
  echo "ERROR: whisper.cpp commit mismatch: expected $WHISPER_COMMIT, got $GOT_COMMIT" >&2
  exit 1
fi

# Strip hardcoded -pthread so WASM runs single-threaded with zero SharedArrayBuffer / COEP requirement.
python3 -c '
from pathlib import Path
p = Path("CMakeLists.txt")
p.write_text("\n".join(l for l in p.read_text().splitlines() if "-pthread" not in l) + "\n")
c = Path("ggml/src/ggml-cpu/CMakeLists.txt")
s = c.read_text()
old = "elseif (CMAKE_SYSTEM_PROCESSOR MATCHES \"wasm\")"
new = "elseif (EMSCRIPTEN OR CMAKE_SYSTEM_PROCESSOR MATCHES \"wasm\")"
assert old in s, "expected wasm branch in ggml-cpu/CMakeLists.txt"
c.write_text(s.replace(old, new, 1))
'

# 1. Pure CPU SIMD128 fallback build
emcmake cmake -B build-cpu \
  -DCMAKE_BUILD_TYPE=Release \
  -DBUILD_SHARED_LIBS=OFF \
  -DWHISPER_BUILD_TESTS=OFF \
  -DWHISPER_BUILD_EXAMPLES=OFF \
  -DWHISPER_BUILD_SERVER=OFF \
  -DGGML_OPENMP=OFF \
  -DGGML_METAL=OFF \
  -DGGML_ACCELERATE=OFF \
  -DGGML_NATIVE=OFF \
  -DCMAKE_C_FLAGS="-O3 -msimd128" \
  -DCMAKE_CXX_FLAGS="-O3 -msimd128" | tee "$WORK_DIR/cmake-cpu.log"
grep -q "Wasm detected" "$WORK_DIR/cmake-cpu.log"
cmake --build build-cpu --target whisper --parallel
LIBS_CPU="$(find build-cpu -name '*.a' | sort)"
# shellcheck disable=SC2086
em++ -O3 -msimd128 \
  "$SCRIPT_DIR/whisper-wasm.cpp" \
  -I include -I ggml/include \
  -Wl,--start-group $LIBS_CPU -Wl,--end-group \
  -sMODULARIZE=1 \
  -sEXPORT_ES6=1 \
  -sDYNAMIC_EXECUTION=0 \
  -sALLOW_MEMORY_GROWTH=1 \
  -sINITIAL_MEMORY=134217728 \
  -sMAXIMUM_MEMORY=2147483648 \
  -sSTACK_SIZE=5242880 \
  -sNO_EXIT_RUNTIME=1 \
  -sFILESYSTEM=0 \
  -sENVIRONMENT=worker \
  -sEXPORTED_FUNCTIONS='["_intafaced_init","_intafaced_init_log","_intafaced_transcribe","_intafaced_free","_malloc","_free"]' \
  -sEXPORTED_RUNTIME_METHODS='["cwrap","ccall","HEAPU8","HEAPF32","UTF8ToString"]' \
  -o "$OUT_DIR/whisper-cpu.js"

# 2. WebGPU (Apple Metal / Dawn JSPI) + CPU SIMD128 build
emcmake cmake -B build-webgpu \
  -DCMAKE_BUILD_TYPE=Release \
  -DBUILD_SHARED_LIBS=OFF \
  -DWHISPER_BUILD_TESTS=OFF \
  -DWHISPER_BUILD_EXAMPLES=OFF \
  -DWHISPER_BUILD_SERVER=OFF \
  -DGGML_OPENMP=OFF \
  -DGGML_METAL=OFF \
  -DGGML_ACCELERATE=OFF \
  -DGGML_NATIVE=OFF \
  -DGGML_WEBGPU=ON \
  -DGGML_WEBGPU_JSPI=ON \
  -DCMAKE_C_FLAGS="-O3 -msimd128" \
  -DCMAKE_CXX_FLAGS="-O3 -msimd128 -fwasm-exceptions" | tee "$WORK_DIR/cmake-webgpu.log"
cmake --build build-webgpu --target whisper --parallel
LIBS_GPU="$(find build-webgpu -name '*.a' | sort)"
# shellcheck disable=SC2086
em++ -O3 -msimd128 -fwasm-exceptions --use-port=emdawnwebgpu \
  "$SCRIPT_DIR/whisper-wasm.cpp" \
  -I include -I ggml/include \
  -Wl,--start-group $LIBS_GPU -Wl,--end-group \
  -sJSPI=1 \
  -sJSPI_EXPORTS='["intafaced_init","intafaced_transcribe","intafaced_free"]' \
  -sMODULARIZE=1 \
  -sEXPORT_ES6=1 \
  -sDYNAMIC_EXECUTION=0 \
  -sALLOW_MEMORY_GROWTH=1 \
  -sINITIAL_MEMORY=134217728 \
  -sMAXIMUM_MEMORY=2147483648 \
  -sSTACK_SIZE=5242880 \
  -sNO_EXIT_RUNTIME=1 \
  -sFILESYSTEM=0 \
  -sENVIRONMENT=worker \
  -sEXPORTED_FUNCTIONS='["_intafaced_init","_intafaced_init_log","_intafaced_transcribe","_intafaced_free","_malloc","_free"]' \
  -sEXPORTED_RUNTIME_METHODS='["cwrap","ccall","HEAPU8","HEAPF32","UTF8ToString"]' \
  -o "$OUT_DIR/whisper-webgpu.js"

echo "Built voice WASM runtimes in $OUT_DIR:"
ls -lh "$OUT_DIR"/whisper-*.{js,wasm}
