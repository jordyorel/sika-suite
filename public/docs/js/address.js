// Pages can be opened by their file name (/docs/faq.html), which works on any server. The help site
// knows them without ".html": the address is put right before it starts.
(function () {
  var path = location.pathname.replace(/\/index\.html$/, '/').replace(/\.html$/, '');
  if (path !== location.pathname) history.replaceState(history.state, '', path + location.search + location.hash);
})();
