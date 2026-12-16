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
		if (p.evt === "ERROR") w.reject(new Error((p.data && p.data.message) || "Discord said no"));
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

	async function login() {
		await ready();
		var auth = await command("AUTHORIZE", { client_id: CLIENT_ID, response_type: "code", state: "", prompt: "none", scope: ["identify", "email"] });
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
			say("Could not log in with Discord. Please close Flowacre and open it again.");
			return new Promise(function () {});
		}
		try { await command("AUTHENTICATE", { access_token: j.discord_token }); } catch (e) { /* the game runs without it */ }
	}

	var once = null;
	window.FlowacreDiscord = {
		instanceId: instanceId,
		platform: platform,
		guildId: q.get("guild_id"),
		channelId: q.get("channel_id"),
		login: function () {
			if (!once) once = login().catch(function () {
				say("Discord did not let Flowacre log in. Please close Flowacre and open it again.");
				return new Promise(function () {});
			});
			return once;
		},
		command: command
	};
})();
