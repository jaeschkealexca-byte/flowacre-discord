// Online saves for the game's page (play/): the player's saves live on the server (Supabase,
// table "saves": one row per player and save file, every player only their own rows).
//
//   before the game starts   FlowacreCloud.before(engine): sends what an earlier visit could
//                            not send, fetches the saves and hands them to the game as files;
//                            the game puts them into the account's own folder
//                            (user://accounts/<account id>/)
//   while playing            the game calls FlowacreCloud.push(name, text) at every save
//                            (godot/autoload/save_manager.gd); the page sends it a moment later
//
// The game also keeps its files in the browser. Without a connection it starts from those, and
// what could not be sent waits in the browser's storage ("flowacre.pending.<account id>") and
// goes out at the next chance; the server's copy never overwrites a save that still waits.
// The save's text goes to the server as it is ({"v":1,"text":"…"}), so the game gets back
// exactly what it wrote.
//
// Before the game starts the page also asks for the player's rank (public.my_rank(); no row =
// "player") and leaves it in window.FLOWACRE_RANK: the game opens its DEV tools for a
// "developer" only (godot/utils/dev_mode.gd). Whatever reaches other players the server checks
// again; this only decides what this player's own game shows.
(function () {
	"use strict";
	var NAME = /^[a-z0-9_]{1,32}$/;
	var RANKS = ["player", "supporter", "tester", "moderator", "admin", "developer"];
	var ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
	var uid = "";
	var pending = {};   // name -> text that the server does not have yet
	var known = {};     // name -> text the server has
	var timer = 0;
	var sending = false;
	var state = "off";  // off | online | offline

	function loadPending() {
		try { pending = JSON.parse(localStorage.getItem("flowacre.pending." + uid) || "{}") || {}; } catch (e) { pending = {}; }
	}

	function keepPending() {
		try {
			if (Object.keys(pending).length) localStorage.setItem("flowacre.pending." + uid, JSON.stringify(pending));
			else localStorage.removeItem("flowacre.pending." + uid);
		} catch (e) { /* storage full or closed: the game's own file still has it */ }
	}

	async function rest(path, options) {
		options = options || {};
		var s = await Flowacre.session();
		if (!s) throw new Error("logged out");
		var headers = { "apikey": Flowacre.key, "Authorization": "Bearer " + s.access_token, "Content-Type": "application/json" };
		if (options.prefer) headers["Prefer"] = options.prefer;
		return fetch(Flowacre.url + "/rest/v1/" + path, { method: options.method || "GET", headers: headers, body: options.body, keepalive: !!options.keepalive });
	}

	function later(ms) {
		clearTimeout(timer);
		timer = setTimeout(flush, ms);
	}

	async function flush(leaving) {
		clearTimeout(timer);
		var names = Object.keys(pending);
		if (!uid || sending || !names.length) return;
		sending = true;
		var sent = {};
		names.forEach(function (n) { sent[n] = pending[n]; });
		var ok = false;
		try {
			var body = JSON.stringify(names.map(function (n) { return { name: n, data: { v: 1, text: sent[n] } }; }));
			// a request that may outlive the page must stay small
			var r = await rest("saves?on_conflict=user_id,name", { method: "POST", prefer: "resolution=merge-duplicates,return=minimal", body: body, keepalive: leaving === true && body.length < 60000 });
			ok = r.ok;
			if (!ok) console.warn("Flowacre: the save was not taken by the server (" + r.status + ")");
		} catch (e) {
			console.warn("Flowacre: the save could not be sent, it waits here", e);
		}
		sending = false;
		if (ok) {
			names.forEach(function (n) {
				known[n] = sent[n];
				if (pending[n] === sent[n]) delete pending[n];
			});
			keepPending();
			state = "online";
		} else {
			state = "offline";
		}
		if (Object.keys(pending).length) later(ok ? 1000 : 20000);
	}

	function push(name, text) {
		if (!uid || !NAME.test(String(name)) || typeof text !== "string") return;
		if (known[name] === text && !(name in pending)) return;
		pending[name] = text;
		keepPending();
		later(2500);
	}

	// never throws: without an answer the player is a "player"
	async function fetchRank() {
		var rank = "player";
		try {
			var r = await rest("rpc/my_rank", { method: "POST", body: "{}" });
			if (r.ok) rank = await r.json();
		} catch (e) {
			console.warn("Flowacre: the rank could not be fetched", e);
		}
		window.FLOWACRE_RANK = RANKS.indexOf(rank) >= 0 ? rank : "player";
	}

	// The friends window (godot/ui/friends/friends_window.gd) asks the server through here: only
	// these calls (supabase/migrations/20261207120000_friends.sql, the letters and the focus rooms,
	// …_focus_rooms.sql, …_focus_room_timer.sql and their lists and reports, …_focus_lists_reports.sql;
	// the help window and the staff console, …_staff_console.sql) plus the player's own profile.
	// The answer goes to the game as text: {"ok":true,"data":…} or {"ok":false,"error":"…"}.
	var RPCS = ["find_players", "send_friend_request", "answer_friend_request", "remove_friend", "block_player", "unblock_player", "my_friends", "my_blocks", "send_letter", "take_letters",
		"focus_rooms_list", "create_focus_room", "join_focus_room", "leave_focus_room", "close_focus_room", "focus_room_state", "send_focus_message",
		"share_focus_list", "tick_focus_list", "set_focus_list", "stop_focus_list", "report_focus",
		"my_status", "open_ticket", "my_tickets", "ticket_lines", "say_ticket", "close_ticket",
		"staff_counts", "staff_tickets", "claim_ticket", "release_ticket", "chat_word_list", "add_chat_word", "remove_chat_word",
		"staff_players", "timeout_player", "lift_timeout", "staff_timeouts", "decide_ban", "unban_player", "staff_log_list",
		"attach_ticket_image", "image_trash", "set_rank",
		"my_snippets", "save_snippet", "delete_snippet", "warn_player", "staff_player_card",
		"staff_rooms", "staff_rename_room", "staff_close_room", "staff_remove_message",
		"ask_gift", "staff_gifts", "decide_gift", "letter_to_all", "staff_save",
		"staff_team", "staff_live", "set_notice", "save_live_event", "switch_live_event", "delete_live_event", "staff_numbers",
		"online_map", "save_online_map", "online_map_history", "restore_online_map", "staff_repair_farm", "take_repairs", "staff_pings_list", "seen_pings",
		"staff_here", "staff_off", "staff_on_duty", "appeal_ban", "decide_appeal",
		"staff_reset_name"];

	// A ticket's picture: "<ticket id>/<uuid>.<webp|png|jpg>" in the bucket ticket-images (…_ticket_images.sql)
	var PICTURE = /^[0-9]{1,18}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|png|jpg)$/;

	async function storage(method, path, body, type) {
		var s = await Flowacre.session();
		if (!s) throw new Error("logged out");
		var headers = { "apikey": Flowacre.key, "Authorization": "Bearer " + s.access_token };
		if (type) headers["Content-Type"] = type;
		return fetch(Flowacre.url + "/storage/v1/" + path, { method: method, headers: headers, body: body });
	}

	function fromBase64(b64) {
		var bin = atob(b64 || "");
		var out = new Uint8Array(bin.length);
		for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
		return out;
	}

	function toBase64(bytes) {
		var s = "";
		for (var i = 0; i < bytes.length; i += 8192) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
		return btoa(s);
	}

	async function friendsCall(name, argsJson, done) {
		var out;
		try {
			var args = JSON.parse(argsJson || "{}");
			var r;
			if (RPCS.indexOf(name) >= 0) {
				r = await rest("rpc/" + name, { method: "POST", body: JSON.stringify(args) });
			} else if (name === "image_put") {
				if (!PICTURE.test(String(args.path || ""))) throw new Error("not a picture path");
				r = await storage("POST", "object/ticket-images/" + args.path, fromBase64(args.b64), String(args.type || "image/webp"));
			} else if (name === "image_get") {
				if (!PICTURE.test(String(args.path || ""))) throw new Error("not a picture path");
				r = await storage("GET", "object/authenticated/ticket-images/" + args.path);
				if (r.ok) {
					out = { ok: true, data: toBase64(new Uint8Array(await r.arrayBuffer())) };
					try { done(JSON.stringify(out)); } catch (e) { console.warn("Flowacre: the game did not take the answer", e); }
					return;
				}
			} else if (name === "image_del") {
				var paths = (Array.isArray(args.paths) ? args.paths : []).filter(function (x) { return PICTURE.test(String(x)); });
				r = await storage("DELETE", "object/ticket-images", JSON.stringify({ prefixes: paths }), "application/json");
			} else if (name === "live_token") {
				// the live server (godot/utils/live_players.gd) asks Supabase itself who this is
				var ls = await Flowacre.session();
				out = ls ? { ok: true, data: ls.access_token } : { ok: false, error: "logged out" };
				try { done(JSON.stringify(out)); } catch (e) { console.warn("Flowacre: the game did not take the answer", e); }
				return;
			} else if (name === "profile_get") {
				r = await rest("profiles?select=display_name,friend_code,bio,look&limit=1");
			} else if (name === "profile_set") {
				var row = {};
				if (typeof args.display_name === "string") row.display_name = args.display_name;
				if (typeof args.bio === "string") row.bio = args.bio;
				if (args.look && typeof args.look === "object" && !Array.isArray(args.look)) row.look = args.look;
				r = await rest("profiles?on_conflict=id", { method: "POST", prefer: "resolution=merge-duplicates,return=representation", body: JSON.stringify(row) });
			} else {
				throw new Error("unknown call");
			}
			var text = await r.text();
			var data = null;
			try { data = text ? JSON.parse(text) : null; } catch (e) { data = text; }
			if (r.ok) out = { ok: true, data: data };
			else out = { ok: false, error: (data && (data.message || data.hint)) || ("error " + r.status) };
		} catch (e) {
			out = { ok: false, error: String((e && e.message) || e) };
		}
		try { done(JSON.stringify(out)); } catch (e) { console.warn("Flowacre: the game did not take the answer", e); }
	}

	function toLogin() {
		// inside Discord there is no login page: the page starts again and logs in with Discord
		if (window.FlowacreDiscord) location.reload();
		else location.replace("../login.html?play");
		return new Promise(function () {});
	}

	async function before(engine) {
		var st = Flowacre.stored();
		if (!st) return toLogin();
		if (!st.user || !ID.test(st.user.id)) return;
		uid = st.user.id;
		window.FLOWACRE_SAVE_DIR = "accounts/" + uid + "/";
		window.FLOWACRE_RANK = "player";
		loadPending();
		var ranking = Promise.resolve();
		try {
			var s = await Flowacre.session();
			if (!s) return toLogin();
			ranking = fetchRank();
			await flush();
			var r = await rest("saves?select=name,data");
			if (!r.ok) throw new Error("the server answered " + r.status);
			var rows = await r.json();
			var enc = new TextEncoder();
			rows.forEach(function (row) {
				var text = row && row.data && typeof row.data.text === "string" ? row.data.text : null;
				if (text === null || !NAME.test(row.name)) return;
				known[row.name] = text;
				if (row.name in pending) return;
				// the game moves them into its save folder (save_manager.gd, CLOUD_IN_DIR)
				engine.preloadFile(enc.encode(text).buffer, "/tmp/flowacre_cloud/" + row.name + ".json");
			});
			// nothing on the server yet: the game may take over a farm that was played in this
			// browser before there were accounts (save_manager.gd, adopt_browser_saves)
			window.FLOWACRE_ADOPT = rows.length === 0 && Object.keys(pending).length === 0;
			state = "online";
		} catch (e) {
			state = "offline";
			console.warn("Flowacre: no connection to the saves, starting from this browser's copy", e);
		}
		await ranking;
	}

	document.addEventListener("visibilitychange", function () {
		if (document.visibilityState === "hidden") flush(true);
	});
	window.addEventListener("online", function () { flush(); });

	window.FlowacreCloud = { before: before, friendsCall: friendsCall, push: push, flush: flush, state: function () { return state; }, waiting: function () { return Object.keys(pending); }, rank: function () { return window.FLOWACRE_RANK || "player"; } };
})();
