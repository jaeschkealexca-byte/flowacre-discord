/* Turning a phone or tablet (Alex 2026-12-18, iPad: the game was a squeezed band in the middle
   after a turn). Safari zooms the page out when the game's canvas, still sized for the old way
   round, is wider than the screen; the game then keeps the old size. make_site.sh pins the
   page's zoom (viewport: minimum-scale=1), loading.css keeps the canvas inside the screen, and
   this tells the game the new size a few times after a turn, when Safari is done turning. */
(function () {
	var wide = null;
	function kick() {
		window.scrollTo(0, 0);
		window.dispatchEvent(new Event("resize"));
	}
	function turned() {
		[60, 250, 600, 1200, 2000].forEach(function (t) { setTimeout(kick, t); });
	}
	window.addEventListener("orientationchange", turned);
	if (window.screen && screen.orientation && screen.orientation.addEventListener) {
		screen.orientation.addEventListener("change", turned);
	}
	function check() {
		var now = window.innerWidth > window.innerHeight;
		if (wide !== null && now !== wide) turned();
		wide = now;
	}
	if (window.visualViewport) window.visualViewport.addEventListener("resize", check);
	window.addEventListener("resize", check);
})();
