// Alex's pixel letters and her button on the website, drawn as SVG in the page.
// Her letters come from the game (godot/ui/calendar/pixel/pixel_button.gd, GLYPHS): make_site.sh
// writes them into ui/glyphs.js, so the website always has the letters the game has.
//
//   <span data-px-title="FLOWACRE" data-px-scale="11"></span>    her letters
//   <a href="…" data-px-button="START" data-px-scale="7">Start</a>  her button (a link or a <button>)
//
// The text inside stays for screen readers and for browsers without JavaScript.
(function () {
	"use strict";
	var G = window.PX_GLYPHS || {};
	var NS = "http://www.w3.org/2000/svg";

	function glyph(ch) {
		return G[ch] || G[" "] || ["..", "..", "..", "..", "..", "..", ".."];
	}

	function textWidth(label) {
		var w = 0;
		for (var i = 0; i < label.length; i++) w += glyph(label[i])[0].length + 1;
		return Math.max(0, w - 1);
	}

	// her letters as one path, top left at (x, y)
	function lettersPath(label, x, y) {
		var d = "";
		for (var i = 0; i < label.length; i++) {
			var g = glyph(label[i]);
			for (var gy = 0; gy < 7; gy++) {
				for (var gx = 0; gx < g[gy].length; gx++) {
					if (g[gy][gx] === "#") d += "M" + (x + gx) + " " + (y + gy) + "h1v1h-1z";
				}
			}
			x += g[0].length + 1;
		}
		return d;
	}

	function svg(w, h, scale, cls) {
		var s = document.createElementNS(NS, "svg");
		s.setAttribute("viewBox", "0 0 " + w + " " + h);
		s.setAttribute("width", w * scale);
		s.setAttribute("height", h * scale);
		s.setAttribute("shape-rendering", "crispEdges");
		s.setAttribute("aria-hidden", "true");
		s.setAttribute("class", cls);
		return s;
	}

	function rect(parent, x, y, w, h, cls) {
		var r = document.createElementNS(NS, "rect");
		r.setAttribute("x", x); r.setAttribute("y", y);
		r.setAttribute("width", w); r.setAttribute("height", h);
		r.setAttribute("class", cls);
		parent.appendChild(r);
	}

	// Her button (pixel_button.gd, frame()): a 1-pixel border with cut corners, the face, her
	// letters, a dark lip under it; pressed it sits one pixel lower without the lip.
	function button(label, scale) {
		var tw = textWidth(label), w = tw + 8, h = 11;
		var s = svg(w, h + 1, scale, "pxbtn-art");
		["up", "down"].forEach(function (state) {
			var down = state === "down", oy = down ? 1 : 0;
			var g = document.createElementNS(NS, "g");
			g.setAttribute("class", state);
			if (!down) {
				rect(g, 1, h, w - 2, 1, "lip"); rect(g, 0, h - 1, 1, 1, "lip"); rect(g, w - 1, h - 1, 1, 1, "lip");
			}
			var side = down ? h - 1 : h - 2;
			rect(g, 1, oy, w - 2, 1, "bd");
			rect(g, 0, 1 + oy, 1, side, "bd"); rect(g, w - 1, 1 + oy, 1, side, "bd");
			rect(g, 1, h - 1 + oy, w - 2, 1, "bd");
			rect(g, 1, 1 + oy, w - 2, h - 2, "face");
			var p = document.createElementNS(NS, "path");
			p.setAttribute("class", "ink");
			p.setAttribute("d", lettersPath(label, Math.floor((w - tw) / 2), Math.floor((h - 7) / 2) + oy));
			g.appendChild(p);
			s.appendChild(g);
		});
		return s;
	}

	function title(label, scale) {
		var s = svg(textWidth(label), 7, scale, "pxtitle-art");
		var p = document.createElementNS(NS, "path");
		p.setAttribute("d", lettersPath(label, 0, 0));
		s.appendChild(p);
		return s;
	}

	function scaleOf(el, fallback) {
		return parseFloat(el.getAttribute("data-px-scale")) || fallback;
	}

	function draw() {
		document.querySelectorAll("[data-px-button]").forEach(function (el) {
			var label = el.getAttribute("data-px-button").toUpperCase();
			if (!el.getAttribute("aria-label")) el.setAttribute("aria-label", el.textContent.trim() || label);
			el.classList.add("pxbtn");
			el.textContent = "";
			el.appendChild(button(label, scaleOf(el, 4)));
		});
		document.querySelectorAll("[data-px-title]").forEach(function (el) {
			var label = el.getAttribute("data-px-title").toUpperCase();
			el.setAttribute("role", "img");
			if (!el.getAttribute("aria-label")) el.setAttribute("aria-label", el.textContent.trim() || label);
			el.textContent = "";
			el.appendChild(title(label, scaleOf(el, 4)));
		});
	}

	if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", draw);
	else draw();
})();
