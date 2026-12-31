import test from 'node:test';
import assert from 'node:assert/strict';
import { DOMParser } from 'linkedom';
import { events, alarms } from './helpers/background.mjs';
import { extract } from '../lib/dom.js';
import { openPanel } from '../ui/common.js';

test('没有存储访问级别接口时后台仍能注册监听并补建闹钟', async () => {
  delete chrome.storage.local.setAccessLevel;
  delete events.message;
  await import('../background.js?event-page');
  assert.equal(typeof events.message, 'function');
  await events.startup();
  assert.ok(alarms.has('tick'));
});

test('有文档的后台不注册界面监听，扩展页面仍处理清除与异常', async t => {
  const listeners = [], messages = [];
  globalThis.document = {};
  globalThis.addEventListener = type => listeners.push(type);
  t.after(() => {
    delete globalThis.document;
    delete globalThis.location;
    delete globalThis.addEventListener;
  });
  chrome.runtime.onMessage.addListener = fn => messages.push(fn);
  globalThis.location = new URL(chrome.runtime.getURL('_generated_background_page.html'));
  await import('../ui/common.js?event-page');
  assert.deepEqual([listeners.length, messages.length], [0, 0]);
  globalThis.location = new URL(chrome.runtime.getURL('ui/options.html#settings'));
  await import('../ui/common.js?panel');
  assert.deepEqual(listeners, ['error', 'unhandledrejection']);
  assert.equal(messages.length, 1);
  let reloaded = false;
  location.reload = () => { reloaded = true; };
  messages[0]({ type: 'data-cleared' });
  assert.ok(reloaded);
});

test('无 DOM 时并发请求共用 offscreen，有 DOM 时本地解析，数据和错误一致', async t => {
  let receive, created = 0;
  chrome.runtime.onMessage.addListener = fn => { receive = fn; };
  await import('../offscreen.js');
  chrome.runtime.getContexts = async () => [];
  chrome.offscreen = { createDocument: async () => { created++; } };
  const sent = [];
  chrome.runtime.sendMessage = async msg => {
    sent.push(msg.target);
    // 只有接收消息的文档拥有 DOMParser。
    globalThis.DOMParser = DOMParser;
    try {
      let answer;
      receive(msg, {}, result => { answer = result; });
      return answer;
    } finally {
      delete globalThis.DOMParser;
    }
  };
  const parse = () => extract('imrTitle', '<html><body><b>Issue</b> 42</body></html>');
  assert.deepEqual(await Promise.all([parse(), parse()]), ['Issue 42', 'Issue 42']);
  assert.equal(created, 1);
  chrome.runtime.getContexts = async () => [{}];
  const fail = () => assert.rejects(extract('missing', ''), /未知的解析器 missing/);
  await fail();
  delete chrome.runtime.getContexts;
  delete chrome.offscreen;
  globalThis.DOMParser = DOMParser;
  t.after(() => { delete globalThis.DOMParser; });
  assert.equal(await parse(), 'Issue 42');
  await fail();
  assert.deepEqual(sent, ['offscreen', 'offscreen', 'offscreen']);
});

test('只复用本扩展面板，同页重定位、跨页导航、无面板新建', async () => {
  const url = chrome.runtime.getURL('ui/options.html');
  const panel = { tabId: 7, windowId: 9, documentUrl: url + '#accounts' };
  const tabs = [{ tabId: 1 }, { tabId: 2, documentUrl: 'https://example.org/ui/options.html' }, panel];
  const calls = [];
  chrome.runtime.getContexts = async filter => {
    assert.deepEqual(filter, { contextTypes: ['TAB'] });
    return tabs;
  };
  chrome.tabs.update = async (...args) => calls.push(args);
  chrome.tabs.create = async args => calls.push(args);
  chrome.runtime.sendMessage = async msg => calls.push(msg);
  chrome.windows = {
    update: async (...args) => calls.push(args),
    getLastFocused: async () => ({ id: 3, type: 'normal' }),
  };
  await Promise.all([openPanel('#accounts'), openPanel('#accounts')]);
  await openPanel('#settings');
  tabs.pop();
  await openPanel();
  assert.deepEqual(calls, [
    [7, { active: true }], { type: 'refocus', hash: '#accounts' }, [9, { focused: true }],
    [7, { active: true, url: url + '#settings' }], [9, { focused: true }],
    { url, windowId: 3 },
  ]);
});
