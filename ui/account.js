// The player's account on the website and in the game's page (play/): logging in with an e-mail
// link through Supabase Auth, and keeping the login in this browser.
//
// The project address and the publishable key below are meant to be public: what a player may
// read or change is decided on the server (row level security: everyone only their own rows).
// NEVER put the secret key (service_role / sb_secret_…) into this file or anywhere in the site.
//
//   Flowacre.stored()            the saved login or null, without asking the server
//   await Flowacre.session()     the login with a fresh access token, or null when logged out
//   await Flowacre.signIn(m, p)  logs in with e-mail and password
//   await Flowacre.signUp(m, p)  makes an account; a mail with a link confirms the address
//   await Flowacre.recover(m)    sends the "new password" mail to m
//   await Flowacre.setPassword(p) sets a new password for the logged-in player
//   await Flowacre.takeFromUrl() back from Google or Discord: reads the login from the address
//   Flowacre.mailLink()          the one-time key a mail's link carries, or null
//   await Flowacre.useMailLink(k) trades that key for the login (the player's click does it)
//   await Flowacre.signOut()
//   await Flowacre.deleteAccount() deletes the logged-in player's account and everything in it
//
// The game (play/) reads the same login: same address, same browser storage.
(function () {
	"use strict";
	var URL_ = "https://pkyqkbzmrrsnhrukwuyz.supabase.co";
	var KEY = "sb_publishable_hFl67M87BPWkGjm9ENpZfg_C1vHqn8n";
	var STORE = "flowacre.auth";

	// "Stay logged in" (Alex, 9 Dec 2026): ticked, the login is kept in this browser until the
	// player logs out (localStorage); not ticked, only until this tab or the browser is closed
	// (sessionStorage). A login that is already kept stays where it is.
	var staying = true;

	function read(store) {
		try {
			var s = JSON.parse(store.getItem(STORE) || "null");
			return s && s.access_token && s.refresh_token ? s : null;
		} catch (e) {
			return null;
		}
	}

	function stored() {
		return read(sessionStorage) || read(localStorage);
	}

	function stay(yes) { staying = !!yes; }

	// a new login goes where "stay logged in" says; a renewed one stays where it was
	function keep(s, fresh) {
		var here = fresh ? (staying ? localStorage : sessionStorage) : (read(sessionStorage) ? sessionStorage : localStorage);
		var other = here === localStorage ? sessionStorage : localStorage;
		try { here.setItem(STORE, JSON.stringify(s)); other.removeItem(STORE); } catch (e) { /* private window */ }
		return s;
	}

	function forget() {
		try { localStorage.removeItem(STORE); sessionStorage.removeItem(STORE); } catch (e) { /* nothing kept */ }
	}

	function call(path, options) {
		options = options || {};
		var headers = { "apikey": KEY, "Content-Type": "application/json" };
		if (options.token) headers["Authorization"] = "Bearer " + options.token;
		return fetch(URL_ + path, {
			method: options.method || "GET",
			headers: headers,
			body: options.body ? JSON.stringify(options.body) : undefined
		});
	}

	function fromTokens(t, user) {
		var now = Math.floor(Date.now() / 1000);
		return {
			access_token: t.access_token,
			refresh_token: t.refresh_token,
			expires_at: Number(t.expires_at) || now + (Number(t.expires_in) || 3600),
			user: { id: user.id, email: user.email || "" }
		};
	}

	// One refresh at a time, also across tabs: a refresh token works only once.
	function alone(job) {
		if (navigator.locks && navigator.locks.request) return navigator.locks.request("flowacre-auth", job);
		return job();
	}

	async function session() {
		var s = stored();
		if (!s) return null;
		if (s.expires_at - 90 > Date.now() / 1000) return s;
		return alone(async function () {
			var again = stored(); // another tab may have refreshed in the meantime
			if (!again) return null;
			if (again.expires_at - 90 > Date.now() / 1000) return again;
			var r = await call("/auth/v1/token?grant_type=refresh_token", { method: "POST", body: { refresh_token: again.refresh_token } });
			if (r.status === 400 || r.status === 401 || r.status === 403) { forget(); return null; }
			if (!r.ok) throw new Error("The server did not answer (" + r.status + ").");
			var t = await r.json();
			return keep(fromTokens(t, t.user || again.user));
		});
	}

	function backHere() {
		return location.origin + location.pathname.replace(/[^/]*$/, "") + "login.html";
	}

	async function why(r) {
		try { var j = await r.json(); return { code: j.error_code || j.code || "", text: j.msg || j.message || j.error_description || "" }; } catch (e) { return { code: "", text: "" }; }
	}

	// E-mail and password (Alex, 9 Dec 2026: "bitte mail und passwort"). The server keeps only a
	// hash of the password. Answers: {ok, session} or {ok: false, status, code}.
	async function signIn(email, password) {
		var r = await call("/auth/v1/token?grant_type=password", { method: "POST", body: { email: email, password: password } });
		if (!r.ok) { var w = await why(r); return { ok: false, status: r.status, code: w.code, why: w.text }; }
		var t = await r.json();
		return { ok: true, session: keep(fromTokens(t, t.user), true) };
	}

	// A new account. The server sends a mail with a link; the click on it confirms the address
	// and comes back to login.html logged in. For an address that already has an account the
	// server answers the same and sends nothing (so nobody can find out who plays).
	async function signUp(email, password) {
		var r = await call("/auth/v1/signup?redirect_to=" + encodeURIComponent(backHere()), { method: "POST", body: { email: email, password: password } });
		if (!r.ok) { var w = await why(r); return { ok: false, status: r.status, code: w.code, why: w.text }; }
		var t = await r.json();
		if (t.access_token && t.refresh_token) return { ok: true, session: keep(fromTokens(t, t.user), true) };
		return { ok: true, session: null };
	}

	async function recover(email) {
		var r = await call("/auth/v1/recover?redirect_to=" + encodeURIComponent(backHere()), { method: "POST", body: { email: email } });
		if (!r.ok) { var w = await why(r); return { ok: false, status: r.status, code: w.code, why: w.text }; }
		return { ok: true };
	}

	async function setPassword(password) {
		var s = await session();
		if (!s) return { ok: false, status: 401, code: "logged_out" };
		var r = await call("/auth/v1/user", { method: "PUT", token: s.access_token, body: { password: password } });
		if (!r.ok) { var w = await why(r); return { ok: false, status: r.status, code: w.code, why: w.text }; }
		return { ok: true };
	}

	// Google and Discord (Alex, 9 Dec 2026: "ich will beides drin haben"). providers() says which
	// of them are switched on in Supabase (Authentication > Sign In / Providers); withProvider()
	// leaves for the provider's page, which comes back to login.html with the login in the
	// address, like a mail link. "Stay logged in" is remembered across that trip.
	async function providers() {
		try {
			var r = await call("/auth/v1/settings");
			var ext = r.ok ? (await r.json()).external || {} : {};
			return { google: !!ext.google, discord: !!ext.discord };
		} catch (e) {
			return { google: false, discord: false };
		}
	}

	function withProvider(name) {
		if (name !== "google" && name !== "discord") return;
		try { sessionStorage.setItem(STORE + ".stay", staying ? "1" : "0"); } catch (e) { /* stays the default */ }
		location.assign(URL_ + "/auth/v1/authorize?provider=" + name + "&redirect_to=" + encodeURIComponent(backHere()));
	}

	async function sendLink(email) {
		var back = location.origin + location.pathname.replace(/[^/]*$/, "") + "login.html";
		var r = await call("/auth/v1/otp?redirect_to=" + encodeURIComponent(back), { method: "POST", body: { email: email, create_user: true } });
		if (r.ok) return { ok: true };
		var why = "";
		try { var j = await r.json(); why = j.msg || j.message || j.error_description || ""; } catch (e) { /* no text */ }
		return { ok: false, status: r.status, why: why };
	}

	// Back from Google or Discord (and from an old mail link) the address ends in
	// #access_token=…&refresh_token=… (or in an error). Returns {session} / {error} / null when the address carries neither.
	async function takeFromUrl() {
		var hash = new URLSearchParams(location.hash.replace(/^#/, ""));
		var query = new URLSearchParams(location.search);
		var error = hash.get("error_description") || query.get("error_description") || hash.get("error") || query.get("error");
		var access = hash.get("access_token"), refresh = hash.get("refresh_token");
		if (!error && !(access && refresh)) return null;
		history.replaceState(null, "", location.pathname); // the tokens leave the address bar
		try { // back from Google or Discord: what "Stay logged in" said before the trip
			var said = sessionStorage.getItem(STORE + ".stay");
			if (said !== null) { staying = said === "1"; sessionStorage.removeItem(STORE + ".stay"); }
		} catch (e) { /* stays the default */ }
		if (error) return { error: error.replace(/\+/g, " ") };
		var r = await call("/auth/v1/user", { token: access });
		if (!r.ok) return { error: "This link did not work. Please ask for a new one." };
		var user = await r.json();
		// kind: "recovery" after the "new password" mail, "signup" after confirming a new account
		return { kind: hash.get("type") || "", session: keep(fromTokens({ access_token: access, refresh_token: refresh, expires_at: hash.get("expires_at"), expires_in: hash.get("expires_in") }, user), true) };
	}

	// A mail's link (new account, new password) carries a one-time key: login.html?token_hash=…&type=…
	// Mail programs and virus scanners open links before the player does. That must not use the
	// key up, so opening the page only reads it; the player's click on a button trades it for
	// the login (Alex's checklist, 9 Dec 2026). mailLink() also takes the key out of the address.
	function mailLink() {
		var query = new URLSearchParams(location.search);
		var hash = query.get("token_hash"), type = query.get("type");
		if (!hash || (type !== "email" && type !== "recovery")) return null;
		history.replaceState(null, "", location.pathname);
		return { hash: hash, type: type };
	}

	// Answers: {ok, kind, session} or {ok: false, status, code}.
	async function useMailLink(link) {
		var r = await call("/auth/v1/verify", { method: "POST", body: { type: link.type, token_hash: link.hash } });
		if (!r.ok) { var w = await why(r); return { ok: false, status: r.status, code: w.code, why: w.text }; }
		var t = await r.json();
		if (!(t.access_token && t.refresh_token && t.user)) return { ok: false, status: 500, code: "" };
		return { ok: true, kind: link.type, session: keep(fromTokens(t, t.user), true) };
	}

	// Deletes the logged-in player's account for good: the farm and all saves, the profile,
	// friends and letters (the server function delete_my_account does it; the developer account
	// is refused there). Answers {ok} or {ok: false, status, code}.
	async function deleteAccount() {
		var s = await session();
		if (!s) return { ok: false, status: 401, code: "logged_out" };
		var r = await call("/rest/v1/rpc/delete_my_account", { method: "POST", token: s.access_token, body: { confirm: "DELETE" } });
		if (!r.ok) { var w = await why(r); return { ok: false, status: r.status, code: w.code, why: w.text }; }
		forget();
		try { localStorage.removeItem("flowacre.pending." + s.user.id); } catch (e) { /* nothing kept */ }
		return { ok: true };
	}

	async function signOut() {
		var s = stored();
		forget();
		if (s) {
			try { await call("/auth/v1/logout?scope=local", { method: "POST", token: s.access_token }); } catch (e) { /* gone here anyway */ }
		}
	}

	window.Flowacre = { url: URL_, key: KEY, stored: stored, stay: stay, providers: providers, withProvider: withProvider, session: session, signIn: signIn, signUp: signUp, recover: recover, setPassword: setPassword, sendLink: sendLink, takeFromUrl: takeFromUrl, mailLink: mailLink, useMailLink: useMailLink, signOut: signOut, deleteAccount: deleteAccount };
})();
