"use strict";
(() => {
  const $ = id => document.getElementById(id);
  if (!$("games-view")) return;

  let activeCode = null;
  let roomTimer = null;
  let currentRoom = null;
  let discardSelection = new Set();
  let refreshInFlight = false;
  let roomInFlight = false;
  let actionInFlight = false;

  const api = async (url, options = {}) => {
    const response = await fetch(url, {
      credentials: "same-origin",
      ...options,
      headers: { ...(options.body ? { "Content-Type": "application/json" } : {}), ...(options.headers || {}) }
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `Request failed (${response.status}).`);
    return data;
  };
  const say = value => { $("games-feedback").textContent = value || ""; };
  const json = value => JSON.stringify(value);
  const username = () => {
    const welcome = $("msg-welcome")?.textContent || "";
    const match = welcome.match(/@([a-z0-9_]+)/i);
    return match ? match[1].toLowerCase() : "";
  };
  const cardRank = value => ({14:"A",13:"K",12:"Q",11:"J"}[value] || String(value));
  const cardIsRed = suit => suit === "♥" || suit === "♦";

  function makeChipDisplay(amount, type = "seat") {
    const value = Math.max(0, Number(amount) || 0);
    const display = document.createElement("div");
    display.className = "oxide-chip-display oxide-chip-display-" + type;
    display.setAttribute("aria-label", value + " chips");
    const stack = document.createElement("span");
    stack.className = "oxide-chip-stack";
    const colors = ["red", "blue", "green", "gold", "purple"];
    const count = value > 0 ? Math.min(5, Math.max(1, Math.ceil(value / 20))) : 1;
    for (let i = 0; i < count; i++) {
      const chip = document.createElement("i");
      chip.className = "oxide-chip oxide-chip-" + colors[i % colors.length];
      chip.style.setProperty("--chip-layer", String(i));
      stack.append(chip);
    }
    const amountLabel = document.createElement("span");
    amountLabel.className = "oxide-chip-amount";
    amountLabel.textContent = value.toLocaleString() + " chips";
    display.append(stack, amountLabel);
    return display;
  }

  function installChipStyles() {
    if (document.getElementById("oxide-visual-chip-styles")) return;
    const style = document.createElement("style");
    style.id = "oxide-visual-chip-styles";
    style.textContent = `
      .oxide-chip-display{display:inline-flex;align-items:center;gap:9px;min-width:0;color:inherit}
      .oxide-chip-stack{position:relative;display:inline-flex;align-items:center;min-width:42px;height:27px;padding-left:calc(var(--chip-count, 3)*0px)}
      .oxide-chip{display:block;position:relative;width:23px;height:23px;flex:0 0 23px;margin-left:-7px;border:3px dashed rgba(255,255,255,.9);border-radius:50%;box-shadow:0 2px 4px #0008,inset 0 0 0 2px rgba(0,0,0,.16);transform:translateY(calc(var(--chip-layer)*-2px));}
      .oxide-chip:first-child{margin-left:0}
      .oxide-chip-red{background:#d94747}.oxide-chip-blue{background:#3479d4}.oxide-chip-green{background:#269b69}.oxide-chip-gold{background:#d5a52d}.oxide-chip-purple{background:#8655bd}
      .oxide-chip-amount{font-size:.88em;font-weight:700;white-space:nowrap}
      .oxide-chip-display-pot{justify-content:center;margin:5px auto 10px;padding:7px 13px;border:1px solid rgba(255,255,255,.18);border-radius:999px;background:rgba(0,0,0,.2);width:max-content;max-width:100%}
      .oxide-chip-display-pot .oxide-chip{width:27px;height:27px;flex-basis:27px}
      .game-seat-chips{display:flex;align-items:center;justify-content:center;margin:4px 0}
      .game-seat-chips .oxide-chip-stack{height:23px}
      .game-seat-chips .oxide-chip{width:19px;height:19px;flex-basis:19px;border-width:2px}
      .game-seat-chips .oxide-chip-amount{font-size:.82em}
    `;
    document.head.append(style);
  }

  function makeCard(card, options = {}) {
    const { selectable = false, index = -1 } = options;
    const label = document.createElement("label");
    label.className = "game-playing-card " + (cardIsRed(card.suit) ? "red-card" : "black-card");
    if (selectable) {
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.className = "poker-discard";
      checkbox.value = String(index);
      checkbox.checked = discardSelection.has(index);
      checkbox.setAttribute("aria-label", "Discard " + cardRank(card.value) + card.suit);
      label.classList.toggle("is-selected", checkbox.checked);
      checkbox.addEventListener("change", () => {
        if (checkbox.checked) discardSelection.add(index);
        else discardSelection.delete(index);
        label.classList.toggle("is-selected", checkbox.checked);
        $("game-poker-draw").textContent = "Draw " + discardSelection.size + " replacement" + (discardSelection.size === 1 ? "" : "s");
      });
      label.append(checkbox);
    }
    const corner = document.createElement("span");
    corner.className = "game-card-corner";
    corner.textContent = cardRank(card.value);
    const suit = document.createElement("span");
    suit.className = "game-card-suit";
    suit.textContent = card.suit;
    label.append(corner, suit);
    return label;
  }

  function makeCardBack() {
    const back = document.createElement("span");
    back.className = "game-card-back";
    back.setAttribute("aria-label", "Hidden card");
    return back;
  }

  function roomCard(room) {
    const card = document.createElement("div");
    card.className = "game-room-card";
    const heading = document.createElement("strong");
    heading.textContent = room.title + " · " + room.game.toUpperCase();
    const meta = document.createElement("small");
    meta.textContent = "Room " + room.code + " · " + room.players.length + "/6 seats · Waiting" + (room.passwordProtected ? " · 🔒 Password protected" : "");
    const join = document.createElement("button");
    join.className = "secondary";
    join.type = "button";
    join.textContent = "Join table";
    join.addEventListener("click", () => {
      const password = room.passwordProtected ? prompt("Enter the table password:") : "";
      if(room.passwordProtected && password===null)return;
      api("/api/games/rooms/" + encodeURIComponent(room.code) + "/join", {
        method:"POST", body:json({password:password||""})
      }).then(data=>showRoom(data.room)).catch(error=>say(error.message));
    });
    card.append(heading, meta, join);
    return card;
  }

  async function refreshRooms() {
    if (refreshInFlight) return;
    refreshInFlight = true;
    try {
      const data = await api("/api/games/rooms");
      const list = $("game-room-list");
      list.replaceChildren();
      if (!data.rooms.length) {
        const empty = document.createElement("p");
        empty.textContent = "No open tables right now. Create one or join with an invite code.";
        list.append(empty);
      }
      data.rooms.forEach(room => list.append(roomCard(room)));
    } catch (error) {
      say(error.message);
    } finally {
      refreshInFlight = false;
    }
  }

  function showRoom(room) {
    activeCode = room.code;
    currentRoom = room;
    discardSelection.clear();
    $("game-room-code").value = activeCode;
    $("game-active-room").hidden = false;
    $("game-active-room").classList.add("is-fullscreen");
    renderRoom(room);
    say("At table " + activeCode + ". Invite friends with the code.");
    clearInterval(roomTimer);
    roomTimer = setInterval(() => {
      loadRoom();
      refreshRooms();
    }, 3000);
    refreshRooms();
  }

  async function createRoom(game) {
    try {
      const title = $("game-room-title").value.trim();
      const password = $("game-room-password").value;
      const data = await api("/api/games/rooms", { method: "POST", body: json({ game, title, password }) });
      $("game-room-title").value = "";
      $("game-room-password").value = "";
      showRoom(data.room);
    } catch (error) {
      say(error.message);
    }
  }

  async function joinRoom(code) {
    const cleanCode = String(code || "").trim().toUpperCase();
    if (!/^[A-F0-9]{8}$/.test(cleanCode)) return say("Enter the 8-character room code.");
    try {
      const password = $("game-join-password").value;
      const data = await api("/api/games/rooms/" + encodeURIComponent(cleanCode) + "/join", {
        method: "POST",
        body: json({ password })
      });
      $("game-join-password").value = "";
      showRoom(data.room);
    } catch (error) {
      say(error.message);
    }
  }

  async function loadRoom() {
    if (!activeCode || roomInFlight || !$("games-view").classList.contains("active")) return;
    roomInFlight = true;
    try {
      const data = await api("/api/games/rooms/" + encodeURIComponent(activeCode));
      if (data.room.code !== activeCode) return;
      currentRoom = data.room;
      renderRoom(currentRoom);
    } catch (error) {
      say(error.message);
      clearInterval(roomTimer);
      roomTimer = null;
    } finally {
      roomInFlight = false;
    }
  }

  const rematchButton = document.createElement("button");
  rematchButton.type = "button";
  rematchButton.className = "primary";
  rematchButton.id = "game-rematch";
  rematchButton.textContent = "Play again";
  rematchButton.hidden = true;
  $("game-start").insertAdjacentElement("afterend", rematchButton);
  rematchButton.addEventListener("click", () => action("rematch"));

  function renderRoom(room) {
    installChipStyles();
    const panel = $("game-active-room");
    panel.hidden = false;
    panel.classList.add("is-fullscreen");
    const isPoker = room.game === "poker";
    $("game-table").classList.toggle("poker-table", isPoker);
    $("game-table").classList.toggle("blackjack-table", !isPoker);
    $("game-room-heading").textContent = room.title + " · " + room.game.toUpperCase() + " · " + room.code;
    const potDisplay = makeChipDisplay(room.pot || 0, "pot");
    potDisplay.setAttribute("aria-label", "Pot: " + (Number(room.pot) || 0) + " chips");
    $("game-pot").replaceChildren(potDisplay);
    const centerBets = $("game-bets-display");
    if (centerBets) {
      centerBets.replaceChildren();
      const title = document.createElement("strong");
      title.className = "game-bets-title";
      title.textContent = room.phase === "waiting" ? "CHIPS ON THE TABLE" : "TABLE CONTRIBUTIONS";
      centerBets.append(title);
      const contributions = document.createElement("div");
      contributions.className = "game-bets-list";
      room.players.forEach(player => {
        const amount = Math.max(0, Number(room.bets?.[player.username]) || 0);
        if (!amount) return;
        const entry = document.createElement("div");
        entry.className = "game-bet-entry";
        const who = document.createElement("span");
        who.textContent = "@" + player.username;
        entry.append(who, makeChipDisplay(amount, "bet"));
        contributions.append(entry);
      });
      if (!contributions.childElementCount) {
        const empty = document.createElement("span");
        empty.className = "game-bets-empty";
        empty.textContent = "Place your chips here before the deal";
        contributions.append(empty);
      }
      centerBets.append(contributions);
    }
    $("game-phase").textContent = String(room.phase || "waiting").replace(/-/g, " ").toUpperCase();

    const dealerCaption = $("game-dealer-area") || $("game-dealer")?.parentElement;
    const caption = dealerCaption?.querySelector(".game-seat-caption");
    if (caption) caption.textContent = isPoker ? "OXIDE AI · TABLE DEALER" : "OXIDE AI DEALER";
    const dealerCards = $("game-dealer-cards");
    dealerCards.replaceChildren();
    (room.dealer || []).forEach(card => dealerCards.append(makeCard(card)));
    if (room.game === "blackjack" && room.phase === "playing" && (room.dealer || []).length === 1) {
      dealerCards.append(makeCardBack());
    }

    const players = $("game-player-list");
    players.replaceChildren();
    const me = username();
    room.players.forEach(player => {
      const seat = document.createElement("div");
      seat.className = "game-player table-seat";
      if (room.turn === player.username) seat.classList.add("is-turn");
      if (player.username === me) seat.classList.add("is-you");

      const name = document.createElement("span");
      name.className = "game-seat-name";
      name.textContent = "@" + player.username + (player.username === me ? " · YOU" : "");
      const status = document.createElement("span");
      status.className = "game-seat-meta";
      const statusLabels={ready:"Ready",not_ready:"Not ready",playing:"Playing",stood:"Standing",bust:"Busted",draw:"Choosing cards",done:"Done"};
      status.textContent = statusLabels[player.status] || player.status || "Waiting";
      const chips = document.createElement("div");
      chips.className = "game-seat-chips";
      chips.append(makeChipDisplay(player.chips || 0, "seat"));
      const cardCount = document.createElement("span");
      cardCount.className = "game-seat-meta game-card-count";
      const visibleCardCount = Number.isFinite(Number(player.cardCount))
        ? Math.max(0, Number(player.cardCount))
        : (Array.isArray(player.hand) ? player.hand.length : 0);
      cardCount.textContent = visibleCardCount + (visibleCardCount === 1 ? " card" : " cards");
      seat.append(name, status, chips, cardCount);

      if (player.hand?.length) {
        const cards = document.createElement("div");
        cards.className = "game-cards";
        player.hand.forEach((card, index) => {
          const selectable = isPoker && room.phase === "draw" && player.username === me && room.turn === me;
          cards.append(makeCard(card, { selectable, index }));
        });
        seat.append(cards);
      } else if (isPoker && room.phase === "draw" && player.username !== me) {
        const hidden = document.createElement("div");
        hidden.className = "game-cards";
        for (let i = 0; i < visibleCardCount; i++) hidden.append(makeCardBack());
        seat.append(hidden);
      } else if (!isPoker && room.phase === "playing" && player.username !== me) {
        const hidden = document.createElement("small");
        hidden.className = "game-seat-meta";
        hidden.textContent = "Cards hidden";
        seat.append(hidden);
      }

      if (player.username === me && !isPoker && player.score !== null && player.score !== undefined) {
        const ownTotal = document.createElement("span");
        ownTotal.className = "game-seat-meta game-own-hand-total";
        ownTotal.textContent = "Your hand: " + player.score;
        seat.append(ownTotal);
      }

      players.append(seat);
    });

    const readyCount = Number(room.readyCount ?? room.players.filter(player=>player.status==="ready").length);
    $("game-status").textContent = room.winner || (
      room.phase === "waiting"
        ? (room.players.length<2
          ? "Waiting for another player. Press Ready Up; OXIDE deals when everyone at the table is ready."
          : readyCount + "/" + room.players.length + " players ready. Everyone press Ready Up and OXIDE will deal automatically.")
        : "Phase: " + room.phase + (room.turn ? " · Turn: @" + room.turn : "")
    );

    const isHost = room.hostUsername === me;
    const mySeat = room.players.find(player=>player.username===me);
    $("game-start").hidden = room.phase !== "waiting";
    $("game-start").textContent = mySeat?.status === "ready" ? "Cancel Ready" : "Ready Up";
    // A player can cancel readiness, but must wager before initially readying up.
    $("game-start").disabled = actionInFlight ||
      (mySeat?.status !== "ready" && !(Number(room.bets?.[me]) > 0));
    const wagerControls = $("game-wager-controls");
    if (wagerControls) wagerControls.hidden = room.phase !== "waiting";
    const wagerInput = $("game-wager-amount");
    if (wagerInput) {
      const currentWager = Number(room.bets?.[me]) || 0;
      if (document.activeElement !== wagerInput) wagerInput.value = String(currentWager || 10);
      wagerInput.max = String((Number(mySeat?.chips) || 0) + currentWager);
      wagerInput.disabled = actionInFlight || mySeat?.status === "ready";
    }
    const wagerButton = $("game-wager-submit");
    if (wagerButton) {
      wagerButton.textContent = Number(room.bets?.[me]) > 0 ? "Update chips" : "Put chips in";
      wagerButton.disabled = actionInFlight || mySeat?.status === "ready";
    }
    rematchButton.hidden = !["finished","showdown"].includes(room.phase);
    rematchButton.disabled = actionInFlight;
    $("game-leave").hidden = false;
    $("game-delete").hidden = !isHost;
    $("game-delete").disabled = !isHost;
    $("game-blackjack-actions").hidden = isPoker || room.phase !== "playing";
    $("game-poker-actions").hidden = !isPoker || room.phase !== "draw";
    $("game-hit").disabled = room.turn !== me;
    $("game-stand").disabled = room.turn !== me;
    $("game-poker-draw").disabled = room.turn !== me;
    $("game-poker-draw").textContent = "Draw " + discardSelection.size + " replacement" + (discardSelection.size === 1 ? "" : "s");
  }

  async function action(actionName, extra = {}) {
    if (!activeCode || actionInFlight) return;
    actionInFlight = true;
    ["game-start","game-rematch","game-hit","game-stand","game-poker-draw"].forEach(id=>{const button=$(id);if(button)button.disabled=true;});
    try {
      const data = await api("/api/games/rooms/" + encodeURIComponent(activeCode) + "/action", {
        method: "POST",
        body: json({ action: actionName, ...extra })
      });
      currentRoom = data.room;
      discardSelection.clear();
      renderRoom(currentRoom);
      say(actionName==="ready"?(currentRoom.phase==="waiting"?"Ready status updated. OXIDE deals as soon as everyone is ready.":"Everyone is ready — OXIDE dealt the cards."):"Game updated.");
    } catch (error) {
      say(error.message);
      await loadRoom();
    } finally {
      actionInFlight = false;
      if(currentRoom)renderRoom(currentRoom);
    }
  }

  async function leaveRoom() {
    if (!activeCode) return;
    try {
      await api("/api/games/rooms/" + encodeURIComponent(activeCode) + "/leave", {
        method: "POST",
        body: "{}"
      });
      activeCode = null;
      currentRoom = null;
      discardSelection.clear();
      clearInterval(roomTimer);
      roomTimer = null;
      $("game-active-room").hidden = true;
      $("game-active-room").classList.remove("is-fullscreen");
      say("You left the table.");
      await refreshRooms();
    } catch (error) {
      say(error.message);
    }
  }

  async function deleteRoom() {
    if (!activeCode || !confirm("Delete this card table for everyone? This cannot be undone.")) return;
    const code=activeCode;
    try {
      await api("/api/games/rooms/" + encodeURIComponent(code), { method: "DELETE" });
      activeCode=null;currentRoom=null;discardSelection.clear();
      clearInterval(roomTimer);roomTimer=null;
      $("game-active-room").hidden=true;
      $("game-active-room").classList.remove("is-fullscreen");
      say("Card table deleted.");
      await refreshRooms();
    } catch(error) { say(error.message); }
  }

  let communityEditingId = null;

  async function refreshCommunity() {
    const list = $("community-game-list");
    if (!list) return;
    list.replaceChildren();
    const loading = document.createElement("small");
    loading.textContent = "Loading community games…";
    list.append(loading);
    try {
      const data = await api("/api/community/games");
      list.replaceChildren();
      if (!Array.isArray(data.games) || !data.games.length) {
        const empty = document.createElement("small");
        empty.textContent = "No community games published yet.";
        list.append(empty);
        return;
      }
      data.games.forEach(game => {
        const row = document.createElement("div");
        row.className = "game-room-card";
        const info = document.createElement("div");
        info.style.flex = "1";
        const title = document.createElement("strong");
        title.textContent = game.title;
        const author = document.createElement("small");
        author.textContent = " by @" + game.creator + (game.mine ? " · Your game" : "");
        info.append(title, author);
        const actions = document.createElement("div");
        actions.className = "game-actions";
        const play = document.createElement("button");
        play.type = "button";
        play.className = "primary";
        play.textContent = "Play";
        play.addEventListener("click", () => openCodePreview(game.html, "OXIDE · COMMUNITY GAME · " + game.title + " · by @" + game.creator));
        actions.append(play);
        const share=document.createElement("button");share.type="button";share.className="secondary";share.textContent="Share";share.addEventListener("click",()=>{if(window.OXIDE_SHARE_GAME)window.OXIDE_SHARE_GAME(game);else say("Sign in to Messages to share this game.");});actions.append(share);
        if (game.mine) {
          const edit = document.createElement("button");
          edit.type = "button";
          edit.className = "secondary";
          edit.textContent = "Edit";
          edit.addEventListener("click", () => {
            communityEditingId = String(game.id);
            $("community-title").value = game.title;
            $("code-input").value = game.html;
            $("community-publish").textContent = "Save changes";
            say("Editing " + game.title + ". Make changes in Code Lab, then save.");
            $("community-title").focus();
          });
          const remove = document.createElement("button");
          remove.type = "button";
          remove.className = "secondary";
          remove.textContent = "Delete";
          remove.addEventListener("click", async () => {
            if (!confirm('Delete "' + game.title + '"? This cannot be undone.')) return;
            try {
              await api("/api/community/games/" + encodeURIComponent(game.id), { method: "DELETE" });
              if (communityEditingId === String(game.id)) resetCommunityEditor();
              say("Deleted " + game.title + ".");
              await refreshCommunity();
            } catch (error) { say(error.message); }
          });
          actions.append(edit, remove);
        }
        row.append(info, actions);
        list.append(row);
      });
    } catch (error) {
      list.replaceChildren();
      const message = document.createElement("small");
      message.textContent = error.message;
      list.append(message);
    }
  }

  function resetCommunityEditor() {
    communityEditingId = null;
    $("community-publish").textContent = "Publish current Code Lab game";
  }

  async function publishGame() {
    const title = $("community-title").value.trim();
    const html = $("code-input")?.value || "";
    if (!title) return say("Enter a title for your game.");
    if (!html.trim()) return say("Add your game in Code Lab before publishing.");
    const editing = communityEditingId !== null;
    const button = $("community-publish");
    button.disabled = true;
    say(editing ? "Saving your changes…" : "Publishing your game…");
    try {
      await api(editing ? "/api/community/games/" + encodeURIComponent(communityEditingId) : "/api/community/games", {
        method: editing ? "PUT" : "POST",
        body: json({ title, html })
      });
      resetCommunityEditor();
      say(editing ? "Your game was updated." : "Your game was published.");
      await refreshCommunity();
    } catch (error) { say(error.message); }
    finally { button.disabled = false; }
  }

  $("game-create-blackjack").addEventListener("click", () => createRoom("blackjack"));
  $("game-create-poker").addEventListener("click", () => createRoom("poker"));
  $("game-join-code").addEventListener("click", () => joinRoom($("game-room-code").value));
  $("game-room-code").addEventListener("keydown", event => {
    if (event.key === "Enter") joinRoom($("game-room-code").value);
  });
  $("game-start").addEventListener("click", () => action("ready"));
  $("game-wager-submit")?.addEventListener("click", () => {
    const input = $("game-wager-amount");
    const amount = Number(input?.value);
    if (!Number.isSafeInteger(amount) || amount < 1) return say("Enter a whole number of chips greater than zero.");
    action("bet", { amount });
  });
  $("game-hit").addEventListener("click", () => action("hit"));
  $("game-stand").addEventListener("click", () => action("stand"));
  $("game-poker-draw").addEventListener("click", () => action("draw", { discard: [...discardSelection].sort((a,b) => a-b) }));
  $("game-leave").addEventListener("click", leaveRoom);
  $("game-delete").addEventListener("click", deleteRoom);
  $("game-copy-code").addEventListener("click", async () => {
    if (!activeCode) return;
    try {
      await navigator.clipboard.writeText(activeCode);
      say("Invite code copied: " + activeCode);
    } catch {
      say("Room invite code: " + activeCode);
    }
  });
  $("community-publish").addEventListener("click", publishGame);
  $("community-refresh").addEventListener("click", refreshCommunity);

  let sharedGameOpened=false;
  async function openSharedGameFromLink(){
    const id=new URLSearchParams(location.search).get("communityGame");if(!id||sharedGameOpened)return;
    sharedGameOpened=true;
    try{const data=await api("/api/community/games/"+encodeURIComponent(id));openCodePreview(data.game.html,"OXIDE · SHARED GAME · "+data.game.title+" · by @"+data.game.creator);say("Opened shared game: "+data.game.title);}
    catch(error){say("Could not open shared game: "+error.message);}
  }
  function onGamesOpened() {
    if (!$("games-view").classList.contains("active")) {
      clearInterval(roomTimer);
      roomTimer = null;
      return;
    }
    refreshRooms();
    refreshCommunity();
    openSharedGameFromLink();
    if (activeCode) {
      loadRoom();
      if (!roomTimer) roomTimer = setInterval(loadRoom, 3000);
    }
  }
  document.querySelectorAll('[data-secret-view="games-view"]').forEach(button => {
    button.addEventListener("click", () => {
      $("games-view").dataset.username = username();
      refreshRooms();
      refreshCommunity();
    });
  });
  const observer = new MutationObserver(onGamesOpened);
  observer.observe($("games-view"), { attributes: true, attributeFilter: ["class"] });
  window.addEventListener("beforeunload", () => clearInterval(roomTimer));
})();