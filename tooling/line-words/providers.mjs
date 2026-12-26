// Pluggable LLM providers for isolated reader calls and blind judge calls.
// Default provider uses local `codex exec` in `/tmp` with `--ephemeral --ignore-user-config`
// so zero repository files, zero session history, and zero prior answers leak into any call.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const DEFAULT_READER_MODEL = 'gpt-6.2-sol';
export const DEFAULT_JUDGE_MODEL = 'gpt-6.3-astra';

function extractJsonObject(raw) {
  const trimmed = raw.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return JSON.parse(trimmed.slice(start, end + 1));
    }
    throw new Error(`Could not parse JSON from model output: ${trimmed.slice(0, 200)}`);
  }
}

function spawnText(cmd, args, { cwd, input, timeoutMs, env = process.env }) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill('SIGKILL');
      reject(new Error(`${cmd} timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code: code ?? 1, stdout, stderr });
    });
    if (input) child.stdin.write(input);
    child.stdin.end();
  });
}

async function runCodexJson({ prompt, schema, model, effort = 'low', serviceTier = null, timeoutMs = 120_000 }) {
  const dir = mkdtempSync(join(tmpdir(), 'line-words-'));
  const schemaPath = join(dir, 'schema.json');
  const outPath = join(dir, 'last.json');
  writeFileSync(schemaPath, JSON.stringify(schema), 'utf8');
  try {
    const args = [
      'exec',
      '--ignore-user-config',
      '--skip-git-repo-check',
      '--sandbox',
      'read-only',
      '--ephemeral',
      '-c',
      'approval_policy="never"',
      '-m',
      model,
      '--effort',
      effort,
      '--output-schema',
      schemaPath,
      '-o',
      outPath,
    ];
    if (serviceTier) args.push('--service-tier', serviceTier);
    args.push('-');

    const res = await spawnText('codex', args, { cwd: dir, input: prompt, timeoutMs });
    if (res.code !== 0) {
      throw new Error(`codex exec failed (exit ${res.code}): ${(res.stderr || res.stdout).slice(0, 400)}`);
    }
    const text = readFileSync(outPath, 'utf8');
    return extractJsonObject(text);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function runClaudeJson({ prompt, schema, model, effort = 'low', timeoutMs = 120_000 }) {
  const dir = mkdtempSync(join(tmpdir(), 'line-words-'));
  try {
    const args = [
      '-p',
      '--model',
      model,
      '--effort',
      effort,
      '--no-session-persistence',
      '--tools',
      '',
      '--setting-sources',
      '',
      '--strict-mcp-config',
      '--mcp-config',
      '{"mcpServers":{}}',
      '--output-format',
      'json',
      '--json-schema',
      JSON.stringify(schema),
      '--',
      prompt,
    ];
    const res = await spawnText('claude', args, { cwd: dir, input: '', timeoutMs });
    if (res.code !== 0) {
      throw new Error(`claude -p failed (exit ${res.code}): ${(res.stderr || res.stdout).slice(0, 400)}`);
    }
    const parsed = extractJsonObject(res.stdout);
    if (parsed.is_error) throw new Error(`claude error: ${parsed.result ?? 'unknown'}`);
    if (parsed.structured_output) return parsed.structured_output;
    return extractJsonObject(String(parsed.result ?? ''));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function withRetry(fn, retries = 4) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 2000 * 2 ** attempt));
      }
    }
  }
  throw lastErr;
}

/**
 * Create a provider adapter: `{ runReader(prompt, schema), runJudge(prompt, schema) }`.
 * Supported kinds: `codex` (default), `claude`.
 */
export function createProvider({
  kind = 'codex',
  readerModel = DEFAULT_READER_MODEL,
  judgeModel = DEFAULT_JUDGE_MODEL,
  readerEffort = 'low',
  judgeEffort = 'low',
  readerServiceTier = 'ultrafast',
  timeoutMs = 120_000,
} = {}) {
  if (kind === 'codex') {
    return {
      kind,
      readerModel,
      judgeModel,
      runReader: (prompt, schema) =>
        withRetry(() =>
          runCodexJson({ prompt, schema, model: readerModel, effort: readerEffort, serviceTier: readerServiceTier, timeoutMs }),
        ),
      runJudge: (prompt, schema) => withRetry(() => runCodexJson({ prompt, schema, model: judgeModel, effort: judgeEffort, timeoutMs })),
    };
  }
  if (kind === 'claude') {
    return {
      kind,
      readerModel,
      judgeModel,
      runReader: (prompt, schema) =>
        withRetry(() => runClaudeJson({ prompt, schema, model: readerModel, effort: readerEffort, timeoutMs })),
      runJudge: (prompt, schema) => withRetry(() => runClaudeJson({ prompt, schema, model: judgeModel, effort: judgeEffort, timeoutMs })),
    };
  }
  throw new Error(`Unsupported provider kind: ${kind}`);
}
