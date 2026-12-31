import assert from 'node:assert/strict';

export const trackId = '12345678-aaaa-bbbb-cccc-123456789012';
export const trackData = { PubdNumber: 'DEMO-123', JournalName: 'Demo', Status: 3 };

export function checkTracked(items) {
  const item = items['elsevier:DEMO-123'];
  assert.ok(item.trackRef);
  assert.equal(item.status, 'Under Review');
  assert.ok(!JSON.stringify(items).includes(trackId));
}

export function classicSample() {
  const origin = 'https://www.editorialmanager.com/';
  const login = origin + 'local/login.asp';
  const board = origin + 'local/AuthorMainMenu.aspx';
  const menu = '<h1>Author Main Menu</h1><a href="list">Submissions Being Processed (1)</a>';
  const form = '<form method="post" onsubmit="return false"><input id="hdnUseIdentityLogin" type="hidden" value="False">' +
    '<input id="username"><input type="password" id="passwordTextbox"><button type="button" id="loginButton">Login</button>' +
    '<input type="button" name="authorLogin" value="Author Login"></form>';
  const list = '<table><tr><th>Manuscript ID</th><th>Status</th></tr><tr><td>E-5</td><td>Submitted</td></tr></table>';
  const page = { url: origin + 'local/Default.aspx', journal: 'Local', family: 'other-publishers', rows: [] };
  return { origin, login, board, menu, form, list, page };
}

export function checkClassic(items) {
  const key = 'web:editorialmanager.com/local:E-5';
  assert.equal(items[key]?.status, 'Submitted');
  return key;
}
