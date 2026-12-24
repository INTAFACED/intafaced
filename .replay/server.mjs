// Serves /opt/origin.git the way the cloud's own git proxy does, so the remote looks as it always does there.
import http from 'node:http'; import { spawn, execFileSync } from 'node:child_process';
const backend = execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim() + '/git-http-backend';
http.createServer((q, r) => {
  const u = new URL(q.url, 'http://x'), path = u.pathname.replace(/^\/git\/intafaced\/intafaced(\.git)?/i, '/origin.git');
  const c = spawn(backend, [], { env: { PATH: process.env.PATH, GIT_PROJECT_ROOT: '/opt', GIT_HTTP_EXPORT_ALL: '1', REMOTE_USER: 'local_proxy', REQUEST_METHOD: q.method, PATH_INFO: path, QUERY_STRING: u.search.slice(1), CONTENT_TYPE: q.headers['content-type'] ?? '', HTTP_CONTENT_ENCODING: q.headers['content-encoding'] ?? '', GIT_PROTOCOL: q.headers['git-protocol'] ?? '', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: 'safe.directory', GIT_CONFIG_VALUE_0: '*', GIT_CONFIG_KEY_1: 'http.receivepack', GIT_CONFIG_VALUE_1: 'true' } });
  q.pipe(c.stdin); c.stdin.on('error', () => {});
  let head = Buffer.alloc(0), sent = false;
  c.stdout.on('data', (d) => { if (sent) return r.write(d); head = Buffer.concat([head, d]); const i = head.indexOf('\r\n\r\n'); if (i < 0) return; const h = {}; let status = 200; for (const l of head.subarray(0, i).toString().split('\r\n')) { const [k, ...v] = l.split(': '); if (k === 'Status') status = parseInt(v[0]); else h[k] = v.join(': '); } r.writeHead(status, h); sent = true; r.write(head.subarray(i + 4)); });
  c.on('close', () => r.end());
}).listen(Number(process.argv[2]), '127.0.0.1');
