/** HTML entrypoint and public RPC surface. */
function _include_(filename) { return HtmlService.createHtmlOutputFromFile(filename).getContent(); }

function _clientBootstrapMarkup_(sharedToken) {
  const shareJson = _safeJsonStringify_(_text_(sharedToken)).replace(/</g, '\\u003c');
  const appJson = _safeJsonStringify_({
    name: RADAR.appName, version: RADAR.appVersion,
    contractVersion: RADAR.contractVersion, semanticContract: RADAR.semanticContract,
    defaultPageSize: RADAR.defaultPageSize
  }).replace(/</g, '\\u003c');
  return '<script>window.__RADAR_SHARE_TOKEN__=' + shareJson + ';window.__RADAR_APP__=' + appJson + ';</script>';
}

function doGet(event) {
  const template = HtmlService.createTemplateFromFile('Index');
  const requestedShare = _sanitizeText_(event && event.parameter ? event.parameter.share : '', 160);
  template.sharedToken = !requestedShare || /^[A-Za-z0-9_-]{40,120}$/.test(requestedShare) ? requestedShare : 'invalid';
  return template.evaluate().setTitle(RADAR.appName).setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
}
