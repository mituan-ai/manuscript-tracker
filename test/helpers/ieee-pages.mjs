// 七份脱敏响应按作者中心的队列、侧栏计数和表格结构重建。站点、角色、邮箱、稿号与稿件内容均为虚构。
export const journals = [
  ['alpha', 'IEEE Transactions on Automation', 'Learning from Sparse Observations'],
  ['bravo', 'IEEE Transactions on Industrial Systems', 'Modeling Thermal Drift in Industrial Sensors'],
  ['charlie', 'IEEE Transactions on Informatics', 'A Survey of Process Monitoring Methods'],
  ['delta-soc', 'IEEE Journal of Health Informatics', 'Measuring Sleep Quality with Wearable Sensors'],
];
export const pages = [
  ['alpha', '3', 1, 'Awaiting Admin Checklist'], ['alpha', '4', 5], ['alpha', '12', 1],
  ['bravo', '16', 0], ['charlie', '3', 2, 'Awaiting Admin Processing'], ['charlie', '4', 9],
  ['delta-soc', '4', 3],
];

export const contact = 'author@example.org', profile = 'research@example.org';
export const ref = site => site.toUpperCase() + '-99-001';
export function portal([site, name, title]) {
  return { journal: { id: site, name, productCode: site }, actualStage: { data: {
    editorialReferenceCode: ref(site), state: 'Under Review', eeoSystem: 'S1M', dateSubmitted: Date.now(), name: title,
    submittedBy: { id: 'me', proxy: false }, submissionContact: [{ role: 'author', id: 'me', email: contact }],
  } } };
}

export function dashboard(site, queue, { email, recovered = false, personId, user, session = 'session' } = {}) {
  const group = pages.filter(p => p[0] === site);
  if (recovered) {
    if (group[0][1] === '16') group.shift();
    group.unshift([site, '3', 1, 'Awaiting Admin Processing']);
  }
  const [, current, count, status] = group.find(p => p[1] === queue) || group[0];
  const [, name, title] = journals.find(j => j[0] === site);
  const address = email || (group.some(p => p[3]) ? contact : profile);
  const label = { 3: 'Submitted Manuscripts', 4: 'Manuscripts with Decisions', 12: 'Manuscripts Awaiting Revision', 17: '5 Most Recent E-mails' };
  const links = [...group, [site, '17', '']].filter(p => p[1] !== '16').map(([, q, n]) => {
    const attr = q === current ? 'active' : '';
    const href = q === current ? '#' : `javascript:setDataAndNextPage('MS_LIST_TO_DISPLAY',${q},'AUTHOR_VIEW_MANUSCRIPTS')`;
    return `<li class="nav-submenu ${attr}"><span>${n}</span><a href="${href}">${label[q]}</a></li>`;
  }).join('');
  const rows = Array.from({ length: count }, (_, i) => `<tr><td data-label="status"><table><tr><td>
    <span class="pagecontents">${!i && status || (current === '4' ? 'Accepted' : 'Under Review')}</span></td></tr></table></td>
    <td data-label="ID">${!i && status ? ref(site) : 'OLD-' + current + '-' + i}</td>
    <td data-label="title">${!i && status ? title : 'Forecasting Demand with Seasonal Models'}</td>
    <td data-label="submitted">01-Jan-2025</td></tr>`).join('');
  const person = personId == null ? '' : 'person_id:' + personId + ',';
  const login = user ? 'userId:"' + user + '"' : 'country:""';
  return `<html><body><script>initializePendoMetadata({visitor: {${person}id:"${address}",${login},email:"${address}"}})</script>
    <a class="brand">${name}</a><a href="javascript:go('XIK_CUR_ROLE_ID','role','AUTHOR_VIEW_MANUSCRIPTS')">Author</a>
    <form><input name="PAGE_NAME" value="AUTHOR_VIEW_MANUSCRIPTS"><input name="XIK_CUR_ROLE_ID" value="role">
    <input name="XIK_CUR_USER_ID" value="${session}"><input name="MS_LIST_TO_DISPLAY" value="${current}"></form>
    <div id="navigationDIV"><ul><li>${site === 'delta-soc' ? 'Corresponding Author' : 'Author'} Dashboard</li>
    ${links}<li class="nav-submenu"><a href="#">Legacy Instructions</a></li></ul></div>
    ${count ? '<table id="authorDashboardQueue">' + rows + '</table>' : ''}</body></html>`;
}
