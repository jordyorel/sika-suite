// A touch on a screenshot of the guide shows it large, on top of the page. A touch or Escape closes it.
document.addEventListener('click', function (e) {
  var link = e.target.closest('.guide-shot a, .guide-phone a');
  if (!link || e.metaKey || e.ctrlKey || e.shiftKey) return;
  e.preventDefault();
  e.stopPropagation();
  var small = link.querySelector('img');
  var box = document.createElement('dialog');
  var img = document.createElement('img');
  box.className = 'guide-zoom' + (link.closest('.guide-phone') ? ' guide-zoom--phone' : '');
  img.src = small.currentSrc || small.src;
  img.alt = small.alt;
  box.tabIndex = -1;
  box.setAttribute('aria-label', 'Image agrandie. Touchez pour fermer.');
  box.append(img);
  box.addEventListener('click', function () { box.close(); });
  box.addEventListener('close', function () { box.remove(); });
  document.body.append(box);
  box.showModal();
  // Wider than the screen: start on the spot that was touched.
  var r = small.getBoundingClientRect();
  function place() {
    box.scrollLeft = (e.clientX - r.left) / r.width * box.scrollWidth - box.clientWidth / 2;
    box.scrollTop = (e.clientY - r.top) / r.height * box.scrollHeight - box.clientHeight / 2;
  }
  if (e.detail) img.decode().then(place, function () {});
}, true);
