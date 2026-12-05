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
    $("msg-welcome").textContent = "Signed in as @" + user.username + (user.role==="owner" ? " · OXIDE OWNER" : user.role==="admin" ? " · ADMIN" : "");
    say("You're signed in. Start a DM or create a group.");
    refreshChats();
    refreshFriends();
    clearInterval(refreshTimer);
    refreshTimer = setInterval(() => {
      if ($("messaging-view").classList.contains("active")) {
        refreshChats();
        refreshFriends();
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
        if(chat.kind==="group" && String(chat.created_by)===String(currentUser.id))button.title="You created this group";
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
    const rename=$("msg-rename-group");
    rename.hidden=!(chat.kind==="group" && (String(chat.created_by)===String(currentUser.id) || currentUser.role==="owner" || currentUser.role==="admin"));
    rename.dataset.chatId=chat.id;
    const addMembers=$("msg-add-group-members");
    if(addMembers){addMembers.dataset.chatId=chat.id;$("msg-add-group-controls").hidden=chat.kind!=="group";}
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
        meta.textContent = "@" + message.username + (message.username==="geekbar_99_owner" ? " · OWNER" : ["gayroman","beam"].includes(message.username) ? " · ADMIN" : "") + " · " + date.toLocaleString();
        const content = document.createElement("div");
        content.textContent = message.body;
        bubble.append(meta, content);
        if(message.username===currentUser.username||currentUser.role==="owner"||currentUser.role==="admin"){
          const remove=document.createElement("button");
          remove.type="button";remove.className="secondary msg-delete-message";remove.textContent="Delete";
          remove.addEventListener("click",async()=>{
            if(!confirm("Delete this message?"))return;
            try{await api("/api/messaging/conversations/"+encodeURIComponent(id)+"/messages/"+encodeURIComponent(message.id),{method:"DELETE"});await loadMessages(id,true);await refreshChats();say("Message deleted.");}
            catch(error){say(error.message);}
          });
          bubble.append(remove);
        }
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
  async function refreshFriends(){
    try{
      const data=await api("/api/messaging/friends");
      const list=$("msg-friend-list");list.replaceChildren();
      if(!data.friends.length){const empty=document.createElement("small");empty.textContent="No friends yet.";empty.style.color="var(--muted)";list.append(empty);return;}
      for(const friend of data.friends){
        const row=document.createElement("div");row.className="msg-friend-item";
        const name=document.createElement("span");name.textContent="@"+friend.username+(friend.username==="geekbar_99_owner"?" · OWNER":["gayroman","beam"].includes(friend.username)?" · ADMIN":"");
        row.append(name);
        if(friend.status==="accepted"){
          const message=document.createElement("button");message.type="button";message.className="secondary";message.textContent="Message";
          message.addEventListener("click",async()=>{ $("msg-dm-user").value=friend.username; await createConversation("dm");});
          row.append(message);
        }else if(friend.direction==="incoming"){
          const accept=document.createElement("button");accept.type="button";accept.className="primary";accept.textContent="Accept";
          accept.addEventListener("click",async()=>{try{await api("/api/messaging/friends/"+friend.id+"/respond",{method:"POST",body:body({action:"accept"})});refreshFriends();}catch(error){say(error.message);}});
          const reject=document.createElement("button");reject.type="button";reject.className="secondary";reject.textContent="Decline";
          reject.addEventListener("click",async()=>{try{await api("/api/messaging/friends/"+friend.id+"/respond",{method:"POST",body:body({action:"reject"})});refreshFriends();}catch(error){say(error.message);}});
          row.append(accept,reject);
        }else{const pending=document.createElement("small");pending.textContent="Pending";pending.style.color="var(--muted)";row.append(pending);}
        list.append(row);
      }
    }catch(error){say(error.message);}
  }
  $("msg-friend-add").addEventListener("click",async()=>{
    const username=$("msg-friend-user").value.trim();
    if(!username)return say("Enter an OXIDE username.");
    try{const result=await api("/api/messaging/friends/request",{method:"POST",body:body({username})});$("msg-friend-user").value="";say(result.message||"Friend request sent.");refreshFriends();}
    catch(error){say(error.message);}
  });
  $("msg-add-group-members").addEventListener("click",async()=>{
    const id=$("msg-add-group-members").dataset.chatId;
    const usernames=$("msg-add-group-users").value.split(",").map(value=>value.trim()).filter(Boolean);
    if(!id||!usernames.length)return say("Enter one or more usernames to add.");
    try{
      const result=await api("/api/messaging/conversations/"+encodeURIComponent(id)+"/members",{method:"POST",body:body({usernames})});
      $("msg-add-group-users").value="";
      say(result.message||"Group members updated.");
      await refreshChats();
      const data=await api("/api/messaging/conversations");
      const chat=data.conversations.find(item=>String(item.id)===String(id));
      if(chat)await openChat(chat);
    }catch(error){say(error.message);}
  });
  $("msg-rename-group").addEventListener("click",async()=>{
    const id=$("msg-rename-group").dataset.chatId;
    const title=prompt("New group name (up to 60 characters):");
    if(!title||!title.trim())return;
    try{
      await api("/api/messaging/conversations/"+encodeURIComponent(id),{method:"PATCH",body:body({title:title.trim()})});
      $("msg-room-title").textContent=title.trim();
      await refreshChats();
      say("Group renamed.");
    }catch(error){say(error.message);}
  });
  $("msg-friend-user").addEventListener("keydown", event => { if (event.key === "Enter") $("msg-friend-add").click(); });
  $("msg-dm-user").addEventListener("keydown", event => { if (event.key === "Enter") createConversation("dm"); });
  $("msg-group-title").addEventListener("keydown", event => { if (event.key === "Enter") $("msg-create-group").click(); });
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