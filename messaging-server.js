import express from "express";
import crypto from "node:crypto";
import { promisify } from "node:util";
import pg from "pg";

const { Pool } = pg;
const scrypt = promisify(crypto.scrypt);
const pool = process.env.DATABASE_URL ? new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: /sslmode=require/i.test(process.env.DATABASE_URL) ? { rejectUnauthorized: false } : undefined,
  max: 10
}) : null;

const hashToken = value => crypto.createHash("sha256").update(value).digest("hex");
const OWNER_USERNAME = "geekbar_99_owner";
const ADMIN_USERNAMES = new Set([OWNER_USERNAME, "gayroman", "beam"]);
const userRole = username => username === OWNER_USERNAME ? "owner" : ADMIN_USERNAMES.has(username) ? "admin" : "member";
const publicUser = user => ({id:user.id,username:user.username,role:userRole(user.username)});
function cookie(req, name) {
  const item = (req.headers.cookie || "").split(";").map(v => v.trim()).find(v => v.startsWith(name + "="));
  return item ? decodeURIComponent(item.slice(name.length + 1)) : "";
}
function setCookie(req, res, token) {
  const secure = req.secure || req.headers["x-forwarded-proto"] === "https" ? "; Secure" : "";
  res.setHeader("Set-Cookie", `oxide_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000${secure}`);
}
function clearCookie(req, res) {
  const secure = req.secure || req.headers["x-forwarded-proto"] === "https" ? "; Secure" : "";
  res.setHeader("Set-Cookie", `oxide_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure}`);
}
function database(_req, res, next) {
  if (!pool) return res.status(503).json({ error: "Messaging database is not connected. Add DATABASE_URL in the hosting environment." });
  next();
}
async function signedIn(req, res, next) {
  try {
    const token = cookie(req, "oxide_session");
    if (!token) return res.status(401).json({ error: "Sign in to use messaging." });
    const found = await pool.query(
      "SELECT u.id,u.username FROM oxide_sessions s JOIN oxide_users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at>NOW()",
      [hashToken(token)]
    );
    if (!found.rowCount) return res.status(401).json({ error: "Your session expired. Sign in again." });
    req.oxideUser = found.rows[0];
    next();
  } catch (error) { next(error); }
}
const auth = [database, signedIn];

