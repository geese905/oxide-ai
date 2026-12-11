import crypto from "node:crypto";
import pg from "pg";

const { Pool } = pg;
const pool = process.env.DATABASE_URL ? new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: /sslmode=require/i.test(process.env.DATABASE_URL) ? { rejectUnauthorized: false } : undefined,
  max: 8
}) : null;

const hash = value => crypto.createHash("sha256").update(value).digest("hex");
function cookie(req, name) {
  const item = (req.headers.cookie || "").split(";").map(v => v.trim()).find(v => v.startsWith(name + "="));
  return item ? decodeURIComponent(item.slice(name.length + 1)) : "";
}
async function signedIn(req, res, next) {
  try {
    if (!pool) return res.status(503).json({ error: "Connect DATABASE_URL to enable multiplayer." });
    const token = cookie(req, "oxide_session");
    if (!token) return res.status(401).json({ error: "Sign in to play multiplayer." });
    const found = await pool.query(
      "SELECT u.id,u.username FROM oxide_sessions s JOIN oxide_users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at>NOW()",
      [hash(token)]
    );
    if (!found.rowCount) return res.status(401).json({ error: "Your session expired. Sign in again." });
    req.gameUser = found.rows[0];
    next();
  } catch (error) { next(error); }
}
const auth = [signedIn];
const rank = card => card.value;
function deck() {
  const cards = [];
  for (const suit of ["♠","♥","♦","♣"]) for (let value=2; value<=14; value++) cards.push({suit,value});
  for (let i=cards.length-1;i>0;i--) { const j=crypto.randomInt(i+1); [cards[i],cards[j]]=[cards[j],cards[i]]; }
  return cards;
}
function bjValue(hand) {
  let total=0, aces=0;
  for (const c of hand) { if(c.value===14){total+=11;aces++;} else total+=Math.min(c.value,10); }
  while(total>21&&aces){total-=10;aces--;}
  return total;
}
function isNatural(hand) { return Array.isArray(hand) && hand.length===2 && bjValue(hand)===21; }
function settleBlackjack(state) {
  const dealerScore=bjValue(state.dealer||[]);
  const dealerNatural=isNatural(state.dealer||[]);
  const outcomes=[];
  for(const p of state.players||[]) {
    const score=bjValue(p.hand||[]);
    const playerNatural=isNatural(p.hand||[]);
    const wager=Math.max(0,Number(state.bets?.[p.username])||0);
    let result;
    let payout=0;
    if(playerNatural&&dealerNatural) { result="push"; payout=wager; }
    else if(playerNatural) { result="blackjack"; payout=Math.floor(wager*2.5); }
    else if(dealerNatural) result="lose";
    else if(score>21) result="bust";
    else if(dealerScore>21||score>dealerScore) { result="win"; payout=wager*2; }
    else if(score===dealerScore) { result="push"; payout=wager; }
    else result="lose";
    p.chips=(Number(p.chips)||0)+payout;
    p.status=result==="bust"?"bust":"stood";
    outcomes.push(p.username+": "+result);
  }
  state.winner=outcomes.join(" · ");
  state.phase="finished";
  state.turn=null;
}
function pokerRank(hand) {
  const vals=hand.map(c=>c.value).sort((a,b)=>b-a), counts={};
  hand.forEach(c=>counts[c.value]=(counts[c.value]||0)+1);
  const groups=Object.entries(counts).map(([v,n])=>({v:Number(v),n})).sort((a,b)=>b.n-a.n||b.v-a.v);
  const flush=hand.every(c=>c.suit===hand[0].suit);
  const unique=[...new Set(vals)].sort((a,b)=>b-a);
  const straight=unique.length===5&&(unique[0]-unique[4]===4 || unique.join(",")==="14,5,4,3,2");
  const high=unique.join(",")==="14,5,4,3,2"?5:unique[0];
  if(straight&&flush)return [8,high];
  if(groups[0].n===4)return [7,groups[0].v,groups[1].v];
  if(groups[0].n===3&&groups[1].n===2)return [6,groups[0].v,groups[1].v];
  if(flush)return [5,...vals];
  if(straight)return [4,high];
  if(groups[0].n===3)return [3,groups[0].v,...groups.slice(1).map(x=>x.v)];
  if(groups[0].n===2&&groups[1].n===2)return [2,groups[0].v,groups[1].v,groups[2].v];
  if(groups[0].n===2)return [1,groups[0].v,...groups.slice(1).map(x=>x.v)];
  return [0,...vals];
}
function compareRank(a,b){for(let i=0;i<Math.max(a.length,b.length);i++){if((a[i]||0)!==(b[i]||0))return (a[i]||0)>(b[i]||0)?1:-1;}return 0;}
function dealRoom(room,state){
  if(state.players.length<2)throw new Error("At least two players must be seated before dealing.");
  if(state.players.some(p=>!(Number(state.bets?.[p.username])>0)))throw new Error("Every player must put chips in before the deal.");
  state.deck=deck();
  state.winner=null;
  state.ante=0;
  state.pot=Object.values(state.bets||{}).reduce((sum,value)=>sum+(Number(value)||0),0);
  if(room.game_type==="blackjack"){
    state.players.forEach(p=>{p.hand=[state.deck.pop(),state.deck.pop()];p.status=bjValue(p.hand)===21?"stood":"playing";});
    state.dealer=[state.deck.pop(),state.deck.pop()];
    state.phase="playing";
    state.turn=state.players.find(p=>p.status==="playing")?.username||null;
    if(isNatural(state.dealer)||!state.turn){while(bjValue(state.dealer)<17&&state.deck.length)state.dealer.push(state.deck.pop());settleBlackjack(state);}
  }else{
    state.pot=state.players.length*ante;
    state.players.forEach(p=>{p.hand=Array.from({length:5},()=>state.deck.pop());p.status="draw";});
    state.dealer=[];
    state.phase="draw";
    state.turn=state.players[0].username;
  }
}
function safeRoom(room, username) {
  const state=room.state||{};
  const players=(state.players||[]).map(p=>({
    username:p.username, chips:p.chips, status:p.status||"waiting",
    hand:room.game_type==="blackjack" && state.phase==="playing" && p.username!==username ? [] : (room.game_type==="poker" && state.phase!=="showdown" && p.username!==username ? [] : p.hand||[]),
    cardCount:Array.isArray(p.hand)?p.hand.length:0,
    score:room.game_type==="blackjack" && p.username===username && Array.isArray(p.hand) ? bjValue(p.hand) : null
  }));
  return {code:room.code,title:room.title,game:room.game_type,status:room.status,passwordProtected:Boolean(room.password_hash),hostId:room.owner_id,hostUsername:state.players?.[0]?.username||null,players,readyCount:(state.players||[]).filter(p=>p.status==="ready").length,phase:state.phase||"waiting",dealer:room.game_type==="blackjack"?(state.phase==="finished"?state.dealer||[]:(state.dealer||[]).slice(0,1)):undefined,pot:state.pot||0,bets:state.bets||{},ante:state.ante||0,turn:state.turn||null,winner:state.winner||null,updatedAt:room.updated_at};
}
async function loadRoom(code) {
  const r=await pool.query("SELECT * FROM oxide_game_rooms WHERE code=$1",[code.toUpperCase()]);
  return r.rows[0]||null;
}
async function saveRoom(room,state,status=room.status) {
  await pool.query("UPDATE oxide_game_rooms SET state=$1::jsonb,status=$2,updated_at=NOW() WHERE id=$3",[JSON.stringify(state),status,room.id]);
}
async function member(room,userId) {
  return (await pool.query("SELECT 1 FROM oxide_game_players WHERE room_id=$1 AND user_id=$2",[room.id,userId])).rowCount>0;
}

