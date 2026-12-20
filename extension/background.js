// Yarnchive's background worker: the toolbar button and right-click menu open the
// annotator (packaged inside the extension) on the current PDF, a linked PDF, or an image.
// Nothing is sent anywhere: files are read in the extension and stay in this browser.

const app = (src) => chrome.runtime.getURL('app/index.html') + (src ? `?src=${encodeURIComponent(src)}` : '');
const looksLikePattern = (url) => /^(https?|file):/i.test(url || '') && /\.(pdf|jpe?g|png|gif|webp|tiff?)(\?|#|$)/i.test(url);

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({ id: 'yc-link', title: 'Open in Yarnchive', contexts: ['link'], targetUrlPatterns: ['*://*/*.pdf*', '*://*/*.PDF*', 'file:///*'] });
  chrome.contextMenus.create({ id: 'yc-image', title: 'Read this image in Yarnchive', contexts: ['image'] });
  chrome.contextMenus.create({ id: 'yc-page', title: 'Open this PDF in Yarnchive', contexts: ['page'], documentUrlPatterns: ['*://*/*.pdf*', '*://*/*.PDF*', 'file:///*.pdf', 'file:///*.PDF'] });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  const src = info.menuItemId === 'yc-link' ? info.linkUrl : info.menuItemId === 'yc-image' ? info.srcUrl : info.pageUrl || tab?.url;
  chrome.tabs.create({ url: app(src), index: tab ? tab.index + 1 : undefined });
});

// Toolbar button: open the current PDF or image if there is one, otherwise the annotator's home
chrome.action.onClicked.addListener((tab) => {
  chrome.tabs.create({ url: app(looksLikePattern(tab.url) ? tab.url : ''), index: tab.index + 1 });
});
