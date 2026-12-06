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
      if(piece.startsWith("https://")||piece.startsWith("http://")){const link=document.createElement("a");link.href=piece;link.textContent=piece;link.target="_blank";link.rel="noopener noreferrer";link.style.color="var(--acid)";if(/(?:youtube\.com|youtu\.be)/i.test(piece)){link.addEventListener("click",event=>{if(typeof window.OXIDE_OPEN_BROWSER==="function"){event.preventDefault();window.OXIDE_OPEN_BROWSER(piece);}});}container.append(link);}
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
    clearInterval(refreshTimer);clearInterval(incomingPoll);incomingPoll=null;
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
    incomingCursor=0;startIncomingCallChecks();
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
  let callPc=null,callStream=null,callPoll=null,incomingPoll=null,incomingCursor=0,callCursor=0,activeCall=null,callInitiator=false;
  const callApi=(type,payload={})=>api("/api/messaging/conversations/"+encodeURIComponent(activeCall.chatId)+"/calls/"+encodeURIComponent(activeCall.id)+"/signals",{method:"POST",body:body({type,payload})});
  async function sendIce(candidate){try{await callApi("ice",candidate.toJSON?candidate.toJSON():candidate);}catch(error){say("Call connection issue: "+error.message);}}
  async function startMedia(mode){
    const media=await navigator.mediaDevices.getUserMedia({audio:true,video:mode==="video"});
    callStream=media;
    $("msg-call-local").srcObject=media;
    $("msg-call-local").muted=true;
    return media;
  }
  async function createPeer(mode){
    callPc=new RTCPeerConnection({iceServers:[{urls:"stun:stun.l.google.com:19302"},{urls:"stun:stun1.l.google.com:19302"}]});
    callPc.onicecandidate=e=>{if(e.candidate)sendIce(e.candidate);};
    callPc.ontrack=e=>{$("msg-call-remote").srcObject=e.streams[0];};
    callPc.onconnectionstatechange=()=>{const state=callPc?.connectionState;if(state==="failed")say("Connection failed. Your network may require a TURN relay.");else if(state==="connected")say("Call connected.");else if(state==="disconnected")say("Reconnecting…");};
    const stream=await startMedia(mode);
    stream.getTracks().forEach(track=>callPc.addTrack(track,stream));
  }
  function showCall(mode){
    $("msg-call-overlay").classList.add("open");$("msg-call-overlay").setAttribute("aria-hidden","false");
    $("msg-call-title").textContent=mode==="voice"?"OXIDE voice call":"OXIDE video call";
    $("msg-call-local").style.display=mode==="video"?"block":"none";
    $("msg-call-remote").style.display=mode==="video"?"block":"none";
  }
  async function checkIncomingCall(){
    if(!currentUser||!activeChatId||activeCall)return;
    try{
      const data=await api("/api/messaging/conversations/"+encodeURIComponent(activeChatId)+"/calls/incoming?after="+incomingCursor);
      for(const invite of data.invites){
        incomingCursor=Math.max(incomingCursor,Number(invite.id));
        if(activeCall)continue;
        const mode=invite.payload?.mode==="voice"?"voice":"video";
        const accept=confirm("Incoming "+mode+" call from another chat member. Join?");
        activeCall={id:invite.call_id,chatId:activeChatId,mode,incomingHandled:true};
        callCursor=Number(invite.id);
        if(!accept){await callApi("reject");activeCall=null;continue;}
        try{await createPeer(mode);showCall(mode);await beginCallPolling();say("Joining call…");}
        catch(error){say("Could not join call: "+error.message);await endCall(true);}
        break;
      }
    }catch(error){/* chat refresh will surface session errors */}
  }
  function startIncomingCallChecks(){
    clearInterval(incomingPoll);
    incomingPoll=setInterval(checkIncomingCall,1800);
    checkIncomingCall();
  }
  async function pollCallSignals(){
    if(!activeCall)return;
    try{
      const data=await api("/api/messaging/conversations/"+encodeURIComponent(activeCall.chatId)+"/calls/"+encodeURIComponent(activeCall.id)+"/signals?after="+callCursor);
      for(const signal of data.signals){
        callCursor=Math.max(callCursor,Number(signal.id));
        if(signal.signal_type==="invite"){
          if(activeCall.incomingHandled)continue;
          activeCall.incomingHandled=true;
          const accept=confirm("Incoming "+(signal.payload.mode==="voice"?"voice":"video")+" call from @"+signal.payload.username+". Join?");
          if(!accept){await callApi("reject");await endCall(false);return;}
          await createPeer(signal.payload.mode||"video");
          showCall(signal.payload.mode||"video");
        }else if(signal.signal_type==="offer"&&callPc){
          await callPc.setRemoteDescription(signal.payload);
          const answer=await callPc.createAnswer();await callPc.setLocalDescription(answer);await callApi("answer",callPc.localDescription);
        }else if(signal.signal_type==="answer"&&callPc&&!callPc.currentRemoteDescription){
          await callPc.setRemoteDescription(signal.payload);
        }else if(signal.signal_type==="ice"&&callPc&&signal.payload){
          try{await callPc.addIceCandidate(signal.payload);}catch{}
        }else if(signal.signal_type==="end"||signal.signal_type==="reject"){
          say(signal.signal_type==="reject"?"Call declined.":"The other person ended the call.");await endCall(false);return;
        }
      }
    }catch(error){say("Call signaling error: "+error.message);}
  }
  async function beginCallPolling(){clearInterval(callPoll);callPoll=setInterval(pollCallSignals,900);await pollCallSignals();}
  async function endCall(notify=true){
    clearInterval(callPoll);callPoll=null;
    if(notify&&activeCall){try{await callApi("end");}catch{}}
    if(callPc){callPc.ontrack=null;callPc.close();callPc=null;}
    if(callStream){callStream.getTracks().forEach(track=>track.stop());callStream=null;}
    $("msg-call-local").srcObject=null;$("msg-call-remote").srcObject=null;
    $("msg-call-overlay").classList.remove("open");$("msg-call-overlay").setAttribute("aria-hidden","true");
    activeCall=null;callCursor=0;
  }
  $("msg-call-close").addEventListener("click",()=>endCall(true));
  $("msg-call-mute").addEventListener("click",()=>{
    if(!callStream)return;const track=callStream.getAudioTracks()[0];if(track){track.enabled=!track.enabled;$("msg-call-mute").textContent=track.enabled?"Mute mic":"Unmute mic";}
  });
  $("msg-call-camera").addEventListener("click",()=>{
    if(!callStream)return;const track=callStream.getVideoTracks()[0];if(track){track.enabled=!track.enabled;$("msg-call-camera").textContent=track.enabled?"Camera off":"Camera on";}
  });
  window.OXIDE_START_CALL=async mode=>{
    if(!activeChatId||!currentUser)return say("Open a chat before starting a call.");
    if(!navigator.mediaDevices?.getUserMedia||!window.RTCPeerConnection)return say("This browser does not support in-app calling.");
    try{
      activeCall={id:"call_"+crypto.randomUUID().replaceAll("-",""),chatId:activeChatId,mode};
      callInitiator=true;callCursor=0;
      await callApi("invite",{mode,username:currentUser.username});
      await createPeer(mode);showCall(mode);
      const offer=await callPc.createOffer();await callPc.setLocalDescription(offer);await callApi("offer",callPc.localDescription);
      await beginCallPolling();say("Calling… waiting for the other person to join.");
    }catch(error){await endCall(false);say("Could not start call: "+error.message);}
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