export function attachMultiplayer(app, baseReady = Promise.resolve()) {
  const ready = (async()=>{
    await baseReady;
    if(!pool) return;
    await pool.query(`
      CREATE TABLE IF NOT EXISTS oxide_game_rooms(
        id BIGSERIAL PRIMARY KEY, code VARCHAR(8) UNIQUE NOT NULL,
        title VARCHAR(60) NOT NULL, game_type TEXT NOT NULL CHECK(game_type IN ('blackjack','poker')),
        owner_id BIGINT NOT NULL REFERENCES oxide_users(id), password_salt TEXT, password_hash TEXT,
        status TEXT NOT NULL DEFAULT 'waiting',
        state JSONB NOT NULL DEFAULT '{}'::jsonb, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS oxide_game_players(
        room_id BIGINT NOT NULL REFERENCES oxide_game_rooms(id) ON DELETE CASCADE,
        user_id BIGINT NOT NULL REFERENCES oxide_users(id) ON DELETE CASCADE,
        joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY(room_id,user_id)
      );
      ALTER TABLE oxide_game_rooms ADD COLUMN IF NOT EXISTS password_salt TEXT;
      ALTER TABLE oxide_game_rooms ADD COLUMN IF NOT EXISTS password_hash TEXT;
      ALTER TABLE oxide_game_rooms ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
      CREATE INDEX IF NOT EXISTS oxide_game_rooms_updated_idx ON oxide_game_rooms(updated_at DESC);
    `);
  })();

  app.get("/api/games/status", ...auth, async(_req,res)=>{await ready;res.json({ready:true});});
  app.get("/api/games/rooms", ...auth, async(req,res,next)=>{
    try {
      await ready;
      const q=await pool.query(`SELECT r.* FROM oxide_game_rooms r WHERE r.status<>'closed' AND r.state->>'phase'='waiting' AND jsonb_array_length(COALESCE(r.state->'players','[]'::jsonb))<6 ORDER BY r.updated_at DESC LIMIT 30`);
      res.json({rooms:q.rows.map(r=>safeRoom(r,req.gameUser.username))});
    } catch(e){next(e);}
  });
  app.post("/api/games/rooms", ...auth, async(req,res,next)=>{
    try{
      await ready;
      const game=req.body?.game==="poker"?"poker":"blackjack";
      const title=String(req.body?.title|| (game==="poker"?"Poker table":"Blackjack table")).trim().slice(0,60);
      const code=crypto.randomBytes(4).toString("hex").toUpperCase();
      const roomPassword=String(req.body?.password||"");
      if(roomPassword.length>100)return res.status(400).json({error:"Table password must be 100 characters or fewer."});
      const passwordSalt=roomPassword?crypto.randomBytes(16).toString("hex"):null;
      const passwordHash=roomPassword?crypto.scryptSync(roomPassword,passwordSalt,64).toString("hex"):null;
      const state={phase:"waiting",players:[{username:req.gameUser.username,hand:[],chips:1000,status:"not_ready"}],dealer:[],deck:[],pot:0,bets:{},ante:0,turn:null,winner:null};
      const client=await pool.connect();
      try{
        await client.query("BEGIN");
        const made=await client.query("INSERT INTO oxide_game_rooms(code,title,game_type,owner_id,password_salt,password_hash,state) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb) RETURNING *",[code,title,game,req.gameUser.id,passwordSalt,passwordHash,JSON.stringify(state)]);
        await client.query("INSERT INTO oxide_game_players(room_id,user_id) VALUES($1,$2)",[made.rows[0].id,req.gameUser.id]);
        await client.query("COMMIT");
        res.status(201).json({room:safeRoom(made.rows[0],req.gameUser.username)});
      }catch(error){await client.query("ROLLBACK").catch(()=>{});throw error;}
      finally{client.release();}
    }catch(e){next(e);}
  });
  app.post("/api/games/rooms/:code/join", ...auth, async(req,res,next)=>{
    try{
      await ready;
      const client=await pool.connect();
      try{
        await client.query("BEGIN");
        const found=await client.query("SELECT * FROM oxide_game_rooms WHERE code=$1 FOR UPDATE",[String(req.params.code||"").toUpperCase()]);
        if(!found.rowCount){await client.query("ROLLBACK");return res.status(404).json({error:"Room not found or closed."});}
        const room=found.rows[0];
        if(room.password_hash){
          const supplied=String(req.body?.password||"");
          const actual=crypto.scryptSync(supplied,room.password_salt,64);
          const expected=Buffer.from(room.password_hash,"hex");
          if(actual.length!==expected.length||!crypto.timingSafeEqual(actual,expected)){
            await client.query("ROLLBACK");
            return res.status(403).json({error:"Incorrect table password."});
          }
        }
        if(room.status==="closed"){await client.query("ROLLBACK");return res.status(404).json({error:"Room not found or closed."});}
        const already=await client.query("SELECT 1 FROM oxide_game_players WHERE room_id=$1 AND user_id=$2",[room.id,req.gameUser.id]);
        let state=room.state||{players:[],phase:"waiting"};
        if(!already.rowCount){
          state.players=Array.isArray(state.players)?state.players:[];
          if(state.phase!=="waiting"){await client.query("ROLLBACK");return res.status(409).json({error:"This game has already started."});}
          if(state.players.length>=6){await client.query("ROLLBACK");return res.status(409).json({error:"This room is full (6 players max)."});}
          state.players.push({username:req.gameUser.username,hand:[],chips:1000,status:"not_ready"});
          await client.query("INSERT INTO oxide_game_players(room_id,user_id) VALUES($1,$2)",[room.id,req.gameUser.id]);
          await client.query("UPDATE oxide_game_rooms SET state=$1::jsonb,updated_at=NOW() WHERE id=$2",[JSON.stringify(state),room.id]);
        }
        await client.query("COMMIT");
        room.state=state;
        res.json({room:safeRoom(room,req.gameUser.username)});
      }catch(error){await client.query("ROLLBACK").catch(()=>{});throw error;}
      finally{client.release();}
    }catch(e){next(e);}
  });
  app.get("/api/games/rooms/:code", ...auth, async(req,res,next)=>{
    try{
      await ready;
      const room=await loadRoom(req.params.code);
      if(!room||!await member(room,req.gameUser.id))return res.status(404).json({error:"Room not found."});
      res.json({room:safeRoom(room,req.gameUser.username)});
    }catch(e){next(e);}
  });
  app.post("/api/games/rooms/:code/action", ...auth, async(req,res,next)=>{
    let client,transaction=false;
    try{
      await ready;
      client=await pool.connect();
      await client.query("BEGIN");transaction=true;
      const found=await client.query("SELECT * FROM oxide_game_rooms WHERE code=$1 FOR UPDATE",[req.params.code.toUpperCase()]);
      if(!found.rowCount)return res.status(404).json({error:"Room not found."});
      const room=found.rows[0];
      if(!(await member(room,req.gameUser.id)))return res.status(403).json({error:"Join this room first."});
      const state=room.state||{}, action=String(req.body?.action||"");
      const player=state.players.find(p=>p.username===req.gameUser.username);
      if(!player)return res.status(403).json({error:"You are not in this game."});
      if(action==="rematch"){
        if(!["finished","showdown"].includes(state.phase))return res.status(409).json({error:"Finish the current hand before starting a rematch."});
        if(state.players.length<2)return res.status(409).json({error:"At least two players must remain for another hand."});
        state.players.forEach(p=>{p.hand=[];p.status="not_ready";});
        state.dealer=[];state.deck=[];state.pot=0;state.bets={};state.turn=null;state.winner=null;state.phase="waiting";
      }else if(action==="bet"){
        if(state.phase!=="waiting")return res.status(409).json({error:"You can only add chips before the deal."});
        const amount=Number(req.body?.amount);
        if(!Number.isSafeInteger(amount)||amount<1)return res.status(400).json({error:"Enter a whole number of chips greater than zero."});
        const previous=Math.max(0,Number(state.bets?.[player.username])||0);
        const available=(Number(player.chips)||0)+previous;
        if(amount>available)return res.status(400).json({error:"You only have "+available+" chips available."});
        player.chips=available-amount;
        state.bets=state.bets||{};
        state.bets[player.username]=amount;
        state.pot=Object.values(state.bets).reduce((sum,value)=>sum+(Number(value)||0),0);
        player.status="not_ready";
      }else if(action==="ready"){
        if(state.phase!=="waiting")return res.status(409).json({error:"This hand has already started."});
        if(player.status!=="ready"&&!(Number(state.bets?.[player.username])>0))return res.status(409).json({error:"Put chips in before you ready up."});
        player.status=player.status==="ready"?"not_ready":"ready";
        if(state.players.length>=2&&state.players.every(p=>p.status==="ready")){
          try{dealRoom(room,state);}
          catch(error){return res.status(409).json({error:error.message});}
        }
      }else if(action==="start"){
        return res.status(409).json({error:"Everyone must press Ready before OXIDE deals the cards."});
      }else if(room.game_type==="blackjack"){
        if(state.phase!=="playing"||state.turn!==player.username)return res.status(409).json({error:"Wait for your turn."});
        if(action==="hit"){
          if(!state.deck.length)return res.status(409).json({error:"No cards remain in the deck. You must stand."});
          player.hand.push(state.deck.pop());
          const score=bjValue(player.hand);
          if(score>=21)player.status=score>21?"bust":"stood";
        }else if(action==="stand")player.status="stood";
        else return res.status(400).json({error:"Choose hit or stand."});
        const next=state.players.find(p=>p.status==="playing");
        if(next)state.turn=next.username;
        else{
          while(bjValue(state.dealer)<17&&state.deck.length)state.dealer.push(state.deck.pop());
          settleBlackjack(state);
        }
      }else{
        if(state.phase!=="draw"||state.turn!==player.username)return res.status(409).json({error:"Wait for your turn."});
        if(action==="draw"){
          const raw= req.body?.discard;
          if(!Array.isArray(raw)||raw.length>5||raw.some(n=>!Number.isInteger(n)||n<0||n>4)||new Set(raw).size!==raw.length||player.hand.length!==5||state.deck.length<raw.length)return res.status(400).json({error:state.deck.length===0?"No replacement cards remain in the deck.":"Only "+state.deck.length+" replacement card(s) remain in the deck. Select fewer cards."});
          const discard=raw;
          const keep=player.hand.filter((_,i)=>!discard.includes(i));
          player.hand=keep.concat(discard.map(()=>state.deck.pop()));player.status="done";
        }else return res.status(400).json({error:"Submit your draw selection."});
        const next=state.players.find(p=>p.status==="draw");
        if(next)state.turn=next.username;
        else{
          const ranked=state.players.map(p=>({p,rank:pokerRank(p.hand)})).sort((a,b)=>compareRank(b.rank,a.rank));
          const best=ranked[0].rank,winners=ranked.filter(x=>compareRank(x.rank,best)===0);
          const share=Math.floor(state.pot/winners.length),remainder=state.pot%winners.length;
          winners.forEach((x,i)=>x.p.chips+=share+(i<remainder?1:0));
          state.winner="Winner: "+winners.map(x=>x.p.username).join(", ");
          state.phase="showdown";state.turn=null;
        }
      }
      const roomStatus=state.phase==="waiting"?"waiting":"active";
      await client.query("UPDATE oxide_game_rooms SET state=$1::jsonb,status=$2,updated_at=NOW() WHERE id=$3",[JSON.stringify(state),roomStatus,room.id]);
      await client.query("COMMIT");transaction=false;
      const updated={...room,state,status:roomStatus};
      res.json({room:safeRoom(updated,req.gameUser.username)});
    }catch(e){if(transaction)await client.query("ROLLBACK").catch(()=>{});next(e);}
    finally{if(transaction&&client)await client.query("ROLLBACK").catch(()=>{});if(client)client.release();}
  });
  app.delete("/api/games/rooms/:code", ...auth, async(req,res,next)=>{
    let client;
    try{
      await ready;client=await pool.connect();
      const removed=await client.query("DELETE FROM oxide_game_rooms WHERE code=$1 AND owner_id=$2 RETURNING code",[String(req.params.code||"").toUpperCase(),req.gameUser.id]);
      if(!removed.rowCount)return res.status(404).json({error:"Table not found, or only its host can delete it."});
      res.json({ok:true});
    }catch(error){next(error);}
    finally{if(client)client.release();}
  });
  app.post("/api/games/rooms/:code/leave", ...auth, async(req,res,next)=>{
    let client;
    try{
      await ready;
      client=await pool.connect();
      await client.query("BEGIN");
      const found=await client.query("SELECT * FROM oxide_game_rooms WHERE code=$1 FOR UPDATE",[String(req.params.code||"").toUpperCase()]);
      if(!found.rowCount){await client.query("ROLLBACK");return res.status(404).json({error:"Room not found."});}
      const room=found.rows[0];
      const joined=await client.query("SELECT 1 FROM oxide_game_players WHERE room_id=$1 AND user_id=$2",[room.id,req.gameUser.id]);
      if(!joined.rowCount){await client.query("ROLLBACK");return res.status(404).json({error:"You are not in this room."});}
      const state=room.state||{};
      const isHost=String(room.owner_id)===String(req.gameUser.id);
      const leaving= (state.players||[]).find(p=>p.username===req.gameUser.username);
      if(state.phase==="waiting"&&leaving){
        const refund=Math.max(0,Number(state.bets?.[leaving.username])||0);
        leaving.chips=(Number(leaving.chips)||0)+refund;
        if(state.bets)delete state.bets[leaving.username];
        state.pot=Object.values(state.bets||{}).reduce((sum,value)=>sum+(Number(value)||0),0);
      }
      state.players=(state.players||[]).filter(p=>p.username!==req.gameUser.username);
      await client.query("DELETE FROM oxide_game_players WHERE room_id=$1 AND user_id=$2",[room.id,req.gameUser.id]);
      if(state.turn===req.gameUser.username){
        const nextStatus=room.game_type==="blackjack"?"playing":"draw";
        const next=state.players.find(p=>p.status===nextStatus);
        state.turn=next?.username||null;
      }
      if(!state.turn && state.players.length && state.phase==="playing"){
        while(bjValue(state.dealer)<17&&state.deck.length)state.dealer.push(state.deck.pop());
        settleBlackjack(state);
      }else if(!state.turn && state.players.length && state.phase==="draw"){
        const ranked=state.players.map(p=>({p,rank:pokerRank(p.hand)})).sort((a,b)=>compareRank(b.rank,a.rank));
        const best=ranked[0].rank,winners=ranked.filter(x=>compareRank(x.rank,best)===0);
        const share=Math.floor((state.pot||0)/winners.length),remainder=(state.pot||0)%winners.length;
        winners.forEach((x,i)=>x.p.chips+=share+(i<remainder?1:0));
        state.winner="Winner: "+winners.map(x=>x.p.username).join(", ");state.phase="showdown";
      }
      if(isHost && state.players.length){
        const nextOwner=await client.query("SELECT user_id FROM oxide_game_players WHERE room_id=$1 ORDER BY joined_at ASC LIMIT 1",[room.id]);
        if(nextOwner.rowCount){
          await client.query("UPDATE oxide_game_rooms SET owner_id=$1,state=$2::jsonb,status='active',updated_at=NOW() WHERE id=$3",[nextOwner.rows[0].user_id,JSON.stringify(state),room.id]);
        }
      }else if(!state.players.length){
        await client.query("UPDATE oxide_game_rooms SET state=$1::jsonb,status='closed',updated_at=NOW() WHERE id=$2",[JSON.stringify(state),room.id]);
      }else{
        await client.query("UPDATE oxide_game_rooms SET state=$1::jsonb,updated_at=NOW() WHERE id=$2",[JSON.stringify(state),room.id]);
      }
      await client.query("COMMIT");
      res.json({ok:true});
    }catch(error){
      if(client)await client.query("ROLLBACK").catch(()=>{});
      next(error);
    }finally{
      if(client)client.release();
    }
  });

  return ready;
}
