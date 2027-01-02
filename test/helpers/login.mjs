import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const script = readFileSync(new URL('../../content/login.js', import.meta.url), 'utf8');

export async function runLogin(document, url, info, clickField) {
  const window = {}, location = new URL(url), messages = [], clicks = [], timers = [];
  window.top = window;
  location.assign = target => clicks.push(target);
  document.addEventListener('click', e => clicks.push(e.target[clickField]));
  const runtime = { id: 'demo', onMessage: { addListener() {} }, sendMessage: async msg => {
    messages.push(msg);
    return msg.type === 'tracker:hello' ? info : { ok: true };
  } };
  const { Event, HTMLInputElement } = document.defaultView;
  runInNewContext(script, {
    chrome: { runtime }, window, document, location, URL, Event, HTMLInputElement, addEventListener() {},
    sessionStorage: { getItem: k => k === 'tracker-orcid-filled' ? '1' : null, setItem() {} },
    setTimeout: fn => timers.push(fn),
  });
  // 每次先让消息回调跑完。提交或报告最终页面后，不再推进单页应用的下一轮轮询。
  for (;;) {
    await new Promise(setImmediate);
    const kind = messages.at(-1)?.page?.kind;
    if (clicks.length || !timers.length || (kind && kind !== 'login' && kind !== 'other')) break;
    timers.shift()();
  }
  return { document, messages, clicks };
}
