// The results site's one script. It only adds to pages that read whole without it: a playhead with a
// readout under each scenario chart, a file pane beside the list of an agent's steps on wide pages, one
// tab stop for the strip of tool calls, and keyboard scrolling for boxes that scroll sideways. It makes
// no request, stores nothing, and builds what it shows from nodes already in the page (cloned, or set as
// text), never from a string taken as markup.
//
// It is loaded from the head without `defer`, so its first statement runs before the first paint: it
// sets `js` on the root element, and the style sheet lays the page out for the script from that class
// (the pane's column, the step buttons, the readouts). Everything else waits for the document. Nothing
// is inserted later that moves what is on screen. If anything here throws, the class is taken away and
// the page is the one a reader without JavaScript gets.
(function () {
  'use strict';
  var root = document.documentElement;
  root.classList.add('js');
  var SVG = 'http://www.w3.org/2000/svg';

  function el(name, cls, text) {
    var e = document.createElement(name);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function each(list, f) { Array.prototype.forEach.call(list, f); }

  // Bumped whenever a chart's place on screen may have changed (a scroll anywhere, a resize): a chart
  // then reads its rectangle again on the next pointer event, and never on a plain pointer move.
  var moved = 0;

  // A scenario chart: a line follows the pointer, and the readout under the chart says the values at
  // that time. The values come from the "values at each change" table of the same scenario; the readout
  // and its slots are already in the page, so only their text changes, and only when the pointer crosses
  // a change. The range input steps through the same changes from the keyboard.
  function chart(svg, sizes) {
    var max = Number(svg.getAttribute('data-max'));
    var x0 = Number(svg.getAttribute('data-x0'));
    var x1 = Number(svg.getAttribute('data-x1'));
    var scenario = svg.closest('.scenario');
    var table = scenario ? scenario.querySelector('.frames-table') : null;
    var scrub = scenario ? scenario.querySelector('[data-scrub]') : null;
    if (!(max > 0) || !(x1 > x0) || !table || !scrub) return;
    var rows = Array.prototype.map.call(table.querySelectorAll('tbody tr[data-t]'), function (tr) {
      return { t: Number(tr.getAttribute('data-t')), tr: tr, label: tr.querySelector('th').textContent, cells: Array.prototype.map.call(tr.querySelectorAll('td'), function (td) { return td.textContent; }) };
    });
    var slots = scrub.querySelectorAll('[data-slot]');
    var when = scrub.querySelector('.ro-time');
    var readout = scrub.querySelector('.readout');
    var range = scrub.querySelector('input[type="range"]');
    if (rows.length === 0 || !when || !readout) return;
    // From this time on the table lists no values (a limit), so the readout must not show any as current.
    var until = table.hasAttribute('data-until') ? Number(table.getAttribute('data-until')) : NaN;
    var notListed = table.querySelector('tr.not-listed th');
    var untilLabel = notListed ? notListed.textContent : '';
    var width = svg.viewBox.baseVal.width;
    var line = document.createElementNS(SVG, 'line');
    line.setAttribute('class', 'playhead');
    line.setAttribute('y1', svg.getAttribute('data-top'));
    line.setAttribute('y2', svg.getAttribute('data-bottom'));
    line.setAttribute('visibility', 'hidden');
    svg.appendChild(line);
    var box = null;
    var seen = -1;
    var at = -2;
    function place(t) {
      var ux = String(x0 + (Math.min(Math.max(t, 0), max) / max) * (x1 - x0));
      // One attribute: moving the line by a transform costs less to paint than changing its ends.
      line.setAttribute('transform', 'translate(' + ux + ' 0)');
      line.setAttribute('visibility', 'visible');
    }
    // Row `i` of the table is the current one; -1 means a time from which no value is listed.
    function showRow(i) {
      if (i === at) return;
      if (at >= 0) rows[at].tr.classList.remove('is-now');
      at = i;
      readout.classList.toggle('is-unknown', i < 0);
      if (i < 0) {
        when.textContent = 'From ' + untilLabel + ' s on, values are not listed (a limit; see the note under the chart).';
        return;
      }
      var row = rows[i];
      row.tr.classList.add('is-now');
      var next = i + 1 < rows.length ? rows[i + 1].label + ' s' : untilLabel !== '' ? untilLabel + ' s' : '';
      when.textContent = 'From ' + row.label + ' s' + (next === '' ? ' on' : ' until ' + next);
      for (var c = 0; c < slots.length && c < row.cells.length; c += 1) {
        var text = row.cells[c] === '' ? 'none' : row.cells[c];
        if (slots[c].textContent !== text) slots[c].textContent = text;
      }
      if (range) {
        range.value = String(i);
        range.setAttribute('aria-valuetext', when.textContent);
      }
    }
    function rowAt(t) {
      if (isFinite(until) && t >= until - 1e-9) return -1;
      var i = 0;
      while (i + 1 < rows.length && rows[i + 1].t <= t + 1e-9) i += 1;
      return i;
    }
    function show(clientX) {
      if (box === null || seen !== moved) { box = svg.getBoundingClientRect(); seen = moved; }
      if (!(box.width > 0)) return;
      var ux = Math.min(Math.max(((clientX - box.left) / box.width) * width, x0), x1);
      var t = ((ux - x0) / (x1 - x0)) * max;
      place(t);
      showRow(rowAt(t));
    }
    svg.addEventListener('pointerenter', function () { box = null; });
    svg.addEventListener('pointermove', function (e) { show(e.clientX); });
    svg.addEventListener('pointerdown', function (e) { box = null; show(e.clientX); });
    if (range) {
      range.addEventListener('input', function () {
        var i = Number(range.value);
        if (!(i >= 0 && i < rows.length)) return;
        place(rows[i].t);
        showRow(i);
      });
    }
    if (sizes) sizes.observe(svg);
  }

  // The strip of tool calls: one tab stop, and the arrow keys move between the calls in step order.
  // Without the script each mark is a plain link.
  var tabStop = function () {};
  function strip(svg) {
    var links = Array.prototype.slice.call(svg.querySelectorAll('a.mark-link'));
    if (links.length === 0) return;
    var step = function (a) { return Number((a.getAttribute('href') || '').replace('#step-', '')); };
    links.sort(function (a, b) { return step(a) - step(b); });
    var current = links[0];
    each(links, function (a) { a.setAttribute('tabindex', '-1'); });
    tabStop = function (a) {
      if (!a || a === current) return;
      current.setAttribute('tabindex', '-1');
      current = a;
      current.setAttribute('tabindex', '0');
    };
    current.setAttribute('tabindex', '0');
    svg.setAttribute('aria-label', (svg.getAttribute('aria-label') || '') + ' The arrow keys move between the calls.');
    // Listened for on the box around the drawing: an SVG element with a focus listener of its own becomes a tab stop in Chrome.
    (svg.parentNode || svg).addEventListener('focusin', function (e) { var a = e.target.closest ? e.target.closest('a.mark-link') : null; tabStop(a); });
    svg.addEventListener('keydown', function (e) {
      var i = links.indexOf(current);
      var to = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? i + 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? links.length - 1 : -1;
      if (to < 0 || e.altKey || e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      if (to >= links.length) return;
      tabStop(links[to]);
      links[to].focus();
    });
  }

  // The steps of a run, on a wide page: a pane beside the list shows the file a step left, and steps
  // through the writes. The style sheet shows the pane and the step buttons only where there is room for
  // two columns; below that each step keeps its own inline preview, and nothing here is reachable.
  function player(root) {
    var calls = Array.prototype.filter.call(root.querySelectorAll('.call'), function (c) { return c.querySelector('.preview') && c.querySelector('.call-open'); });
    var pane = root.querySelector('.pane');
    if (calls.length === 0 || !pane) return;
    var cut = root.hasAttribute('data-cut');
    var bar = el('div', 'pane-bar');
    var prev = el('button', '', 'Previous write');
    var next = el('button', '', 'Next write');
    prev.type = 'button';
    next.type = 'button';
    bar.appendChild(prev);
    bar.appendChild(next);
    var title = el('p', 'pane-title');
    var meta = el('p', 'pane-meta');
    var body = el('div', 'pane-body');
    var opens = calls.map(function (c) { return c.querySelector('.call-open'); });
    var marks = calls.map(function (c) { return document.querySelector('.mark-link[href="#' + c.id + '"]'); });
    var at = -1;
    function select(i, scroll) {
      if (i < 0 || i >= calls.length) return;
      if (i !== at) {
        if (at >= 0) {
          calls[at].classList.remove('is-current');
          opens[at].setAttribute('aria-pressed', 'false');
          if (marks[at]) marks[at].classList.remove('is-current');
        }
        at = i;
        var call = calls[i];
        call.classList.add('is-current');
        opens[i].setAttribute('aria-pressed', 'true');
        if (marks[i]) { marks[i].classList.add('is-current'); tabStop(marks[i]); }
        var preview = call.querySelector('.preview');
        var n = call.querySelector('.call-n');
        var tool = call.querySelector('.call-tool');
        title.textContent = 'Step ' + (n ? n.textContent : '') + ', ' + (tool ? tool.textContent : '') + ': ' + (preview.getAttribute('data-path') || '');
        var sub = preview.querySelector('summary .sub');
        meta.textContent = 'Write ' + (i + 1) + ' of ' + calls.length + (cut ? ' kept (some files are not kept)' : '') + (sub ? '. ' + sub.textContent : '');
        body.textContent = '';
        for (var k = 0; k < preview.children.length; k += 1) {
          if (preview.children[k].tagName !== 'SUMMARY') body.appendChild(preview.children[k].cloneNode(true));
        }
        // Not `disabled`: a disabled button drops the focus it holds, and the reader loses their place.
        prev.setAttribute('aria-disabled', i === 0 ? 'true' : 'false');
        next.setAttribute('aria-disabled', i === calls.length - 1 ? 'true' : 'false');
      }
      // A repeated key press must not start a moving scroll each time.
      if (scroll) calls[i].scrollIntoView({ block: 'nearest', behavior: 'instant' });
    }
    each(opens, function (b, i) { b.addEventListener('click', function () { select(i, false); }); });
    prev.addEventListener('click', function () { select(at - 1, true); });
    next.addEventListener('click', function () { select(at + 1, true); });
    function fromId(id) {
      for (var i = 0; i < calls.length; i += 1) if (calls[i].id === id) { select(i, false); return true; }
      return false;
    }
    function fromHash() { return fromId(location.hash.slice(1)); }
    window.addEventListener('hashchange', fromHash);
    // A link to a step of this page (a mark of the chart). The buttons above change the step shown and
    // leave the address as it is, so following a link to the fragment the address already holds fires
    // no `hashchange`: the click itself selects. The link stays a link: the browser still goes to the
    // step and keeps its history, and a click that opens the link elsewhere changes nothing here.
    document.addEventListener('click', function (e) {
      if (e.defaultPrevented || e.button !== 0 || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      var a = e.target && e.target.closest ? e.target.closest('a[href^="#"]') : null;
      if (a) fromId(a.getAttribute('href').slice(1));
    });
    if (!fromHash()) select(calls.length - 1, false);
    pane.appendChild(bar);
    pane.appendChild(title);
    pane.appendChild(meta);
    pane.appendChild(body);
    pane.hidden = false;
    // Said to a screen reader when a later press changes it; set here only after its first text is in place.
    title.setAttribute('aria-live', 'polite');
  }

  // Boxes that scroll sideways (wide tables and charts on a narrow page). One observer tells which ones
  // do: those take keyboard focus, so the arrow keys scroll them in every browser, and carry which end
  // still hides content, which the style sheet draws as a faded edge. Nothing is measured on scroll:
  // the handler reads the scroll offset alone.
  var room = typeof WeakMap === 'function' ? new WeakMap() : null;
  function edge(box) {
    var max = room.get(box) || 0;
    var x = Math.abs(box.scrollLeft);
    var state = max < 2 ? '' : x < 2 ? 'start' : x > max - 2 ? 'end' : 'mid';
    if ((box.getAttribute('data-scroll') || '') === state) return;
    if (state === '') {
      box.removeAttribute('data-scroll');
      box.removeAttribute('tabindex');
      box.removeAttribute('role');
      box.removeAttribute('aria-label');
      return;
    }
    box.setAttribute('data-scroll', state);
    box.setAttribute('tabindex', '0');
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', (box.getAttribute('data-label') || 'Content') + ', scrolls sideways');
  }

  function start() {
    var sizes = null;
    if (typeof ResizeObserver === 'function' && room) {
      sizes = new ResizeObserver(function (entries) {
        moved += 1;
        var boxes = [];
        // Reads first, then writes.
        each(entries, function (e) { if (e.target.classList.contains('scroll')) { room.set(e.target, e.target.scrollWidth - e.target.clientWidth); boxes.push(e.target); } });
        each(boxes, edge);
      });
      each(document.querySelectorAll('.scroll'), function (box) { sizes.observe(box); });
    }
    document.addEventListener('scroll', function (e) {
      moved += 1;
      var t = e.target;
      if (room && t && t.classList && t.classList.contains('scroll') && room.has(t)) edge(t);
    }, { capture: true, passive: true });
    each(document.querySelectorAll('svg.trace[data-max]'), function (svg) { chart(svg, sizes); });
    each(document.querySelectorAll('svg.strip'), strip);
    each(document.querySelectorAll('[data-player]'), player);
  }

  function run() {
    try { start(); } catch (e) { root.classList.remove('js'); throw e; }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run);
  else run();
})();
