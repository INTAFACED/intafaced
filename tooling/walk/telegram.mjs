// A pretend Telegram on the walk's machine, so that a person's own chat with our bot can be walked from end to end. It answers the few calls that
// services/svc-notify/src/telegram/bot.ts makes, and shows one chat as a page: Start, a line to write, and a button that blocks the bot.
// No message leaves the machine, and it takes any key. `?as=2` is another person's chat.
import http from 'node:http';

const BOT = 'practice_bot';
const text = (s) => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

export async function pretendTelegram(port = 0) {
  const chats = new Map();
  const chatOf = (id) => chats.get(id) ?? chats.set(id, { said: [], blocked: false }).get(id);
  let updates = [];
  let last = 0;
  let wake = () => {};
  const happens = (what) => {
    updates.push({ update_id: ++last, ...what });
    wake();
  };
  const writes = (id, words) => {
    chatOf(id).said.push({ by: 'you', words });
    happens({ message: { chat: { id, type: 'private', username: `walker_${id}` }, text: words } });
  };

  const calls = {
    getMe: () => ({ id: 1, is_bot: true, username: BOT }),
    async getUpdates({ offset = 0, timeout = 0 }) {
      updates = updates.filter((one) => one.update_id >= offset);
      if (!updates.length) {
        const more = new Promise((come) => (wake = come));
        await Promise.race([more, new Promise((end) => setTimeout(end, timeout * 1000).unref())]);
      }
      return updates;
    },
    sendMessage({ chat_id, text: words }) {
      const chat = chats.get(Number(chat_id));
      if (!chat) throw Object.assign(new Error('Bad Request: chat not found'), { code: 400 });
      if (chat.blocked) throw Object.assign(new Error('Forbidden: bot was blocked by the user'), { code: 403 });
      chat.said.push({ by: 'bot', words });
      return { message_id: chat.said.length };
    },
  };

  const page = (id, start) => {
    const { said, blocked } = chatOf(id);
    const lines = said.map(({ by, words }) => `<p class="${by}">${text(words)}</p>`).join('\n');
    const press = (act, name, hidden = '') =>
      `<form method="post" action="/${BOT}?as=${id}">${hidden}<button name="act" value="${act}">${name}</button></form>`;
    return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Pretend Telegram</title>
<style>body{font:15px system-ui;max-width:34em;margin:2em auto;padding:0 1em}p{white-space:pre-wrap;overflow-wrap:anywhere;padding:.6em .9em;border-radius:1em;background:#eee}
.you{background:#d6ecff;margin-left:20%}.bot{margin-right:20%}form{display:inline-block;margin:.3em}input,button{font:inherit;padding:.5em}</style>
<h1>@${BOT}</h1><main>${lines}</main>
${start ? press('write', 'Start', `<input type="hidden" name="words" value="/start ${text(start)}">`) : ''}
<form method="post" action="/${BOT}?as=${id}"><input name="words" aria-label="Message"><button name="act" value="write">Send</button></form>
${blocked ? press('unblock', 'Unblock') : press('block', 'Block')}`;
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://pretend');
    let body = '';
    for await (const part of req) body += part;
    const method = /^\/bot[^/]+\/(\w+)$/.exec(url.pathname)?.[1];
    if (method) {
      const reply = (status, answer) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(answer));
      try {
        if (!Object.hasOwn(calls, method)) throw Object.assign(new Error('Not Found'), { code: 404 });
        return void reply(200, { ok: true, result: await calls[method](JSON.parse(body || '{}')) });
      } catch (e) {
        return void reply(e.code ?? 400, { ok: false, error_code: e.code ?? 400, description: e.message });
      }
    }
    if (url.pathname !== `/${BOT}`) return void res.writeHead(404).end();
    const id = Number(url.searchParams.get('as') ?? 1);
    if (req.method !== 'POST')
      return void res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(page(id, url.searchParams.get('start')));
    const form = new URLSearchParams(body);
    const act = form.get('act');
    if (act === 'write' && form.get('words')) writes(id, form.get('words'));
    if (act === 'block' || act === 'unblock') {
      chatOf(id).blocked = act === 'block';
      happens({ my_chat_member: { chat: { id, type: 'private' }, new_chat_member: { status: act === 'block' ? 'kicked' : 'member' } } });
    }
    // The bot answers within a second, and the page then shows it.
    setTimeout(() => res.writeHead(303, { location: `/${BOT}?as=${id}` }).end(), 1000);
  });
  await new Promise((up, no) => server.once('error', no).listen(port, '127.0.0.1', up));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => (wake(), server.closeAllConnections(), server.close()) };
}
