"use strict";
(() => {
  const $ = id => document.getElementById(id);
  if (!$("games-view")) return;
  let activeCode = null, roomTimer = null, currentRoom = null;
  const api = async (url, options={}) => {
    const response = await fetch(url,{credentials:"same-origin",...options,headers:{...(options.body?{"Content-Type":"application/json"}:{}),...(options.headers||{})}});
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(data.error||"Request failed.");
    return data;
  };
  const say = value => { $("games-feedback").textContent=value||""; };
  const json = value => JSON.stringify(value);
  function roomCard(room) {
    const card=document.createElement("div");card.className="game-room-card";
    const heading=document.createElement("strong");heading.textContent=room.title+" · "+room.game.toUpperCase();
    const meta=document.createElement("small");meta.textContent="Room "+room.code+" · "+room.players.length+"/6 players · "+room.phase;
    const join=document.createElement("button");join.className="secondary";join.type="button";join.textContent="Open";
    join.addEventListener("click",()=>joinRoom(room.code));
    card.append(heading,meta,join);return card;
  }
  async function refreshRooms(){
    try{
      const data=await api("/api/games/rooms");
      const list=$("game-room-list");list.replaceChildren();
      if(!data.rooms.length){const p=document.createElement("p");p.textContent="No waiting rooms yet. Create one or join with a code.";list.append(p);}
      data.rooms.forEach(room=>list.append(roomCard(room)));
    }catch(e){say(e.message);}
  }
  async function createRoom(game){
    try{
      const title=$("game-room-title").value.trim();
      const data=await api("/api/games/rooms",{method:"POST",body:json({game,title})});
      $("game-room-title").value="";await joinRoom(data.room.code);
    }catch(e){say(e.message);}
  }
  async function joinRoom(code){
    try{
      const data=await api("/api/games/rooms/"+encodeURIComponent(code)+"/join",{method:"POST",body:"{}"});
      activeCode=data.room.code;currentRoom=data.room;
      $("game-room-code").value=activeCode;
      renderRoom(currentRoom);say("Joined room "+activeCode+".");
      clearInterval(roomTimer);roomTimer=setInterval(()=>loadRoom(),1800);
      await refreshRooms();
    }catch(e){say(e.message);}
  }
  async function loadRoom(){
    if(!activeCode)return;
    try{const data=await api("/api/games/rooms/"+encodeURIComponent(activeCode));currentRoom=data.room;renderRoom(currentRoom);}
    catch(e){say(e.message);clearInterval(roomTimer);}
  }
  function renderRoom(room){
    const panel=$("game-active-room");panel.hidden=false;
    $("game-room-heading").textContent=room.title+" · "+room.game.toUpperCase()+" · "+room.code;
    const players=$("game-player-list");players.replaceChildren();
    room.players.forEach(p=>{
      const item=document.createElement("div");item.className="game-player";
      const name=document.createElement("span");name.textContent="@"+p.username+(room.turn===p.username?" · TURN":"");
      const chips=document.createElement("small");chips.textContent=p.chips+" fake chips";
      item.append(name,chips);
      if(p.hand?.length){
        const cards=document.createElement("div");cards.className="game-cards";
        p.hand.forEach((c,i)=>{
          const card=document.createElement("label");card.className="game-playing-card";
          const checkbox=document.createElement("input");checkbox.type="checkbox";checkbox.className="poker-discard";checkbox.value=String(i);checkbox.hidden=room.game!=="poker"||room.phase!=="draw"||p.username!==$("games-view").dataset.username;
          card.append(checkbox,document.createTextNode((c.value===14?"A":c.value===13?"K":c.value===12?"Q":c.value===11?"J":c.value)+c.suit));
          cards.append(card);
        });
        item.append(cards);
      }else if(room.game==="blackjack"&&room.phase==="playing"&&p.username!==$("games-view").dataset.username){
        const note=document.createElement("small");note.textContent="Cards hidden";item.append(note);
      }
      if(p.score!==null&&p.score!==undefined){const score=document.createElement("small");score.textContent="Score: "+p.score;item.append(score);}
      players.append(item);
    });
    const dealer=$("game-dealer");dealer.textContent=room.dealer?.length?"Dealer: "+room.dealer.map(c=>(c.value===14?"A":c.value===13?"K":c.value===12?"Q":c.value===11?"J":c.value)+c.suit).join("  "):"";
    $("game-status").textContent=room.winner||("Phase: "+room.phase+(room.turn?" · Turn: @"+room.turn:""));
    const host=room.players[0]?.username===$("games-view").dataset.username;
    $("game-start").hidden=!(room.phase==="waiting"&&host);
    $("game-blackjack-actions").hidden=room.game!=="blackjack"||room.phase!=="playing";
    $("game-poker-actions").hidden=room.game!=="poker"||room.phase!=="draw";
    $("game-poker-draw").disabled=room.turn!==$("games-view").dataset.username;
    $("game-hit").disabled=room.turn!==$("games-view").dataset.username;
    $("game-stand").disabled=room.turn!==$("games-view").dataset.username;
    $("game-start").disabled=room.players.length<2;
  }
  async function action(action,extra={}){
    if(!activeCode)return;
    try{const data=await api("/api/games/rooms/"+encodeURIComponent(activeCode)+"/action",{method:"POST",body:json({action,...extra})});currentRoom=data.room;renderRoom(currentRoom);say("Game updated.");}
    catch(e){say(e.message);}
  }
  async function leaveRoom(){
    if(activeCode){try{await api("/api/games/rooms/"+encodeURIComponent(activeCode)+"/leave",{method:"POST",body:"{}"});}catch{}}
    activeCode=null;currentRoom=null;clearInterval(roomTimer);$("game-active-room").hidden=true;await refreshRooms();
  }
  async function publishGame(){
    try{
      const title=$("community-title").value.trim();
      const html=$("code-input").value;
      const data=await api("/api/community/games",{method:"POST",body:json({title,description:"Community game made in OXIDE Code Lab",html})});
      $("community-title").value="";say("Published "+data.game.title+" to the community library.");await refreshCommunity();
    }catch(e){say(e.message);}
  }
  async function refreshCommunity(){
    try{
      const data=await api("/api/community/games"),list=$("community-game-list");list.replaceChildren();
      if(!data.games.length){const p=document.createElement("p");p.textContent="No community games published yet.";list.append(p);}
      data.games.forEach(game=>{
        const row=document.createElement("div");row.className="game-room-card";
        const title=document.createElement("strong");title.textContent=game.title;
        const author=document.createElement("small");author.textContent="by @"+game.author+" · "+game.description;
        const play=document.createElement("button");play.type="button";play.className="secondary";play.textContent="Play";
        play.addEventListener("click",async()=>{
          try{
            const full=await api("/api/community/games/"+game.id);
            $("community-preview-title").textContent=full.game.title+" · by @"+full.game.author;
            $("community-preview").srcdoc=full.game.html;
            $("community-preview-wrap").hidden=false;
          }catch(e){say(e.message);}
        });
        row.append(title,author,play);list.append(row);
      });
    }catch(e){say(e.message);}
  }
  $("game-create-blackjack").addEventListener("click",()=>createRoom("blackjack"));
  $("game-create-poker").addEventListener("click",()=>createRoom("poker"));
  $("game-join-code").addEventListener("click",()=>{const code=$("game-room-code").value.trim();if(code)joinRoom(code);});
  $("game-start").addEventListener("click",()=>action("start"));
  $("game-hit").addEventListener("click",()=>action("hit"));
  $("game-stand").addEventListener("click",()=>action("stand"));
  $("game-poker-draw").addEventListener("click",()=>action("draw",{discard:[...document.querySelectorAll(".poker-discard:checked")].map(x=>Number(x.value))}));
  $("game-leave").addEventListener("click",leaveRoom);
  $("game-copy-code").addEventListener("click",async()=>{if(!activeCode)return;try{await navigator.clipboard.writeText(activeCode);say("Invite code copied: "+activeCode);}catch{say("Room invite code: "+activeCode);}});
  $("community-publish").addEventListener("click",publishGame);
  $("community-refresh").addEventListener("click",refreshCommunity);
  document.querySelectorAll('[data-secret-view="games-view"]').forEach(button=>button.addEventListener("click",()=>{
    try{const user=$("msg-welcome").textContent.match(/@([a-z0-9_]+)/i);$("games-view").dataset.username=user?.[1]||"";}catch{}
    refreshRooms();refreshCommunity();
  }));
  const observer=new MutationObserver(()=>{
    if($("games-view").classList.contains("active")){refreshRooms();refreshCommunity();}
  });
  observer.observe($("games-view"),{attributes:true,attributeFilter:["class"]});
  window.addEventListener("beforeunload",()=>clearInterval(roomTimer));
})();
