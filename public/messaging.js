"use strict";
(() => {
  const $ = id => document.getElementById(id);
  const feedback = $("msg-feedback");
  let currentUser = null;
  let activeChatId = null;
  let refreshTimer = null;
  const api = async (url, options = {}) => {
    const response = await fetch(url, {
      credentials: "same-origin",
      ...options,
      headers: { ...(options.body ? { "Content-Type": "application/json" } : {}), ...(options.headers || {}) }
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
    return data;
  };
  const say = message => { feedback.textContent = message || ""; };
  const body = value => JSON.stringify(value);
  function showSignedIn(user) {
    currentUser = user;
    $("msg-setup").style.display = "none";
    $("msg-app").style.display = "block";
    $("msg-welcome").textContent = "Signed in as @" + user.username;
    say("You're signed in. Start a DM or create a group.");
    refreshChats();
    clearInterval(refreshTimer);
    refreshTimer = setInterval(() => {
      if ($("messaging-view").classList.contains("active")) {
        refreshChats();
        if (activeChatId) loadMessages(activeChatId, true);
      }
    }, 8000);
  }
  function showSignedOut() {
    currentUser = null;
    activeChatId = null;
    clearInterval(refreshTimer);
    $("msg-setup").style.display = "block";
    $("msg-app").style.display = "none";
    $("msg-chat-list").replaceChildren();
    $("msg-history").textContent = "Your conversations will appear here.";
    $("msg-room-title").textContent = "Choose a chat";
    $("msg-body").disabled = true;
    $("msg-send").disabled = true;
  }
  async function authenticate(mode) {
    say("");
    const username = $("msg-username").value.trim();
    const password = $("msg-password").value;
    try {
      const data = await api("/api/messaging/" + mode, { method: "POST", body: body({ username, password }) });
      $("msg-password").value = "";
      showSignedIn(data.user);
    } catch (error) { say(error.message); }
  }
  async function refreshChats() {
    if (!currentUser) return;
    try {
      const data = await api("/api/messaging/conversations");
      const list = $("msg-chat-list");
      list.replaceChildren();
      if (!data.conversations.length) {
        const empty = document.createElement("p");
        empty.style.color = "var(--muted)";
        empty.textContent = "No chats yet.";
        list.append(empty);
      }
      for (const chat of data.conversations) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "msg-chat-item" + (String(chat.id) === String(activeChatId) ? " active" : "");
        const others = (chat.members || []).filter(name => name !== currentUser.username);
        const label = chat.kind === "group" ? "▣ " + chat.title : "@"+(others[0] || "direct message");
        button.textContent = label + (chat.last_message ? "\n" + chat.last_message.slice(0,42) : "");
        button.addEventListener("click", () => openChat(chat));
        list.append(button);
      }
    } catch (error) {
      if (error.message.includes("Sign in")) showSignedOut();
      else say(error.message);
    }
  }
  async function openChat(chat) {
    activeChatId = chat.id;
    const others = (chat.members || []).filter(name => name !== currentUser.username);
    $("msg-room-title").textContent = chat.kind === "group" ? chat.title + " · " + (chat.members || []).length + " members" : "@" + (others[0] || "Direct message");
    $("msg-body").disabled = false;
    $("msg-send").disabled = false;
    await refreshChats();
    await loadMessages(chat.id);
  }
  async function loadMessages(id, quiet = false) {
    try {
      const data = await api("/api/messaging/conversations/" + encodeURIComponent(id) + "/messages");
      if (String(activeChatId) !== String(id)) return;
      const history = $("msg-history");
      const wasNearBottom = history.scrollHeight - history.scrollTop - history.clientHeight < 60;
      history.replaceChildren();
      if (!data.messages.length) {
        const empty = document.createElement("span");
        empty.style.color = "var(--muted)";
        empty.textContent = "No messages yet. Say hello!";
        history.append(empty);
      }
      for (const message of data.messages) {
        const bubble = document.createElement("div");
        bubble.className = "msg-bubble" + (message.username === currentUser.username ? " mine" : "");
        const meta = document.createElement("small");
        const date = new Date(message.created_at);
        meta.textContent = "@" + message.username + " · " + date.toLocaleString();
        const content = document.createElement("div");
        content.textContent = message.body;
        bubble.append(meta, content);
        history.append(bubble);
      }
      if (wasNearBottom) history.scrollTop = history.scrollHeight;
    } catch (error) {
      if (!quiet) say(error.message);
    }
  }
  async function createConversation(kind) {
    say("");
    try {
      const usernames = kind === "dm"
        ? [$("msg-dm-user").value.trim()]
        : $("msg-group-users").value.split(",").map(x => x.trim()).filter(Boolean);
      const title = $("msg-group-title").value.trim();
      const data = await api("/api/messaging/conversations", {
        method: "POST",
        body: body({ kind, usernames, title })
      });
      if (kind === "dm") $("msg-dm-user").value = "";
      else { $("msg-group-title").value = ""; $("msg-group-users").value = ""; }
      await refreshChats();
      const list = await api("/api/messaging/conversations");
      const chat = list.conversations.find(item => String(item.id) === String(data.id));
      if (chat) await openChat(chat);
      say(kind === "group" ? "Group chat created." : "Direct message opened.");
    } catch (error) { say(error.message); }
  }
  $("msg-login").addEventListener("click", () => authenticate("login"));
  $("msg-register").addEventListener("click", () => authenticate("register"));
  $("msg-password").addEventListener("keydown", event => { if (event.key === "Enter") authenticate("login"); });
  $("msg-username").addEventListener("keydown", event => { if (event.key === "Enter") $("msg-password").focus(); });
  $("msg-start-dm").addEventListener("click", () => createConversation("dm"));
  $("msg-create-group").addEventListener("click", () => createConversation("group"));
  $("msg-logout").addEventListener("click", async () => {
    try { await api("/api/messaging/logout", { method: "POST", body: "{}" }); } catch {}
    showSignedOut();
    say("You have logged out.");
  });
  $("msg-send-form").addEventListener("submit", async event => {
    event.preventDefault();
    const text = $("msg-body").value.trim();
    if (!text || !activeChatId) return;
    $("msg-send").disabled = true;
    try {
      await api("/api/messaging/conversations/" + encodeURIComponent(activeChatId) + "/messages", {
        method: "POST", body: body({ body: text })
      });
      $("msg-body").value = "";
      await loadMessages(activeChatId);
      await refreshChats();
    } catch (error) { say(error.message); }
    finally { $("msg-send").disabled = false; }
  });
  async function init() {
    try {
      const status = await api("/api/messaging/status");
      if (!status.configured) {
        $("msg-setup").replaceChildren();
        const note = document.createElement("p");
        note.textContent = "Messaging needs a database connection first. The OXIDE owner must add DATABASE_URL in the hosting settings.";
        note.style.color = "var(--muted)";
        $("msg-setup").append(note);
        return;
      }
      const data = await api("/api/messaging/me");
      showSignedIn(data.user);
    } catch (error) {
      showSignedOut();
      if (!error.message.includes("Sign in")) say(error.message);
    }
  }
  init();
})();