async function initialize() {
  if (!pool) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS oxide_username_blacklist (
      username VARCHAR(20) PRIMARY KEY,
      blacklisted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      reason TEXT NOT NULL DEFAULT 'Account owner requested deletion and username reservation'
    );
    CREATE TABLE IF NOT EXISTS oxide_users (
      id BIGSERIAL PRIMARY KEY, username VARCHAR(20) NOT NULL UNIQUE,
      password_hash TEXT NOT NULL, password_salt TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS oxide_sessions (
      token_hash TEXT PRIMARY KEY, user_id BIGINT NOT NULL REFERENCES oxide_users(id) ON DELETE CASCADE,
      expires_at TIMESTAMPTZ NOT NULL
    );
    CREATE TABLE IF NOT EXISTS oxide_conversations (
      id BIGSERIAL PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('dm','group')),
      title VARCHAR(60), created_by BIGINT NOT NULL REFERENCES oxide_users(id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS oxide_members (
      conversation_id BIGINT NOT NULL REFERENCES oxide_conversations(id) ON DELETE CASCADE,
      user_id BIGINT NOT NULL REFERENCES oxide_users(id) ON DELETE CASCADE,
      joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY(conversation_id,user_id)
    );
    CREATE TABLE IF NOT EXISTS oxide_messages (
      id BIGSERIAL PRIMARY KEY, conversation_id BIGINT NOT NULL REFERENCES oxide_conversations(id) ON DELETE CASCADE,
      sender_id BIGINT NOT NULL REFERENCES oxide_users(id) ON DELETE CASCADE,
      body VARCHAR(2000) NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    ALTER TABLE oxide_messages ADD COLUMN IF NOT EXISTS image_data BYTEA;
    ALTER TABLE oxide_messages ADD COLUMN IF NOT EXISTS image_type VARCHAR(80);
    ALTER TABLE oxide_messages ADD COLUMN IF NOT EXISTS image_name VARCHAR(180);
    CREATE INDEX IF NOT EXISTS oxide_messages_conversation_idx ON oxide_messages(conversation_id,id DESC);
    CREATE INDEX IF NOT EXISTS oxide_members_user_idx ON oxide_members(user_id,conversation_id);
    CREATE INDEX IF NOT EXISTS oxide_sessions_expiry_idx ON oxide_sessions(expires_at);
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS oxide_friend_requests (
      id BIGSERIAL PRIMARY KEY,
      sender_id BIGINT NOT NULL REFERENCES oxide_users(id) ON DELETE CASCADE,
      receiver_id BIGINT NOT NULL REFERENCES oxide_users(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','accepted','rejected')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(sender_id,receiver_id),
      CHECK(sender_id <> receiver_id)
    );
    CREATE INDEX IF NOT EXISTS oxide_friend_requests_receiver_idx ON oxide_friend_requests(receiver_id,status);
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS oxide_call_signals (
      id BIGSERIAL PRIMARY KEY,
      conversation_id BIGINT NOT NULL REFERENCES oxide_conversations(id) ON DELETE CASCADE,
      call_id VARCHAR(80) NOT NULL,
      sender_id BIGINT NOT NULL REFERENCES oxide_users(id) ON DELETE CASCADE,
      signal_type VARCHAR(16) NOT NULL CHECK(signal_type IN ('invite','offer','answer','ice','end','reject')),
      payload JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS oxide_call_signals_lookup_idx ON oxide_call_signals(conversation_id,call_id,id);
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS oxide_user_data (
      user_id BIGINT PRIMARY KEY REFERENCES oxide_users(id) ON DELETE CASCADE,
      data JSONB NOT NULL DEFAULT '{}'::jsonb,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS oxide_community_games (
      id BIGSERIAL PRIMARY KEY,
      author_id BIGINT NOT NULL REFERENCES oxide_users(id) ON DELETE CASCADE,
      title VARCHAR(50) NOT NULL,
      description VARCHAR(180) NOT NULL DEFAULT '',
      html TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    ALTER TABLE oxide_community_games
      ADD COLUMN IF NOT EXISTS author_id BIGINT REFERENCES oxide_users(id) ON DELETE CASCADE;
    ALTER TABLE oxide_community_games
      ADD COLUMN IF NOT EXISTS description VARCHAR(180) NOT NULL DEFAULT '';
    ALTER TABLE oxide_community_games
      ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
    ALTER TABLE oxide_community_games
      ADD COLUMN IF NOT EXISTS creator_id BIGINT REFERENCES oxide_users(id) ON DELETE CASCADE;
    UPDATE oxide_community_games SET author_id = creator_id WHERE author_id IS NULL;
    ALTER TABLE oxide_community_games ALTER COLUMN creator_id DROP NOT NULL;
    UPDATE oxide_community_games SET updated_at = created_at WHERE updated_at IS NULL;
    ALTER TABLE oxide_community_games ALTER COLUMN author_id SET NOT NULL;
    CREATE INDEX IF NOT EXISTS oxide_community_games_updated_idx ON oxide_community_games(updated_at DESC);
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS oxide_audio_tracks (
      id BIGSERIAL PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES oxide_users(id) ON DELETE CASCADE,
      filename VARCHAR(180) NOT NULL,
      mime_type VARCHAR(100) NOT NULL DEFAULT 'audio/mpeg',
      file_data BYTEA NOT NULL,
      file_size BIGINT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS oxide_audio_tracks_user_idx ON oxide_audio_tracks(user_id,created_at DESC);
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS oxide_music_albums (
      id BIGSERIAL PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES oxide_users(id) ON DELETE CASCADE,
      name VARCHAR(80) NOT NULL,
      track_ids BIGINT[] NOT NULL DEFAULT '{}',
      cover_data TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS oxide_music_albums_user_idx ON oxide_music_albums(user_id,updated_at DESC);
  `);
  console.log("OXIDE messaging database is ready.");
}
function extractId3Cover(audio){
  if(!Buffer.isBuffer(audio)||audio.length<20||audio.toString("ascii",0,3)!=="ID3")return null;
  const version=audio[3];if(version<3||version>4)return null;
  const tagSize=(audio[6]&127)*2097152+(audio[7]&127)*16384+(audio[8]&127)*128+(audio[9]&127);
  const tagEnd=Math.min(audio.length,10+tagSize);let offset=10;
  if(audio[5]&0x40){
    if(offset+4>tagEnd)return null;
    const extSize=version===4?((audio[offset]&127)*2097152+(audio[offset+1]&127)*16384+(audio[offset+2]&127)*128+(audio[offset+3]&127)):audio.readUInt32BE(offset);
    offset+=4+extSize;
  }
  while(offset+10<=tagEnd){
    const frameId=audio.toString("ascii",offset,offset+4);
    if(!/^[A-Z0-9]{4}$/.test(frameId))break;
    const frameSize=version===4?((audio[offset+4]&127)*2097152+(audio[offset+5]&127)*16384+(audio[offset+6]&127)*128+(audio[offset+7]&127)):audio.readUInt32BE(offset+4);
    if(frameSize<=0||offset+10+frameSize>tagEnd)break;
    const bodyStart=offset+10,bodyEnd=bodyStart+frameSize;
    if(frameId==="APIC"&&frameSize>5){
      const encoding=audio[bodyStart];let cursor=bodyStart+1;
      const mimeEnd=audio.indexOf(0,cursor);
      if(mimeEnd<0||mimeEnd>=bodyEnd){offset=bodyEnd;continue;}
      const mime=audio.toString("latin1",cursor,mimeEnd).toLowerCase();cursor=mimeEnd+2;
      const wide=encoding===1||encoding===2;let descEnd=-1;
      if(wide){for(let p=cursor;p+1<bodyEnd;p+=2)if(audio[p]===0&&audio[p+1]===0){descEnd=p;break;}if(descEnd>=0)cursor=descEnd+2;}
      else{descEnd=audio.indexOf(0,cursor);if(descEnd>=0&&descEnd<bodyEnd)cursor=descEnd+1;}
      if(cursor<bodyEnd){
        const image=audio.subarray(cursor,bodyEnd);
        const detected=image.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))?"image/png":(image[0]===255&&image[1]===216?"image/jpeg":mime.startsWith("image/")?mime:"");
        if(detected&&image.length<=5*1024*1024)return {data:image,mime:detected};
      }
    }
    offset=bodyEnd;
  }
  return null;
}

const ready = initialize().catch(error => {
  console.error("OXIDE messaging database initialization failed:", error.message);
  throw error;
});

export function attachMessaging(app) {
  app.get("/api/messaging/status", (_req,res) => res.json({ configured:!!pool }));
  app.post("/api/messaging/register", database, async (req,res,next) => {
    try {
      const username=String(req.body?.username||"").trim().toLowerCase();
      const password=String(req.body?.password||"");
      if(!/^[a-z0-9_]{3,20}$/.test(username))return res.status(400).json({error:"Username must be 3–20 characters: letters, numbers, or underscores."});
      const blocked=await pool.query("SELECT 1 FROM oxide_username_blacklist WHERE username=$1",[username]);
      if(blocked.rowCount)return res.status(403).json({error:"This username is unavailable."});
      if(ADMIN_USERNAMES.has(username))return res.status(403).json({error:"That username is reserved for its existing OXIDE account. Sign in instead of creating a new account with it."});
      if(password.length<10||password.length>200)return res.status(400).json({error:"Password must be at least 10 characters."});
      const salt=crypto.randomBytes(16).toString("hex");
      const derived=await scrypt(password,salt,64);
      const created=await pool.query("INSERT INTO oxide_users(username,password_hash,password_salt) VALUES($1,$2,$3) RETURNING id,username",[username,derived.toString("hex"),salt]);
      const token=crypto.randomBytes(32).toString("hex");
      await pool.query("INSERT INTO oxide_sessions(token_hash,user_id,expires_at) VALUES($1,$2,NOW()+INTERVAL '30 days')",[hashToken(token),created.rows[0].id]);
      setCookie(req,res,token);
      res.status(201).json({user:publicUser(created.rows[0])});
    }catch(error){if(error.code==="23505")return res.status(409).json({error:"That username is already taken."});next(error);}
  });
  app.post("/api/messaging/login", database, async (req,res,next) => {
    try {
      const username=String(req.body?.username||"").trim().toLowerCase(), password=String(req.body?.password||"");
      const blocked=await pool.query("SELECT 1 FROM oxide_username_blacklist WHERE username=$1",[username]);
      if(blocked.rowCount)return res.status(403).json({error:"This username is unavailable."});
      const found=await pool.query("SELECT id,username,password_hash,password_salt FROM oxide_users WHERE username=$1",[username]);
      if(!found.rowCount)return res.status(401).json({error:"Incorrect username or password."});
      const user=found.rows[0], derived=await scrypt(password,user.password_salt,64), expected=Buffer.from(user.password_hash,"hex");
      if(expected.length!==derived.length||!crypto.timingSafeEqual(expected,derived))return res.status(401).json({error:"Incorrect username or password."});
      const token=crypto.randomBytes(32).toString("hex");
      await pool.query("INSERT INTO oxide_sessions(token_hash,user_id,expires_at) VALUES($1,$2,NOW()+INTERVAL '30 days')",[hashToken(token),user.id]);
      setCookie(req,res,token);
      res.json({user:publicUser(user)});
    }catch(error){next(error);}
  });
  app.post("/api/messaging/logout", database, async (req,res,next) => {
    try {const token=cookie(req,"oxide_session");if(token)await pool.query("DELETE FROM oxide_sessions WHERE token_hash=$1",[hashToken(token)]);clearCookie(req,res);res.json({ok:true});}
    catch(error){next(error);}
  });
  app.post("/api/account/delete", ...auth, async(req,res,next)=>{
    let client;
    try{
      const password=String(req.body?.password||"");
      const verified=await pool.query("SELECT password_hash,password_salt FROM oxide_users WHERE id=$1",[req.oxideUser.id]);
      if(!verified.rowCount)return res.status(404).json({error:"Account not found."});
      const derived=await scrypt(password,verified.rows[0].password_salt,64);
      const expected=Buffer.from(verified.rows[0].password_hash,"hex");
      if(!password||expected.length!==derived.length||!crypto.timingSafeEqual(expected,derived))
        return res.status(401).json({error:"Enter your current password to confirm account deletion."});
      client=await pool.connect();
      await client.query("BEGIN");
      const username=req.oxideUser.username.toLowerCase(), userId=req.oxideUser.id;
      await client.query(
        "INSERT INTO oxide_username_blacklist(username,reason) VALUES($1,'Account owner requested permanent deletion') ON CONFLICT(username) DO NOTHING",
        [username]
      );
      // Preserve shared conversations and rooms by transferring ownership where possible.
      await client.query(`
        UPDATE oxide_conversations c
        SET created_by=(SELECT m.user_id FROM oxide_members m WHERE m.conversation_id=c.id AND m.user_id<>$1 ORDER BY m.joined_at LIMIT 1)
        WHERE c.created_by=$1 AND EXISTS(SELECT 1 FROM oxide_members m WHERE m.conversation_id=c.id AND m.user_id<>$1)
      `,[userId]);
      await client.query("DELETE FROM oxide_conversations WHERE created_by=$1",[userId]);
      await client.query(`
        UPDATE oxide_game_rooms r
        SET owner_id=(SELECT p.user_id FROM oxide_game_players p WHERE p.room_id=r.id AND p.user_id<>$1 ORDER BY p.joined_at LIMIT 1)
        WHERE r.owner_id=$1 AND EXISTS(SELECT 1 FROM oxide_game_players p WHERE p.room_id=r.id AND p.user_id<>$1)
      `,[userId]);
      await client.query("DELETE FROM oxide_game_rooms WHERE owner_id=$1",[userId]);
      await client.query("DELETE FROM oxide_users WHERE id=$1",[userId]);
      await client.query("COMMIT");
      clearCookie(req,res);
      res.json({ok:true,deleted:true,username,blacklisted:true});
    }catch(error){
      if(client)await client.query("ROLLBACK").catch(()=>{});
      next(error);
    }finally{if(client)client.release();}
  });
  app.get("/api/messaging/me", ...auth, (req,res)=>res.json({user:publicUser(req.oxideUser)}));
  // Community Game Lab: every write is scoped to the signed-in creator.
  app.get("/api/community/games/:id", ...auth, async(req,res,next)=>{
    try{
      const found=await pool.query("SELECT g.id,g.title,g.description,g.html,g.created_at,g.updated_at,u.username AS creator,(g.author_id=$1) AS mine FROM oxide_community_games g JOIN oxide_users u ON u.id=g.author_id WHERE g.id=$2",[req.oxideUser.id,req.params.id]);
      if(!found.rowCount)return res.status(404).json({error:"Community game not found."});
      res.json({game:found.rows[0]});
    }catch(error){next(error);}
  });
  app.get("/api/community/games", ...auth, async(req,res,next)=>{
    try{
      const found=await pool.query(`
        SELECT g.id,g.title,g.html,g.created_at,g.updated_at,u.username AS creator,
          (g.author_id=$1) AS mine
        FROM oxide_community_games g JOIN oxide_users u ON u.id=g.author_id
        ORDER BY g.updated_at DESC LIMIT 100
      `,[req.oxideUser.id]);
      res.json({games:found.rows});
    }catch(error){next(error);}
  });
  app.post("/api/community/games", ...auth, async(req,res,next)=>{
    try{
      const title=String(req.body?.title||"").trim(), html=String(req.body?.html||"");
      if(!title||title.length>50)return res.status(400).json({error:"Game title must be 1–50 characters."});
      if(!html.trim()||Buffer.byteLength(html,"utf8")>500000)return res.status(400).json({error:"Add a game under 500 KB before publishing."});
      const made=await pool.query("INSERT INTO oxide_community_games(author_id,title,html) VALUES($1,$2,$3) RETURNING id,title,html,created_at,updated_at",[req.oxideUser.id,title,html]);
      res.status(201).json({game:{...made.rows[0],creator:req.oxideUser.username,mine:true}});
    }catch(error){next(error);}
  });
  app.put("/api/community/games/:id", ...auth, async(req,res,next)=>{
    try{
      const title=String(req.body?.title||"").trim(), html=String(req.body?.html||"");
      if(!title||title.length>50)return res.status(400).json({error:"Game title must be 1–50 characters."});
      if(!html.trim()||Buffer.byteLength(html,"utf8")>500000)return res.status(400).json({error:"Add a game under 500 KB before saving."});
      const changed=await pool.query("UPDATE oxide_community_games SET title=$1,html=$2,updated_at=NOW() WHERE id=$3 AND author_id=$4 RETURNING id,title,html,created_at,updated_at",[title,html,req.params.id,req.oxideUser.id]);
      if(!changed.rowCount)return res.status(404).json({error:"Game not found or you are not its creator."});
      res.json({game:{...changed.rows[0],creator:req.oxideUser.username,mine:true}});
    }catch(error){next(error);}
  });
  app.delete("/api/community/games/:id", ...auth, async(req,res,next)=>{
    try{
      const removed=await pool.query("DELETE FROM oxide_community_games WHERE id=$1 AND author_id=$2 RETURNING id",[req.params.id,req.oxideUser.id]);
      if(!removed.rowCount)return res.status(404).json({error:"Game not found or you are not its creator."});
      res.json({ok:true});
    }catch(error){next(error);}
  });
  app.get("/api/account/data", ...auth, async(req,res,next)=>{
    try{
      const found=await pool.query("SELECT data,updated_at FROM oxide_user_data WHERE user_id=$1",[req.oxideUser.id]);
      res.json({data:found.rows[0]?.data||null,updatedAt:found.rows[0]?.updated_at||null});
    }catch(error){next(error);}
  });
  app.put("/api/account/data", ...auth, async(req,res,next)=>{
    try{
      const data=req.body?.data;
      if(!data||typeof data!=="object"||Array.isArray(data))return res.status(400).json({error:"Account data must be an object."});
      const allowed=["threads","prefs","appearance","media"];
      const clean={};
      for(const key of allowed)if(Object.hasOwn(data,key))clean[key]=data[key];
      const encoded=JSON.stringify(clean);
      if(Buffer.byteLength(encoded,"utf8")>750000)return res.status(413).json({error:"Your saved OXIDE data is too large (750 KB limit)."});
      await pool.query(`
        INSERT INTO oxide_user_data(user_id,data,updated_at) VALUES($1,$2::jsonb,NOW())
        ON CONFLICT(user_id) DO UPDATE SET data=EXCLUDED.data,updated_at=NOW()
      `,[req.oxideUser.id,encoded]);
      res.json({ok:true,updatedAt:new Date().toISOString()});
    }catch(error){next(error);}
  });

  // Private cloud audio library. Files are scoped to the signed-in account.
  app.get("/api/account/audio", ...auth, async(req,res,next)=>{
    try{
      const found=await pool.query("SELECT id,filename,mime_type,file_size,created_at FROM oxide_audio_tracks WHERE user_id=$1 ORDER BY created_at DESC LIMIT 100",[req.oxideUser.id]);
      res.json({tracks:found.rows});
    }catch(error){next(error);}
  });
  app.post("/api/account/audio", ...auth, express.raw({type:()=>true,limit:"50mb"}), async(req,res,next)=>{
    try{
      if(!Buffer.isBuffer(req.body)||!req.body.length)return res.status(400).json({error:"Choose an audio file to upload."});
      let suppliedName="song.mp3";
      try{suppliedName=decodeURIComponent(String(req.headers["x-file-name"]||"song.mp3"));}catch{return res.status(400).json({error:"The audio filename is invalid."});}
      const filename=suppliedName.replace(/[\\/\\r\\n\\0]/g,"_").slice(0,180)||"song.mp3";
      const requestedMime=String(req.headers["x-audio-type"]||"").toLowerCase().slice(0,100);
      const extension=filename.split(".").pop().toLowerCase();
      const allowedExtensions=new Set(["mp3","m4a","wav","ogg","aac","flac","opus","webm"]);
      const mimeAllowed=/^audio\/[a-z0-9.+-]+$/i.test(requestedMime);
      if(!mimeAllowed&&!allowedExtensions.has(extension))return res.status(415).json({error:"Only supported audio files are allowed."});
      const mime=mimeAllowed?requestedMime:({mp3:"audio/mpeg",m4a:"audio/mp4",wav:"audio/wav",ogg:"audio/ogg",aac:"audio/aac",flac:"audio/flac",opus:"audio/opus",webm:"audio/webm"}[extension]||"audio/mpeg");
      const usage=await pool.query("SELECT COALESCE(SUM(file_size),0)::bigint AS bytes FROM oxide_audio_tracks WHERE user_id=$1",[req.oxideUser.id]);
      if(Number(usage.rows[0].bytes)+req.body.length>500*1024*1024)return res.status(413).json({error:"Your cloud music storage limit is 500 MB per account."});
      const made=await pool.query("INSERT INTO oxide_audio_tracks(user_id,filename,mime_type,file_data,file_size) VALUES($1,$2,$3,$4,$5) RETURNING id,filename,mime_type,file_size,created_at",[req.oxideUser.id,filename,mime,req.body,req.body.length]);
      res.status(201).json({track:made.rows[0]});
    }catch(error){next(error);}
  });
  // Private user-created music albums and custom emblem artwork.
  app.get("/api/account/music/albums", ...auth, async(req,res,next)=>{
    try{
      const found=await pool.query("SELECT id,name,track_ids,cover_data,created_at,updated_at FROM oxide_music_albums WHERE user_id=$1 ORDER BY updated_at DESC",[req.oxideUser.id]);
      res.json({albums:found.rows});
    }catch(error){next(error);}
  });
  app.post("/api/account/music/albums", ...auth, async(req,res,next)=>{
    try{
      const name=String(req.body?.name||"").trim().slice(0,80);
      const ids=Array.isArray(req.body?.track_ids)?req.body.track_ids.map(Number).filter(Number.isSafeInteger):[];
      const cover=typeof req.body?.cover_data==="string"?req.body.cover_data:"";
      if(!name)return res.status(400).json({error:"Give your album a name."});
      if(ids.length>100||cover.length>700000)return res.status(413).json({error:"Album artwork or song list is too large."});
      const made=await pool.query("INSERT INTO oxide_music_albums(user_id,name,track_ids,cover_data) VALUES($1,$2,$3,$4) RETURNING id,name,track_ids,cover_data,created_at,updated_at",[req.oxideUser.id,name,ids,cover]);
      res.status(201).json({album:made.rows[0]});
    }catch(error){next(error);}
  });
  app.put("/api/account/music/albums/:id", ...auth, async(req,res,next)=>{
    try{
      const name=String(req.body?.name||"").trim().slice(0,80);
      const ids=Array.isArray(req.body?.track_ids)?req.body.track_ids.map(Number).filter(Number.isSafeInteger):[];
      const cover=typeof req.body?.cover_data==="string"?req.body.cover_data:"";
      if(!name)return res.status(400).json({error:"Give your album a name."});
      if(ids.length>100||cover.length>700000)return res.status(413).json({error:"Album artwork or song list is too large."});
      const saved=await pool.query("UPDATE oxide_music_albums SET name=$1,track_ids=$2,cover_data=$3,updated_at=NOW() WHERE id=$4 AND user_id=$5 RETURNING id,name,track_ids,cover_data,created_at,updated_at",[name,ids,cover,req.params.id,req.oxideUser.id]);
      if(!saved.rowCount)return res.status(404).json({error:"Album not found."});
      res.json({album:saved.rows[0]});
    }catch(error){next(error);}
  });
  app.delete("/api/account/music/albums/:id", ...auth, async(req,res,next)=>{
    try{
      const removed=await pool.query("DELETE FROM oxide_music_albums WHERE id=$1 AND user_id=$2 RETURNING id",[req.params.id,req.oxideUser.id]);
      if(!removed.rowCount)return res.status(404).json({error:"Album not found."});
      res.json({ok:true});
    }catch(error){next(error);}
  });

  app.get("/api/account/audio/:id/cover", ...auth, async(req,res,next)=>{
    try{
      const found=await pool.query("SELECT file_data FROM oxide_audio_tracks WHERE id=$1 AND user_id=$2",[req.params.id,req.oxideUser.id]);
      if(!found.rowCount)return res.status(404).json({error:"Song not found in your cloud library."});
      const cover=extractId3Cover(found.rows[0].file_data);
      if(!cover)return res.status(404).json({error:"This song has no embedded album artwork."});
      res.setHeader("Content-Type",cover.mime);
      res.setHeader("Cache-Control","private, max-age=3600");
      res.send(cover.data);
    }catch(error){next(error);}
  });
  app.get("/api/account/audio/:id", ...auth, async(req,res,next)=>{
    try{
      const found=await pool.query("SELECT filename,mime_type,file_data FROM oxide_audio_tracks WHERE id=$1 AND user_id=$2",[req.params.id,req.oxideUser.id]);
      if(!found.rowCount)return res.status(404).json({error:"Song not found in your cloud library."});
      res.setHeader("Content-Type",found.rows[0].mime_type||"audio/mpeg");
      res.setHeader("Content-Disposition",`inline; filename*=UTF-8''${encodeURIComponent(found.rows[0].filename)}`);
      res.setHeader("Cache-Control","private, no-store");
      res.send(found.rows[0].file_data);
    }catch(error){next(error);}
  });
  app.delete("/api/account/audio/:id", ...auth, async(req,res,next)=>{
    try{
      const removed=await pool.query("DELETE FROM oxide_audio_tracks WHERE id=$1 AND user_id=$2 RETURNING id",[req.params.id,req.oxideUser.id]);
      if(!removed.rowCount)return res.status(404).json({error:"Song not found in your cloud library."});
      res.json({ok:true});
    }catch(error){next(error);}
  });

  app.get("/api/messaging/users", ...auth, async(req,res,next)=>{
    try{
      const q=String(req.query.q||"").trim().toLowerCase().slice(0,20);
      if(q.length<2)return res.json({users:[]});
      const found=await pool.query("SELECT username FROM oxide_users WHERE LEFT(username,LENGTH($1))=$1 AND id<>$2 ORDER BY username LIMIT 10",[q,req.oxideUser.id]);
      res.json({users:found.rows.map(x=>x.username)});
    }catch(error){next(error);}
  });
  app.get("/api/messaging/friends", ...auth, async(req,res,next)=>{
    try{
      const found=await pool.query(`
        SELECT f.id,f.status,f.created_at,
          CASE WHEN f.sender_id=$1 THEN 'outgoing' ELSE 'incoming' END AS direction,
          CASE WHEN f.sender_id=$1 THEN receiver.username ELSE sender.username END AS username
        FROM oxide_friend_requests f
        JOIN oxide_users sender ON sender.id=f.sender_id
        JOIN oxide_users receiver ON receiver.id=f.receiver_id
        WHERE (f.sender_id=$1 OR f.receiver_id=$1) AND f.status IN ('pending','accepted')
        ORDER BY f.created_at DESC
      `,[req.oxideUser.id]);
      res.json({friends:found.rows});
    }catch(error){next(error);}
  });
  app.post("/api/messaging/friends/request", ...auth, async(req,res,next)=>{
    let client,transaction=false;
    try{
      client=await pool.connect();
      const username=String(req.body?.username||"").trim().toLowerCase();
      if(!/^[a-z0-9_]{3,20}$/.test(username)||username===req.oxideUser.username)return res.status(400).json({error:"Enter another valid OXIDE username."});
      await client.query("BEGIN");transaction=true;
      const target=await client.query("SELECT id FROM oxide_users WHERE username=$1",[username]);
      if(!target.rowCount){await client.query("ROLLBACK");transaction=false;return res.status(404).json({error:"That OXIDE user was not found."});}
      const targetId=target.rows[0].id;
      await client.query("SELECT pg_advisory_xact_lock(hashtext(LEAST($1::text,$2::text)||':'||GREATEST($1::text,$2::text)))",[req.oxideUser.id,targetId]);
      const other=await client.query("SELECT id,sender_id,receiver_id,status FROM oxide_friend_requests WHERE (sender_id=$1 AND receiver_id=$2) OR (sender_id=$2 AND receiver_id=$1) ORDER BY CASE WHEN status='accepted' THEN 0 WHEN status='pending' THEN 1 ELSE 2 END,created_at DESC LIMIT 1",[req.oxideUser.id,targetId]);
      if(other.rowCount){
        const item=other.rows[0];
        if(item.status==="accepted"){await client.query("COMMIT");transaction=false;return res.json({ok:true,message:"You are already friends."});}
        if(item.status==="pending"){
          if(String(item.sender_id)!==String(req.oxideUser.id)){
            await client.query("UPDATE oxide_friend_requests SET status='accepted' WHERE id=$1",[item.id]);
            await client.query("COMMIT");transaction=false;
            return res.json({ok:true,message:"Friend request accepted. You are now friends."});
          }
          await client.query("ROLLBACK");transaction=false;
          return res.status(409).json({error:"Your friend request is already pending."});
        }
      }
      await client.query("INSERT INTO oxide_friend_requests(sender_id,receiver_id,status) VALUES($1,$2,'pending') ON CONFLICT(sender_id,receiver_id) DO UPDATE SET status='pending',created_at=NOW()",[req.oxideUser.id,targetId]);
      await client.query("COMMIT");transaction=false;
      res.status(201).json({ok:true,message:"Friend request sent."});
    }catch(error){if(transaction)await client.query("ROLLBACK").catch(()=>{});next(error);}
    finally{if(client)client.release();}
  });
  app.post("/api/messaging/friends/:id/respond", ...auth, async(req,res,next)=>{
    try{
      const id=Number(req.params.id),action=req.body?.action;
      if(!Number.isSafeInteger(id)||id<1||!["accept","reject"].includes(action))return res.status(400).json({error:"Invalid friend request action."});
      const status=action==="accept"?"accepted":"rejected";
      const updated=await pool.query("UPDATE oxide_friend_requests SET status=$1 WHERE id=$2 AND receiver_id=$3 AND status='pending' RETURNING id",[status,id,req.oxideUser.id]);
      if(!updated.rowCount)return res.status(404).json({error:"Pending friend request not found."});
      res.json({ok:true});
    }catch(error){next(error);}
  });
  app.get("/api/messaging/conversations", ...auth, async(req,res,next)=>{
    try{
      const found=await pool.query(`
        SELECT c.id,c.kind,c.title,c.created_at,c.created_by,
          COALESCE(json_agg(DISTINCT u.username) FILTER(WHERE u.id IS NOT NULL),'[]'::json) AS members,
          (SELECT body FROM oxide_messages m WHERE m.conversation_id=c.id ORDER BY m.id DESC LIMIT 1) AS last_message
        FROM oxide_conversations c
        JOIN oxide_members mine ON mine.conversation_id=c.id AND mine.user_id=$1
        LEFT JOIN oxide_members om ON om.conversation_id=c.id
        LEFT JOIN oxide_users u ON u.id=om.user_id
        GROUP BY c.id
        ORDER BY COALESCE((SELECT MAX(m.created_at) FROM oxide_messages m WHERE m.conversation_id=c.id),c.created_at) DESC
      `,[req.oxideUser.id]);
      res.json({conversations:found.rows});
    }catch(error){next(error);}
  });
  app.post("/api/messaging/conversations", ...auth, async(req,res,next)=>{
    let client;
    let transaction=false;
    try{
      client=await pool.connect();
      const kind=req.body?.kind==="group"?"group":"dm";
      const names=[...new Set((Array.isArray(req.body?.usernames)?req.body.usernames:[]).map(v=>String(v).trim().toLowerCase()).filter(v=>/^[a-z0-9_]{3,20}$/.test(v)))].filter(v=>v!==req.oxideUser.username);
      if(!names.length)return res.status(400).json({error:"Enter at least one other valid username."});
      if(kind==="dm"&&names.length!==1)return res.status(400).json({error:"A direct message needs exactly one other username."});
      if(kind==="group"&&names.length>24)return res.status(400).json({error:"Groups can have up to 25 members, including you."});
      await client.query("BEGIN");transaction=true;
      const found=await client.query("SELECT id,username FROM oxide_users WHERE username=ANY($1::text[])",[names]);
      if(found.rowCount!==names.length){await client.query("ROLLBACK");transaction=false;return res.status(404).json({error:"One or more usernames were not found."});}
      if(kind==="dm"){
        const existing=await client.query(`
          SELECT c.id FROM oxide_conversations c
          JOIN oxide_members a ON a.conversation_id=c.id AND a.user_id=$1
          JOIN oxide_members b ON b.conversation_id=c.id AND b.user_id=$2
          WHERE c.kind='dm' AND (SELECT COUNT(*) FROM oxide_members x WHERE x.conversation_id=c.id)=2 LIMIT 1
        `,[req.oxideUser.id,found.rows[0].id]);
        if(existing.rowCount){await client.query("COMMIT");transaction=false;return res.json({id:existing.rows[0].id});}
      }
      const title=kind==="group"?String(req.body?.title||"").trim().slice(0,60):null;
      if(kind==="group"&&!title){await client.query("ROLLBACK");transaction=false;return res.status(400).json({error:"Give your group chat a name."});}
      const made=await client.query("INSERT INTO oxide_conversations(kind,title,created_by) VALUES($1,$2,$3) RETURNING id",[kind,title,req.oxideUser.id]);
      for(const id of [req.oxideUser.id,...found.rows.map(u=>u.id)])await client.query("INSERT INTO oxide_members(conversation_id,user_id) VALUES($1,$2)",[made.rows[0].id,id]);
      await client.query("COMMIT");transaction=false;
      res.status(201).json({id:made.rows[0].id});
    }catch(error){if(transaction)await client.query("ROLLBACK").catch(()=>{});next(error);}
    finally{if(client)client.release();}
  });
  app.patch("/api/messaging/conversations/:id", ...auth, async(req,res,next)=>{
    try{
      const id=Number(req.params.id),title=String(req.body?.title||"").trim().slice(0,60);
      if(!Number.isSafeInteger(id)||id<1||!title)return res.status(400).json({error:"Enter a group name up to 60 characters."});
      const updated=await pool.query("UPDATE oxide_conversations SET title=$1 WHERE id=$2 AND kind='group' AND (created_by=$3 OR $4=TRUE) RETURNING id,title",[title,id,req.oxideUser.id,userRole(req.oxideUser.username)!=="member"]);
      if(!updated.rowCount)return res.status(403).json({error:"Only the group creator, OXIDE owner, or an OXIDE admin can rename this group."});
      res.json({conversation:updated.rows[0]});
    }catch(error){next(error);}
  });
  app.post("/api/messaging/conversations/:id/members", ...auth, async(req,res,next)=>{
    let client;
    try{
      const id=Number(req.params.id);
      const usernames=[...new Set((Array.isArray(req.body?.usernames)?req.body.usernames:[]).map(v=>String(v).trim().toLowerCase()).filter(v=>/^[a-z0-9_]{3,20}$/.test(v)))];
      if(!Number.isSafeInteger(id)||id<1)return res.status(404).json({error:"Group not found."});
      if(!usernames.length)return res.status(400).json({error:"Enter at least one username to add."});
      client=await pool.connect();await client.query("BEGIN");
      const group=await client.query("SELECT id,kind FROM oxide_conversations WHERE id=$1 FOR UPDATE",[id]);
      if(!group.rowCount||group.rows[0].kind!=="group"){await client.query("ROLLBACK");return res.status(404).json({error:"Group not found."});}
      const membership=await client.query("SELECT 1 FROM oxide_members WHERE conversation_id=$1 AND user_id=$2",[id,req.oxideUser.id]);
      if(!membership.rowCount){await client.query("ROLLBACK");return res.status(403).json({error:"Only group members can invite people."});}
      const found=await client.query("SELECT id,username FROM oxide_users WHERE username=ANY($1::text[])",[usernames]);
      if(found.rowCount!==usernames.length){await client.query("ROLLBACK");return res.status(404).json({error:"One or more usernames were not found."});}
      const existing=await client.query("SELECT COUNT(*)::int AS count FROM oxide_members WHERE conversation_id=$1",[id]);
      const already=await client.query("SELECT user_id FROM oxide_members WHERE conversation_id=$1 AND user_id=ANY($2::bigint[])",[id,found.rows.map(user=>user.id)]);
      const add=found.rows.filter(user=>!already.rows.some(row=>String(row.user_id)===String(user.id)));
      if(Number(existing.rows[0].count)+add.length>25){await client.query("ROLLBACK");return res.status(409).json({error:"Groups can have up to 25 members."});}
      for(const user of add)await client.query("INSERT INTO oxide_members(conversation_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING",[id,user.id]);
      await client.query("COMMIT");
      res.json({ok:true,added:add.map(user=>user.username),message:add.length?("Added "+add.map(user=>"@"+user.username).join(", ")+"."):"Those users are already in this group."});
    }catch(error){if(client)await client.query("ROLLBACK").catch(()=>{});next(error);}
    finally{if(client)client.release();}
  });
  app.get("/api/messaging/conversations/:id/messages", ...auth, async(req,res,next)=>{
    try{
      const id=Number(req.params.id);
      if(!Number.isSafeInteger(id)||id<1)return res.status(404).json({error:"Conversation not found."});
      const member=await pool.query("SELECT 1 FROM oxide_members WHERE conversation_id=$1 AND user_id=$2",[id,req.oxideUser.id]);
      if(!member.rowCount)return res.status(404).json({error:"Conversation not found."});
      const found=await pool.query("SELECT m.id,m.body,m.created_at,m.image_type,m.image_name,u.username FROM oxide_messages m JOIN oxide_users u ON u.id=m.sender_id WHERE m.conversation_id=$1 ORDER BY m.id DESC LIMIT 100",[id]);
      res.json({messages:found.rows.reverse()});
    }catch(error){next(error);}
  });
  app.post("/api/messaging/conversations/:id/messages", ...auth, async(req,res,next)=>{
    try{
      const id=Number(req.params.id), message=String(req.body?.body||"").trim(), image=String(req.body?.imageData||"");
      if(!Number.isSafeInteger(id)||id<1)return res.status(404).json({error:"Conversation not found."});
      if(message.length>2000||(!message&&!image))return res.status(400).json({error:"Add a message or choose an image. Text is limited to 2,000 characters."});
      let imageBuffer=null,imageType=null,imageName=null;
      if(image){
        const match=image.match(/^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/]+=*)$/i);
        if(!match)return res.status(415).json({error:"Use a PNG, JPG, WEBP, or GIF image."});
        imageBuffer=Buffer.from(match[2],"base64");imageType=match[1].toLowerCase();
        if(!imageBuffer.length||imageBuffer.length>5*1024*1024)return res.status(413).json({error:"Images must be 5 MB or smaller."});
        imageName=String(req.body?.imageName||"image").replaceAll("/","_").replaceAll("\\","_").replaceAll("\r","_").replaceAll("\n","_").slice(0,180);
      }
      const member=await pool.query("SELECT 1 FROM oxide_members WHERE conversation_id=$1 AND user_id=$2",[id,req.oxideUser.id]);
      if(!member.rowCount)return res.status(404).json({error:"Conversation not found."});
      const inserted=await pool.query("INSERT INTO oxide_messages(conversation_id,sender_id,body,image_data,image_type,image_name) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,body,created_at,image_type,image_name",[id,req.oxideUser.id,message,imageBuffer,imageType,imageName]);
      res.status(201).json({message:{...inserted.rows[0],username:req.oxideUser.username}});
    }catch(error){next(error);}
  });
  app.get("/api/messaging/conversations/:id/messages/:messageId/image", ...auth, async(req,res,next)=>{
    try{
      const id=Number(req.params.id),messageId=Number(req.params.messageId);
      const member=await pool.query("SELECT 1 FROM oxide_members WHERE conversation_id=$1 AND user_id=$2",[id,req.oxideUser.id]);
      if(!member.rowCount)return res.status(404).end();
      const found=await pool.query("SELECT image_data,image_type,image_name FROM oxide_messages WHERE id=$1 AND conversation_id=$2 AND image_data IS NOT NULL",[messageId,id]);
      if(!found.rowCount)return res.status(404).end();
      res.setHeader("Content-Type",found.rows[0].image_type);
      res.setHeader("Content-Disposition","inline; filename*=UTF-8''"+encodeURIComponent(found.rows[0].image_name||"image"));
      res.setHeader("Cache-Control","private, no-store");res.send(found.rows[0].image_data);
    }catch(error){next(error);}
  });
  app.delete("/api/messaging/conversations/:id/messages/:messageId", ...auth, async(req,res,next)=>{
    try{
      const id=Number(req.params.id),messageId=Number(req.params.messageId);
      if(!Number.isSafeInteger(id)||id<1||!Number.isSafeInteger(messageId)||messageId<1)return res.status(400).json({error:"Invalid message."});
      const membership=await pool.query("SELECT 1 FROM oxide_members WHERE conversation_id=$1 AND user_id=$2",[id,req.oxideUser.id]);
      if(!membership.rowCount)return res.status(404).json({error:"Conversation not found."});
      const removed=await pool.query("DELETE FROM oxide_messages WHERE id=$1 AND conversation_id=$2 AND sender_id=$3 RETURNING id",[messageId,id,req.oxideUser.id]);
      if(!removed.rowCount)return res.status(404).json({error:"Message not found or you do not have permission to delete it."});
      res.json({ok:true});
    }catch(error){next(error);}
  });
  app.post("/api/messaging/conversations/:id/calls/:callId/signals", ...auth, async(req,res,next)=>{
    try{
      const conversationId=Number(req.params.id),callId=String(req.params.callId||"").slice(0,80);
      const type=String(req.body?.type||"");
      const allowed=["invite","offer","answer","ice","end","reject"];
      if(!Number.isSafeInteger(conversationId)||conversationId<1||!/^[a-zA-Z0-9_-]{8,80}$/.test(callId)||!allowed.includes(type))return res.status(400).json({error:"Invalid call signal."});
      const member=await pool.query("SELECT c.kind,(SELECT COUNT(*) FROM oxide_members m WHERE m.conversation_id=c.id)::int AS member_count FROM oxide_conversations c JOIN oxide_members mine ON mine.conversation_id=c.id AND mine.user_id=$2 WHERE c.id=$1",[conversationId,req.oxideUser.id]);
      if(!member.rowCount)return res.status(404).json({error:"Conversation not found."});
      if(member.rows[0].kind!=="dm"||member.rows[0].member_count!==2)return res.status(400).json({error:"In-app calls currently support one-to-one chats. Group calling is not enabled yet."});
      const payload=req.body?.payload&&typeof req.body.payload==="object"?req.body.payload:{};
      if(JSON.stringify(payload).length>20000)return res.status(413).json({error:"Call signal is too large."});
      const inserted=await pool.query("INSERT INTO oxide_call_signals(conversation_id,call_id,sender_id,signal_type,payload) VALUES($1,$2,$3,$4,$5::jsonb) RETURNING id",[conversationId,callId,req.oxideUser.id,type,JSON.stringify(payload)]);
      res.status(201).json({ok:true,id:inserted.rows[0].id});
    }catch(error){next(error);}
  });
  app.get("/api/messaging/conversations/:id/calls/incoming", ...auth, async(req,res,next)=>{
    try{
      const conversationId=Number(req.params.id),after=Math.max(0,Number(req.query.after)||0);
      const member=await pool.query("SELECT 1 FROM oxide_members WHERE conversation_id=$1 AND user_id=$2",[conversationId,req.oxideUser.id]);
      if(!member.rowCount)return res.status(404).json({error:"Conversation not found."});
      const found=await pool.query("SELECT id,call_id,sender_id,payload FROM oxide_call_signals WHERE conversation_id=$1 AND signal_type='invite' AND id>$2 AND sender_id<>$3 AND created_at>NOW()-INTERVAL '2 minutes' ORDER BY id ASC LIMIT 10",[conversationId,after,req.oxideUser.id]);
      res.json({invites:found.rows});
    }catch(error){next(error);}
  });
  app.get("/api/messaging/conversations/:id/calls/:callId/signals", ...auth, async(req,res,next)=>{
    try{
      const conversationId=Number(req.params.id),callId=String(req.params.callId||"").slice(0,80),after=Math.max(0,Number(req.query.after)||0);
      const member=await pool.query("SELECT 1 FROM oxide_members WHERE conversation_id=$1 AND user_id=$2",[conversationId,req.oxideUser.id]);
      if(!member.rowCount)return res.status(404).json({error:"Conversation not found."});
      const found=await pool.query("SELECT id,sender_id,signal_type,payload FROM oxide_call_signals WHERE conversation_id=$1 AND call_id=$2 AND id>$3 AND sender_id<>$4 ORDER BY id ASC LIMIT 100",[conversationId,callId,after,req.oxideUser.id]);
      res.json({signals:found.rows});
    }catch(error){next(error);}
  });
  app.get("/api/messaging/ready", async(_req,res)=>{
    try{await ready;res.json({ready:!!pool});}
    catch{res.status(503).json({ready:false});}
  });
  return ready;
}
