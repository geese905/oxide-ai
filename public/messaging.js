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
  function renderMessageText(container,value){
    const pieces=String(value||"").split(" ");
    pieces.forEach((piece,index)=>{
      if(/^https:\/\/meet\.jit\.si\/[A-Za-z0-9_-]+/.test(piece)){
        const join=document.createElement("button");join.type="button";join.className="secondary msg-call-join";join.textContent="Join OXIDE call";join.addEventListener("click",()=>window.OXIDE_OPEN_CALL(piece,/startWithVideoMuted=true/.test(piece)?"voice":"video"));container.append(join);
      }else if(piece.startsWith("https://")||piece.startsWith("http://")){const link=document.createElement("a");link.href=piece;link.textContent=piece;link.target="_blank";link.rel="noopener noreferrer";link.style.color="var(--acid)";container.append(link);}
      else container.append(document.createTextNode(piece));
      if(index<pieces.length-1)container.append(document.createTextNode(" "));
    });
  }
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
    $("msg-call-voice").disabled=true;$("msg-call-video").disabled=true;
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
    $("msg-call-voice").disabled=false;$("msg-call-video").disabled=false;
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
        renderMessageText(content,message.body);
        bubble.append(meta, content);
        if(message.image_type){
          const image=document.createElement("img");
          image.src="/api/messaging/conversations/"+encodeURIComponent(id)+"/messages/"+encodeURIComponent(message.id)+"/image";
          image.alt=message.image_name||"Shared image";image.loading="lazy";
          image.style.cssText="display:block;max-width:min(100%,420px);max-height:360px;object-fit:contain;border-radius:9px;margin-top:7px;cursor:pointer";
          image.addEventListener("click",()=>window.open(image.src,"_blank","noopener"));
          bubble.append(image);
        }
        if(message.username===currentUser.username){
          const remove=document.createElement("button");
          remove.type="button";remove.className="secondary msg-delete-message";remove.textContent="Delete";remove.title="Delete your message";
          remove.addEventListener("click",async()=>{
            if(!confirm("Delete this message for everyone in this chat?"))return;
            remove.disabled=true;remove.textContent="Deleting…";
            try{await api("/api/messaging/conversations/"+encodeURIComponent(id)+"/messages/"+encodeURIComponent(message.id),{method:"DELETE"});await loadMessages(id,true);await refreshChats();say("Message deleted.");}
            catch(error){remove.disabled=false;remove.textContent="Delete";say("Could not delete message: "+error.message);}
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
    const file=$("msg-image-file").files[0];
    if ((!text&&!file) || !activeChatId) return;
    $("msg-send").disabled = true;
    try {
      let imageData="";
      if(file){
        if(!/^image\/(png|jpeg|webp|gif)$/i.test(file.type))throw new Error("Choose a PNG, JPG, WEBP, or GIF image.");
        if(file.size>5*1024*1024)throw new Error("Images must be 5 MB or smaller.");
        imageData=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(new Error("Could not read that image."));reader.readAsDataURL(file);});
      }
      await api("/api/messaging/conversations/" + encodeURIComponent(activeChatId) + "/messages", {
        method: "POST", body: body({ body: text, imageData, imageName:file?.name||"" })
      });
      $("msg-body").value = "";$("msg-image-file").value="";$("msg-image-name").textContent="";
      await loadMessages(activeChatId);
      await refreshChats();
    } catch (error) { say(error.message); }
    finally { $("msg-send").disabled = false; }
  });

  async function shareInChat(text){
    if(!currentUser)return say("Sign in to Messages first.");
    const data=await api("/api/messaging/conversations");
    if(!data.conversations.length)return say("Start a chat before sharing.");
    const choices=data.conversations.map((chat,index)=>{const other=(chat.members||[]).filter(name=>name!==currentUser.username);return (index+1)+". "+(chat.kind==="group"?"Group: "+chat.title:"@"+(other[0]||"DM"));});
    const choice=prompt("Choose a chat by number:\n"+choices.join("\n"));
    if(choice===null)return;
    const chat=data.conversations[Number(choice)-1];if(!chat)return say("That chat number is invalid.");
    await api("/api/messaging/conversations/"+encodeURIComponent(chat.id)+"/messages",{method:"POST",body:body({body:text})});
    say("Shared in "+(chat.title||"your chat")+".");
    await refreshChats();if(String(activeChatId)===String(chat.id))await loadMessages(chat.id,true);
  }
  window.OXIDE_SHARE_GAME = async game => {
    try{const url=location.origin+"/?communityGame="+encodeURIComponent(game.id);await shareInChat("🎮 I shared a game with you: "+game.title+" | Open OXIDE → Multiplayer Arcade → Community Game Engine. Game #"+game.id+" | "+url);}
    catch(error){say(error.message);}
  };
  window.OXIDE_OPEN_CALL = (url,mode="video") => {
    const frame=$("msg-call-frame"),panel=$("msg-call-overlay");
    if(!frame||!panel)return say("Call window is unavailable. Refresh OXIDE and try again.");
    const safe=String(url||"");
    if(!/^https:\/\/meet\.jit\.si\/[A-Za-z0-9_-]+/.test(safe))return say("This call link is not valid.");
    frame.src=safe;
    panel.classList.add("open");panel.setAttribute("aria-hidden","false");
    $("msg-call-title").textContent=mode==="voice"?"Voice call":"Video call";
  };
  function closeEmbeddedCall(){
    const panel=$("msg-call-overlay"),frame=$("msg-call-frame");
    if(frame)frame.src="about:blank";
    if(panel){panel.classList.remove("open");panel.setAttribute("aria-hidden","true");}
  }
  $("msg-call-close").addEventListener("click",closeEmbeddedCall);
  $("msg-call-overlay").addEventListener("click",event=>{if(event.target===$("msg-call-overlay"))closeEmbeddedCall();});
  document.addEventListener("keydown",event=>{if(event.key==="Escape")closeEmbeddedCall();});
  window.OXIDE_START_CALL = async mode => {
    if(!activeChatId||!currentUser)return say("Open a chat before starting a call.");
    const room="oxide-"+activeChatId+"-"+Math.random().toString(36).slice(2,10)+"-"+Date.now().toString(36);
    const url="https://meet.jit.si/"+room+(mode==="voice"?"#config.startWithVideoMuted=true":"");
    try{
      await api("/api/messaging/conversations/"+encodeURIComponent(activeChatId)+"/messages",{method:"POST",body:body({body:(mode==="voice"?"Voice call invitation: ":"Video call invitation: ")+url})});
      await loadMessages(activeChatId,true);await refreshChats();
      window.OXIDE_OPEN_CALL(url,mode);
      say("Call opened inside OXIDE. Your chat members can join from the invitation.");
    }catch(error){say(error.message);}
  };
  $("msg-image-file").addEventListener("change",()=>{$("msg-image-name").textContent=$("msg-image-file").files[0]?.name||"";});
  $("msg-call-voice").addEventListener("click",()=>window.OXIDE_START_CALL("voice"));
  $("msg-call-video").addEventListener("click",()=>window.OXIDE_START_CALL("video"));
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