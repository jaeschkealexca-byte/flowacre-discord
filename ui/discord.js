// Flowacre as a Discord Activity (Alex, 16 Dec 2026: "machen wir mal discord erst"). See
// tools/web/DISCORD.md.
//
// Discord opens the game's page (play/) inside its app, through its own address
// https://<app id>.discordsays.com/, and adds frame_id, instance_id and platform to the address.
// Only then does this file do anything; on flowacre.net it leaves everything as it is.
//
// Inside Discord:
//   - the page may only talk to its own address. Discord passes /.proxy/sb/… on to our server
//     (Supabase), so every request to the server is rewritten to that (fetch and XMLHttpRequest,
//     also the game's own requests); the live server's WebSocket goes to /.proxy/gs/…;
//   - nobody types a password: FlowacreDiscord.login() asks Discord for the player (the first
//     time Discord shows its "Authorize" window), the server function discord-activity finds or
//     makes their Flowacre account, and the page logs in with the one-time key it answers, the same
//     way a mail's link does (Flowacre.useMailLink). The game then starts as on the website.
//   - the player's Discord profile says what the focus timer does ("Focusing" and the time
//     left): the game calls FlowacreDiscord.setFocus (godot/utils/discord_presence.gd).
//
// The talk with Discord follows Discord's Embedded App SDK (github.com/discord/embedded-app-sdk,
// src/Discord.ts, 2.5.0): messages [opcode, payload] with the window that holds the page;
// 0 = handshake, 1 = frame (commands and events, a command's answer carries its nonce back).
(function () {
	"use strict";
	// The Discord app's "Application ID" (Developer Portal > General Information); the same app
	// that does "Continue with Discord" on the website.
	var CLIENT_ID = "1580132084645756952";
	var SERVER = "https://pkyqkbzmrrsnhrukwuyz.supabase.co";
	var PROXY = "/.proxy/sb";

	var q = new URLSearchParams(location.search);
	var frameId = q.get("frame_id"), instanceId = q.get("instance_id"), platform = q.get("platform");
	if (!frameId || !instanceId || !platform) return;

	// --- requests to the server go through Discord ---------------------------------------------
	function mapped(url) {
		var s = String(url);
		return s.indexOf(SERVER) === 0 ? PROXY + s.slice(SERVER.length) : url;
	}
	var realFetch = window.fetch;
	window.fetch = function (input, init) {
		if (typeof input === "string" || input instanceof URL) return realFetch.call(this, mapped(input), init);
		if (input instanceof Request && String(input.url).indexOf(SERVER) === 0) {
			return realFetch.call(this, new Request(mapped(input.url), input), init);
		}
		return realFetch.call(this, input, init);
	};
	// the live server (godot/utils/live_players.gd): Discord passes /.proxy/gs/… on to it
	var LIVE = "wss://138-199-207-131.sslip.io";
	var RealSocket = window.WebSocket;
	function LiveSocket(url, protocols) {
		var s = String(url);
		if (s.indexOf(LIVE) === 0) s = "wss://" + location.host + "/.proxy/gs" + s.slice(LIVE.length);
		return protocols === undefined ? new RealSocket(s) : new RealSocket(s, protocols);
	}
	LiveSocket.prototype = RealSocket.prototype;
	["CONNECTING", "OPEN", "CLOSING", "CLOSED"].forEach(function (k) { LiveSocket[k] = RealSocket[k]; });
	window.WebSocket = LiveSocket;
	var realOpen = XMLHttpRequest.prototype.open;
	XMLHttpRequest.prototype.open = function (method, url) {
		var args = Array.prototype.slice.call(arguments);
		args[1] = mapped(url);
		return realOpen.apply(this, args);
	};

	// --- talking with Discord -------------------------------------------------------------------
	var ORIGINS = [location.origin, "https://discord.com", "https://discordapp.com", "https://ptb.discord.com",
		"https://ptb.discordapp.com", "https://canary.discord.com", "https://canary.discordapp.com"];
	var source = window.parent.opener || window.parent;
	// Discord's own page holds this one. The SDK sends to document.referrer, but the start page
	// (index.html) forwards to play/, so here the referrer is our own start page: then "*".
	var sourceOrigin = "*";
	try {
		var ref = document.referrer ? new URL(document.referrer).origin : "";
		if (ref && ref !== location.origin) sourceOrigin = document.referrer;
	} catch (e) { /* stays "*" */ }
	var waiting = {};
	var readyNow = false, readyWaiters = [];

	function nonce() {
		if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
		return String(Date.now()) + "-" + Math.random().toString(16).slice(2);
	}

	function command(cmd, args) {
		var n = nonce();
		return new Promise(function (resolve, reject) {
			waiting[n] = { resolve: resolve, reject: reject };
			source.postMessage([1, { cmd: cmd, args: args, nonce: n }], sourceOrigin);
		});
	}

	window.addEventListener("message", function (event) {
		if (ORIGINS.indexOf(event.origin) < 0 || !Array.isArray(event.data)) return;
		var op = event.data[0], p = event.data[1];
		if (op !== 1 || !p) return;
		if (p.cmd === "DISPATCH") {
			if (p.evt === "READY" && !readyNow) {
				readyNow = true;
				readyWaiters.splice(0).forEach(function (f) { f(); });
			}
			return;
		}
		var w = p.nonce && waiting[p.nonce];
		if (!w) return;
		delete waiting[p.nonce];
		if (p.evt === "ERROR") w.reject(new Error(((p.data && p.data.code) ? p.data.code + " " : "") + ((p.data && p.data.message) || "Discord said no")));
		else w.resolve(p.data);
	});

	var hello = { v: 1, encoding: "json", client_id: CLIENT_ID, frame_id: frameId };
	var mobile = parseInt((q.get("mobile_app_version") || "").split(".")[0], 10);
	if (platform === "desktop" || mobile >= 250) hello.sdk_version = "2.5.0";
	source.postMessage([0, hello], sourceOrigin);

	function ready() {
		return new Promise(function (resolve) {
			if (readyNow) resolve(); else readyWaiters.push(resolve);
		});
	}

	// --- the focus timer on the player's profile -------------------------------------------------
	// The game says what the focus timer does: godot/utils/discord_presence.gd calls
	// FlowacreDiscord.setFocus with a JSON text {details, state, start or end in Unix seconds}.
	// Discord shows the two lines under "Flowacre" on the player's profile and counts the time by
	// itself (down to an end, up from a start). It needs the scope rpc.activities.write and the
	// AUTHENTICATE of the login. Discord takes five changes in twenty seconds, so only the newest
	// goes out, one every four seconds at most.
	var PRESENCE_GAP = 4000;
	// While the profile line is new (17 Dec 2026): what Discord answered goes into the server's log,
	// because nobody can look into the page inside Discord. A request without a code to the login
	// function, which refuses it; its address (with the note: no name, no id, no token) stays in
	// the function's log. At most eight a visit. TAKE OUT AGAIN once the line works.
	// Since 18 Dec 2026 (a new player: "it isn't loading for me") also how a visit starts (desktop
	// or phone), an error of the page, and a game that is not there a minute after the login (how
	// far its loading bar got), so a game that does not load in Discord can be found.
	var notes = 0;
	function note(what) {
		if (notes >= 8) return;
		notes += 1;
		try {
			realFetch.call(window, PROXY + "/functions/v1/discord-activity?note=" + encodeURIComponent(String(what).slice(0, 150)),
				{ method: "POST", headers: { "apikey": (window.Flowacre && Flowacre.key) || "", "Content-Type": "application/json" }, body: "{}" }).catch(function () {});
		} catch (e) { /* only a note */ }
	}
	var presenceAsked = false, presenceOn = false, presenceBusy = false;
	var presenceWant = null, presenceSent = null;

	function pushPresence() {
		if (!presenceOn || presenceBusy || presenceWant === null || presenceWant === presenceSent) return;
		var text = presenceWant, a = null;
		try { a = JSON.parse(text); } catch (e) { /* not ours */ }
		if (!a || typeof a !== "object") { presenceSent = text; return; }
		var activity = { type: 0, details: String(a.details || "") };
		if (a.state) activity.state = String(a.state);
		if (a.start || a.end) {
			activity.timestamps = {};
			if (a.start) activity.timestamps.start = Math.round(a.start);
			if (a.end) activity.timestamps.end = Math.round(a.end);
		}
		presenceBusy = true;
		command("SET_ACTIVITY", { activity: activity }).then(function () {
			if (presenceSent === null) note("set ok " + JSON.stringify(activity));
			presenceSent = text;
		}, function (e) {
			note("set no: " + (e && e.message) + " " + JSON.stringify(activity));
			presenceOn = false;   // Discord said no: the game goes on, the profile says "Flowacre"
		}).then(function () {
			setTimeout(function () { presenceBusy = false; pushPresence(); }, PRESENCE_GAP);
		});
	}

	// errors of the page (the first two of a visit)
	var errorsNoted = 0;
	function noteError(what) {
		if (errorsNoted >= 2) return;
		errorsNoted += 1;
		note("page error: " + what);
	}
	window.addEventListener("error", function (e) {
		var where = String((e && e.filename) || "").split("/").pop().split("?")[0];
		noteError(String((e && e.message) || "?") + (where ? " @" + where + ":" + (e.lineno || 0) : ""));
	});
	window.addEventListener("unhandledrejection", function (e) {
		var r = e && e.reason;
		noteError(String((r && r.message) || r || "?"));
	});

	// a minute after the login the game should be there (it calls setFocus as it starts)
	function checkLoaded() {
		setTimeout(function () {
			if (presenceWant !== null) return;
			var bar = document.getElementById("status-progress");
			var pct = bar && bar.max ? Math.round(100 * bar.value / bar.max) + "%" : "?";
			var status = document.getElementById("status");
			var shown = status ? getComputedStyle(status).display !== "none" && getComputedStyle(status).visibility !== "hidden" : false;
			note("no game a minute after the login, loading " + pct + (shown ? "" : ", loading screen gone"));
		}, 60000);
	}

	function setFocus(text) {
		if (presenceWant === null) note("game called, on=" + presenceOn + " asked=" + presenceAsked);
		presenceWant = String(text);
		pushPresence();
	}

	// --- the login ------------------------------------------------------------------------------
	function say(text) {
		var box = document.getElementById("fa-discord-note");
		if (!box) {
			box = document.createElement("div");
			box.id = "fa-discord-note";
			box.style.cssText = "position:fixed;left:0;right:0;bottom:12%;text-align:center;color:#fff;" +
				"font:16px/1.4 sans-serif;padding:0 16px;z-index:10;text-shadow:0 1px 2px #000";
			document.body.appendChild(box);
		}
		box.textContent = text;
	}

	var WHY = {
		no_verified_email: "Please verify your e-mail address in Discord first, then open Flowacre again.",
		banned: "This account is blocked.",
		not_set_up: "Flowacre is not ready in Discord yet."
	};

	// The login (identify, email) and the line on the profile (rpc.activities.write, see below) are
	// asked together. A player who says no to that, or a Discord that does not know the scope, is
	// asked for the login alone: the game runs the same, the profile then only says "Flowacre".
	async function authorize() {
		var ask = { client_id: CLIENT_ID, response_type: "code", state: "", prompt: "none" };
		try {
			var a = await command("AUTHORIZE", Object.assign({ scope: ["identify", "email", "rpc.activities.write"] }, ask));
			presenceAsked = true;
			note("authorize with the profile line: yes");
			return a;
		} catch (e) {
			note("authorize with the profile line: no: " + (e && e.message));
			return command("AUTHORIZE", Object.assign({ scope: ["identify", "email"] }, ask));
		}
	}

	async function login() {
		note("open on " + platform + (q.get("mobile_app_version") ? " app " + q.get("mobile_app_version") : ""));
		await ready();
		var auth = await authorize();
		var r = await fetch(SERVER + "/functions/v1/discord-activity", {
			method: "POST",
			headers: { "apikey": Flowacre.key, "Content-Type": "application/json" },
			body: JSON.stringify({ code: auth.code })
		});
		var j = {};
		try { j = await r.json(); } catch (e) { /* no text */ }
		if (!r.ok || !j.token_hash) {
			say(WHY[j.error] || "Could not log in with Discord. Please close Flowacre and open it again.");
			return new Promise(function () {});
		}
		var done = await Flowacre.useMailLink({ hash: j.token_hash, type: "email" });
		if (!done.ok) {
			note("login link no");
			say("Could not log in with Discord. Please close Flowacre and open it again.");
			return new Promise(function () {});
		}
		checkLoaded();
		try {
			var who = await command("AUTHENTICATE", { access_token: j.discord_token });
			note("authenticate ok, scopes: " + ((who && who.scopes) || []).join(" "));
			presenceOn = presenceAsked;
			pushPresence();
		} catch (e) { note("authenticate no: " + (e && e.message)); /* the game runs without it */ }
	}

	var once = null;
	window.FlowacreDiscord = {
		instanceId: instanceId,
		platform: platform,
		guildId: q.get("guild_id"),
		channelId: q.get("channel_id"),
		login: function () {
			if (!once) once = login().catch(function (e) {
				note("login no: " + (e && e.message));
				say("Discord did not let Flowacre log in. Please close Flowacre and open it again.");
				return new Promise(function () {});
			});
			return once;
		},
		command: command,
		setFocus: setFocus
	};
})();
