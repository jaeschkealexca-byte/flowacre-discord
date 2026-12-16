// The pictures as a slide show: one picture at a time, PREV / NEXT, a dot for every picture.
// It always turns by itself every few seconds (Alex, 9 Dec 2026: "mach, dass die Diashow selber
// weiter macht"): turning it by hand (button, dot, arrow key, swipe) only starts the wait for the
// next picture anew, and the mouse resting on it does not hold it. For people who asked their
// system for less motion it changes without the fade (ui/site.css). Without JavaScript the
// pictures simply stand in a row.
//
// A new picture = one more <figure> inside .slides-stage in index.html, nothing else.
(function () {
	"use strict";
	var EVERY_MS = 6000;

	function setup(box) {
		var slides = Array.prototype.slice.call(box.querySelectorAll(".slides-stage figure"));
		if (slides.length < 2) return;
		var dotsBox = box.querySelector(".slides-dots");
		var now = 0, timer = null;

		var dots = slides.map(function (_, i) {
			var d = document.createElement("button");
			d.type = "button";
			d.setAttribute("aria-label", "Picture " + (i + 1) + " of " + slides.length);
			d.addEventListener("click", function () { take(); show(i); });
			dotsBox.appendChild(d);
			return d;
		});

		function show(i) {
			now = (i + slides.length) % slides.length;
			slides.forEach(function (s, n) {
				s.classList.toggle("on", n === now);
				s.setAttribute("aria-hidden", n === now ? "false" : "true");
				// a picture further back loads as soon as it is the next one
				if (n === now || n === (now + 1) % slides.length) {
					var img = s.querySelector("img");
					if (img) img.loading = "eager";
				}
			});
			dots.forEach(function (d, n) {
				if (n === now) d.setAttribute("aria-current", "true");
				else d.removeAttribute("aria-current");
			});
		}

		function stop() { if (timer) { clearInterval(timer); timer = null; } }
		function run() {
			stop();
			timer = setInterval(function () { if (!document.hidden) show(now + 1); }, EVERY_MS);
		}
		// someone turned the pictures themselves: the full wait starts again, then it goes on by itself
		function take() { run(); }

		box.querySelector(".slides-prev").addEventListener("click", function () { take(); show(now - 1); });
		box.querySelector(".slides-next").addEventListener("click", function () { take(); show(now + 1); });
		box.addEventListener("keydown", function (e) {
			if (e.key === "ArrowLeft") { take(); show(now - 1); }
			else if (e.key === "ArrowRight") { take(); show(now + 1); }
		});

		// swipe on a phone
		var x0 = null;
		var stage = box.querySelector(".slides-stage");
		stage.addEventListener("touchstart", function (e) { x0 = e.touches[0].clientX; }, { passive: true });
		stage.addEventListener("touchend", function (e) {
			if (x0 === null) return;
			var dx = e.changedTouches[0].clientX - x0;
			x0 = null;
			if (Math.abs(dx) < 40) return;
			take(); show(now + (dx < 0 ? 1 : -1));
		}, { passive: true });

		box.classList.add("is-live");
		show(0);
		run();
	}

	function start() { document.querySelectorAll(".slides").forEach(setup); }
	if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
	else start();
})();
