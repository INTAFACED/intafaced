// Minimal single-threaded WASM SIMD + optional WebGPU (JSPI) wrapper around whisper.cpp v1.9.6
// for 100% on-device browser speech recognition (zero pthreads, zero SharedArrayBuffer, zero dynamic eval).
#include "whisper.h"

#include <cstdint>
#include <cstring>
#include <string>

namespace {

whisper_context * g_ctx = nullptr;
std::string g_last_text;
std::string g_init_log;

void capture_log(enum ggml_log_level, const char * text, void *) {
    if (text != nullptr && g_init_log.size() < 4096) {
        g_init_log += text;
    }
}

} // namespace

extern "C" {

int intafaced_init(uint8_t * buffer, int len, int use_gpu, int flash_attn) {
    g_init_log.clear();
    whisper_log_set(capture_log, nullptr);
    if (g_ctx != nullptr) {
        whisper_free(g_ctx);
        g_ctx = nullptr;
    }
    if (buffer == nullptr || len <= 0) {
        return 0;
    }
    whisper_context_params cparams = whisper_context_default_params();
    cparams.use_gpu = (use_gpu != 0);
    cparams.flash_attn = (flash_attn != 0);
    g_ctx = whisper_init_from_buffer_with_params(buffer, static_cast<size_t>(len), cparams);
    return g_ctx != nullptr ? 1 : 0;
}

const char * intafaced_init_log() {
    return g_init_log.c_str();
}

const char * intafaced_transcribe(
    const float * pcm,
    int n_samples,
    const char * lang,
    const char * prompt,
    int audio_ctx
) {
    g_last_text.clear();
    if (g_ctx == nullptr || pcm == nullptr || n_samples <= 0) {
        return g_last_text.c_str();
    }

    whisper_full_params params = whisper_full_default_params(WHISPER_SAMPLING_GREEDY);
    params.n_threads = 1;
    params.translate = false;
    params.no_context = true;
    params.no_timestamps = true;
    params.single_segment = true;
    params.print_special = false;
    params.print_progress = false;
    params.print_realtime = false;
    params.print_timestamps = false;
    params.suppress_blank = true;
    params.suppress_nst = true;
    params.temperature = 0.0f;
    params.temperature_inc = 0.0f;
    params.greedy.best_of = 1;
    params.max_tokens = 96;
    params.audio_ctx = audio_ctx > 0 ? audio_ctx : 0;
    params.language = (lang != nullptr && lang[0] != '\0') ? lang : "en";
    params.initial_prompt = (prompt != nullptr && prompt[0] != '\0') ? prompt : nullptr;

    if (whisper_full(g_ctx, params, pcm, n_samples) != 0) {
        return g_last_text.c_str();
    }

    const int n_seg = whisper_full_n_segments(g_ctx);
    for (int i = 0; i < n_seg; ++i) {
        const char * seg = whisper_full_get_segment_text(g_ctx, i);
        if (seg != nullptr) {
            g_last_text += seg;
        }
    }
    return g_last_text.c_str();
}

void intafaced_free() {
    if (g_ctx != nullptr) {
        whisper_free(g_ctx);
        g_ctx = nullptr;
    }
    g_last_text.clear();
    g_init_log.clear();
}

} // extern "C"
